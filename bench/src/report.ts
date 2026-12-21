import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BENCH_ROOT } from './generate';
import { ARM_IDS, type ArmId, type BenchmarkResult, type FailureType } from './types';

export function renderReport(result: BenchmarkResult, resultFileName: string): string {
  const lines = [
    '# AC/DC benchmark report',
    '',
    '<!-- GENERATED FILE: run `npm run report -w @acdc/bench -- results/<file>.json`; do not edit by hand. -->',
    '',
    `Run: \`${result.runId}\` · mode: **${result.mode}** · scenarios: **${result.config.scenarioCount} held-out** · horizon: **${result.config.horizonMinutes} minutes**`,
    '',
    `Source results: [\`${resultFileName}\`](results/${resultFileName})`,
    '',
    `Frozen held-out SHA-256: \`${result.config.heldOutSha256}\` ([FROZEN.txt](FROZEN.txt))`,
    '',
    result.mode === 'mock'
      ? '> **Mock run:** this proves the deterministic pipeline. Model outputs, token counts, timings and costs are synthetic; they are not live Fireworks performance or spend.'
      : '> **Live run:** costs use provider token counts and the published model prices recorded in packages/agent. Missing provider usage makes cost incomplete rather than substituting an estimate.',
    '',
    '## Arms',
    '',
    ...ARM_IDS.map((arm) => `- **${arm}** — ${result.arms[arm]}`),
    '',
    `B2 model: \`${result.config.b2Model}\`; persona: ${result.config.b2Persona}. B2 receives one request and no simulation-driven retry. Its final physics score is computed only for evaluation.`,
    '',
    `Race models: ${result.config.raceModels.map((id) => `\`${id}\``).join(', ')}. Max output: ${result.config.maxOutputTokensPerCall} tokens/call; scenario concurrency: ${result.config.concurrency}; transient-request retries: up to 5.`,
    '',
    '## Held-out results',
    '',
    '| Arm | Safe rate | Racks tripped (total) | GPU-min lost (mean [95% CI]) | Time to first safe, mean ms | $ / incident | Plan errors |',
    '|---|---:|---:|---:|---:|---:|---:|',
    ...ARM_IDS.map((arm) => {
      const metric = result.metrics[arm];
      return `| ${arm} | ${format(metric.safeRatePct, 1)}% (${metric.safeCount}/${metric.scenarios}) | ${metric.racksTrippedTotal} | ${format(metric.gpuMinutesLostMean, 2)} [${format(metric.gpuMinutesLostMeanCi95.low, 2)}, ${format(metric.gpuMinutesLostMeanCi95.high, 2)}] | ${nullable(metric.timeToFirstSafe.meanMs, 0)} | ${nullable(metric.cost.meanUsdPerIncident, 6)} | ${metric.planErrors} |`;
    }),
    '',
    `GPU-minutes CIs use ${result.config.bootstrapIterations} deterministic paired-resampling iterations where applicable. Time is averaged only over runs that found a safe plan; B0 never proposes one. Costs are ${result.mode === 'mock' ? 'mock-derived and non-billing' : 'provider token counts × published model prices'}.`,
    '',
    ...(result.mode === 'live' ? [
      '## Provider token usage',
      '',
      '| Arm | Input tokens | Cached input | Output tokens | Total |',
      '|---|---:|---:|---:|---:|',
      ...tokenRows(result),
      '',
      'Token totals include failed lanes when the provider returned usage. Requests rejected before a completion envelope have no usage to record.',
      '',
    ] : []),
    '## Paired B3 comparisons',
    '',
    '| Baseline | Safe-rate Δ (pp) | McNemar b / c | Exact p | GPU-min mean Δ (B3 − baseline) [95% CI] |',
    '|---|---:|---:|---:|---:|',
    ...result.comparisons.map((comparison) =>
      `| ${comparison.baseline} | ${signed(comparison.safeRateDeltaPctPoints)} | ${comparison.mcnemar.b3SafeBaselineUnsafe} / ${comparison.mcnemar.b3UnsafeBaselineSafe} | ${format(comparison.mcnemar.pValue, 6)} | ${signed(comparison.gpuMinutesMeanDifference)} [${format(comparison.gpuMinutesMeanDifferenceCi95.low, 2)}, ${format(comparison.gpuMinutesMeanDifferenceCi95.high, 2)}] |`),
    '',
    'McNemar b = B3 safe / baseline unsafe; c = B3 unsafe / baseline safe. Negative GPU-minute differences favor B3.',
    '',
    '## Where B3 loses',
    '',
    ...lossLines(result),
    '',
    '## Safe rate by failure type',
    '',
    '| Failure | B0 | B1 | B2 | B3 |',
    '|---|---:|---:|---:|---:|',
    ...failureRows(result),
    '',
    '## Interpretation and limits',
    '',
    'Safe means no rack exceeded the allowable inlet threshold during the 30-minute horizon. Failed or invalid AI plans are reported as errors and use the do-nothing physical outcome, never an invented rescue. The solver is a reduced-order decision-support model, not CFD-grade facility qualification; see `packages/sim/REVIEW.md`.',
    '',
  ];
  return lines.join('\n');
}

export function writeReport(resultPath: string): void {
  const resolved = path.resolve(resultPath);
  const result = JSON.parse(readFileSync(resolved, 'utf8')) as BenchmarkResult;
  const report = renderReport(result, path.basename(resolved));
  writeFileSync(path.join(BENCH_ROOT, 'REPORT.md'), report);
}

function tokenRows(result: BenchmarkResult): string[] {
  return (['B2', 'B3'] as const).map((arm) => {
    const usage = result.scenarios.map((scenario) => scenario.arms[arm].usage);
    const input = usage.reduce((sum, item) => sum + (item?.inputTokens ?? 0), 0);
    const cached = usage.reduce((sum, item) => sum + (item?.cachedInputTokens ?? 0), 0);
    const output = usage.reduce((sum, item) => sum + (item?.outputTokens ?? 0), 0);
    return `| ${arm} | ${input.toLocaleString('en-US')} | ${cached.toLocaleString('en-US')} | ${output.toLocaleString('en-US')} | ${(input + output).toLocaleString('en-US')} |`;
  });
}

function lossLines(result: BenchmarkResult): string[] {
  const losses: string[] = [];
  for (const comparison of result.comparisons) {
    if (comparison.safeRateDeltaPctPoints < 0) losses.push(`- **${comparison.baseline}:** B3 safe rate is ${format(Math.abs(comparison.safeRateDeltaPctPoints), 1)} percentage points lower.`);
    if (comparison.gpuMinutesMeanDifference > 0) losses.push(`- **${comparison.baseline}:** B3 loses ${format(comparison.gpuMinutesMeanDifference, 2)} more GPU-minutes per scenario on average.`);
    const b3Time = result.metrics.B3.timeToFirstSafe.meanMs;
    const baselineTime = result.metrics[comparison.baseline].timeToFirstSafe.meanMs;
    if (b3Time !== null && baselineTime !== null && b3Time > baselineTime) {
      losses.push(`- **${comparison.baseline}:** B3 mean time to first safe plan is ${format(b3Time - baselineTime, 0)} ms slower among runs with a safe plan.`);
    }
    const b3Cost = result.metrics.B3.cost.meanUsdPerIncident;
    const baselineCost = result.metrics[comparison.baseline].cost.meanUsdPerIncident;
    if (b3Cost !== null && baselineCost !== null && b3Cost > baselineCost) {
      losses.push(`- **${comparison.baseline}:** B3 costs $${format(b3Cost - baselineCost, 6)} more per incident (${result.mode === 'mock' ? 'mock-derived' : 'provider-usage-derived'}).`);
    }
  }
  return losses.length ? losses : ['- None on safe rate, mean GPU-minutes lost, comparable mean time-to-safe, or mean cost against B0–B2 in this run.'];
}

function failureRows(result: BenchmarkResult): string[] {
  const failures = [...new Set(result.scenarios.map((scenario) => scenario.failure))].sort();
  return failures.map((failure) => {
    const scenarios = result.scenarios.filter((scenario) => scenario.failure === failure);
    const cells = ARM_IDS.map((arm) => `${format(100 * scenarios.filter((scenario) => scenario.arms[arm].outcome.safe).length / scenarios.length, 1)}%`);
    return `| ${failure} (${scenarios.length}) | ${cells.join(' | ')} |`;
  });
}

function nullable(value: number | null, digits: number): string {
  return value === null ? '—' : format(value, digits);
}

function format(value: number, digits: number): string {
  return value.toFixed(digits);
}

function signed(value: number): string {
  return `${value > 0 ? '+' : ''}${format(value, 2)}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argument = process.argv[2];
  if (!argument) throw new Error('Usage: tsx src/report.ts results/<timestamp>.json');
  writeReport(argument);
}
