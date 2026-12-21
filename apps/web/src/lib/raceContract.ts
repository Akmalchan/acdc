import type { Outcome, Plan } from '@acdc/sim';

/** PLAN §3.3 SSE event names. The production server uses these as `event:`. */
export type RaceEventType = 'lane_started' | 'lane_plan' | 'lane_scored' | 'round_done' | 'winner';

export interface LaneUsageView {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  source: 'provider' | 'estimated' | 'mock' | 'unavailable';
  costUsd: number | null;
}

export interface LaneStartedData {
  laneId: string;
  model: string;
  /** Exact provider model id, supplied by apps/server. */
  modelId?: string;
  persona: string;
  round: number;
}

export interface LanePlanData {
  laneId: string;
  plan?: Plan;
  status?: 'completed' | 'failed';
  latencyMs?: number;
  usage?: LaneUsageView;
  error?: string;
}

export interface LaneScoredData {
  laneId: string;
  latencyMs: number;
  score?: number;
  outcome?: Outcome;
  status?: 'completed' | 'failed';
  usage?: LaneUsageView;
  error?: string;
}

export interface RoundDoneData {
  round: number;
  safeCount: number;
}

export interface WinnerData {
  laneId: string;
  plan: Plan;
  score: number;
  outcome: Outcome;
}

export type RaceEvent =
  | { type: 'lane_started'; data: LaneStartedData }
  | { type: 'lane_plan'; data: LanePlanData }
  | { type: 'lane_scored'; data: LaneScoredData }
  | { type: 'round_done'; data: RoundDoneData }
  | { type: 'winner'; data: WinnerData };

export interface LaneView extends LaneStartedData {
  status: 'running' | 'planned' | 'scored' | 'failed';
  plan?: Plan;
  latencyMs?: number;
  score?: number;
  outcome?: Outcome;
  usage?: LaneUsageView;
  error?: string;
}

export type RaceSource = 'connecting' | 'live' | 'mock';

/** Parse one native SSE MessageEvent without changing the shared event shape. */
export function parseSseEvent(type: RaceEventType, event: MessageEvent<string>): RaceEvent {
  return { type, data: JSON.parse(event.data) } as RaceEvent;
}
