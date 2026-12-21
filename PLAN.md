# AC/DC — "AC for your DC"

> When a data center's cooling fails, operators have minutes. AC/DC races 16 open
> models on Fireworks to write rescue plans, a 3D thermal solver tests every plan,
> and the operator approves the one that keeps every rack safe.

This file is the build spec. Each step below is self-contained: open Claude Code
(through Nexus) in this folder and say "Read PLAN.md and do Step N". Do steps in
order. Do not start a step until the previous step's "Done when" checks pass.

Fireworks Ultra-fast Buildathon, Indie track. Deadline Sun Dec 20 2026, 8:59 PM PT.

---

## 0. Non-negotiables

- **Built during the event with Nexus.** All code is written through Claude Code routed via Nexus.
- **Honest numbers only.** Every number in the README, UI or video comes from `bench/` output files. No hand-typed results. Losses and failures are reported too.
- **Decision support, not autopilot.** The AI proposes, the physics checks, a human clicks Approve.
- **Secrets.** `FIREWORKS_API_KEY` lives only in `.env` (git-ignored), read by the server. Never in the browser bundle, never committed. The human pastes the key; the agent never asks for it in chat.
- **One language.** TypeScript everywhere, so the same solver runs in the browser, the server and the benchmark.
- **Git.** Do not `git commit` or `git push`. The human decides when to commit.
- **The room is the product.** The user must be able to build a data-center floor (racks, spacing in cm, machine types, air units, vents, containment, weather) **or** load a preset floor, then watch the air and heat move through it. Every physics input in §2 is driven by what is placed in the builder.

---

## 1. Architecture

```
acdc/
  packages/sim/      thermal solver (pure TS, no DOM) + tests        ← the "PhD" part
  packages/agent/    Fireworks client, action schema, prompts, race   ← the Fireworks part
  apps/server/       Node + Express: /api/race (SSE), /api/weather    ← holds the API key
  apps/web/          Vite + React + three + @react-three/fiber + drei ← the wow part
  bench/             scenario generator, runner, results/*.json, report
  scenarios/real/    CME 2025, Google London 2022, Azure Sydney 2023 (with source links)
```

npm workspaces. Vitest for tests. Node 20+.

### Data flow during an incident

1. Sim is running live in a Web Worker (browser) at real-time × N speed.
2. Incident fires (e.g. "Chiller 2 tripped"). Sim snapshot → compact JSON state.
3. Browser calls `POST /api/race` with the state. Server fans out **16 parallel** Fireworks calls (4 models × 4 personas), streams each lane back over SSE as it finishes (lane id, model, latency, plan JSON).
4. Each plan is fast-forwarded 30 sim-minutes in headless mode (server side, same `packages/sim`), scored, streamed back.
5. If no plan is fully safe → **repair round**: the top 4 plans + their violation reports go back to the models for 8 more plans. Max 2 rounds.
6. UI shows the ranked lanes. Operator clicks **Approve** → plan applies to the live sim → fog turns from red back to blue.

---

## 2. The thermal solver (`packages/sim`)

Goal: real physics, simple enough to be correct, fast enough to run 16 plans × 30 min in under a second each.

### 2.1 Room model
- Room = 3D voxel grid. Default cell 0.5 m (benchmark); 0.25 m for the live view if fast enough.
- Objects: racks (position, size 0.6×1.2×2.2 m, facing, kW), CRAH/CRAC air units (position, airflow m³/s, supply temp setpoint, capacity kW), vents/perforated tiles, return grilles, optional hot-aisle containment (blocked cells).
- Rack spacing in cm and aisle width are editable inputs.

### 2.2 Air physics per step (dt ≈ 1 s)
1. **Airflow field (computed once per layout / fan change):** potential flow. Solve Laplace ∇²φ = 0 with sources at supply vents and sinks at returns and rack intakes (Jacobi or SOR, ~200 iterations), velocity **u = −∇φ** scaled so volume flow matches each fan's m³/s. Racks pull air through front→back at their own fan flow.
2. **Advection** of temperature T: semi-Lagrangian (trace back along u, trilinear sample). Unconditionally stable.
3. **Diffusion:** explicit, effective turbulent diffusivity (constant, documented).
4. **Sources:** each rack adds `Q_air = P_rack × (1 − liquid_fraction)` into its exhaust cells: ΔT = Q·dt / (ρ·cp·V_cell).
5. **Sinks:** each air unit removes heat at its return, limited by `min(capacity_available, ṁ·cp·(T_return − T_supply))`.
6. Constants: ρ = 1.2 kg/m³, cp = 1005 J/kg·K. Put every constant in `constants.ts` with a source comment.

### 2.3 Liquid loop (direct-to-chip, for GB200/GB300-class racks)
- Lumped model per CDU loop: `C_loop · dT_coolant/dt = Q_liquid − Q_chiller_available`.
- Chiller capacity depends on outdoor temperature (COP falls as it gets hotter) and on how many chillers are running.
- Economizer / free cooling available only when outdoor temp is below a threshold.
- Coolant above the supported max (NVIDIA cites up to 45 °C inlet for newest systems) → GPUs throttle; further → shutdown.

### 2.4 Rack health
- Inlet temp = mean T over the rack's front-face cells.
- Thresholds (configurable, documented): ASHRAE recommended 18–27 °C, allowable A1 up to 32 °C; above that the rack **throttles** (power cut, compute lost); above a shutdown threshold it **trips** (compute lost entirely).
- Per-rack state: ok / warning / throttling / tripped. Compute lost is tracked in GPU-minutes.

### 2.5 Hardware presets (cite in code)
| Preset | Per GPU | Rack | Cooling |
|---|---|---|---|
| H100 (DGX H100-class) | ~700 W | ~40 kW | air |
| B200-class | ~1,000 W | ~60–120 kW | air/liquid |
| GB300 NVL72-class | ~1,400 W | ~130–140 kW | mostly liquid (residual to air) |

### 2.6 Outdoor weather
- Open-Meteo historical archive API (free, no key, server side via `/api/weather?lat&lon&date`). Hourly temperature drives chiller capacity and economizer availability.

### 2.7 Solver tests (must pass, these are our credibility)
- **Energy balance:** over a closed run, heat added − heat removed = change in stored heat, within 1%.
- **Mixing check:** a single rack in steady state has exhaust − inlet ≈ P / (ṁ·cp) within 5%.
- **Diffusion check:** a hot spot spreads symmetrically and total heat is conserved.
- **Failure check:** turning off all cooling → every rack eventually trips; the time scales with room heat capacity.
- **Determinism:** same seed + same plan → identical result.

### 2.8 API
```ts
createRoom(layout): Room
step(room, dt): void
applyAction(room, action): void
snapshot(room): StateSummary        // compact JSON for the LLM
fastForward(room, plan, minutes): Outcome   // headless, clones room
score(outcome): Score
```

---

## 3. The Fireworks part (`packages/agent`)

### 3.1 Action schema (JSON, validated with zod)
```
migrate_jobs   { from_racks[], to: "hall_A" | rack_id, kw }
power_cap      { racks[], percent }          // throttle on purpose, cheaper than a trip
set_fan        { unit, percent }
set_supply     { unit, celsius }
economizer     { on: boolean }
start_backup   { chiller_id }
shed           { racks[] }                   // power off non-critical racks
coolant_flow   { cdu, percent }
```
A plan = ordered list of actions + a one-sentence rationale. Invalid JSON or schema → lane marked failed, shown in the UI (honest).

### 3.2 The race
- 16 lanes = 4 models × 4 personas:
  - Models: the Fireworks ultra-fast open models confirmed working this week (DeepSeek flash ultrafast, Kimi pro ultrafast, GLM fast, MiniMax). **Verify exact model ids against the Fireworks API at the start of Step 3** — the ids used through Nexus may differ from the public API ids.
  - Personas: safety-first facilities engineer · workload migrator · energy saver · aggressive throttler.
- All 16 calls in parallel, OpenAI-compatible endpoint, JSON mode / structured output, low max tokens.
- Each plan → `fastForward(30 min)` → score.
- **Score** (lower is better): `1000 × racks_tripped + 100 × racks_over_allowable + GPU-minutes_lost + 0.1 × energy_kWh`. "Safe" = zero racks over allowable for the full horizon.
- **Repair round:** if no lane is safe, send the top 4 plans + their violation lists ("rack C4 at 34 °C at minute 12") back for 8 more plans.
- Log per lane: model, persona, latency ms, tokens in/out, $ cost, score.

### 3.3 Server (`apps/server`)
- `POST /api/race` → SSE stream: `lane_started`, `lane_plan`, `lane_scored`, `round_done`, `winner`.
- `GET /api/weather` → Open-Meteo proxy with caching.
- Reads `FIREWORKS_API_KEY` from `.env`. Never logs it.

---

## 4. The wow part (`apps/web`)

### Screen 1 — Room builder (core feature, not a settings page)
- Room size (m), rows of racks (count, spacing in cm, aisle width), hot/cold aisle containment on/off, raised floor on/off.
- Place on a floor grid: racks, CRAH/CRAC air units, perforated floor tiles / supply vents, return grilles, CDUs, chillers (outside).
- Per rack / row: machine preset (H100 air, B200, GB300 liquid), utilization %, job priority (critical / training / batch).
- Per air unit: model preset (airflow m³/s, capacity kW, fan curve), supply setpoint.
- Site: city + date → real outdoor weather; number of chillers + redundancy (N, N+1, 2N); economizer yes/no.
- **Preset floors:**
  - Reference AI hall modeled on publicly documented reference designs (e.g. NVIDIA DGX SuperPOD reference architecture rack/row layouts) — cite the doc used.
  - The three real incidents (§6) — failure, date, weather and effects from sources; hall layout **assumed** and labeled as such.
  - A classic legacy air-cooled enterprise room (H100, raised floor, cold aisles) for contrast.
- Save/load layouts as JSON.

### Screen 2 — Live twin (the money shot)
- 3D room (three + r3f): racks as boxes with emissive color by inlet temp; status labels.
- **Heat fog:** ~20–50k GPU particles advected through the velocity field, colored by local temperature (blue → orange → red), alpha by heat. Cold supply air visibly flows from vents; hot plumes rise from exhausts.
- Toggles: top-down heatmap slice, airflow arrows, time speed ×1/×10/×60.
- Timeline + incident banner ("Chiller 2 tripped · overheat in 6 min").
- **Race panel:** 16 lanes filling in live (model logo, latency, score bar). Winner highlighted with its actions in plain words.
- **Approve** button → plan applies → fog recovers.
- **Ghost replay:** split view "without AC/DC" vs "with AC/DC" running side by side from the same moment.

### Screen 3 — Proof
- Charts from `bench/results/*.json`: safe-rate, GPU-minutes lost, time-to-plan, $ per incident, per baseline. Held-out split clearly labeled.

Visual rules: dark control-room theme, one accent color, no clutter, big numbers.

---

## 5. The benchmark (`bench/`) — the GMAPS / Joint Tuner move

### 5.1 Scenarios
- Generator with seeds: 3 room templates × GPU mixes × failure types (one chiller, all chillers, CRAH fan bank, CDU pump, heatwave + partial chiller) × real weather days.
- **Split:** 50 dev scenarios (we may tune prompts on these) / 150 held-out test (frozen: write the file hash into the README before the first test run; never tune on them).
- Plus the 3 real incident reconstructions (`scenarios/real/`), each with source links and a note on what is reconstructed vs. assumed.

### 5.2 Arms
| Arm | What |
|---|---|
| B0 | Do nothing |
| B1 | Fixed playbook: power-cap the hottest racks, max all fans (deterministic rules) |
| B2 | One big model, one plan, no simulation check |
| B3 | **AC/DC**: 16-lane Fireworks race + simulation check + repair round |

Optional B2 variant with a frontier closed model if a key is available — only if it is a fair, same-prompt comparison.

### 5.3 Metrics (per arm, on the held-out 150)
- Safe-rate (% of scenarios with zero racks over allowable)
- Racks tripped, GPU-minutes lost
- Time to first safe plan (wall clock)
- $ per incident (real token counts × published prices)
- Paired comparisons with McNemar's test on safe-rate, bootstrap CI on GPU-minutes. Report every result, including where we lose.

Output: `bench/results/<timestamp>.json` + `bench/REPORT.md` generated by script, never edited by hand.

---

## 6. Real incident reconstructions (`scenarios/real/`)

Each file: layout assumptions, failure timeline, weather, and a `sources` list. State clearly that facility layouts are not public and are **assumed**; the failure type, date, outside weather and reported effects are from the sources.

| Id | Event | Sources |
|---|---|---|
| `cme-chicago-2025` | CyrusOne CHI1, Aurora IL, Nov 27 2025: chiller plant failure, hall over 100 °F, CME trading halted 10+ h | Fortune, Tom's Hardware, Bloomberg (Dec 6 human-error claim noted as reported) |
| `google-london-2022` | europe-west2-a, Jul 19 2022: multiple redundant cooling systems failed during record 40.3 °C heat | Google incident report, DCD |
| `azure-sydney-2023` | Australia East, Aug 2023: power dip tripped chillers | Microsoft post-incident review (read and cite the exact numbers from it) |

---

## 7. Build steps

Order is priority order. **P0 = must ship. P1 = makes it win. P2 = only if everything else is done.**

| Step | Pri | What | Done when |
|---|---|---|---|
| 1 | P0 | Scaffold workspaces, TS config, vitest, `.gitignore` (`.env`, `node_modules`, `dist`), `.env.example` | `npm i && npm test` runs green on an empty test |
| 2 | P0 | `packages/sim`: grid, potential-flow airflow, advection, diffusion, racks, air units, liquid loop, rack health, `fastForward`, `score` + all §2.7 tests | all solver tests pass; 30-min fast-forward of a 48-rack room < 1 s |
| 3 | P0 | `packages/agent` + `apps/server`: verify model ids, schema, personas, parallel race, SSE, repair round, cost logging | a curl to `/api/race` with a CME snapshot streams 16 lanes and a winner |
| 4 | P0 | `apps/web` live twin: 3D racks colored by temp, heat fog particles, incident trigger, race panel, Approve, plus a **basic builder** (room size, rack rows with spacing in cm, machine preset, air unit placement) and one preset floor | build or load a floor → "Trip chiller" → room reddens → 16 lanes → Approve → recovers |
| 5 | P0 | `bench/`: generator, frozen split, arms B0–B3, results JSON, report script | REPORT.md generated from a real run on the 150 held-out scenarios |
| 6 | P1 | Real incidents: 3 scenario files with sources + preset buttons | each preset loads and plays |
| 7 | P1 | Builder screen (spacing in cm, air units, GPU presets, city/date weather) | changing spacing changes the airflow and temps |
| 8 | P1 | Proof screen with charts from bench results; ghost split-screen replay | charts read the JSON, nothing hardcoded |
| 9 | P0 | README (hype but true: results table from REPORT.md, architecture diagram, how Fireworks + Nexus are used, setup) | a stranger can run it from the README |
| 10 | P2 | Fine-tune a small open model on Fireworks using winning plans from the dev split; add it as lane 17 | only if 1–9 are done |

---

## 8. Submission checklist

- [ ] Public GitHub repo (flip `Akmalchan/acdc` to public at the end, with the human's OK)
- [ ] Description ≤ 180 characters (draft below)
- [ ] Demo video ~4 min (max 5), **the human's own voice** (AI voice = disqualified), includes the line: "My favorite feature about Fireworks Nexus is…"
- [ ] Nexus Account ID
- [ ] Screenshot: Nexus Analytics → Usage (build-week dates, total tokens, model names)
- [ ] Screenshot: Nexus Savings (last 7 days)
- [ ] Usage note, LinkedIn / X / Discord profiles
- [ ] Category choice: open-weight only vs open + closed (decide with the human)
- [ ] Submit at ultra-fast-buildathon.fireworks.ai/dashboard/submit before 8:59 PM PT

**Description draft (check length):**
> AC/DC: AC for your DC. When cooling fails, 16 open models on Fireworks race rescue plans, a 3D thermal solver tests each, and the operator approves the one that keeps racks alive.

### Video outline (~4 min)
1. 0:00 Hook — CME, Nov 27 2025: a chiller fails, the world's biggest futures exchange goes dark for 10 hours.
2. 0:30 Problem — AI racks now run ~140 kW; when cooling dies you have minutes, not hours.
3. 1:00 Live demo — build/load the room, trip the chiller, red fog spreads, 16 lanes race, Approve, fog recovers. Ghost split-screen.
4. 2:30 How it works — Fireworks races plans, physics checks, human approves. Why speed matters.
5. 3:00 Proof — held-out benchmark table, including where we lose.
6. 3:30 Fireworks — "My favorite feature about Fireworks Nexus is…" + what's next.
