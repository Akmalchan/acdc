import {
  buildPrompt,
  calculateUsage,
  MODELS,
  PERSONAS,
  parsePlan,
  runRace,
  unavailableUsage,
  validatePlanForState,
  type AgentClient,
  type LaneUsage,
} from '@acdc/agent';
import { createRoom, fastForward, snapshot, step } from '@acdc/sim';
import type { Outcome, Plan, Room } from '@acdc/sim';
import { performance } from 'node:perf_hooks';
import type { ArmScenarioResult, OutcomeMetrics, Scenario, ScenarioRunResult } from './types';

export const B2_MODEL = MODELS[1];
export const B2_PERSONA = PERSONAS[0];

export const ARM_DESCRIPTIONS = {
  B0: 'Do nothing.',
  B1: 'Deterministic playbook: restore backups, maximize cooling and power-cap the hottest racks.',
  B2: `One ${B2_MODEL.name} plan, no simulation-based selection or repair.`,
  B3: 'AC/DC: 16-lane race, independent simulation checks and one repair round when no plan is safe.',
} as const;

export async function runScenario(
  scenario: Scenario,
  client: AgentClient,
  horizonMinutes = 30,
): Promise<ScenarioRunResult> {
  const room = createRoom(scenario.layout);
  for (let second = 0; second < scenario.warmupMinutes * 60; second++) step(room, 1);

  const b0Start = performance.now();
  const b0Outcome = fastForward(room, [], horizonMinutes);
  const b0 = deterministicResult(b0Outcome, performance.now() - b0Start, null);
  const b1 = runFixedPlaybook(room, horizonMinutes);
  const b2 = await runSingleModel(room, scenario.incident, client, horizonMinutes, b0Outcome);
  const b3 = await runFullRace(room, scenario, client, horizonMinutes, b0Outcome);

  return {
    id: scenario.id,
    seed: scenario.seed,
    template: scenario.template,
    gpuMix: scenario.gpuMix,
    failure: scenario.failure,
    weatherDate: scenario.weather.date,
    outdoorTempC: scenario.weather.outdoorTempC,
    arms: { B0: b0, B1: b1, B2: b2, B3: b3 },
  };
}

export function fixedPlaybook(room: Room): Plan {
  const actions: Plan['actions'] = [];
  for (const chiller of room.chillers) {
    if (chiller.status === 'standby') actions.push({ type: 'start_backup', chiller_id: chiller.id });
  }
  for (const unit of room.airUnits) {
    actions.push({ type: 'set_fan', unit: unit.id, percent: 150 });
    actions.push({ type: 'set_supply', unit: unit.id, celsius: 16 });
  }
  for (const loop of room.loops) actions.push({ type: 'coolant_flow', cdu: loop.id, percent: 150 });
  if (room.economizer.enabled && room.outdoorTempC <= room.economizer.thresholdC) actions.push({ type: 'economizer', on: true });

  const hottestFirst = [...room.racks].sort((a, b) =>
    b.inletTempC - a.inletTempC || b.powerKw - a.powerKw || a.id.localeCompare(b.id));
  const hottest = hottestFirst.slice(0, Math.max(1, Math.ceil(hottestFirst.length / 2)));
  const hottestIds = new Set(hottest.map((rack) => rack.id));
  const remaining = hottestFirst.filter((rack) => !hottestIds.has(rack.id));
  if (hottest.length) actions.push({ type: 'power_cap', racks: hottest.map((rack) => rack.id), percent: 60 });
  if (remaining.length) actions.push({ type: 'power_cap', racks: remaining.map((rack) => rack.id), percent: 85 });
  return { rationale: 'Restore available cooling and cap the hottest racks first.', actions };
}

function runFixedPlaybook(room: Room, horizonMinutes: number): ArmScenarioResult {
  const start = performance.now();
  const plan = fixedPlaybook(room);
  try {
    const outcome = fastForward(room, plan, horizonMinutes);
    const wallTimeMs = elapsed(start);
    return {
      ...deterministicResult(outcome, wallTimeMs, plan),
      timeToFirstSafeMs: outcome.safe ? wallTimeMs : null,
    };
  } catch (error) {
    const fallback = fastForward(room, [], horizonMinutes);
    return { ...deterministicResult(fallback, elapsed(start), null), error: errorMessage(error) };
  }
}

async function runSingleModel(
  room: Room,
  incident: string,
  client: AgentClient,
  horizonMinutes: number,
  fallback: Outcome,
): Promise<ArmScenarioResult> {
  const start = performance.now();
  let usage: LaneUsage = unavailableUsage();
  let plan: Plan | null = null;
  try {
    const prompt = buildPrompt({ state: snapshot(room), persona: B2_PERSONA, incident });
    const response = await client.complete({
      laneId: 'b2-single', round: 1, model: B2_MODEL, persona: B2_PERSONA,
      system: prompt.system, user: prompt.user, maxTokens: 1024,
    });
    usage = calculateUsage(B2_MODEL, response.usage, response.usageSource);
    plan = validatePlanForState(parsePlan(response.content), snapshot(room));
    // This is the benchmark's final scoring pass, not a selection or repair check.
    const outcome = fastForward(room, plan, horizonMinutes);
    const wallTimeMs = elapsed(start);
    return {
      outcome: outcomeMetrics(outcome), timeToFirstSafeMs: outcome.safe ? wallTimeMs : null,
      wallTimeMs, costUsd: usage.costUsd, costComplete: usage.costUsd !== null,
      usageSource: usage.source, usage, plan, error: null,
    };
  } catch (error) {
    return {
      outcome: outcomeMetrics(fallback), timeToFirstSafeMs: null, wallTimeMs: elapsed(start),
      costUsd: usage.costUsd, costComplete: usage.costUsd !== null,
      usageSource: usage.source, usage, plan, error: errorMessage(error),
    };
  }
}

async function runFullRace(
  room: Room,
  scenario: Scenario,
  client: AgentClient,
  horizonMinutes: number,
  fallback: Outcome,
): Promise<ArmScenarioResult> {
  const start = performance.now();
  let firstSafeMs: number | null = null;
  try {
    const race = await runRace({
      room, client, incident: scenario.incident, horizonMinutes, raceId: `bench-${scenario.id}`,
      onEvent: (event) => {
        if (event.type === 'lane_scored' && event.outcome?.safe && firstSafeMs === null) firstSafeMs = elapsed(start);
      },
    });
    const outcome = race.winner?.outcome ?? fallback;
    const sources = new Set(race.lanes.map((lane) => lane.usage.source));
    const usageSource = sources.size === 0 ? 'none' : sources.size === 1 ? [...sources][0] : 'mixed';
    return {
      outcome: outcomeMetrics(outcome), timeToFirstSafeMs: firstSafeMs, wallTimeMs: elapsed(start),
      costUsd: race.summary.usage.costUsd, costComplete: race.summary.usage.costComplete,
      usageSource,
      usage: { ...race.summary.usage, source: usageSource === 'none' ? 'unavailable' : usageSource === 'mixed' ? 'provider' : usageSource },
      plan: race.winner?.plan ?? null,
      error: race.winner ? null : 'No lane produced a valid scored plan; physical metrics use the do-nothing outcome.',
      repairUsed: race.summary.repairUsed,
      lanes: race.lanes.map((lane) => ({
        laneId: lane.laneId, round: lane.round, model: lane.model, modelId: lane.modelId,
        persona: lane.persona, status: lane.status, latencyMs: lane.latencyMs,
        scoringMs: lane.scoringMs, safe: lane.outcome?.safe ?? null, score: lane.score ?? null,
        ...(lane.error ? { error: lane.error } : {}), usage: lane.usage,
      })),
    };
  } catch (error) {
    return {
      outcome: outcomeMetrics(fallback), timeToFirstSafeMs: null, wallTimeMs: elapsed(start),
      costUsd: null, costComplete: false, usageSource: 'unavailable', plan: null, error: errorMessage(error),
    };
  }
}

function deterministicResult(outcome: Outcome, wallTimeMs: number, plan: Plan | null): ArmScenarioResult {
  return {
    outcome: outcomeMetrics(outcome), timeToFirstSafeMs: null, wallTimeMs,
    costUsd: 0, costComplete: true, usageSource: 'none', plan, error: null,
  };
}

function outcomeMetrics(outcome: Outcome): OutcomeMetrics {
  return {
    safe: outcome.safe,
    racksTripped: outcome.racksTripped,
    racksOverAllowable: outcome.racksOverAllowable,
    gpuMinutesLost: outcome.gpuMinutesLost,
    energyKwh: outcome.energyKwh,
    score: outcome.score.total,
  };
}

function elapsed(start: number): number {
  return Math.round((performance.now() - start) * 1000) / 1000;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
