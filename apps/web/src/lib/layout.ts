import { HARDWARE_PRESETS } from '@acdc/sim';
import type { AirUnitLayout, ChillerLayout, Facing, Layout, RackLayout, RackPriority, Vec3, VentLayout } from '@acdc/sim';
import type { WeatherSnapshot } from './weather';

// ---------------------------------------------------------------------------
// Builder state — everything the operator edits on Screen 1. buildLayout()
// turns it into a packages/sim Layout; every field below changes that Layout.
// ---------------------------------------------------------------------------

export interface RowConfig {
  /** Hardware preset id from HARDWARE_PRESETS. */
  preset: string;
  /** Utilization, 0..100 %. */
  utilization: number;
  priority: RackPriority;
}

export interface PlacedUnit {
  id: string;
  /** Min-corner position on the floor, metres. */
  x: number;
  z: number;
  /** Air-unit model preset id (AIR_UNIT_MODELS). */
  model: string;
  facing: Facing;
  supplySetpointC: number;
  fanPercent: number;
}

export interface PlacedVent {
  id: string;
  kind: 'supply' | 'return';
  /** Centre on the floor, metres. Supply tiles sit in the raised floor; returns sit at ceiling height. */
  x: number;
  z: number;
  airflow: number;
}

export interface PlacedCdu {
  id: string;
  x: number;
  z: number;
  coolantSupplyC: number;
  pumpPercent: number;
}

export interface PlacedChiller {
  id: string;
  /** Position in the outdoor chiller yard around the hall, metres (outside the room rectangle). */
  x: number;
  z: number;
}

export interface PlacedRack {
  id: string;
  x: number;
  z: number;
  facing: Facing;
  preset: string;
  utilization: number;
  priority: RackPriority;
}

export interface BuilderState {
  name: string;
  width: number;
  height: number;
  depth: number;
  rows: number;
  racksPerRow: number;
  /** Gap between adjacent racks in a row, cm. */
  spacingCm: number;
  /** Cold aisle between facing rack fronts, cm. */
  aisleCm: number;
  /** Hot aisle between back-to-back rows, cm. */
  hotAisleCm: number;
  containment: 'none' | 'cold' | 'hot';
  raisedFloor: boolean;
  /** Airflow per perforated floor tile, m³/s. */
  tileAirflow: number;
  /** Airflow per ceiling return grille, m³/s. */
  returnAirflow: number;
  rowSettings: RowConfig[];
  units: PlacedUnit[];
  vents: PlacedVent[];
  cdus: PlacedCdu[];
  chillerYard: PlacedChiller[];
  redundancy: 'N' | 'N+1' | '2N';
  economizer: boolean;
  economizerThresholdC: number;
  siteCity: string;
  siteDate: string;
  weatherHour: number;
  /** Effective outdoor dry-bulb temperature sent to the solver as layout.outdoorTempC. */
  outdoorTempC: number;
  weather: WeatherSnapshot | null;
  extraRacks: PlacedRack[];
  /** Generated row/column rack ids the operator removed by hand. */
  removedRackIds: string[];
}

/** Backwards-compatible alias for code written against the Step 4 builder. */
export type BuilderConfig = BuilderState;

// ---------------------------------------------------------------------------
// Air handling unit presets. Values are nominal catalogue-style assumptions
// (airflow at 100 % fan, sensible capacity, fan electrical power at 100 %).
// ---------------------------------------------------------------------------

export interface AirUnitModel {
  id: string;
  label: string;
  short: string;
  /** Nominal airflow at 100 % fan, m³/s. */
  airflow: number;
  /** Sensible cooling capacity at 100 %, kW. */
  capacityKw: number;
  /** Fan electrical power at 100 % speed, kW (affinity law P ∝ N³ in the solver). */
  fanKw: number;
  /** Fan curve note shown in the inspector. */
  fanCurve: string;
  /** [width x, height y, depth z] metres. */
  size: [number, number, number];
}

export const AIR_UNIT_MODELS: Record<string, AirUnitModel> = {
  crah_14: {
    id: 'crah_14',
    label: 'CRAH-14 · 14 m³/s · 420 kW',
    short: 'CRAH-14',
    airflow: 14,
    capacityKw: 420,
    fanKw: 22,
    fanCurve: 'EC plug fan · P ∝ N³ · 22 kW @ 100 %',
    size: [1.6, 2.8, 1.1],
  },
  crah_10: {
    id: 'crah_10',
    label: 'CRAH-10 · 10 m³/s · 300 kW',
    short: 'CRAH-10',
    airflow: 10,
    capacityKw: 300,
    fanKw: 15,
    fanCurve: 'EC plug fan · P ∝ N³ · 15 kW @ 100 %',
    size: [1.6, 2.8, 1.1],
  },
  crah_5: {
    id: 'crah_5',
    label: 'CRAH-5 · 5 m³/s · 150 kW',
    short: 'CRAH-5',
    airflow: 5,
    capacityKw: 150,
    fanKw: 7.5,
    fanCurve: 'EC plug fan · P ∝ N³ · 7.5 kW @ 100 %',
    size: [1.3, 2.5, 1.0],
  },
  crac_2: {
    id: 'crac_2',
    label: 'CRAC-2 · 2 m³/s · 60 kW',
    short: 'CRAC-2',
    airflow: 2,
    capacityKw: 60,
    fanKw: 4,
    fanCurve: 'Direct-drive scroll · P ∝ N³ · 4 kW @ 100 %',
    size: [1.1, 2.0, 0.9],
  },
};

export const DEFAULT_UNIT_MODEL = 'crah_14';

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

export const DEFAULT_ROW: RowConfig = { preset: 'h100_air', utilization: 70, priority: 'training' };

// Modern AI hall: two rows of liquid-cooled GB300 NVL72 racks plus four rows of
// air-cooled H100 racks, packed side by side as real rows are.
const DEFAULT_ROW_SETTINGS: RowConfig[] = [
  { preset: 'gb300_liquid', utilization: 70, priority: 'critical' },
  { preset: 'gb300_liquid', utilization: 70, priority: 'training' },
  { preset: 'h100_air', utilization: 70, priority: 'training' },
  { preset: 'h100_air', utilization: 70, priority: 'training' },
  { preset: 'h100_air', utilization: 70, priority: 'batch' },
  { preset: 'h100_air', utilization: 70, priority: 'batch' },
];

export function perimeterUnitsFor(width: number, depth: number): PlacedUnit[] {
  const xs = [3, width * 0.36, width * 0.64, width - 4.6];
  const units: PlacedUnit[] = [];
  for (let i = 0; i < xs.length; i++) {
    units.push({
      id: `CRAH-${String(i * 2 + 1).padStart(2, '0')}`,
      x: clamp(xs[i], 0.5, Math.max(0.5, width - 2.1)),
      z: 1.2,
      model: DEFAULT_UNIT_MODEL,
      facing: '+z',
      supplySetpointC: 16,
      fanPercent: 100,
    });
    units.push({
      id: `CRAH-${String(i * 2 + 2).padStart(2, '0')}`,
      x: clamp(xs[i], 0.5, Math.max(0.5, width - 2.1)),
      z: Math.max(0.5, depth - 2.3),
      model: DEFAULT_UNIT_MODEL,
      facing: '-z',
      supplySetpointC: 16,
      fanPercent: 100,
    });
  }
  return units;
}

export const DEFAULT_BUILDER: BuilderState = {
  name: 'AI hall · GB300 + H100 reference',
  width: 22,
  height: 5,
  depth: 18,
  rows: 6,
  racksPerRow: 12,
  spacingCm: 0,
  aisleCm: 120,
  hotAisleCm: 60,
  containment: 'cold', // real AI halls contain the cold aisle; without it the reference hall recirculates to ~40 °C at baseline
  raisedFloor: true,
  tileAirflow: 1.0, // high-flow grate tiles
  returnAirflow: 1.5,
  rowSettings: DEFAULT_ROW_SETTINGS.map((row) => ({ ...row })),
  units: perimeterUnitsFor(22, 18),
  vents: [],
  cdus: [
    { id: 'CDU-01', x: 4.6, z: 8.4, coolantSupplyC: 30, pumpPercent: 100 },
    { id: 'CDU-02', x: 16.4, z: 8.4, coolantSupplyC: 30, pumpPercent: 100 },
  ],
  chillerYard: [
    { id: 'CH-01', x: 3, z: -1.8 },
    { id: 'CH-02', x: 6, z: -1.8 },
  ],
  redundancy: 'N+1',
  economizer: false,
  economizerThresholdC: 10,
  siteCity: 'ashburn',
  siteDate: '2025-07-15',
  weatherHour: 15,
  outdoorTempC: 32,
  weather: null,
  extraRacks: [],
  removedRackIds: [],
};

export function freshBuilderState(): BuilderState {
  return {
    ...DEFAULT_BUILDER,
    rowSettings: DEFAULT_BUILDER.rowSettings.map((row) => ({ ...row })),
    units: DEFAULT_BUILDER.units.map((unit) => ({ ...unit })),
    vents: [],
    cdus: DEFAULT_BUILDER.cdus.map((cdu) => ({ ...cdu })),
    chillerYard: DEFAULT_BUILDER.chillerYard.map((chiller) => ({ ...chiller })),
    extraRacks: [],
    removedRackIds: [],
  };
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

export const RACK_W = 0.6;
export const RACK_D = 1.2;
export const RACK_H = 2.2;

function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

export interface RowGeometry {
  rows: number;
  pairs: number;
  rowPitch: number;
  rowWidth: number;
  blockDepth: number;
  startX: number;
  startZ: number;
  cold: number;
  hot: number;
  spacing: number;
  rowZ: (row: number) => number;
  rowFacing: (row: number) => Facing;
}

export function rowGeometry(state: Pick<BuilderState, 'width' | 'depth' | 'rows' | 'racksPerRow' | 'spacingCm' | 'aisleCm' | 'hotAisleCm'>): RowGeometry {
  const spacing = Math.max(0, state.spacingCm) / 100;
  const cold = Math.max(0.2, state.aisleCm) / 100;
  const hot = Math.max(0, state.hotAisleCm) / 100;
  const rows = Math.max(1, Math.round(state.rows));
  const racksPerRow = Math.max(1, Math.round(state.racksPerRow));
  const pairs = Math.ceil(rows / 2);
  const rowPitch = 2 * RACK_D + cold + hot;
  const rowWidth = racksPerRow * RACK_W + (racksPerRow - 1) * spacing;
  const blockDepth = rows % 2 === 0 ? (pairs - 1) * rowPitch + 2 * RACK_D + cold : (pairs - 1) * rowPitch + RACK_D;
  const startX = (state.width - rowWidth) / 2;
  const startZ = Math.max(2.4, (state.depth - blockDepth) / 2);
  const rowZ = (row: number) => {
    const pair = Math.floor(row / 2);
    const within = row % 2;
    return startZ + pair * rowPitch + (within === 0 ? 0 : RACK_D + cold);
  };
  const rowFacing = (row: number): Facing => (row % 2 === 0 ? '+z' : '-z');
  return { rows, pairs, rowPitch, rowWidth, blockDepth, startX, startZ, cold, hot, spacing, rowZ, rowFacing };
}

export interface LayoutProblem {
  code: string;
  message: string;
}

export function validateBuilderState(state: BuilderState): LayoutProblem[] {
  const problems: LayoutProblem[] = [];
  const geo = rowGeometry(state);
  if (state.width < 8 || state.depth < 8) problems.push({ code: 'room', message: 'Room must be at least 8 m × 8 m.' });
  if (geo.rowWidth > state.width - 2.4) problems.push({ code: 'width', message: `Racks span ${geo.rowWidth.toFixed(1)} m — wider than the ${state.width} m hall allows (max ${(state.width - 2.4).toFixed(1)} m).` });
  if (geo.blockDepth > state.depth - 4.4) problems.push({ code: 'depth', message: `Row block is ${geo.blockDepth.toFixed(1)} m deep — deeper than the ${state.depth} m hall allows (max ${(state.depth - 4.4).toFixed(1)} m).` });
  if (state.units.length === 0) problems.push({ code: 'units', message: 'Place at least one CRAH/CRAC air unit.' });
  if (state.chillerYard.length === 0) problems.push({ code: 'chillers', message: 'Place at least one chiller in the outdoor yard.' });
  if (state.containment === 'hot' && geo.hot < 0.05) problems.push({ code: 'hot-aisle', message: 'Hot-aisle containment needs a hot aisle wider than 0 cm.' });
  if (state.rows % 2 === 1 && state.containment === 'cold' && state.rows < 2) problems.push({ code: 'cold-aisle', message: 'Cold-aisle containment needs a facing row pair.' });
  const rackCount = state.rows * state.racksPerRow - state.removedRackIds.length + state.extraRacks.length;
  if (rackCount < 1) problems.push({ code: 'racks', message: 'The hall needs at least one rack.' });
  return problems;
}

// ---------------------------------------------------------------------------
// Chiller plant sizing (shared by buildLayout and the builder UI)
// ---------------------------------------------------------------------------

export interface ChillerPlanRow {
  id: string;
  x: number;
  z: number;
  capacityKw: number;
  status: 'running' | 'standby';
}

export interface ChillerPlan {
  itLoadKw: number;
  running: number;
  standby: number;
  capacityPerChillerKw: number;
  totalRunningKw: number;
  rows: ChillerPlanRow[];
}

export function chillerPlan(state: BuilderState): ChillerPlan {
  const geo = rowGeometry(state);
  let itLoadKw = 0;
  const removed = new Set(state.removedRackIds);
  for (let row = 0; row < geo.rows; row++) {
    const cfg = state.rowSettings[row] ?? DEFAULT_ROW;
    const preset = HARDWARE_PRESETS[cfg.preset] ?? HARDWARE_PRESETS.h100_air;
    for (let col = 0; col < state.racksPerRow; col++) {
      if (removed.has(rackId(row, col))) continue;
      itLoadKw += preset.rackKw * clamp(cfg.utilization, 0, 100) / 100;
    }
  }
  for (const rack of state.extraRacks) {
    const preset = HARDWARE_PRESETS[rack.preset] ?? HARDWARE_PRESETS.h100_air;
    itLoadKw += preset.rackKw * clamp(rack.utilization, 0, 100) / 100;
  }
  const total = state.chillerYard.length;
  const running = total === 0 ? 0 : state.redundancy === 'N' ? total : state.redundancy === 'N+1' ? Math.max(1, total - 1) : Math.max(1, Math.ceil(total / 2));
  // Size each running chiller for peak IT load × 1.3 (air + liquid + fans margin), rounded up to 50 kW.
  const capacityPerChillerKw = running > 0 ? Math.max(100, Math.ceil((Math.max(itLoadKw, 50) * 1.3) / running / 50) * 50) : 0;
  const rows = state.chillerYard.map((chiller, index) => ({
    id: chiller.id,
    x: chiller.x,
    z: chiller.z,
    capacityKw: capacityPerChillerKw,
    status: index < running ? ('running' as const) : ('standby' as const),
  }));
  return { itLoadKw, running, standby: total - running, capacityPerChillerKw, totalRunningKw: capacityPerChillerKw * running, rows };
}

function rackId(row: number, col: number): string {
  return `R${row + 1}-${String(col + 1).padStart(2, '0')}`;
}

function loopLayoutsFor(state: BuilderState, anyLiquid: boolean): Array<{ id: string; coolantMassKg: number; coolantSupplyC: number; pumpPercent: number }> {
  if (state.cdus.length > 0) {
    return state.cdus.map((cdu) => ({
      id: cdu.id,
      coolantMassKg: 3500,
      coolantSupplyC: clamp(cdu.coolantSupplyC, 10, 50),
      pumpPercent: clamp(cdu.pumpPercent, 0, 150),
    }));
  }
  if (anyLiquid) return [{ id: 'CDU-01', coolantMassKg: 3500, coolantSupplyC: 30, pumpPercent: 100 }];
  return [];
}

function nearestCduId(state: BuilderState, loops: Array<{ id: string }>, x: number, z: number): string | undefined {
  if (loops.length === 0) return undefined;
  if (state.cdus.length === 0) return loops[0].id;
  let best = state.cdus[0];
  let bestDistance = Infinity;
  for (const cdu of state.cdus) {
    const distance = Math.hypot(cdu.x - x, cdu.z - z);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = cdu;
    }
  }
  return best.id;
}

// ---------------------------------------------------------------------------
// State -> packages/sim Layout
// ---------------------------------------------------------------------------

export function buildLayout(state: BuilderState, airUnitsOverride?: AirUnitLayout[]): Layout {
  const geo = rowGeometry(state);
  const { rows, pairs, rowPitch, rowWidth, startX, startZ, cold, hot, spacing, rowZ, rowFacing } = geo;
  const width = state.width;
  const height = state.height;
  const depth = state.depth;
  // Voxel grid extent (createRoom rounds to the nearest 0.5 m cell).
  const gridW = Math.max(0.5, Math.round(width / 0.5) * 0.5);
  const gridD = Math.max(0.5, Math.round(depth / 0.5) * 0.5);
  const removed = new Set(state.removedRackIds);
  const rowConfigs: RowConfig[] = [];
  for (let row = 0; row < rows; row++) rowConfigs.push(state.rowSettings[row] ?? DEFAULT_ROW);
  const anyLiquid = rowConfigs.some((cfg) => (HARDWARE_PRESETS[cfg.preset] ?? HARDWARE_PRESETS.h100_air).liquidFraction > 0)
    || state.extraRacks.some((rack) => (HARDWARE_PRESETS[rack.preset] ?? HARDWARE_PRESETS.h100_air).liquidFraction > 0);
  const loops = loopLayoutsFor(state, anyLiquid);

  const racks: RackLayout[] = [];
  for (let row = 0; row < rows; row++) {
    const cfg = rowConfigs[row];
    const preset = HARDWARE_PRESETS[cfg.preset] ?? HARDWARE_PRESETS.h100_air;
    const utilization = clamp(cfg.utilization, 0, 100) / 100;
    const facing = rowFacing(row);
    const z = rowZ(row);
    for (let col = 0; col < state.racksPerRow; col++) {
      const id = rackId(row, col);
      if (removed.has(id)) continue;
      const x = startX + col * (RACK_W + spacing);
      racks.push({
        id,
        pos: [x, 0, z],
        size: [RACK_W, RACK_H, RACK_D],
        facing,
        kw: preset.rackKw,
        utilization,
        liquidFraction: preset.liquidFraction,
        airflow: preset.airflow,
        gpus: preset.gpus,
        preset: preset.id,
        priority: cfg.priority,
        ...(preset.liquidFraction > 0 ? { cdu: nearestCduId(state, loops, x + RACK_W / 2, z + RACK_D / 2) } : {}),
      });
    }
  }
  for (const rack of state.extraRacks) {
    const preset = HARDWARE_PRESETS[rack.preset] ?? HARDWARE_PRESETS.h100_air;
    const x = clamp(rack.x, 0, Math.max(0, width - RACK_W));
    const z = clamp(rack.z, 0, Math.max(0, depth - RACK_D));
    racks.push({
      id: rack.id,
      pos: [x, 0, z],
      size: [RACK_W, RACK_H, RACK_D],
      facing: rack.facing,
      kw: preset.rackKw,
      utilization: clamp(rack.utilization, 0, 100) / 100,
      liquidFraction: preset.liquidFraction,
      airflow: preset.airflow,
      gpus: preset.gpus,
      preset: preset.id,
      priority: rack.priority,
      ...(preset.liquidFraction > 0 ? { cdu: nearestCduId(state, loops, x + RACK_W / 2, z + RACK_D / 2) } : {}),
    });
  }

  // Air units
  const airUnits: AirUnitLayout[] = airUnitsOverride ?? state.units.map((unit) => {
    const model = AIR_UNIT_MODELS[unit.model] ?? AIR_UNIT_MODELS[DEFAULT_UNIT_MODEL];
    const [sx, sy, sz] = model.size;
    return {
      id: unit.id,
      pos: [
        clamp(unit.x, 0.5, Math.max(0.5, gridW - sx - 0.5)),
        0,
        clamp(unit.z, 0.5, Math.max(0.5, gridD - sz - 0.5)),
      ] as Vec3,
      size: [sx, Math.min(sy, height), sz] as Vec3,
      facing: unit.facing,
      airflow: model.airflow,
      capacityKw: model.capacityKw,
      fanKw: model.fanKw,
      supplySetpointC: clamp(unit.supplySetpointC, 10, 35),
      fanPercent: clamp(unit.fanPercent, 0, 150),
    };
  });

  // Vents: automatic perforated tiles in every cold aisle + operator-placed tiles/returns.
  const vents: VentLayout[] = [];
  if (state.raisedFloor) {
    for (let pair = 0; pair < pairs; pair++) {
      if (2 * pair >= rows) continue;
      const zFront = startZ + pair * rowPitch + RACK_D;
      const tileZ = clamp(zFront + (cold - 0.6) / 2, 0.05, Math.max(0.05, depth - 0.65));
      for (let col = 0; col < state.racksPerRow; col += 2) {
        const x = startX + col * (RACK_W + spacing);
        vents.push({
          id: `TILE-${pair + 1}-${col + 1}`,
          kind: 'supply',
          pos: [clamp(x, 0, Math.max(0, gridW - 0.6)), 0, tileZ],
          size: [0.6, 0.12, 0.6],
          airflow: Math.max(0, state.tileAirflow),
        });
      }
    }
  }
  for (const vent of state.vents) {
    const airflow = Math.max(0, vent.airflow);
    if (vent.kind === 'supply') {
      vents.push({
        id: vent.id,
        kind: 'supply',
        pos: [clamp(vent.x - 0.3, 0, Math.max(0, gridW - 0.6)), 0, clamp(vent.z - 0.3, 0, Math.max(0, gridD - 0.6))],
        size: [0.6, 0.12, 0.6],
        airflow,
      });
    } else {
      vents.push({
        id: vent.id,
        kind: 'return',
        pos: [clamp(vent.x - 0.3, 0, Math.max(0, gridW - 0.6)), Math.max(0, height - 0.5), clamp(vent.z - 0.3, 0, Math.max(0, gridD - 0.6))],
        size: [0.6, 0.12, 0.6],
        airflow,
      });
    }
  }

  // Containment roofs (blocked cells in the solver).
  const containment: Array<{ pos: Vec3; size: Vec3 }> = [];
  if (state.containment === 'cold') {
    for (let pair = 0; pair < pairs; pair++) {
      if (2 * pair + 1 >= rows) continue;
      const zFront = startZ + pair * rowPitch + RACK_D;
      containment.push({ pos: [startX - 0.08, RACK_H, zFront], size: [rowWidth + 0.16, 0.18, cold] });
    }
  } else if (state.containment === 'hot' && hot > 0.05) {
    for (let pair = 0; pair < pairs - 1; pair++) {
      if (2 * pair + 2 >= rows) continue;
      const zBack = startZ + pair * rowPitch + 2 * RACK_D + cold;
      containment.push({ pos: [startX - 0.08, RACK_H, zBack], size: [rowWidth + 0.16, 0.18, hot] });
    }
  }

  // Chiller plant
  const plan = chillerPlan(state);
  const chillers: ChillerLayout[] = plan.rows.map((row) => ({ id: row.id, capacityKw: row.capacityKw, status: row.status }));

  return {
    name: state.name || 'Custom AI hall',
    room: { width, height, depth },
    cellSize: 0.5,
    ambientC: 22,
    outdoorTempC: state.outdoorTempC,
    racks,
    airUnits,
    vents,
    containment,
    cduLoops: loops,
    chillers,
    economizer: { enabled: state.economizer, thresholdC: state.economizerThresholdC },
  };
}

// ---------------------------------------------------------------------------
// Reference hall (default floor) + backwards-compatible helpers
// ---------------------------------------------------------------------------

/**
 * Reference AI hall: four paired rows of eight DGX H100-class racks.
 *
 * Modeled on the scalable-unit / rack-row organization in NVIDIA's public
 * "DGX SuperPOD Reference Architecture Featuring NVIDIA DGX H100" (2023):
 * https://docs.nvidia.com/dgx-superpod/reference-architecture-scalable-infrastructure-h100/latest/index.html
 *
 * This is an engineering visualization inspired by that reference, not a claim
 * to reproduce a specific facility. Dimensions, CRAH positions and capacities
 * are explicit assumptions in this demo layout.
 */
export function createReferenceHall(): Layout {
  return buildLayout(freshBuilderState());
}

/** Legacy helper: perimeter CRAH layout as packages/sim AirUnitLayout entries. */
export function perimeterAirUnits(config: Pick<BuilderState, 'width' | 'depth'>): AirUnitLayout[] {
  return perimeterUnitsFor(config.width, config.depth).map((unit) => {
    const model = AIR_UNIT_MODELS[unit.model] ?? AIR_UNIT_MODELS[DEFAULT_UNIT_MODEL];
    return {
      id: unit.id,
      pos: [unit.x, 0, unit.z] as Vec3,
      size: [...model.size] as Vec3,
      facing: unit.facing,
      airflow: model.airflow,
      capacityKw: model.capacityKw,
      fanKw: model.fanKw,
      supplySetpointC: unit.supplySetpointC,
      fanPercent: unit.fanPercent,
    };
  });
}

// ---------------------------------------------------------------------------
// Best-effort conversion of an arbitrary Layout JSON back into builder state
// (used when loading a plain floor JSON saved elsewhere or a preset layout).
// ---------------------------------------------------------------------------

function inferPreset(kw: number, liquidFraction: number | undefined): string {
  let best = 'h100_air';
  let bestScore = Infinity;
  for (const preset of Object.values(HARDWARE_PRESETS)) {
    const score = Math.abs(preset.rackKw - kw) / 40 + Math.abs(preset.liquidFraction - (liquidFraction ?? preset.liquidFraction)) * 4;
    if (score < bestScore) {
      bestScore = score;
      best = preset.id;
    }
  }
  return best;
}

function nearestAirModel(airflow: number, capacityKw: number): string {
  let best = DEFAULT_UNIT_MODEL;
  let bestScore = Infinity;
  for (const model of Object.values(AIR_UNIT_MODELS)) {
    const score = Math.abs(Math.log((airflow + 0.01) / model.airflow)) + Math.abs(Math.log((capacityKw + 1) / model.capacityKw));
    if (score < bestScore) {
      bestScore = score;
      best = model.id;
    }
  }
  return best;
}

export function builderStateFromLayout(layout: Layout): BuilderState {
  const width = layout.room.width;
  const height = layout.room.height;
  const depth = layout.room.depth;
  const base = freshBuilderState();
  const state: BuilderState = {
    ...base,
    name: layout.name ?? 'Custom AI hall',
    width,
    height,
    depth,
    outdoorTempC: layout.outdoorTempC ?? 25,
    weather: null,
    raisedFloor: false,
    containment: 'none',
    units: [],
    vents: [],
    cdus: [],
    chillerYard: [],
    extraRacks: [],
    removedRackIds: [],
    rowSettings: [],
  };

  // --- infer row grid from rack positions -----------------------------------
  const groups = new Map<string, RackLayout[]>();
  for (const rack of layout.racks) {
    const key = `${rack.pos[2].toFixed(2)}|${rack.facing}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(rack);
  }
  const ordered = [...groups.values()].sort((a, b) => a[0].pos[2] - b[0].pos[2] || a[0].pos[0] - b[0].pos[0]);
  const rows = Math.max(1, ordered.length);
  const racksPerRow = Math.max(1, ...ordered.map((group) => group.length));
  let spacingCm = base.spacingCm;
  for (const group of ordered) {
    if (group.length >= 2) {
      const xs = group.map((rack) => rack.pos[0]).sort((a, b) => a - b);
      spacingCm = Math.max(0, Math.round((xs[1] - xs[0] - RACK_W) * 100));
      break;
    }
  }
  let aisleCm = base.aisleCm;
  let hotAisleCm = base.hotAisleCm;
  for (let i = 0; i + 1 < ordered.length; i++) {
    const a = ordered[i];
    const b = ordered[i + 1];
    if (a[0].facing === '+z' && b[0].facing === '-z') {
      const value = Math.round((b[0].pos[2] - (a[0].pos[2] + RACK_D)) * 100);
      if (value >= 20) aisleCm = value;
    }
    if (a[0].facing === '-z' && b[0].facing === '+z') {
      const value = Math.round((b[0].pos[2] - (a[0].pos[2] + RACK_D)) * 100);
      if (value >= 0) hotAisleCm = value;
    }
  }
  // Geometry below mirrors rowGeometry() with the inferred inputs.
  state.rows = rows;
  state.racksPerRow = racksPerRow;
  state.spacingCm = spacingCm;
  state.aisleCm = aisleCm;
  state.hotAisleCm = hotAisleCm;
  const geo = rowGeometry(state);
  const expectedPosition = (row: number, col: number): [number, number] => [geo.startX + col * (RACK_W + geo.spacing), geo.rowZ(row)];

  const rowSettings: RowConfig[] = [];
  for (let row = 0; row < rows; row++) {
    const group = ordered[row] ?? [];
    const first = group[0];
    if (first) {
      rowSettings.push({
        preset: first.preset && HARDWARE_PRESETS[first.preset] ? first.preset : inferPreset(first.kw, first.liquidFraction),
        utilization: Math.round((first.utilization ?? 1) * 100),
        priority: first.priority ?? 'training',
      });
    } else {
      rowSettings.push({ ...DEFAULT_ROW });
    }
  }
  state.rowSettings = rowSettings;

  const presentGenerated = new Set<string>();
  const allGeneratedIds: string[] = [];
  for (let row = 0; row < rows; row++) for (let col = 0; col < racksPerRow; col++) allGeneratedIds.push(rackId(row, col));

  for (const rack of layout.racks) {
    const match = /^R(\d+)-(\d+)$/.exec(rack.id);
    let generated = false;
    if (match) {
      const row = Number(match[1]) - 1;
      const col = Number(match[2]) - 1;
      if (row >= 0 && row < rows && col >= 0 && col < racksPerRow) {
        const [ex, ez] = expectedPosition(row, col);
        if (Math.abs(ex - rack.pos[0]) < 0.06 && Math.abs(ez - rack.pos[2]) < 0.06) {
          generated = true;
          presentGenerated.add(rack.id);
        }
      }
    }
    if (!generated) {
      state.extraRacks.push({
        id: rack.id,
        x: rack.pos[0],
        z: rack.pos[2],
        facing: rack.facing,
        preset: rack.preset && HARDWARE_PRESETS[rack.preset] ? rack.preset : inferPreset(rack.kw, rack.liquidFraction),
        utilization: Math.round((rack.utilization ?? 1) * 100),
        priority: rack.priority ?? 'training',
      });
    }
  }
  state.removedRackIds = allGeneratedIds.filter((id) => !presentGenerated.has(id));

  // --- air units -------------------------------------------------------------
  state.units = layout.airUnits.map((unit) => ({
    id: unit.id,
    x: unit.pos[0],
    z: unit.pos[2],
    model: nearestAirModel(unit.airflow ?? 2, unit.capacityKw ?? 150),
    facing: unit.facing,
    supplySetpointC: unit.supplySetpointC ?? 18,
    fanPercent: unit.fanPercent ?? 100,
  }));

  // --- vents -----------------------------------------------------------------
  const vents = layout.vents ?? [];
  const autoTiles = vents.length > 0 && vents.every((vent) => vent.kind === 'supply' && /^TILE-\d+-\d+$/.test(vent.id));
  state.raisedFloor = autoTiles;
  const placedVents = autoTiles ? [] : vents;
  state.vents = placedVents.map((vent) => ({
    id: vent.id,
    kind: vent.kind,
    x: vent.pos[0] + vent.size[0] / 2,
    z: vent.pos[2] + vent.size[2] / 2,
    airflow: vent.airflow ?? 0,
  }));
  if (placedVents.length > 0) {
    const supply = placedVents.find((vent) => vent.kind === 'supply');
    const ret = placedVents.find((vent) => vent.kind === 'return');
    if (supply && supply.airflow) state.tileAirflow = supply.airflow;
    if (ret && ret.airflow) state.returnAirflow = ret.airflow;
  }

  // --- containment -----------------------------------------------------------
  const boxes = layout.containment ?? [];
  if (boxes.length > 0) {
    let hotHits = 0;
    let coldHits = 0;
    for (const box of boxes) {
      const center = box.pos[2] + box.size[2] / 2;
      for (let pair = 0; pair < geo.pairs; pair++) {
        const coldStart = geo.startZ + pair * geo.rowPitch + RACK_D;
        if (center >= coldStart - 0.1 && center <= coldStart + geo.cold + 0.1) coldHits++;
        const hotStart = geo.startZ + pair * geo.rowPitch + 2 * RACK_D + geo.cold;
        if (geo.hot > 0.05 && center >= hotStart - 0.1 && center <= hotStart + geo.hot + 0.1) hotHits++;
      }
    }
    state.containment = hotHits > coldHits ? 'hot' : 'cold';
  }

  // --- CDUs ------------------------------------------------------------------
  state.cdus = (layout.cduLoops ?? []).map((loop, index) => ({
    id: loop.id,
    x: clamp(1.2 + index * 1.5, 0.5, Math.max(0.5, width - 1.5)),
    z: Math.max(0.5, depth - 1.5),
    coolantSupplyC: loop.coolantSupplyC ?? 30,
    pumpPercent: loop.pumpPercent ?? 100,
  }));

  // --- chillers --------------------------------------------------------------
  const chillers = layout.chillers ?? [];
  state.chillerYard = chillers.map((chiller, index) => ({ id: chiller.id, x: 2 + index * 2.4, z: -1.8 }));
  const standby = chillers.filter((chiller) => chiller.status === 'standby').length;
  state.redundancy = chillers.length <= 1 || standby === 0 ? 'N' : standby === 1 ? 'N+1' : '2N';
  state.economizer = layout.economizer?.enabled ?? false;
  state.economizerThresholdC = layout.economizer?.thresholdC ?? 10;
  return state;
}

// ---------------------------------------------------------------------------
// Action phrasing (race panel)
// ---------------------------------------------------------------------------

export function formatAction(action: import('@acdc/sim').Action): string {
  switch (action.type) {
    case 'start_backup':
      return `Start backup chiller ${action.chiller_id}`;
    case 'set_fan':
      return `Set ${action.unit} fans to ${action.percent}%`;
    case 'set_supply':
      return `Set ${action.unit} supply to ${action.celsius} °C`;
    case 'power_cap':
      return `Cap ${action.racks.length} rack${action.racks.length === 1 ? '' : 's'} at ${action.percent}% power`;
    case 'migrate_jobs':
      return `Migrate ${action.kw} kW from ${action.from_racks.join(', ')} to ${action.to}`;
    case 'shed':
      return `Shed ${action.racks.length} non-critical rack${action.racks.length === 1 ? '' : 's'}`;
    case 'coolant_flow':
      return `Set ${action.cdu} coolant flow to ${action.percent}%`;
    case 'economizer':
      return `${action.on ? 'Enable' : 'Disable'} economizer`;
  }
}
