# AC/DC benchmark report

<!-- GENERATED FILE: run `npm run report -w @acdc/bench -- results/<file>.json`; do not edit by hand. -->

Run: `2026-12-21T01-59-57-457Z-live` · mode: **live** · scenarios: **150 held-out** · horizon: **30 minutes**

Source results: [`2026-12-21T01-59-57-457Z-live.json`](results/2026-12-21T01-59-57-457Z-live.json)

Frozen held-out SHA-256: `7745e497cce6c6cf72383b8939c5fd42b81797227d843da065ebb0bed5425712` ([FROZEN.txt](FROZEN.txt))

> **Live run:** costs use provider token counts and the published model prices recorded in packages/agent. Missing provider usage makes cost incomplete rather than substituting an estimate.

## Arms

- **B0** — Do nothing.
- **B1** — Deterministic playbook: restore backups, maximize cooling and power-cap the hottest racks.
- **B2** — One Kimi K3.1 Pro Ultra-fast (Preview) plan, no simulation-based selection or repair.
- **B3** — AC/DC: 16-lane race, independent simulation checks and one repair round when no plan is safe.

B2 model: `kimi-k3p1-pro-ultrafast`; persona: Safety-first facilities engineer. B2 receives one request and no simulation-driven retry. Its final physics score is computed only for evaluation.

Race models: `glm-latest`, `kimi-k3p1-pro-ultrafast`, `glm-fast-latest`, `minimax-m4`. Max output: 1024 tokens/call; scenario concurrency: 6; transient-request retries: up to 5.

## Held-out results

| Arm | Safe rate | Racks tripped (total) | GPU-min lost (mean [95% CI]) | Time to first safe, mean ms | $ / incident | Plan errors |
|---|---:|---:|---:|---:|---:|---:|
| B0 | 18.7% (28/150) | 815 | 10041.90 [9017.84, 11099.47] | — | 0.000000 | 0 |
| B1 | 29.3% (44/150) | 600 | 7373.11 [6609.50, 8178.19] | 154 | 0.000000 | 0 |
| B2 | 28.7% (43/150) | 587 | 7890.45 [7100.73, 8720.58] | 3525 | — | 9 |
| B3 | 29.3% (44/150) | 497 | 4030.76 [3102.23, 5008.97] | 2180 | — | 8 |

GPU-minutes CIs use 10000 deterministic paired-resampling iterations where applicable. Time is averaged only over runs that found a safe plan; B0 never proposes one. Costs are provider token counts × published model prices.

## Provider token usage

| Arm | Input tokens | Cached input | Output tokens | Total |
|---|---:|---:|---:|---:|
| B2 | 342,945 | 2,505 | 64,573 | 407,518 |
| B3 | 6,329,718 | 1,299,022 | 1,160,806 | 7,490,524 |

Token totals include failed lanes when the provider returned usage. Requests rejected before a completion envelope have no usage to record.

## Paired B3 comparisons

| Baseline | Safe-rate Δ (pp) | McNemar b / c | Exact p | GPU-min mean Δ (B3 − baseline) [95% CI] |
|---|---:|---:|---:|---:|
| B0 | +10.67 | 16 / 0 | 0.000031 | -6011.14 [-7165.07, -4903.54] |
| B1 | 0.00 | 0 / 0 | 1.000000 | -3342.35 [-3989.09, -2766.88] |
| B2 | +0.67 | 1 / 0 | 1.000000 | -3859.69 [-4584.49, -3204.97] |

McNemar b = B3 safe / baseline unsafe; c = B3 unsafe / baseline safe. Negative GPU-minute differences favor B3.

## Where B3 loses

- **B1:** B3 mean time to first safe plan is 2027 ms slower among runs with a safe plan.

## Safe rate by failure type

| Failure | B0 | B1 | B2 | B3 |
|---|---:|---:|---:|---:|
| all_chillers (33) | 0.0% | 0.0% | 0.0% | 0.0% |
| cdu_pump (33) | 0.0% | 45.5% | 42.4% | 45.5% |
| crah_fan_bank (40) | 32.5% | 35.0% | 35.0% | 35.0% |
| heatwave_partial_chiller (11) | 36.4% | 36.4% | 36.4% | 36.4% |
| one_chiller (33) | 33.3% | 33.3% | 33.3% | 33.3% |

## Interpretation and limits

Safe means no rack exceeded the allowable inlet threshold during the 30-minute horizon. Failed or invalid AI plans are reported as errors and use the do-nothing physical outcome, never an invented rescue. The solver is a reduced-order decision-support model, not CFD-grade facility qualification; see `packages/sim/REVIEW.md`.
