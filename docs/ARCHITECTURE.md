# AC/DC architecture

**AI proposes, physics disposes, a human decides.** This page explains how the pieces fit, how one incident flows through the system, and what keeps it safe.

## Components

| Component | Path | Role |
|---|---|---|
| Solver | [`packages/sim`](../packages/sim/src) | Voxel thermal + airflow model of the hall, the 8 typed actions, `fastForward`, `score` |
| Agent | [`packages/agent`](../packages/agent/src) | Fireworks client, model registry, 4 operator personas, prompts, plan schema, race orchestration, token accounting |
| Race server | [`apps/server`](../apps/server/src) | Express API: `POST /api/race` streams the race over SSE, `/api/weather` feeds live conditions, layout validation |
| Twin | [`apps/web`](../apps/web/src) | React + three.js twin, floor builder, proof screen; solver runs in a Web Worker |
| Benchmark | [`bench`](../bench) | Frozen held-out scenarios, arms B0–B3, paired bootstrap + McNemar, stress harness |
| Real incidents | [`scenarios/real`](../scenarios/real) | Cited reconstructions (CME Chicago 2025, Google London 2022, Azure Sydney 2023) |

## Data flow

```mermaid
flowchart LR
    W[Web twin<br/>Web Worker solver] -- layout + incident --> S[Race server<br/>Express, SSE]
    S -- state summary + persona --> F[Fireworks<br/>16 structured-output calls]
    F -- JSON plan per lane --> V[Validate<br/>parsePlan + validatePlanForState]
    V --> P[Physics check<br/>fastForward 30 min + score]
    P -- lane events --> W
    P -- no safe plan --> R[Repair round<br/>top 4 x 2 attempts]
    R --> F
    W -- operator clicks Approve --> A[Plan applied to twin]
```

## Race lifecycle (one incident)

1. **Snapshot.** The twin's current room state (temperatures, equipment, failures, weather) is summarized for the prompt.
2. **Fan out.** `runRace` ([`race.ts`](../packages/agent/src/race.ts)) fires **16 requests at once**: 4 Fireworks models × 4 personas (safety-first, workload migrator, energy saver, aggressive throttler). Every request uses `response_format: json_schema` with the `rescue_plan` schema generated from the Zod `PlanSchema` ([`schema.ts`](../packages/agent/src/schema.ts)), temperature 0.2, a 1,024-token output cap and a 45 s timeout.
3. **Validate.** Each reply goes through `parsePlan` (schema) and `validatePlanForState` (equipment IDs, ranges, actions that make sense for this room). Anything else is rejected and counted as a failed lane.
4. **Verify in physics.** Every valid plan is applied to a copy of the room and fast-forwarded 30 simulated minutes. Lanes stream to the dashboard over SSE as they finish, so the first safe plan appears while slower lanes are still running.
5. **Repair (only if needed).** If no first-round plan is safe, the 4 best-scoring lanes go back to their models with their physics violations, 2 attempts each (8 repair calls), and are re-verified.
6. **Rank.** Safe plans are ranked by score; if none is safe, the least-bad plan is shown, clearly marked.
7. **Approve.** Nothing touches the twin until the operator clicks **Approve & apply plan**.

**Score (lower is better):** `1000 × racks tripped + 100 × racks over allowable + GPU-minutes lost + 0.1 × kWh` ([`score.ts`](../packages/sim/src/score.ts)).

## Solver numerics (`packages/sim`)

- **Grid:** 0.5 m voxels; the default 72-rack hall is 22 × 5 × 18 m = 15,840 voxels. Time step 1 s.
- **Airflow:** potential flow. Laplace's equation ∇²φ = 0 is solved by successive over-relaxation with CRAH supplies, perforated tiles, rack intakes/exhausts and return grilles as boundary conditions; velocity u = −∇φ.
- **Heat:** semi-Lagrangian advection plus diffusion. Racks are sources; CRAHs are sinks with capacity and supply setpoints.
- **Liquid loop:** lumped coolant loop per CDU plus a chiller plant, so liquid-cooled GB300-class rows behave differently from air-cooled H100 rows.
- **Limits:** ASHRAE recommended 18–27 °C, allowable 32 °C. Racks throttle, then trip at 42 °C inlet or 50 °C coolant.
- **Checks:** tests assert energy conservation within 1% and mixing within 5%; the stress run reports a 0% energy residual on every worst case that completed ([`bench/STRESS.md`](../bench/STRESS.md)).
- **Speed:** 3,035 steps/s on the default hall (19.8 ms per simulated minute), so a 30-minute plan check costs ~0.69 s single-threaded and 4.95 plans/s across 10 worker threads.
- **Class:** screening-level fast fluid dynamics, not certified CFD. Known limits: [`packages/sim/REVIEW.md`](../packages/sim/REVIEW.md).

## Safety model

| Layer | What it guarantees |
|---|---|
| Closed action whitelist | Models can only emit 8 typed actions: `start_backup`, `set_fan`, `set_supply`, `economizer`, `coolant_flow`, `power_cap`, `migrate_jobs`, `shed`. No free-form commands exist. |
| Schema at the provider | Fireworks structured output constrains each reply to the plan JSON schema. |
| Schema + state validation | `parsePlan` and `validatePlanForState` reject unknown equipment, out-of-range values and malformed JSON. The fuzz run sent 200 hostile inputs (NaN, Infinity, unknown IDs, truncated JSON) through this path. |
| Physics referee | No plan is ranked on what a model claims; only on what the solver shows over 30 minutes. |
| Human gate | The only path that applies a plan is the operator's approve action in `apps/web/src/App.tsx`. |
| Secrets | The Fireworks key is loaded into memory by `apps/server/src/keyHelper.ts` and never written to disk or git. |

## Failure handling

- **Lane failures don't block the operator.** Rate limits, timeouts, truncation and schema rejections mark a lane failed; any surviving safe plan still wins. In the live benchmark, 22% of 3,184 lanes failed and the race still beat every baseline on GPU-minutes.
- **Transient retries:** up to 5 retries per request on transient errors (benchmark config).
- **Failed plans are never invented.** In the benchmark, a failed or invalid AI plan uses the do-nothing physical outcome.
- **No key, no lie.** Without `FIREWORKS_API_KEY` the server falls back to a mock planner that is clearly labeled as mock in the UI.
- **Known gaps (from the stress run):** the airflow solver throws when every CRAH fan is at 0% while tiles still supply air (`packages/sim/src/airflow.ts`), and server-side plan verification runs on one Node thread, so 20 simultaneous races queue. Moving verification onto the worker pool is the planned fix.

## Benchmark design

- **Held-out set:** 150 scenarios, frozen by SHA-256 in [`bench/FROZEN.txt`](../bench/FROZEN.txt).
- **Arms:** B0 do nothing · B1 deterministic playbook · B2 one Kimi K3.1 Pro plan, no simulation selection · B3 the full race.
- **Stats:** paired bootstrap CIs (10,000 iterations) on GPU-minutes, exact McNemar on safe rate.
- **Accounting:** provider token counts per lane, recorded in the raw JSON (B3: 7,490,524 tokens across the 150 incidents).
- **Next ablation arms:** see the README's "Baseline and next ablations" section.
