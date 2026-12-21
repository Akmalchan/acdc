import {
  AIR_DENSITY,
  AIR_CP,
  COOLANT_MAX_INLET_C,
  COOLANT_SHUTDOWN_C,
  DEFAULT_CELL_M,
  DEFAULT_CHILLER_CAPACITY_KW,
  DEFAULT_COOLANT_MASS_KG,
  DEFAULT_COOLANT_SUPPLY_C,
  DEFAULT_GPUS_PER_RACK,
  DEFAULT_RACK_DELTA_T_K,
  DEFAULT_RACK_SIZE_M,
  DEFAULT_SUPPLY_SETPOINT_C,
  DEFAULT_AIR_UNIT_AIRFLOW,
  DEFAULT_AIR_UNIT_CAPACITY_KW,
  DEFAULT_AIR_UNIT_FAN_KW,
  ECONOMIZER_THRESHOLD_C,
  HARDWARE_PRESETS,
  ALLOWABLE_MAX_C,
  RECOMMENDED_MAX_C,
  RECOMMENDED_MIN_C,
  SHUTDOWN_C,
} from './constants';
import type {
  AirUnitLayout,
  AirUnitState,
  ChillerLayout,
  ChillerState,
  Facing,
  Layout,
  LoopState,
  RackState,
  Room,
  Thresholds,
  Vec3,
} from './types';

/** Flat cell index: ix + nx * (iy + ny * iz). */
export function cellIndex(room: Pick<Room, 'nx' | 'ny'>, ix: number, iy: number, iz: number): number {
  return ix + room.nx * (iy + room.ny * iz);
}

export function cellCenter(room: Pick<Room, 'cell'>, ix: number, iy: number, iz: number): Vec3 {
  return [(ix + 0.5) * room.cell, (iy + 0.5) * room.cell, (iz + 0.5) * room.cell];
}

/**
 * Map a box to the inclusive range of cells whose centres lie inside it.
 * If the box is thinner than a cell, fall back to the cell containing its centre.
 */
export function boxToCells(
  room: Pick<Room, 'cell' | 'nx' | 'ny' | 'nz'>,
  pos: Vec3,
  size: Vec3,
): { ix0: number; ix1: number; iy0: number; iy1: number; iz0: number; iz1: number } {
  const eps = 1e-6;
  const range = (min: number, len: number, n: number): [number, number] => {
    const max = min + len;
    let i0 = Math.ceil((min - eps) / room.cell - 0.5);
    let i1 = Math.floor((max + eps) / room.cell - 0.5);
    if (i0 > i1) {
      const c = Math.floor((min + max) / 2 / room.cell);
      i0 = c;
      i1 = c;
    }
    return [Math.max(0, Math.min(n - 1, i0)), Math.max(0, Math.min(n - 1, i1))];
  };
  const [ix0, ix1] = range(pos[0], size[0], room.nx);
  const [iy0, iy1] = range(pos[1], size[1], room.ny);
  const [iz0, iz1] = range(pos[2], size[2], room.nz);
  return { ix0, ix1, iy0, iy1, iz0, iz1 };
}

/** Air cells on the face of a box in direction `facing`, and on the opposite face. */
function faceCells(
  room: Pick<Room, 'cell' | 'nx' | 'ny' | 'nz' | 'air'>,
  box: { ix0: number; ix1: number; iy0: number; iy1: number; iz0: number; iz1: number },
  facing: Facing,
): { front: Int32Array; back: Int32Array } {
  const front: number[] = [];
  const back: number[] = [];
  const { nx, ny, nz, air } = room;
  const push = (arr: number[], ix: number, iy: number, iz: number) => {
    if (ix < 0 || ix >= nx || iy < 0 || iy >= ny || iz < 0 || iz >= nz) return;
    const c = cellIndex(room, ix, iy, iz);
    if (air[c]) arr.push(c);
  };
  if (facing === '+z' || facing === '-z') {
    const fz = facing === '+z' ? box.iz1 + 1 : box.iz0 - 1;
    const bz = facing === '+z' ? box.iz0 - 1 : box.iz1 + 1;
    for (let iy = box.iy0; iy <= box.iy1; iy++) {
      for (let ix = box.ix0; ix <= box.ix1; ix++) {
        push(front, ix, iy, fz);
        push(back, ix, iy, bz);
      }
    }
  } else {
    const fx = facing === '+x' ? box.ix1 + 1 : box.ix0 - 1;
    const bx = facing === '+x' ? box.ix0 - 1 : box.ix1 + 1;
    for (let iy = box.iy0; iy <= box.iy1; iy++) {
      for (let iz = box.iz0; iz <= box.iz1; iz++) {
        push(front, fx, iy, iz);
        push(back, bx, iy, iz);
      }
    }
  }
  return { front: Int32Array.from(front), back: Int32Array.from(back) };
}

function defaultThresholds(layout: Layout): Thresholds {
  return {
    recommendedMinC: RECOMMENDED_MIN_C,
    recommendedMaxC: RECOMMENDED_MAX_C,
    allowableMaxC: ALLOWABLE_MAX_C,
    shutdownC: SHUTDOWN_C,
    coolantMaxInletC: COOLANT_MAX_INLET_C,
    coolantShutdownC: COOLANT_SHUTDOWN_C,
    ...(layout.thresholds ?? {}),
  };
}

/** Rack fan flow when not specified: sized for a 20 K rise at the air-side heat load. */
export function defaultRackAirflow(kw: number, liquidFraction: number): number {
  const airW = kw * 1000 * (1 - liquidFraction);
  if (airW <= 0) return 0.1; // liquid-only rack still needs a little fan flow for sensors
  return airW / (AIR_DENSITY * AIR_CP * DEFAULT_RACK_DELTA_T_K);
}

/**
 * Build a runtime room from a layout.
 * Defaults: cell 0.5 m, ambient 22 °C, outdoor 25 °C, one running 1000 kW chiller.
 */
export function createRoom(layout: Layout): Room {
  const cell = layout.cellSize ?? DEFAULT_CELL_M;
  const nx = Math.max(1, Math.round(layout.room.width / cell));
  const ny = Math.max(1, Math.round(layout.room.height / cell));
  const nz = Math.max(1, Math.round(layout.room.depth / cell));
  const nCells = nx * ny * nz;
  const ambientC = layout.ambientC ?? 22;

  const room: Room = {
    layout,
    cell,
    nx,
    ny,
    nz,
    nCells,
    air: new Uint8Array(nCells).fill(1),
    T: new Float64Array(nCells).fill(ambientC),
    Ttmp: new Float64Array(nCells).fill(ambientC),
    Ttmp2: new Float64Array(nCells).fill(ambientC),
    supplyFlowScratch: new Float64Array(nCells),
    phi: new Float64Array(nCells),
    ux: new Float64Array(nCells),
    uy: new Float64Array(nCells),
    uz: new Float64Array(nCells),
    qSupply: new Float64Array(nCells),
    qReturn: new Float64Array(nCells),
    qRackIn: new Float64Array(nCells),
    qRackOut: new Float64Array(nCells),
    qVentSupply: new Float64Array(nCells),
    qVentReturn: new Float64Array(nCells),
    racks: [],
    airUnits: [],
    vents: [],
    loops: [],
    chillers: [],
    economizer: {
      enabled: layout.economizer?.enabled ?? false,
      capacityKw: layout.economizer?.capacityKw,
      thresholdC: layout.economizer?.thresholdC ?? ECONOMIZER_THRESHOLD_C,
    },
    thresholds: defaultThresholds(layout),
    outdoorTempC: layout.outdoorTempC ?? 25,
    ambientC,
    timeSec: 0,
    dirtyFlow: true,
    stencilDt: NaN,
    slIdx: new Int32Array(0),
    slW: new Float64Array(0),
    nbIdx: new Int32Array(0),
    nbCount: new Uint8Array(0),
    airCellCount: 0,
    airVolumeM3: 0,
    energyCorrectionK: 0,
    heatAddedJ: 0,
    heatRemovedJ: 0,
    gpuMinutesLost: 0,
    energyKwh: 0,
    itEnergyKwh: 0,
    coolingEnergyKwh: 0,
  };

  // --- chillers & loops -----------------------------------------------------
  const chillerLayouts: ChillerLayout[] =
    layout.chillers && layout.chillers.length > 0
      ? layout.chillers
      : [{ id: 'chiller-1', capacityKw: DEFAULT_CHILLER_CAPACITY_KW, status: 'running' }];
  room.chillers = chillerLayouts.map<ChillerState>((c) => ({
    id: c.id,
    capacityKw: c.capacityKw ?? DEFAULT_CHILLER_CAPACITY_KW,
    status: c.status ?? 'running',
  }));

  const loopLayouts = [...(layout.cduLoops ?? [])];
  const hasLiquid = layout.racks.some((r) => (r.liquidFraction ?? 0) > 0);
  if (loopLayouts.length === 0 && hasLiquid) {
    loopLayouts.push({ id: 'loop-1' });
  }
  room.loops = loopLayouts.map<LoopState>((l) => {
    const supplyC = l.coolantSupplyC ?? DEFAULT_COOLANT_SUPPLY_C;
    return {
      id: l.id,
      coolantMassKg: l.coolantMassKg ?? DEFAULT_COOLANT_MASS_KG,
      coolantSupplyC: supplyC,
      pumpPercent: l.pumpPercent ?? 100,
      chillerIds: l.chillerIds,
      coolantTempC: supplyC,
      liquidLoadKw: 0,
      chillerAvailableKw: 0,
      removedKw: 0,
    };
  });
  const defaultLoopId = room.loops.length > 0 ? room.loops[0].id : undefined;

  // --- solid geometry: racks, air units, containment -------------------------
  for (const rl of layout.racks) {
    const size = rl.size ?? DEFAULT_RACK_SIZE_M;
    const box = boxToCells(room, rl.pos, size);
    for (let iz = box.iz0; iz <= box.iz1; iz++)
      for (let iy = box.iy0; iy <= box.iy1; iy++)
        for (let ix = box.ix0; ix <= box.ix1; ix++) room.air[cellIndex(room, ix, iy, iz)] = 0;
  }
  for (const ul of layout.airUnits) {
    const box = boxToCells(room, ul.pos, ul.size);
    for (let iz = box.iz0; iz <= box.iz1; iz++)
      for (let iy = box.iy0; iy <= box.iy1; iy++)
        for (let ix = box.ix0; ix <= box.ix1; ix++) room.air[cellIndex(room, ix, iy, iz)] = 0;
  }
  for (const c of layout.containment ?? []) {
    const box = boxToCells(room, c.pos, c.size);
    for (let iz = box.iz0; iz <= box.iz1; iz++)
      for (let iy = box.iy0; iy <= box.iy1; iy++)
        for (let ix = box.ix0; ix <= box.ix1; ix++) room.air[cellIndex(room, ix, iy, iz)] = 0;
  }

  // --- racks -----------------------------------------------------------------
  for (const rl of layout.racks) {
    const size = rl.size ?? DEFAULT_RACK_SIZE_M;
    const box = boxToCells(room, rl.pos, size);
    const { front, back } = faceCells(room, box, rl.facing);
    const preset = rl.preset ? HARDWARE_PRESETS[rl.preset] : undefined;
    const liquidFraction = clamp01(rl.liquidFraction ?? preset?.liquidFraction ?? 0);
    const kw = rl.kw;
    const utilization = clamp01(rl.utilization ?? 1);
    const airflow = rl.airflow ?? (preset ? preset.airflow * (kw / preset.rackKw) : defaultRackAirflow(kw, liquidFraction));
    const rs: RackState = {
      id: rl.id,
      ...box,
      frontCells: front,
      exhaustCells: back,
      kw,
      utilization,
      liquidFraction,
      airflow: Math.max(0, airflow),
      gpus: rl.gpus ?? preset?.gpus ?? DEFAULT_GPUS_PER_RACK,
      priority: rl.priority ?? 'training',
      preset: rl.preset,
      cdu: liquidFraction > 0 ? (rl.cdu ?? defaultLoopId) : undefined,
      powerCap: 1,
      shed: false,
      powerKw: kw * utilization,
      liquidPowerKw: kw * utilization * liquidFraction,
      airPowerKw: kw * utilization * (1 - liquidFraction),
      inletTempC: ambientC,
      status: 'ok',
      lostFraction: 0,
      tripped: false,
      overAllowable: false,
      gpuMinutesLost: 0,
      maxInletTempC: ambientC,
    };
    if (rs.cdu && !room.loops.some((l) => l.id === rs.cdu)) {
      throw new Error(`rack ${rs.id} references unknown CDU loop ${rs.cdu}`);
    }
    room.racks.push(rs);
  }

  // --- air units ---------------------------------------------------------------
  for (const ul of layout.airUnits) {
    room.airUnits.push(buildAirUnit(room, ul));
  }

  // --- vents (perforated floor tiles / return grilles) -------------------------
  for (const vl of layout.vents ?? []) {
    const box = boxToCells(room, vl.pos, vl.size);
    const cells: number[] = [];
    for (let iz = box.iz0; iz <= box.iz1; iz++)
      for (let iy = box.iy0; iy <= box.iy1; iy++)
        for (let ix = box.ix0; ix <= box.ix1; ix++) {
          const c = cellIndex(room, ix, iy, iz);
          if (room.air[c]) cells.push(c);
        }
    room.vents.push({
      id: vl.id,
      kind: vl.kind,
      cells: Int32Array.from(cells),
      airflow: vl.airflow ?? 0,
    });
  }

  // --- grid-wide caches ----------------------------------------------------------
  room.airCellCount = 0;
  for (let i = 0; i < nCells; i++) if (room.air[i]) room.airCellCount++;
  room.airVolumeM3 = room.airCellCount * cell * cell * cell;
  buildNeighbors(room);

  return room;
}

function buildAirUnit(room: Room, ul: AirUnitLayout): AirUnitState {
  const box = boxToCells(room, ul.pos, ul.size);
  const { front, back } = faceCells(room, box, ul.facing);
  if (front.length === 0 || back.length === 0) {
    throw new Error(`air unit ${ul.id} must have both supply and return faces inside the room`);
  }
  return {
    id: ul.id,
    ...box,
    supplyCells: front,
    returnCells: back,
    airflowNominal: ul.airflow ?? DEFAULT_AIR_UNIT_AIRFLOW,
    fanPercent: ul.fanPercent ?? 100,
    capacityKw: ul.capacityKw ?? DEFAULT_AIR_UNIT_CAPACITY_KW,
    fanKw: ul.fanKw ?? DEFAULT_AIR_UNIT_FAN_KW,
    supplySetpointC: ul.supplySetpointC ?? DEFAULT_SUPPLY_SETPOINT_C,
    airflow: 0,
    returnTempC: room.ambientC,
    supplyTempC: ul.supplySetpointC ?? DEFAULT_SUPPLY_SETPOINT_C,
    removedKw: 0,
  };
}

/** Precompute the up-to-6 air neighbours of every air cell for diffusion. */
function buildNeighbors(room: Room): void {
  const { nx, ny, nz, air, nCells } = room;
  room.nbIdx = new Int32Array(nCells * 6).fill(-1);
  room.nbCount = new Uint8Array(nCells);
  for (let iz = 0; iz < nz; iz++) {
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const c = ix + nx * (iy + ny * iz);
        if (!air[c]) continue;
        let k = 0;
        const add = (x: number, y: number, z: number) => {
          if (x < 0 || x >= nx || y < 0 || y >= ny || z < 0 || z >= nz) return;
          const n = x + nx * (y + ny * z);
          if (air[n]) room.nbIdx[c * 6 + k++] = n;
        };
        add(ix - 1, iy, iz);
        add(ix + 1, iy, iz);
        add(ix, iy - 1, iz);
        add(ix, iy + 1, iz);
        add(ix, iy, iz - 1);
        add(ix, iy, iz + 1);
        room.nbCount[c] = k;
      }
    }
  }
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/** Deep clone a room (typed arrays copied) — used by fastForward. */
export function cloneRoom(room: Room): Room {
  return structuredClone(room);
}
