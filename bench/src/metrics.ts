import { ARM_IDS, type ArmId, type ArmMetrics, type ArmScenarioResult, type Comparison, type ScenarioRunResult } from './types';
import { bootstrapMeanCi, BOOTSTRAP_SEED, mcnemarExact, mean, quantile } from './stats';

export function calculateMetrics(results: readonly ScenarioRunResult[]): Record<ArmId, ArmMetrics> {
  return Object.fromEntries(ARM_IDS.map((arm) => [arm, summarizeArm(results.map((result) => result.arms[arm]), arm)])) as Record<ArmId, ArmMetrics>;
}

export function calculateComparisons(results: readonly ScenarioRunResult[]): Comparison[] {
  return (['B0', 'B1', 'B2'] as const).map((baseline) => {
    const b3SafeBaselineUnsafe = results.filter((result) => result.arms.B3.outcome.safe && !result.arms[baseline].outcome.safe).length;
    const b3UnsafeBaselineSafe = results.filter((result) => !result.arms.B3.outcome.safe && result.arms[baseline].outcome.safe).length;
    const differences = results.map((result) => result.arms.B3.outcome.gpuMinutesLost - result.arms[baseline].outcome.gpuMinutesLost);
    return {
      arm: 'B3', baseline,
      safeRateDeltaPctPoints: round(100 * (b3SafeBaselineUnsafe - b3UnsafeBaselineSafe) / results.length, 6),
      mcnemar: {
        b3SafeBaselineUnsafe, b3UnsafeBaselineSafe,
        pValue: mcnemarExact(b3SafeBaselineUnsafe, b3UnsafeBaselineSafe),
        method: 'two-sided exact binomial McNemar test',
      },
      gpuMinutesMeanDifference: round(mean(differences), 6),
      gpuMinutesMeanDifferenceCi95: roundInterval(bootstrapMeanCi(differences, `${BOOTSTRAP_SEED}:B3-${baseline}`)),
    };
  });
}

function summarizeArm(results: readonly ArmScenarioResult[], arm: ArmId): ArmMetrics {
  const gpu = results.map((result) => result.outcome.gpuMinutesLost);
  const safeTimes = results.flatMap((result) => result.timeToFirstSafeMs === null ? [] : [result.timeToFirstSafeMs]);
  const costs = results.map((result) => result.costUsd);
  const costComplete = results.every((result) => result.costComplete && result.costUsd !== null);
  return {
    scenarios: results.length,
    safeCount: results.filter((result) => result.outcome.safe).length,
    safeRatePct: round(100 * results.filter((result) => result.outcome.safe).length / results.length, 6),
    racksTrippedTotal: results.reduce((sum, result) => sum + result.outcome.racksTripped, 0),
    racksTrippedMean: round(mean(results.map((result) => result.outcome.racksTripped)), 6),
    gpuMinutesLostTotal: round(gpu.reduce((sum, value) => sum + value, 0), 6),
    gpuMinutesLostMean: round(mean(gpu), 6),
    gpuMinutesLostMeanCi95: roundInterval(bootstrapMeanCi(gpu, `${BOOTSTRAP_SEED}:${arm}`)),
    energyKwhMean: round(mean(results.map((result) => result.outcome.energyKwh)), 6),
    scoreMean: round(mean(results.map((result) => result.outcome.score)), 6),
    timeToFirstSafe: {
      safePlanCount: safeTimes.length,
      meanMs: safeTimes.length ? round(mean(safeTimes), 3) : null,
      medianMs: safeTimes.length ? round(quantile(safeTimes, 0.5), 3) : null,
      p95Ms: safeTimes.length ? round(quantile(safeTimes, 0.95), 3) : null,
    },
    cost: {
      complete: costComplete,
      totalUsd: costComplete ? round((costs as number[]).reduce((sum, value) => sum + value, 0), 9) : null,
      meanUsdPerIncident: costComplete ? round(mean(costs as number[]), 9) : null,
    },
    planErrors: results.filter((result) => result.error !== null).length,
  };
}

function roundInterval(interval: ReturnType<typeof bootstrapMeanCi>): ReturnType<typeof bootstrapMeanCi> {
  return { ...interval, low: round(interval.low, 6), high: round(interval.high, 6) };
}

function round(value: number, digits: number): number {
  const scale = 10 ** digits;
  return Math.round((value + Number.EPSILON) * scale) / scale;
}
