# AC/DC stress test

Run: 2026-12-21T04:10:46.734Z · Apple M4 (10 logical cores) · 16 GB RAM · darwin arm64 · Node v25.9.0

Offline only: the solver is called directly, races use the built-in mock planner. Zero LLM/API calls.

```
npm run stress -- --quick --no-race
```

Raw numbers: `bench/results/stress-2026-12-21T04-10-46-734Z.json`

## Solver throughput (dt = 1 s)

| Hall | Racks | Room (m) | Cell (m) | Voxels | Air voxels | Steps/s | ms per sim-minute | × real time |
|---|---:|---|---:|---:|---:|---:|---:|---:|
| default hall (UI) | 72 | 22×5×18 | 0.5 | 15840 | 14512 | 2489.7 | 24.1 | 2490× |
| default hall @0.25 m cells | 72 | 22×5×18 | 0.25 | 126720 | 117044 | 250.7 | 239.3 | 251× |
| 288-rack hall | 288 | 22×5×30 | 0.5 | 26400 | 22188 | 1008.8 | 59.5 | 1009× |
| 576-rack hall | 576 | 22×5×56 | 0.5 | 49280 | 41512 | 767.5 | 78.2 | 767× |

## Worst cases (default hall, 30 simulated minutes, no rescue plan)

| Failure | First rack over 32 °C (min) | First trip (min) | Racks tripped | Peak inlet (°C) | Peak air (°C) | Finite | Energy residual |
|---|---:|---:|---:|---:|---:|---|---:|
| baseline (no failure) | none | none | 0/72 | 28.9 | 40.1 | yes | 0 % |
| all chillers failed | 0.22 | 0.43 | 72/72 | 48.6 | 51.1 | yes | 0 % |
| chiller fail + 40 °C heatwave | 0.22 | 0.43 | 72/72 | 48.6 | 51.1 | yes | 0 % |
| every CRAH dead (fans 0 %) | none | none | 0/72 | NaN | NaN | **solver threw:** airflow: supply flow requires at least one return grille or air-unit return | — |
| every CRAH dead + floor tiles 0 flow | 0.28 | 0.53 | 72/72 | 48 | 53.8 | yes | 0 % |
| 2× rack power | 0.17 | 0.4 | 2/72 | 44.4 | 59.9 | yes | 0 % |
| everything at once (no chillers, no CRAH, 40 °C, 2× power) | 0.17 | 0.28 | 72/72 | 51.4 | 59.3 | yes | 0 % |

Energy residual = |Δ stored heat (air + coolant) − (heat added − heat removed)| / heat added over the run.

## Plan verification (the race's own `fastForward`, 30-minute horizon)

Layout: default hall, 1 chiller failed (72 racks, 15840 voxels). 8 random candidate plans.

- Single thread: **1.67 plans/s** (599.2 ms per 30-minute check)
- 10 worker_threads: **5.72 plans/s** (3.43× vs single, wall time includes worker startup)

## Fuzz (50 random layouts + plans, incl. NaN/Infinity/out-of-range/unknown IDs/truncated JSON)

| Layout rejected (schema) | Layout rejected (createRoom) | Plan rejected (validator) | Simulated | Crashes | Non-finite outcomes |
|---:|---:|---:|---:|---:|---:|
| 24 | 10 | 12 | 4 | **0** | **0** |

Simulated plans run a 10-minute fastForward. Layouts go through the server's `LayoutSchema`, plans through `parsePlan` + `validatePlanForState` — the same path as a live race.
