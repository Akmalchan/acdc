import type { Layout, Plan } from '@acdc/sim';

/**
 * Proof screen data access. Every number shown on Screen 3 is read from
 * bench/results/*.json (and the frozen bench/scenarios/held-out.json layouts
 * for the ghost replay) — nothing is typed into the UI by hand.
 */

export type ArmId = 'B0' | 'B1' | 'B2' | 'B3';
export const ARM_IDS: ArmId[] = ['B0', 'B1', 'B2', 'B3'];

export interface ProofInterval {
  low: number;
  high: number;
  confidence: number;
  iterations: number;
  method: string;
}

export interface ProofArmMetrics {
  scenarios: number;
  safeCount: number;
  safeRatePct: number;
  racksTrippedTotal: number;
  racksTrippedMean: number;
  gpuMinutesLostTotal: number;
  gpuMinutesLostMean: number;
  gpuMinutesLostMeanCi95: ProofInterval;
  energyKwhMean: number;
  scoreMean: number;
  timeToFirstSafe: {
    safePlanCount: number;
    meanMs: number | null;
    medianMs: number | null;
    p95Ms: number | null;
  };
  cost: {
    complete: boolean;
    totalUsd: number | null;
    meanUsdPerIncident: number | null;
  };
  planErrors: number;
}

export interface ProofOutcome {
  safe: boolean;
  racksTripped: number;
  racksOverAllowable: number;
  gpuMinutesLost: number;
  energyKwh: number;
  score: number;
}

export interface ProofArmResult {
  outcome: ProofOutcome;
  timeToFirstSafeMs: number | null;
  wallTimeMs: number;
  costUsd: number | null;
  costComplete: boolean;
  usageSource: string;
  plan: Plan | null;
  error: string | null;
  repairUsed?: boolean;
}

export interface ProofScenarioResult {
  id: string;
  seed: number;
  template: string;
  gpuMix: string;
  failure: string;
  weatherDate: string;
  outdoorTempC: number;
  arms: Record<ArmId, ProofArmResult>;
}

export interface ProofComparison {
  arm: 'B3';
  baseline: 'B0' | 'B1' | 'B2';
  safeRateDeltaPctPoints: number;
  mcnemar: {
    b3SafeBaselineUnsafe: number;
    b3UnsafeBaselineSafe: number;
    pValue: number;
    method: string;
  };
  gpuMinutesMeanDifference: number;
  gpuMinutesMeanDifferenceCi95: ProofInterval;
}

export interface ProofResult {
  schemaVersion: number;
  runId: string;
  mode: 'mock' | 'live' | string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  config: {
    generatorSeed: string;
    heldOutFile: string;
    heldOutSha256: string;
    scenarioCount: number;
    horizonMinutes: number;
    bootstrapIterations: number;
    bootstrapSeed: string;
    b2Model: string;
    b2Persona: string;
  };
  arms: Record<ArmId, string>;
  scenarios: ProofScenarioResult[];
  metrics: Record<ArmId, ProofArmMetrics>;
  comparisons: ProofComparison[];
}

export interface BenchmarkRun {
  file: string;
  data: ProofResult;
}

export interface ProofScenario {
  id: string;
  seed: number;
  split: string;
  template: string;
  gpuMix: string;
  failure: string;
  incident: string;
  warmupMinutes: number;
  weather: {
    date: string;
    location: string;
    latitude: number;
    longitude: number;
    outdoorTempC: number;
    source: string;
  };
  layout: Layout;
}

function isProofResult(value: unknown): value is ProofResult {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ProofResult>;
  return typeof candidate.runId === 'string'
    && typeof candidate.metrics === 'object' && candidate.metrics !== null
    && Array.isArray(candidate.scenarios)
    && Array.isArray(candidate.comparisons);
}

let runsPromise: Promise<BenchmarkRun[]> | null = null;

/** Load every bench/results/*.json file bundled with the app, newest run first. */
export function loadBenchmarkRuns(): Promise<BenchmarkRun[]> {
  if (!runsPromise) {
    runsPromise = (async () => {
      // @ts-ignore -- Vite compile-time glob transform (vite/client types are not in this tsconfig).
      const modules: Record<string, () => Promise<unknown>> = import.meta.glob('../../../../bench/results/*.json');
      const runs: BenchmarkRun[] = [];
      for (const [path, load] of Object.entries(modules)) {
        const loaded = (await load()) as { default?: unknown } | unknown;
        const data = (loaded && typeof loaded === 'object' && 'default' in (loaded as object))
          ? (loaded as { default: unknown }).default
          : loaded;
        if (!isProofResult(data)) continue;
        runs.push({ file: path.split('/').pop() ?? path, data });
      }
      runs.sort((a, b) => b.data.startedAt.localeCompare(a.data.startedAt));
      return runs;
    })();
  }
  return runsPromise;
}

let scenariosPromise: Promise<Map<string, ProofScenario>> | null = null;

/** Load the frozen held-out scenario layouts (bench/scenarios/held-out.json). */
export function loadHeldOutScenarios(): Promise<Map<string, ProofScenario>> {
  if (!scenariosPromise) {
    scenariosPromise = (async () => {
      // @ts-ignore -- Vite compile-time glob transform (vite/client types are not in this tsconfig).
      const modules: Record<string, () => Promise<unknown>> = import.meta.glob('../../../../bench/scenarios/held-out.json');
      const map = new Map<string, ProofScenario>();
      for (const load of Object.values(modules)) {
        const loaded = (await load()) as { default?: { scenarios?: ProofScenario[] } };
        const scenarios = loaded.default?.scenarios ?? [];
        for (const scenario of scenarios) map.set(scenario.id, scenario);
      }
      return map;
    })();
  }
  return scenariosPromise;
}

export interface FailureRow {
  failure: string;
  count: number;
  safeByArm: Record<ArmId, number>;
  rateByArm: Record<ArmId, number>;
}

export function failureBreakdown(result: ProofResult): FailureRow[] {
  const failures = [...new Set(result.scenarios.map((scenario) => scenario.failure))].sort();
  return failures.map((failure) => {
    const subset = result.scenarios.filter((scenario) => scenario.failure === failure);
    const safeByArm = {} as Record<ArmId, number>;
    const rateByArm = {} as Record<ArmId, number>;
    for (const arm of ARM_IDS) {
      const safe = subset.filter((scenario) => scenario.arms[arm]?.outcome.safe).length;
      safeByArm[arm] = safe;
      rateByArm[arm] = subset.length ? (100 * safe) / subset.length : 0;
    }
    return { failure, count: subset.length, safeByArm, rateByArm };
  });
}

/** Same loss conditions the generated bench/REPORT.md uses, computed from the JSON. */
export function lossLines(result: ProofResult): string[] {
  const lines: string[] = [];
  const b3 = result.metrics.B3;
  for (const comparison of result.comparisons) {
    const baseline = result.metrics[comparison.baseline];
    if (!baseline) continue;
    if (comparison.safeRateDeltaPctPoints < 0) {
      lines.push(`${comparison.baseline}: B3 safe rate is ${Math.abs(comparison.safeRateDeltaPctPoints).toFixed(1)} pp lower.`);
    }
    if (comparison.gpuMinutesMeanDifference > 0) {
      lines.push(`${comparison.baseline}: B3 loses ${comparison.gpuMinutesMeanDifference.toFixed(2)} more GPU-minutes per scenario on average.`);
    }
    const b3Time = b3.timeToFirstSafe.meanMs;
    const baseTime = baseline.timeToFirstSafe.meanMs;
    if (b3Time !== null && baseTime !== null && b3Time > baseTime) {
      lines.push(`${comparison.baseline}: B3 mean time to first safe plan is ${(b3Time - baseTime).toFixed(0)} ms slower among runs with a safe plan.`);
    }
    const b3Cost = b3.cost.meanUsdPerIncident;
    const baseCost = baseline.cost.meanUsdPerIncident;
    if (b3Cost !== null && baseCost !== null && b3Cost > baseCost) {
      lines.push(`${comparison.baseline}: B3 costs ${formatUsd(b3Cost - baseCost)} more per incident (${result.mode === 'mock' ? 'mock-derived' : 'provider-usage-derived'}).`);
    }
  }
  return lines.length ? lines : ['None on safe rate, mean GPU-minutes lost, comparable mean time-to-safe, or mean cost against B0–B2 in this run.'];
}

export function formatUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  if (value === 0) return '$0.00';
  if (Math.abs(value) < 1) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

export function formatMs(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${Math.round(value).toLocaleString('en-US')} ms`;
}

export function formatCompact(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(digits)}K`;
  return value.toFixed(digits);
}

export function signed(value: number, digits = 2): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}`;
}

export function formatP(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (value < 0.0001) return '<0.0001';
  return value.toFixed(4);
}
