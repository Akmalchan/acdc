import { clamp } from './room';
import type { Action, Plan, Room } from './types';

/**
 * Apply one operator/AI action to a room. Throws on unknown ids or bad values
 * so an invalid plan is visibly rejected rather than silently half-applied.
 */
export function applyAction(room: Room, action: Action): void {
  switch (action.type) {
    case 'migrate_jobs': {
      const { from_racks, to, kw } = action;
      if (!Array.isArray(from_racks) || from_racks.length === 0) {
        throw new Error('migrate_jobs: from_racks must be a non-empty list');
      }
      if (!(kw >= 0) || !Number.isFinite(kw)) throw new Error('migrate_jobs: kw must be a number ≥ 0');
      const sources = from_racks.map((id) => findRack(room, id));
      const perSource = kw / sources.length;
      let moved = 0;
      for (const r of sources) {
        const cut = Math.min(r.kw, perSource);
        r.kw -= cut;
        moved += cut;
      }
      if (to === 'hall_A') {
        const fromSet = new Set(from_racks);
        const targets = room.racks.filter((r) => !fromSet.has(r.id));
        if (targets.length === 0) throw new Error('migrate_jobs: no target racks left in hall_A');
        for (const t of targets) t.kw += moved / targets.length;
      } else {
        const target = findRack(room, to);
        target.kw += moved;
      }
      return;
    }
    case 'power_cap': {
      const percent = action.percent;
      if (!(percent >= 0) || !Number.isFinite(percent)) throw new Error('power_cap: percent must be ≥ 0');
      const cap = clamp(percent / 100, 0, 1);
      for (const id of action.racks) findRack(room, id).powerCap = cap;
      return;
    }
    case 'set_fan': {
      const unit = findAirUnit(room, action.unit);
      if (!(action.percent >= 0) || !Number.isFinite(action.percent)) {
        throw new Error('set_fan: percent must be ≥ 0');
      }
      unit.fanPercent = clamp(action.percent, 0, 150);
      room.dirtyFlow = true;
      return;
    }
    case 'set_supply': {
      const unit = findAirUnit(room, action.unit);
      if (!Number.isFinite(action.celsius)) throw new Error('set_supply: celsius must be a number');
      unit.supplySetpointC = clamp(action.celsius, 10, 35);
      return;
    }
    case 'economizer': {
      room.economizer.enabled = Boolean(action.on);
      return;
    }
    case 'start_backup': {
      const ch = room.chillers.find((c) => c.id === action.chiller_id);
      if (!ch) throw new Error(`start_backup: unknown chiller ${action.chiller_id}`);
      if (ch.status === 'failed') throw new Error(`start_backup: chiller ${ch.id} has failed`);
      ch.status = 'running';
      return;
    }
    case 'shed': {
      for (const id of action.racks) findRack(room, id).shed = true;
      return;
    }
    case 'coolant_flow': {
      const loop = room.loops.find((l) => l.id === action.cdu);
      if (!loop) throw new Error(`coolant_flow: unknown CDU loop ${action.cdu}`);
      if (!(action.percent >= 0) || !Number.isFinite(action.percent)) {
        throw new Error('coolant_flow: percent must be ≥ 0');
      }
      loop.pumpPercent = clamp(action.percent, 0, 150);
      return;
    }
    default: {
      const never: never = action;
      throw new Error(`unknown action: ${JSON.stringify(never)}`);
    }
  }
}

export function applyPlan(room: Room, plan: Plan | Action[]): void {
  const actions = Array.isArray(plan) ? plan : plan.actions;
  if (!Array.isArray(actions)) throw new Error('plan.actions must be an array');
  for (const a of actions) applyAction(room, a);
}

function findRack(room: Room, id: string) {
  const r = room.racks.find((x) => x.id === id);
  if (!r) throw new Error(`unknown rack ${id}`);
  return r;
}

function findAirUnit(room: Room, id: string) {
  const u = room.airUnits.find((x) => x.id === id);
  if (!u) throw new Error(`unknown air unit ${id}`);
  return u;
}
