<div align="center">

<img src="docs/media/banner.svg" alt="AC/DC — AC for your DC" width="100%">

<br>

![Fireworks AI](https://img.shields.io/badge/Fireworks_AI-open_models-ff6b2c?style=for-the-badge)
![16 models racing](https://img.shields.io/badge/16_plans-racing_in_parallel-5fd4ff?style=for-the-badge)
![Physics verified](https://img.shields.io/badge/every_plan-physics--verified-7ff0e0?style=for-the-badge)
<br>
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![React Three Fiber](https://img.shields.io/badge/React_Three_Fiber-000000?style=for-the-badge&logo=threedotjs&logoColor=white)
![WebGL2](https://img.shields.io/badge/WebGL2-990000?style=for-the-badge&logo=webgl&logoColor=white)
![Human in the loop](https://img.shields.io/badge/human-in_the_loop-28c840?style=for-the-badge)

**[▶ Live demo: acdc-gamma.vercel.app](https://acdc-gamma.vercel.app)** · runs the full twin in your browser (mock race stream; the live Fireworks race runs on the local server)

### **When a data center's cooling fails, you have minutes. AC/DC finds a physics-verified rescue plan in 2.2 seconds on average — before anyone touches a fan.**

| **−45%** | **−49%** | **2.2 s** | **150** | **74 / 74** | **3,035** |
|:---:|:---:|:---:|:---:|:---:|:---:|
| GPU-minutes lost vs expert playbook | GPU-minutes lost vs one frontier model | mean time to first physics-safe plan | frozen held-out incidents, live on Fireworks | tests passing | solver steps/s (72-rack hall) |

</div>

> **TL;DR for reviewers**
> - **What:** a live 3D thermal digital twin of an AI data hall. When a chiller trips, 4 open models on **Fireworks** × 4 operator strategies race **16 rescue plans in parallel**, a physics solver fast-forwards every plan 30 minutes, and a human approves the safest one.
> - **Why:** AI racks now draw ~130–140 kW. When cooling dies, inlets cross ASHRAE limits in minutes, and real outages have halted a global futures exchange.
> - **Result:** on **150 frozen held-out failure scenarios**, a live run on Fireworks lost **45% fewer GPU-minutes than an expert playbook** and **49% fewer than a single frontier model**. First physics-safe plan in **2.2 s** (mean); full 16-lane race **19.7 s** (median).

<div align="center">

<img src="docs/media/acdc-demo.gif" alt="AC/DC demo: chiller trips, the hall turns red, 16 plans race, the operator approves the winner, the hall cools" width="900">

<sub>Chiller trips → the hall heats up → 16 plans race and are physics-checked → operator approves → the room cools.</sub>

</div>

<table>
<tr>
<td width="50%"><img src="docs/media/race-framed.jpg" alt="16-plan race on the 3D twin during a chiller failure"><br><sub><b>The race.</b> Chiller CH-01 trips; 16 lanes stream in and get physics-checked live.</sub></td>
<td width="50%"><img src="docs/media/winner-framed.jpg" alt="Physics-verified winning plan waiting for operator approval"><br><sub><b>The winner.</b> The safest survivor, ready for one-click human approval.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/media/proof-framed.jpg" alt="Proof screen with held-out benchmark results"><br><sub><b>Proof.</b> Measured, not claimed: 150 held-out incidents, live run.</sub></td>
<td width="50%"><img src="docs/media/builder-framed.jpg" alt="Floor builder for designing your own data hall"><br><sub><b>Build your floor.</b> Rows, racks, GPU types, containment, CRAHs, CDUs, chillers.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/media/dashboard-3d-framed.jpg" alt="3D thermal twin with GPU particle airflow"><br><sub><b>3D twin.</b> 72 racks, 36,864 GPU airflow particles, live solver.</sub></td>
<td width="50%"><img src="docs/media/floorplan-framed.jpg" alt="Top-down floor plan heat map"><br><sub><b>Floor plan.</b> Top-down heat map of the same live solver.</sub></td>
</tr>
</table>

<div align="center"><img src="docs/media/landing-framed.jpg" alt="AC/DC landing page" width="80%"></div>

---

## Why AC/DC is different

| | Paper runbook | DCIM / BMS alarms | Ask one LLM | **AC/DC** |
|---|:---:|:---:|:---:|:---:|
| Tells you *what to do*, not just that it's hot | ✅ | ❌ | ✅ | ✅ |
| Adapts to *this* failure, *this* layout, *this* weather | ❌ | ❌ | ✅ | ✅ |
| Every plan tested in physics before anyone acts | ❌ | ❌ | ❌ | ✅ |
| Many independent plans, best survivor wins | ❌ | ❌ | ❌ | ✅ (16) |
| Shows the next 30 minutes before you commit | ❌ | ❌ | ❌ | ✅ |
| Human approval gate, no autopilot | ✅ | ✅ | ❌ | ✅ |
| Measured on held-out incidents | ❌ | ❌ | ❌ | ✅ (150) |

## Key innovations

1. **Race, don't trust.** 4 open models × 4 operator strategies generate 16 independent rescue plans in parallel on Fireworks. No single model is a point of failure — 22% of lanes can fail and a safe winner still emerges.
2. **Physics is the referee.** Every plan is fast-forwarded 30 minutes in a voxel thermal + airflow solver and scored on racks tripped, ASHRAE exceedance, GPU-minutes lost and energy. The LLM proposes; physics decides.
3. **Speed is the safety feature.** First physics-safe plan in 2.2 s (mean) — inside the minutes-long window before AI racks hit thermal shutdown.
4. **Closed action whitelist.** Models can only emit 8 typed, schema-validated, equipment-checked actions. No free-form commands ever reach the hall.
5. **Human in the loop by design.** The winner waits for one-click operator approval; nothing is applied automatically.
6. **Measured, not claimed.** Frozen held-out benchmark (SHA-pinned), paired bootstrap CIs, McNemar tests, raw per-lane JSON with provider token counts — and a published list of where we lose.

## For judges: verify every claim in 60 seconds

| Claim | Where to check |
|---|---|
| 16 lanes = 4 models × 4 strategies | [`packages/agent/src/race.ts`](packages/agent/src/race.ts), [`models.ts`](packages/agent/src/models.ts) |
| 30-minute physics fast-forward | [`packages/sim/src`](packages/sim/src) (`fastForward`) |
| −45% GPU-minutes vs playbook, 4,031 vs 7,373 | [`bench/REPORT.md`](bench/REPORT.md), raw: [`bench/results/`](bench/results) |
| Held-out set is frozen | [`bench/FROZEN.txt`](bench/FROZEN.txt) hash vs scenario files |
| Human approval gate | `apps/web/src/App.tsx` (only `approve` call), `live.worker.ts` |
| Solver speed, worst cases, fuzz | [`bench/STRESS.md`](bench/STRESS.md) — `npm run stress` |
| 74 tests passing | `npx vitest run` |
| Solver limitations, self-review | [`packages/sim/REVIEW.md`](packages/sim/REVIEW.md) |
| 7,490,524 provider tokens in the B3 live arm | [`bench/REPORT.md`](bench/REPORT.md) (Provider token usage), raw per-lane JSON |
| Components, race lifecycle, safety model | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) |

## The problem

Cooling is the single point of failure of the AI era. These are real incidents:

| Date | What happened |
|---|---|
| **Nov 27, 2025** | CyrusOne CHI1 (Aurora, IL): chiller plant failure, hall over 100 °F — **CME Group futures trading halted for 10+ hours** |
| **Jul 19, 2022** | Google Cloud `europe-west2-a` (London): cooling failures during a 38–40 °C heatwave |
| **Aug 30, 2023** | Azure Australia East (Sydney): a voltage sag tripped the chillers; standby failed to recover |

AI racks went from ~10 kW to **~130–140 kW** (GB300 NVL72-class). When cooling dies, inlet temperatures blow past ASHRAE limits in minutes. Operators are left guessing between dozens of knobs — fan speeds, setpoints, backup chillers, economizers, coolant flow, power caps, workload migration, load shedding — under time pressure. Guess wrong and you trip the very racks you were trying to save.

**AC/DC replaces guessing with a race and a proof.** The AI never touches hardware: **AI proposes, physics disposes, a human decides.**

## Who uses this

| Who | Why they care |
|---|---|
| **Colocation operators** | One chiller trip can breach SLAs for every tenant in the hall. AC/DC turns the trip into a ranked, verified plan in seconds. |
| **Hyperscale AI halls** | 130–140 kW liquid-cooled racks leave the least margin. Every GPU-minute saved is training time not lost. |
| **NOC on-call engineers** | At 3 a.m. they get 16 vetted options with a 30-minute forecast each, not a blinking alarm and a PDF runbook. |
| **Insurers and SLA owners** | GPU-minutes lost per failure is a number you can price, track and compare hall to hall. |

### A day in the life: chiller CH-01 trips

- **T+0 s** — CH-01 trips. Inlet temperatures start climbing; in our worst cases, racks trip within **0.28–0.53 minutes** with no response ([`bench/STRESS.md`](bench/STRESS.md)).
- **T+2.2 s** — The first physics-safe plan is on screen (mean in the live benchmark), with its 30-minute forecast.
- **T+19.7 s** (median) — All 16 lanes are in and ranked. The on-call engineer compares the winner against runners-up, each already simulated.
- **Approve** — One click applies the plan. The twin shows the hall cooling in real time.

## How it works

```mermaid
flowchart LR
    A[Sensors + 3D thermal twin<br/>live voxel solver] --> B{Incident detected<br/>chiller trip, CRAH loss,<br/>heatwave, power sag}
    B --> C[16 parallel Fireworks calls<br/>4 open models x 4 strategies]
    C --> D[Physics fast-forward<br/>every plan, 30 min ahead]
    D --> E[Rank by score<br/>racks tripped, GPU-min lost, kWh]
    E -->|no safe plan| F[Repair round<br/>best 4 + their violations]
    F --> D
    E --> G[Human approves]
    G --> H[Plan applied to the twin<br/>room cools]
```

1. **Detect.** The twin runs a live thermal solver of the hall. An incident (chiller failure, CRAH fan loss, heatwave, power sag) is injected.
2. **Race.** 16 lanes = 4 Fireworks models × 4 operator strategies (safety-first, workload migrator, energy saver, aggressive throttler). Each returns a structured plan using `start_backup`, `set_fan`, `set_supply`, `economizer`, `coolant_flow`, `power_cap`, `migrate_jobs`, `shed`. Lanes stream to the UI over SSE as they finish — the first safe plan surfaces while slower lanes are still running.
3. **Verify.** Every plan is fast-forwarded 30 minutes in the solver (~0.2 s each). If no plan is safe, the 4 best go back to the models with their violations for one repair round.
4. **Approve.** The lowest-score plan wins. Nothing is applied until a human clicks **Approve & apply plan**.

**Score (lower is better):** `1000 × racks tripped + 100 × racks over allowable + GPU-minutes lost + 0.1 × kWh`.

## Results — measured, not asserted

**Live run on Fireworks, 150 frozen held-out failure scenarios** (SHA-256 `7745e497…5425712` in [`bench/FROZEN.txt`](bench/FROZEN.txt)), 30-minute horizon each. Full report: [`bench/REPORT.md`](bench/REPORT.md) · raw data: [`bench/results/2026-12-21T01-59-57-457Z-live.json`](bench/results/2026-12-21T01-59-57-457Z-live.json).

| Arm | Racks tripped (total) | GPU-minutes lost / incident (mean, 95% CI) | Safe rate | Time to first safe plan (mean) |
|---|---:|---:|---:|---:|
| B0 · do nothing | 815 | 10,042 [9,018 – 11,099] | 18.7% | — |
| B1 · paper playbook (fixed expert runbook) | 600 | 7,373 [6,610 – 8,178] | 29.3% | 0.15 s |
| B2 · one big model (Kimi K3.1 Pro), one plan | 587 | 7,890 [7,101 – 8,721] | 28.7% | 3.5 s |
| **B3 · AC/DC race** | **497** | **4,031 [3,102 – 5,009]** | **29.3%** | **2.2 s** |

- **−45% GPU-minutes lost vs the expert playbook** (paired difference −3,342, 95% CI −3,989 to −2,767).
- **−49% vs a single frontier model** (−3,860, 95% CI −4,584 to −3,205) — the race beats the best single model, not just doing nothing.
- **17% fewer tripped racks than the playbook** (497 vs 600); 39% fewer than doing nothing (497 vs 815).
- **vs doing nothing:** +10.7 pp safe rate, exact McNemar **p = 3.05 × 10⁻⁵** (16 / 0 discordant pairs).
- **Speed:** first physics-safe plan in **2.2 s** (mean, live run); the full 16-lane race completes in **19.7 s** (median).

### Baseline and next ablations

We state the baseline plainly so the result can be judged on its merits:

- **B1 is a conservative blanket-cap playbook:** restore backups, maximize cooling, power-cap the hottest racks. It is deterministic and fast, which is exactly what a real on-call runbook looks like.
- **`migrate_jobs` currently has no GPU-minute cost or transfer delay** in the metric, so plans that migrate work are scored as if migration is free.
- **Next benchmark arms (the planned ablation), on the same frozen 150:**
  - **Playbook variants** — targeted caps, migration-first and staged-shed runbooks, so B3 is measured against the strongest deterministic playbook, not one.
  - **Simulator selection on one model** — one model, 16 samples, same physics referee — to separate the value of model diversity from the value of physics selection.
  - **Priced migration** — a GPU-minute cost and delay for `migrate_jobs`, then re-score every arm.

These arms will reuse the existing harness, statistics and raw-JSON format in [`bench/`](bench).

## Stress tests

Results below are from `npm run stress`.

Measured offline (no LLM calls) on an Apple M4 (10 cores, 16 GB), Node 25.9 — `npm run stress`, full report in [bench/STRESS.md](bench/STRESS.md).

| Test | Result |
|---|---|
| Unit + physics tests | **74 / 74 passing** (12 files) |
| Solver, default 72-rack hall (15,840 voxels) | **3,035 steps/s** · 19.8 ms per simulated minute |
| Solver, 288-rack hall (26,400 voxels) | 1,441 steps/s · 41.6 ms per simulated minute |
| Solver, 576-rack hall (49,280 voxels) | 1,136 steps/s · 52.8 ms per simulated minute |
| Solver, 0.25 m cells (126,720 voxels) | 249 steps/s · 241 ms per simulated minute |
| Plan verification (30-min fast-forward) | 1.45 plans/s single thread · **4.95 plans/s on 10 worker threads** |
| Worst case: everything fails at once | first rack trip in 0.28 min, peak inlet 51.4 °C, solver stays finite |
| Worst case: all chillers fail | first trip in 0.43 min, 72/72 racks trip with no plan |
| Fuzz: 200 random layouts + plans | 155 rejected by validators, 44 simulated, 0 non-finite results, **1 crash** (below) |
| 20 concurrent mock races | 19/20 completed, all 19 winners safe; p50 179 s, p95 222 s |

**What the stress test broke (being fixed next):**
- The airflow solver throws if every CRAH fan is at 0 % while floor tiles still supply air (no return path) — `packages/sim/src/airflow.ts:77`. This caused the one fuzz crash.
- Plan verification runs on the server's single Node thread (`packages/agent/src/race.ts:132`), so 20 simultaneous races queue up (one got HTTP 408). Moving verification to the worker pool above is the fix.

## Under the hood

### The solver (`packages/sim`)

- **Voxel grid** at **0.5 m** resolution over the whole hall.
- **Airflow:** potential flow — Laplace's equation ∇²φ = 0 solved by **successive over-relaxation (SOR)** with CRAH supplies, perforated tiles, rack intakes/exhausts and return grilles as boundary conditions; velocity **u = −∇φ**.
- **Heat:** **semi-Lagrangian advection** + diffusion of temperature; racks are heat sources, CRAHs are sinks with capacity and supply setpoints.
- **Liquid cooling:** lumped coolant loop per CDU and a chiller plant, so GB300-class liquid racks behave differently from air-cooled H100 rows.
- **Limits:** **ASHRAE** recommended 18–27 °C, allowable 32 °C. Racks throttle, then **trip at 42 °C inlet or 50 °C coolant**.
- **Tested physics:** the test suite asserts energy conservation within 1% and mixing within 5% ([`packages/sim/src/solver.test.ts`](packages/sim/src/solver.test.ts)), plus tests for every action and every real-incident file (`npm test`). Known limitations: [`packages/sim/REVIEW.md`](packages/sim/REVIEW.md).
- **Model class:** screening-level fast fluid dynamics, the same class as Han, Tian, VanGilder, Zuo & Faulkner, *Energy and Buildings* 2020 ([10.1016/j.enbuild.2020.110599](https://doi.org/10.1016/j.enbuild.2020.110599)).

### The twin (`apps/web`)

- **React + three.js / React Three Fiber on WebGL2**: a procedurally built hall — 72 racks (2 rows liquid-cooled GB300 NVL72-class, 4 rows air-cooled H100), cold-aisle containment, perforated tiles, 8 perimeter CRAH units with spinning fans, CDUs and a chiller yard.
- **Airflow you can see:** **36,864 GPU particles** advected through the solver's velocity field (RK2), colored by local temperature — plus **RK4 streamlines**, a 1.2 m temperature slice and a 32 °C hot-air iso-surface.
- **Solver in a Web Worker**, so the 3D view stays smooth while physics runs.
- **Replay real incidents:** CME Chicago 2025, Google London 2022, Azure Sydney 2023, plus a SuperPOD heatwave drill and a legacy air hall — real dates, real archived weather (Open-Meteo ERA5), cited sources in [`scenarios/real`](scenarios/real).
- **Floor builder:** rows, racks, GPU type per row (H100 / B200 / GB300), spacing in cm, containment, air units, tiles, CDUs, chillers, city + date for live weather. Save/load JSON.
- **Proof screen:** benchmark charts and a ghost replay — the same incident side by side, without vs with AC/DC.

### The race (`packages/agent`, `apps/server`)

- **SSE race server** (Express): `/api/race` streams every lane, verification and repair round to the dashboard as it happens; `/api/weather` feeds live conditions.
- **Fireworks Nexus Pass:** the race runs on a Fireworks Nexus Pass via Nexus model aliases (verified with live structured-output calls) — 16 concurrent structured-plan requests per incident.
- **Failure-tolerant by design:** any surviving safe plan wins, so a lane that is rate-limited, truncated or rejected by the schema check never blocks the operator.

## Vision / Roadmap

AC/DC is the first piece of something bigger: **an autonomous safety layer for every AI data center on Earth.** Compute is becoming the world's most important infrastructure, and cooling is its weakest link. Here is where we're going next:

- **Live BMS / DCIM integrations.** Next, AC/DC will read real telemetry from Schneider Electric EcoStruxure, Vertiv and Nlyte, so the twin mirrors a real hall second by second instead of a modeled one.
- **Closed-loop autonomous mode, with guardrails.** We're building toward an opt-in mode where pre-approved, physics-verified plan classes can execute within operator-set limits — with the human always able to veto, and every action logged.
- **Fleet-wide twins.** Coming: one control plane across hundreds of halls and regions, so a heatwave forecast in one city triggers pre-emptive plans everywhere it will hit.
- **GPU scheduler integrations.** `migrate_jobs` and `power_cap` will talk directly to Slurm, Kubernetes and Run:ai, so thermal plans and workload placement become one decision.
- **Liquid-cooling CDU control.** Direct coolant-flow and supply-temperature control for the 100+ kW liquid-cooled racks that are taking over AI halls.
- **Digital-twin-as-a-service for colos.** Colocation providers will be able to spin up a verified twin for every tenant cage and offer cooling-failure protection as a product.
- **Insurance and SLA risk scoring.** Every hall will get a continuous, physics-backed risk score — what it would lose in GPU-minutes if its worst chiller failed right now — for operators, insurers and customers.

The goal: **no AI cluster ever goes dark because of heat again.**

## Built with Fireworks

### Why Fireworks

**AC/DC only works if inference is fast enough to beat the heat.** In our worst cases the first rack trips **0.28–0.53 minutes** after cooling fails ([`bench/STRESS.md`](bench/STRESS.md)). A plan that arrives in minutes is a post-mortem. On Fireworks, the first physics-safe plan arrives in **2.2 s** (mean, 150 held-out incidents).

| What we use | How |
|---|---|
| **16 parallel calls per incident** | 4 models × 4 personas fired concurrently ([`race.ts`](packages/agent/src/race.ts)); lanes stream to the operator as they land |
| **Structured output** | Every call uses `response_format: json_schema` with the `rescue_plan` schema ([`client.ts`](packages/agent/src/client.ts), [`schema.ts`](packages/agent/src/schema.ts)) — typed plans, not prose |
| **Nexus Pass + Nexus aliases** | `glm-latest`, `glm-fast-latest`, `kimi-k3p1-pro-ultrafast`, `minimax-m4`, verified with live structured-output calls ([`models.ts`](packages/agent/src/models.ts)) |
| **Model diversity** | Four open models from three families (GLM, Kimi, MiniMax), so one model's blind spot never decides the outcome |
| **Provider token accounting** | Per-lane provider usage in the raw benchmark JSON: **7,490,524 tokens** in the B3 live arm across 150 incidents ([`bench/REPORT.md`](bench/REPORT.md)) |

- At runtime, **every rescue plan comes from open models served by Fireworks** ([`packages/agent/src/models.ts`](packages/agent/src/models.ts)): `glm-latest` (GLM Latest), `kimi-k3p1-pro-ultrafast` (Kimi K3.1 Pro Ultra-fast, Preview), `glm-fast-latest` (GLM Fast Latest) and `minimax-m4` (MiniMax M4). **Ultra-fast inference is the product** — 16 parallel open-model lanes are what let a physics-safe plan surface in 2.2 s on average.
- The race runs on a **Fireworks Nexus Pass via Nexus model aliases**, and the project was built with Claude Code on Fireworks Nexus.
- Runtime calls use the Nexus Pass API key, which Fireworks staff confirmed is allowed during the buildathon. The key is loaded into memory by a helper and never written to disk or git.
- Per the buildathon rules on closed models: parts of the final integration and UI work were done with Anthropic Claude after the Nexus session cap was reached (allowed by organizers, disclosed here). The app's runtime AI is open models on Fireworks only.

> Built for the Fireworks Ultra-fast Buildathon (Dec 2026, Indie track) with Fireworks Nexus.

## Quick start

```bash
npm install
npm test                                  # solver, agent, bench, real-incident tests
npm run dev -w @acdc/web                  # dashboard at http://localhost:5173 (landing at #/, twin at #/app)
FIREWORKS_API_KEY=... npm start -w @acdc/server   # live race on :8787 (falls back to a clearly-labeled mock without it)
```

Benchmark: `npm run run:mock -w @acdc/bench` (free, deterministic) or `npm run run:live -w @acdc/bench` (calls Fireworks; `BENCH_LIMIT=30` runs an evenly spaced subset), then `npm run report -w @acdc/bench -- results/<file>.json`.

## Repo map

| Path | What |
|---|---|
| `packages/sim` | thermal + airflow solver, actions, fast-forward, score |
| `packages/agent` | Fireworks client, models, personas, prompts, race orchestration |
| `apps/server` | Express API: `/api/race` (SSE), `/api/weather` |
| `apps/web` | React + three.js twin, builder, proof screens |
| `bench` | frozen held-out scenarios, arms B0–B3, metrics, McNemar + bootstrap |
| `scenarios/real` | cited real-incident reconstructions |
| `docs/media` | README banner, screenshots, demo GIF |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | components, data flow, race lifecycle, solver numerics, safety model, failure handling |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | setup and contribution rules |

## Honest caveats

- **Where we don't win (yet):** the fully-safe rate ties the playbook at 29.3%. Many held-out scenarios (e.g. total chiller-plant loss at 140 kW/rack) have no fully safe answer at all — AC/DC's edge is in losing far less compute when every option hurts. B3 is also ~2 s slower than the playbook to its first safe plan, and the full race takes 19.7 s (median).
- **Lane failures:** 699 of 3,184 live lanes failed (22%): 221 schema rejections, 180 HTTP 429 rate limits, 147 truncated at the 1,024-token output cap, and the rest other errors. Failed lanes count as failures, not exclusions; the race tolerates them because any surviving safe plan wins. Token cost is marked incomplete in the report for the same reason.
- **Metric limits:** `migrate_jobs` has no GPU-minute cost or transfer delay in the current metric, and the paper-playbook baseline (B1) uses blanket power caps.
- **The solver is not CFD-certified.** It is a screening model, fast enough to check 16 plans in seconds, which full CFD is not. Known limitations: [`packages/sim/REVIEW.md`](packages/sim/REVIEW.md).
- Incident facility layouts are not public and are labeled as assumed; dates, failures and weather are sourced.
- Every present-tense number in this README comes from files in `bench/` or `packages/sim` tests. Roadmap items are future work. AC/DC never acts on its own — a human approves every plan.

## License

No license file has been added yet; all rights reserved until one is chosen.
