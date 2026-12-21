/// <reference lib="webworker" />
import { fastForward } from '@acdc/sim';
import type { Action, Plan, Room } from '@acdc/sim';
import type { LaneStartedData, RaceEvent } from '../lib/raceContract';

const MODELS = ['DeepSeek Flash', 'Kimi Pro', 'GLM Fast', 'MiniMax'];
const PERSONAS = ['Safety first', 'Workload migrator', 'Energy saver', 'Aggressive throttle'];

function emit(type: RaceEvent['type'], data: unknown): void {
  // Same envelope as an SSE `event: <type>` + JSON `data:` frame.
  self.postMessage({ type, data });
}

function planFor(index: number, room: Room): Plan {
  const hottest = [...room.racks].sort((a, b) => b.inletTempC - a.inletTempC).map((rack) => rack.id);
  const batch = room.racks.filter((rack) => rack.priority === 'batch').map((rack) => rack.id);
  const backup = room.chillers.find((chiller) => chiller.status === 'standby');
  const actions: Action[] = [];
  if (backup) actions.push({ type: 'start_backup', chiller_id: backup.id });
  const persona = index % 4;
  const intensity = Math.floor(index / 4);

  if (persona === 0) {
    for (const unit of room.airUnits) actions.push({ type: 'set_fan', unit: unit.id, percent: 125 + intensity * 5 });
    for (const unit of room.airUnits) actions.push({ type: 'set_supply', unit: unit.id, celsius: 16 });
    actions.push({ type: 'power_cap', racks: hottest.slice(0, 6 + intensity * 2), percent: 80 - intensity * 5 });
  } else if (persona === 1) {
    for (const unit of room.airUnits) actions.push({ type: 'set_fan', unit: unit.id, percent: 120 });
    if (hottest.length > 2) {
      actions.push({ type: 'migrate_jobs', from_racks: hottest.slice(0, 2), to: 'hall_A', kw: 10 + intensity * 5 });
    }
    actions.push({ type: 'power_cap', racks: hottest.slice(0, 4), percent: 85 });
  } else if (persona === 2) {
    for (const unit of room.airUnits) actions.push({ type: 'set_fan', unit: unit.id, percent: 110 + intensity * 5 });
    for (const unit of room.airUnits) actions.push({ type: 'set_supply', unit: unit.id, celsius: 17 });
    if (batch.length) actions.push({ type: 'power_cap', racks: batch, percent: 85 - intensity * 5 });
  } else {
    for (const unit of room.airUnits) actions.push({ type: 'set_fan', unit: unit.id, percent: 135 });
    actions.push({ type: 'power_cap', racks: hottest.slice(0, 10 + intensity * 2), percent: 65 - intensity * 5 });
  }
  return {
    rationale: [
      'Restore plant redundancy, then protect the hottest inlets with additional airflow and a measured power cap.',
      'Move heat-producing work away from the affected aisle while restoring cooling capacity.',
      'Use the smallest fan and workload adjustment that restores a safe thermal envelope.',
      'Trade non-critical compute for immediate heat-load reduction while backup cooling starts.',
    ][persona],
    actions,
  };
}

self.onmessage = async (event: MessageEvent<{ type: 'race'; room: Room }>) => {
  if (event.data.type !== 'race') return;
  const room = event.data.room;
  const startedAt = performance.now();
  const lanes: LaneStartedData[] = Array.from({ length: 16 }, (_, index) => ({
    laneId: `lane-${String(index + 1).padStart(2, '0')}`,
    model: MODELS[Math.floor(index / 4)],
    persona: PERSONAS[index % 4],
    round: 1,
  }));
  for (const lane of lanes) emit('lane_started', lane);

  let winner: { laneId: string; plan: Plan; score: number; outcome: ReturnType<typeof fastForward> } | undefined;
  let safeCount = 0;
  for (let index = 0; index < lanes.length; index++) {
    const lane = lanes[index];
    const plan = planFor(index, room);
    emit('lane_plan', { laneId: lane.laneId, plan });
    // Yield between local solver evaluations so the mock stream remains visible
    // and the UI can paint each arriving lane. No network/model call is made.
    await new Promise((resolve) => setTimeout(resolve, 70));
    try {
      const outcome = fastForward(room, plan, 30);
      const score = outcome.score.total;
      if (outcome.safe) safeCount++;
      emit('lane_scored', { laneId: lane.laneId, latencyMs: performance.now() - startedAt, score, outcome });
      if (!winner || score < winner.score) winner = { laneId: lane.laneId, plan, score, outcome };
    } catch (error) {
      // The current SSE contract has no lane_failed event; retain an honest failed
      // outcome through a scored event with an infinite score and empty outcome.
      const outcome = fastForward(room, { actions: [] }, 0);
      emit('lane_scored', {
        laneId: lane.laneId,
        latencyMs: performance.now() - startedAt,
        score: Number.POSITIVE_INFINITY,
        outcome: { ...outcome, safe: false, violations: [{ rack: '-', minute: 0, inletC: 0, kind: 'trip', message: String(error) }] },
      });
    }
  }
  emit('round_done', { round: 1, safeCount });
  if (winner) emit('winner', winner);
};
