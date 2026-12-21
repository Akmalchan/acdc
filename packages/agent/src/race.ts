import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { fastForward, snapshot } from '@acdc/sim';
import type { Outcome, Plan, Room, StateSummary } from '@acdc/sim';
import type { AgentClient } from './client';
import { MODELS, type ModelSpec } from './models';
import { PERSONAS, type Persona } from './personas';
import { buildPrompt, type RepairContext } from './prompts';
import { parsePlan, validatePlanForState } from './schema';
import { calculateUsage, sumUsage, type LaneUsage } from './usage';

export interface LaneResult {
  laneId: string;
  round: 1 | 2;
  model: string;
  modelId: string;
  persona: string;
  parentLaneId?: string;
  status: 'completed' | 'failed';
  /** Wall time for the model request alone, including network and generation. */
  latencyMs: number;
  /** Wall time for schema validation plus the independent 30-minute simulation. */
  scoringMs: number | null;
  totalMs: number;
  usage: LaneUsage;
  plan?: Plan;
  outcome?: Outcome;
  /** Duplicate of outcome.score.total for the browser's compact lane view. */
  score?: number;
  error?: string;
}

type WithoutEnvelope<T> = T extends unknown ? Omit<T, 'raceId' | 'at'> : never;

export interface RaceSummary {
  laneCount: number;
  completed: number;
  failed: number;
  safe: number;
  repairUsed: boolean;
  usage: ReturnType<typeof sumUsage>;
}

export type RaceEvent = {
  raceId: string;
  at: string;
} & (
  | { type: 'lane_started'; round: 1 | 2; laneId: string; model: string; modelId: string; persona: string; parentLaneId?: string }
  | ({ type: 'lane_plan' } & LaneResult)
  | ({ type: 'lane_scored' } & LaneResult)
  | { type: 'round_done'; round: 1 | 2; durationMs: number; lanes: LaneResult[]; safeCount: number; summary: RaceSummary }
  | { type: 'winner'; winner: LaneResult | null; durationMs: number; summary: RaceSummary; laneId?: string; plan?: Plan; score?: number; outcome?: Outcome }
);

export interface RaceResult {
  raceId: string;
  mode: 'live' | 'mock';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  winner: LaneResult | null;
  lanes: LaneResult[];
  summary: RaceSummary;
}

export interface RaceOptions {
  room: Room;
  client: AgentClient;
  incident?: string;
  horizonMinutes?: number;
  maxTokens?: number;
  raceId?: string;
  signal?: AbortSignal;
  onEvent?: (event: RaceEvent) => void | Promise<void>;
  /** Test seam; production always uses the shared thermal solver. */
  evaluate?: (room: Room, plan: Plan, minutes: number) => Outcome;
}

/** Run all 16 initial requests concurrently, then eight repairs only if needed. */
export async function runRace(options: RaceOptions): Promise<RaceResult> {
  const { room, client } = options;
  const state: StateSummary = snapshot(room);
  const horizonMinutes = options.horizonMinutes ?? 30;
  const maxTokens = options.maxTokens ?? 1024;
  const raceId = options.raceId ?? randomUUID();
  const startedAt = new Date().toISOString();
  const raceStart = performance.now();
  const allLanes: LaneResult[] = [];
  const evaluate = options.evaluate ?? fastForward;

  const emit = async (event: WithoutEnvelope<RaceEvent>) => {
    await options.onEvent?.({ ...event, raceId, at: new Date().toISOString() } as RaceEvent);
  };

  const executeLane = async (
    laneId: string,
    round: 1 | 2,
    model: ModelSpec,
    persona: Persona,
    repair?: RepairContext,
  ): Promise<LaneResult> => {
    const laneStart = performance.now();
    await emit({
      type: 'lane_started', round, laneId, model: model.name, modelId: model.id, persona: persona.name,
      ...(repair ? { parentLaneId: repair.parentLaneId } : {}),
    });
    const requestStart = performance.now();
    let usage: LaneUsage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, source: 'unavailable', costUsd: null };
    let plan: Plan | undefined;
    try {
      const prompt = buildPrompt({ state, persona, incident: options.incident, repair });
      const response = await client.complete({
        laneId, round, model, persona, system: prompt.system, user: prompt.user,
        maxTokens, signal: options.signal,
      });
      const latencyMs = elapsed(requestStart);
      usage = calculateUsage(model, response.usage, response.usageSource);
      plan = validatePlanForState(parsePlan(response.content), state);
      const base = {
        laneId, round, model: model.name, modelId: model.id, persona: persona.name,
        ...(repair ? { parentLaneId: repair.parentLaneId } : {}),
        usage, plan,
      };
      await emit({
        type: 'lane_plan', ...base, status: 'completed', latencyMs,
        scoringMs: null, totalMs: elapsed(laneStart),
      });

      const scoringStart = performance.now();
      try {
        const outcome = evaluate(room, plan, horizonMinutes);
        const result: LaneResult = {
          ...base, status: 'completed', latencyMs,
          scoringMs: elapsed(scoringStart), totalMs: elapsed(laneStart), outcome, score: outcome.score.total,
        };
        await emit({ type: 'lane_scored', ...result });
        return result;
      } catch (error) {
        const result: LaneResult = {
          ...base, status: 'failed', latencyMs, scoringMs: elapsed(scoringStart),
          totalMs: elapsed(laneStart), error: errorMessage(error),
        };
        await emit({ type: 'lane_scored', ...result });
        return result;
      }
    } catch (error) {
      const result: LaneResult = {
        laneId, round, model: model.name, modelId: model.id, persona: persona.name,
        ...(repair ? { parentLaneId: repair.parentLaneId } : {}),
        status: 'failed', latencyMs: elapsed(requestStart), scoringMs: null,
        totalMs: elapsed(laneStart), usage, ...(plan ? { plan } : {}), error: errorMessage(error),
      };
      await emit({ type: 'lane_plan', ...result });
      return result;
    }
  };

  const initial = MODELS.flatMap((model, modelIndex) =>
    PERSONAS.map((persona, personaIndex) => ({ model, persona, index: modelIndex * PERSONAS.length + personaIndex })));
  const firstRound = await Promise.all(initial.map(({ model, persona, index }) =>
    executeLane(`r1-${String(index + 1).padStart(2, '0')}`, 1, model, persona)));
  allLanes.push(...firstRound);
  await emit({
    type: 'round_done', round: 1, durationMs: elapsed(raceStart), lanes: firstRound,
    summary: summarize(firstRound, false), safeCount: firstRound.filter((lane) => lane.outcome?.safe).length,
  });

  if (!firstRound.some((lane) => lane.outcome?.safe)) {
    const repairStart = performance.now();
    const topFour = firstRound
      .filter((lane) => lane.outcome && lane.plan)
      .sort((a, b) => a.outcome!.score.total - b.outcome!.score.total)
      .slice(0, 4);
    const repairs = topFour.flatMap((parent) => ([1, 2] as const).map((attempt) => ({ parent, attempt })));
    const secondRound = await Promise.all(repairs.map(({ parent, attempt }, index) => {
      const model = MODELS.find((item) => item.id === parent.modelId)!;
      const persona = PERSONAS.find((item) => item.name === parent.persona)!;
      return executeLane(`r2-${String(index + 1).padStart(2, '0')}`, 2, model, persona, {
        parentLaneId: parent.laneId,
        plan: parent.plan!,
        violations: parent.outcome!.violations,
        score: parent.outcome!.score.total,
        attempt,
      });
    }));
    allLanes.push(...secondRound);
    await emit({
      type: 'round_done', round: 2, durationMs: elapsed(repairStart), lanes: secondRound,
      summary: summarize(secondRound, true), safeCount: secondRound.filter((lane) => lane.outcome?.safe).length,
    });
  }

  const scored = allLanes.filter((lane) => lane.outcome);
  const safe = scored.filter((lane) => lane.outcome!.safe);
  const ranked = (safe.length ? safe : scored).sort((a, b) => a.outcome!.score.total - b.outcome!.score.total);
  const winner = ranked[0] ?? null;
  const durationMs = elapsed(raceStart);
  const summary = summarize(allLanes, allLanes.some((lane) => lane.round === 2));
  await emit({
    type: 'winner', winner, durationMs, summary,
    ...(winner ? { laneId: winner.laneId, plan: winner.plan!, score: winner.outcome!.score.total, outcome: winner.outcome! } : {}),
  });
  return {
    raceId, mode: client.mode, startedAt, finishedAt: new Date().toISOString(),
    durationMs, winner, lanes: allLanes, summary,
  };
}

function summarize(lanes: LaneResult[], repairUsed: boolean): RaceSummary {
  return {
    laneCount: lanes.length,
    completed: lanes.filter((lane) => lane.status === 'completed').length,
    failed: lanes.filter((lane) => lane.status === 'failed').length,
    safe: lanes.filter((lane) => lane.outcome?.safe).length,
    repairUsed,
    usage: sumUsage(lanes),
  };
}

function elapsed(start: number): number {
  return Math.round((performance.now() - start) * 1000) / 1000;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
