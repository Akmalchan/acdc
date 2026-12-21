import { DEFAULT_DT } from './constants';
import { applyPlan } from './actions';
import { cloneRoom } from './room';
import { scoreOf } from './score';
import { step } from './solver';
import type { Action, Outcome, Plan, RackOutcome, Room, TimelineSample, Violation } from './types';

export interface FastForwardOptions {
  dt?: number;
  /** Timeline sampling interval in sim seconds. Default 60. */
  sampleSec?: number;
}

/**
 * Headless 30-minute (or N-minute) check of a plan (PLAN §2.8).
 * Clones the room, applies the plan's actions at t = 0, runs the solver and
 * reports violations, score, energy and GPU-minutes lost over the horizon.
 * The input room is not modified.
 */
export function fastForward(
  room: Room,
  plan: Plan | Action[],
  minutes: number,
  opts: FastForwardOptions = {},
): Outcome {
  const dt = opts.dt ?? DEFAULT_DT;
  const sampleSec = opts.sampleSec ?? 60;
  if (!Number.isFinite(dt) || dt <= 0) throw new Error('fastForward: dt must be finite and > 0');
  if (!Number.isFinite(minutes) || minutes < 0) throw new Error('fastForward: minutes must be finite and ≥ 0');
  if (!Number.isFinite(sampleSec) || sampleSec <= 0) throw new Error('fastForward: sampleSec must be finite and > 0');
  const r = cloneRoom(room);
  applyPlan(r, plan);

  // Horizon-local accounting: score only what happens during this plan.
  const baseGpu = r.gpuMinutesLost;
  const baseEnergy = r.energyKwh;
  const baseHeatAdded = r.heatAddedJ;
  const baseHeatRemoved = r.heatRemovedJ;
  const baseRackGpu = r.racks.map((x) => x.gpuMinutesLost);
  for (const x of r.racks) {
    x.overAllowable = false;
    x.maxInletTempC = x.inletTempC;
  }

  const violations: Violation[] = [];
  const seenOver = new Set<string>();
  const seenTrip = new Set<string>();
  const timeline: TimelineSample[] = [];
  const horizonSec = minutes * 60;
  const fullSteps = Math.floor(horizonSec / dt);
  const remainderSec = horizonSec - fullSteps * dt;

  const sample = () => {
    let maxInlet = -Infinity;
    let sumInlet = 0;
    let over = 0;
    let tripped = 0;
    let maxCoolant = -Infinity;
    for (const x of r.racks) {
      maxInlet = Math.max(maxInlet, x.inletTempC);
      sumInlet += x.inletTempC;
      if (x.overAllowable) over++;
      if (x.tripped) tripped++;
    }
    for (const l of r.loops) maxCoolant = Math.max(maxCoolant, l.coolantTempC);
    let addedKw = 0;
    let removedKw = 0;
    for (const x of r.racks) addedKw += x.airPowerKw + x.liquidPowerKw;
    for (const u of r.airUnits) removedKw += u.removedKw;
    for (const l of r.loops) removedKw += l.removedKw;
    timeline.push({
      minute: r.timeSec / 60,
      maxInletC: round1(maxInlet),
      meanInletC: round1(r.racks.length ? sumInlet / r.racks.length : r.ambientC),
      racksOverAllowable: over,
      racksTripped: tripped,
      maxCoolantC: round1(maxCoolant === -Infinity ? 0 : maxCoolant),
      heatAddedKw: round1(addedKw),
      heatRemovedKw: round1(removedKw),
    });
  };

  sample();
  const sampleEvery = Math.max(1, Math.round(sampleSec / dt));
  const observe = () => {
    const minute = r.timeSec / 60;
    for (const x of r.racks) {
      if (x.overAllowable && !seenOver.has(x.id)) {
        seenOver.add(x.id);
        violations.push({
          rack: x.id,
          minute: round1(minute),
          inletC: round1(x.inletTempC),
          kind: 'over_allowable',
          message: `rack ${x.id} at ${round1(x.inletTempC)} °C at minute ${round1(minute)} (above ${r.thresholds.allowableMaxC} °C allowable)`,
        });
      }
      if (x.tripped && !seenTrip.has(x.id)) {
        seenTrip.add(x.id);
        violations.push({
          rack: x.id,
          minute: round1(minute),
          inletC: round1(x.inletTempC),
          kind: 'trip',
          message: `rack ${x.id} tripped at ${round1(x.inletTempC)} °C at minute ${round1(minute)}`,
        });
      }
    }
  };
  const hasRemainder = remainderSec > 1e-9;
  for (let s = 1; s <= fullSteps; s++) {
    step(r, dt);
    observe();
    if (s % sampleEvery === 0 || (s === fullSteps && !hasRemainder)) sample();
  }
  if (hasRemainder) {
    step(r, remainderSec);
    observe();
    sample();
  }

  // Count what happened during the horizon, not just the end state: racks can
  // trip and then auto-restart once a plan cools the room, and a rack that
  // tripped at minute 5 must still count as tripped for scoring.
  const racksTripped = seenTrip.size;
  const racksOverAllowable = seenOver.size;
  const gpuMinutesLost = r.gpuMinutesLost - baseGpu;
  const energyKwh = r.energyKwh - baseEnergy;
  const racks: RackOutcome[] = r.racks.map((x, i) => ({
    id: x.id,
    inletC: round1(x.inletTempC),
    maxInletC: round1(x.maxInletTempC),
    status: x.status,
    tripped: seenTrip.has(x.id),
    overAllowable: seenOver.has(x.id),
    gpuMinutesLost: round3(x.gpuMinutesLost - baseRackGpu[i]),
    powerKw: round3(x.powerKw),
  }));
  const sc = scoreOf({ racksTripped, racksOverAllowable, gpuMinutesLost, energyKwh });
  return {
    minutes,
    safe: racksOverAllowable === 0 && racksTripped === 0,
    score: sc,
    racksTripped,
    racksOverAllowable,
    gpuMinutesLost,
    energyKwh,
    heatAddedJ: r.heatAddedJ - baseHeatAdded,
    heatRemovedJ: r.heatRemovedJ - baseHeatRemoved,
    violations,
    racks,
    timeline,
  };
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}
function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}
