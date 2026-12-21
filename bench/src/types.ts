import type { LaneUsage } from '@acdc/agent';
import type { Layout, Plan } from '@acdc/sim';

export const ARM_IDS = ['B0', 'B1', 'B2', 'B3'] as const;
export type ArmId = (typeof ARM_IDS)[number];
export type FailureType = 'one_chiller' | 'all_chillers' | 'crah_fan_bank' | 'cdu_pump' | 'heatwave_partial_chiller';

export interface WeatherDay {
  date: string;
  location: string;
  latitude: number;
  longitude: number;
  outdoorTempC: number;
  source: string;
}

export interface Scenario {
  id: string;
  seed: number;
  split: 'dev' | 'held-out';
  template: string;
  gpuMix: string;
  failure: FailureType;
  incident: string;
  weather: WeatherDay;
  warmupMinutes: number;
  layout: Layout;
}

export interface ScenarioFile {
  schemaVersion: 1;
  generatorSeed: string;
  split: 'dev' | 'held-out';
  count: number;
  scenarios: Scenario[];
}

export interface OutcomeMetrics {
  safe: boolean;
  racksTripped: number;
  racksOverAllowable: number;
  gpuMinutesLost: number;
  energyKwh: number;
  score: number;
}

export interface LaneRecord {
  laneId: string;
  round: number;
  model: string;
  modelId: string;
  persona: string;
  status: string;
  latencyMs: number;
  scoringMs: number | null;
  safe: boolean | null;
  score: number | null;
  error?: string;
  usage: LaneUsage;
}

export interface ArmScenarioResult {
  outcome: OutcomeMetrics;
  timeToFirstSafeMs: number | null;
  wallTimeMs: number;
  costUsd: number | null;
  costComplete: boolean;
  usageSource: 'none' | 'mock' | 'provider' | 'unavailable' | 'mixed';
  usage?: LaneUsage | null;
  plan: Plan | null;
  error: string | null;
  lanes?: LaneRecord[];
  repairUsed?: boolean;
}

export interface ScenarioRunResult {
  id: string;
  seed: number;
  template: string;
  gpuMix: string;
  failure: FailureType;
  weatherDate: string;
  outdoorTempC: number;
  arms: Record<ArmId, ArmScenarioResult>;
}

export interface Interval {
  low: number;
  high: number;
  confidence: number;
  iterations: number;
  method: 'deterministic percentile bootstrap';
}

export interface ArmMetrics {
  scenarios: number;
  safeCount: number;
  safeRatePct: number;
  racksTrippedTotal: number;
  racksTrippedMean: number;
  gpuMinutesLostTotal: number;
  gpuMinutesLostMean: number;
  gpuMinutesLostMeanCi95: Interval;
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

export interface Comparison {
  arm: 'B3';
  baseline: 'B0' | 'B1' | 'B2';
  safeRateDeltaPctPoints: number;
  mcnemar: {
    b3SafeBaselineUnsafe: number;
    b3UnsafeBaselineSafe: number;
    pValue: number;
    method: 'two-sided exact binomial McNemar test';
  };
  gpuMinutesMeanDifference: number;
  gpuMinutesMeanDifferenceCi95: Interval;
}

export interface BenchmarkResult {
  schemaVersion: 1;
  runId: string;
  mode: 'mock' | 'live';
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
    raceModels: string[];
    maxOutputTokensPerCall: number;
    concurrency: number;
  };
  arms: Record<ArmId, string>;
  scenarios: ScenarioRunResult[];
  metrics: Record<ArmId, ArmMetrics>;
  comparisons: Comparison[];
}
