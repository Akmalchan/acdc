import type { Facing, Layout, Plan, RackStatus, Vec3 } from '@acdc/sim';

/** Shared types + colour mapping for the ghost split-screen replay (without vs with AC/DC). */

export interface GhostRackFrame {
  id: string;
  inletC: number;
  status: RackStatus;
}

export interface GhostSideFrame {
  maxInletC: number;
  /** Hottest CDU loop coolant temperature, °C (NaN when the floor has no liquid loop). */
  maxCoolantC: number;
  meanInletC: number;
  /** Racks over the ASHRAE allowable inlet temperature right now. */
  overNow: number;
  /** Racks tripped right now. */
  trippedNow: number;
  /** Racks that exceeded allowable at any time in this replay. */
  overTotal: number;
  /** Racks that tripped at any time in this replay. */
  trippedTotal: number;
  gpuMinutesLost: number;
  racks: GhostRackFrame[];
  /** Top-down temperature slice at sliceIy, nx × nz cells, NaN for solid cells. */
  slice: Float32Array;
}

export interface GhostFrame {
  tSec: number;
  without: GhostSideFrame;
  with: GhostSideFrame;
}

export interface GhostMeta {
  nx: number;
  ny: number;
  nz: number;
  cell: number;
  room: { width: number; height: number; depth: number };
  sliceIy: number;
  sliceY: number;
  racks: Array<{ id: string; pos: Vec3; size: Vec3; facing: Facing }>;
  airUnits: Array<{ id: string; pos: Vec3; size: Vec3 }>;
  horizonSec: number;
  warmupSec: number;
  emitEverySec: number;
}

export type GhostWorkerIn =
  | {
      type: 'run';
      id: number;
      layout: Layout;
      withPlan: Plan;
      horizonMinutes: number;
      warmupMinutes: number;
      emitEverySec: number;
    }
  | { type: 'cancel'; id: number };

export type GhostWorkerOut =
  | { type: 'meta'; id: number; meta: GhostMeta }
  | { type: 'frame'; id: number; frame: GhostFrame }
  | { type: 'done'; id: number }
  | { type: 'error'; id: number; message: string };

/**
 * Temperature colour map used across the proof screen (matches the twin's
 * 16–45 °C range: blue → cyan → green → yellow → red).
 */
const STOPS: Array<[number, [number, number, number]]> = [
  [16, [23, 79, 232]],
  [22, [25, 185, 237]],
  [27, [63, 217, 160]],
  [32, [255, 210, 63]],
  [38, [255, 156, 50]],
  [45, [255, 53, 43]],
];

export function tempColor(tempC: number): [number, number, number] {
  if (!Number.isFinite(tempC)) return [16, 26, 32];
  if (tempC <= STOPS[0][0]) return STOPS[0][1];
  for (let index = 1; index < STOPS.length; index++) {
    const [hiT, hiC] = STOPS[index];
    const [loT, loC] = STOPS[index - 1];
    if (tempC <= hiT) {
      const t = (tempC - loT) / (hiT - loT);
      return [
        Math.round(loC[0] + (hiC[0] - loC[0]) * t),
        Math.round(loC[1] + (hiC[1] - loC[1]) * t),
        Math.round(loC[2] + (hiC[2] - loC[2]) * t),
      ];
    }
  }
  return STOPS[STOPS.length - 1][1];
}

export function tempCss(tempC: number, alpha = 1): string {
  const [r, g, b] = tempColor(tempC);
  return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`;
}

/**
 * Local AC/DC-style rescue plan for the "current floor" ghost replay: restore
 * every standby chiller, drive all air units and coolant pumps to maximum,
 * lower supply to 16 °C, and cap the hottest half of the racks at 60 % power.
 */
export function localRescuePlan(layout: Layout): Plan {
  const actions: Plan['actions'] = [];
  for (const chiller of layout.chillers ?? []) {
    if (chiller.status === 'standby') actions.push({ type: 'start_backup', chiller_id: chiller.id });
  }
  for (const unit of layout.airUnits) {
    actions.push({ type: 'set_fan', unit: unit.id, percent: 150 });
    actions.push({ type: 'set_supply', unit: unit.id, celsius: 16 });
  }
  for (const loop of layout.cduLoops ?? []) actions.push({ type: 'coolant_flow', cdu: loop.id, percent: 150 });
  if (layout.economizer?.enabled && (layout.outdoorTempC ?? 25) <= (layout.economizer.thresholdC ?? 10)) {
    actions.push({ type: 'economizer', on: true });
  }
  const sorted = [...layout.racks].sort((a, b) => b.kw * (b.utilization ?? 1) - a.kw * (a.utilization ?? 1) || a.id.localeCompare(b.id));
  const hottest = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2)));
  const hottestIds = new Set(hottest.map((rack) => rack.id));
  const rest = sorted.filter((rack) => !hottestIds.has(rack.id));
  if (hottest.length) actions.push({ type: 'power_cap', racks: hottest.map((rack) => rack.id), percent: 60 });
  if (rest.length) actions.push({ type: 'power_cap', racks: rest.map((rack) => rack.id), percent: 85 });
  return {
    rationale: 'Restore standby chillers, max all air units and coolant pumps, then cap the hottest racks.',
    actions,
  };
}
