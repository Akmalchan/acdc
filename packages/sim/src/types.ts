/**
 * AC/DC thermal solver — data model.
 *
 * Coordinate convention: x = width (east), y = height (up), z = depth (south).
 * All lengths in metres, temperatures in °C, power in kW unless a field name
 * says otherwise. The same units are used in the UI, the server and the bench.
 */

export type Vec3 = [number, number, number];
export type Facing = '+x' | '-x' | '+z' | '-z';
export type RackPriority = 'critical' | 'training' | 'batch';
export type RackStatus = 'ok' | 'warning' | 'throttling' | 'tripped';

// ---------------------------------------------------------------------------
// Layout — what the operator builds / loads (pure JSON, saved & sent to server)
// ---------------------------------------------------------------------------

export interface RackLayout {
  id: string;
  /** Min corner of the rack box, metres. */
  pos: Vec3;
  /** [width x, height y, depth z] in metres. Default 0.6 × 2.2 × 1.2. */
  size?: Vec3;
  /** Direction the rack FRONT faces (the cold aisle). Air enters front, exits back. */
  facing: Facing;
  /** Rated IT power at 100 % utilization, kW. */
  kw: number;
  /** 0..1, default 1. */
  utilization?: number;
  /** Fraction of heat removed by the direct-to-chip liquid loop, 0..1, default 0. */
  liquidFraction?: number;
  /** Rack fan flow, m³/s. Default sized for a 20 K rise across the rack. */
  airflow?: number;
  /** GPU count. Default from preset or 8. */
  gpus?: number;
  priority?: RackPriority;
  /** Hardware preset id from constants.HARDWARE_PRESETS (metadata + defaults). */
  preset?: string;
  /** CDU loop id for the liquid share. Defaults to the first loop. */
  cdu?: string;
}

export interface AirUnitLayout {
  id: string;
  /** Min corner, metres. */
  pos: Vec3;
  /** [width x, height y, depth z] in metres. */
  size: Vec3;
  /** Supply blows out of the face in this direction; return is the opposite face. */
  facing: Facing;
  /** Airflow at 100 % fan, m³/s. Default 2.0. */
  airflow?: number;
  /** Sensible cooling capacity at 100 % capacity, kW. Default 150. */
  capacityKw?: number;
  /** Fan electrical power at 100 % speed, kW. Default 15. */
  fanKw?: number;
  /** Supply air temperature setpoint, °C. Default 18. */
  supplySetpointC?: number;
  /** Fan speed percent, 0..150. Default 100. */
  fanPercent?: number;
}

export interface VentLayout {
  id: string;
  kind: 'supply' | 'return';
  pos: Vec3;
  size: Vec3;
  /** Volumetric flow, m³/s. Default 0. */
  airflow?: number;
}

export interface CduLoopLayout {
  id: string;
  /** Coolant mass in the loop (CDU + piping + cold plates), kg. Default 2000. */
  coolantMassKg?: number;
  /** Coolant supply setpoint from the CDU, °C. Default 32. */
  coolantSupplyC?: number;
  /** Pump speed percent, 0..150. Default 100. */
  pumpPercent?: number;
  /**
   * Reserved for per-loop chiller assignment. The current plant model is one
   * shared chilled-water plant: all running chillers serve all loads.
   */
  chillerIds?: string[];
}

export interface ChillerLayout {
  id: string;
  /** Nominal cooling capacity, kW. Default 1000. */
  capacityKw?: number;
  status?: 'running' | 'standby' | 'failed';
}

export interface EconomizerLayout {
  enabled: boolean;
  /** Free-cooling capacity, kW. Default: sum of chiller nominal capacities. */
  capacityKw?: number;
  /** Free cooling is available when outdoor temp ≤ this, °C. Default 10. */
  thresholdC?: number;
}

export interface Thresholds {
  recommendedMinC: number;
  recommendedMaxC: number;
  allowableMaxC: number;
  shutdownC: number;
  coolantMaxInletC: number;
  coolantShutdownC: number;
}

export interface Layout {
  name?: string;
  /** Room interior dimensions [width x, height y, depth z] in metres. */
  room: { width: number; height: number; depth: number };
  /** Voxel size, metres. Default 0.5. */
  cellSize?: number;
  /** Initial room air temperature, °C. Default 22. */
  ambientC?: number;
  /** Outdoor air temperature driving chillers/economizer, °C. Default 25. */
  outdoorTempC?: number;
  racks: RackLayout[];
  airUnits: AirUnitLayout[];
  vents?: VentLayout[];
  /** Blocked boxes (containment roofs/walls, pillars). */
  containment?: Array<{ pos: Vec3; size: Vec3 }>;
  cduLoops?: CduLoopLayout[];
  chillers?: ChillerLayout[];
  economizer?: EconomizerLayout;
  thresholds?: Partial<Thresholds>;
}

// ---------------------------------------------------------------------------
// Actions — the only things an AI plan or an operator can do to a live room
// ---------------------------------------------------------------------------

export type Action =
  | { type: 'migrate_jobs'; from_racks: string[]; to: string; kw: number }
  | { type: 'power_cap'; racks: string[]; percent: number }
  | { type: 'set_fan'; unit: string; percent: number }
  | { type: 'set_supply'; unit: string; celsius: number }
  | { type: 'economizer'; on: boolean }
  | { type: 'start_backup'; chiller_id: string }
  | { type: 'shed'; racks: string[] }
  | { type: 'coolant_flow'; cdu: string; percent: number };

export interface Plan {
  rationale?: string;
  actions: Action[];
}

// ---------------------------------------------------------------------------
// Runtime state
// ---------------------------------------------------------------------------

export interface RackState {
  id: string;
  /** Cell ranges occupied by the rack (inclusive). */
  ix0: number;
  ix1: number;
  iy0: number;
  iy1: number;
  iz0: number;
  iz1: number;
  /** Air cells on the intake (front) and exhaust (back) faces. */
  frontCells: Int32Array;
  exhaustCells: Int32Array;
  /** Rated IT power, kW (changed by migrate_jobs). */
  kw: number;
  utilization: number;
  liquidFraction: number;
  /** Rack fan flow, m³/s. */
  airflow: number;
  gpus: number;
  priority: RackPriority;
  preset?: string;
  cdu?: string;
  /** Multiplier from power_cap, 0..1. */
  powerCap: number;
  shed: boolean;
  /** Current effective IT power, kW. */
  powerKw: number;
  /** Liquid share of powerKw, kW. */
  liquidPowerKw: number;
  /** Air share of powerKw, kW. */
  airPowerKw: number;
  /** Health. */
  inletTempC: number;
  status: RackStatus;
  lostFraction: number;
  tripped: boolean;
  overAllowable: boolean;
  gpuMinutesLost: number;
  maxInletTempC: number;
}

export interface AirUnitState {
  id: string;
  ix0: number;
  ix1: number;
  iy0: number;
  iy1: number;
  iz0: number;
  iz1: number;
  supplyCells: Int32Array;
  returnCells: Int32Array;
  /** Airflow at 100 % fan, m³/s. */
  airflowNominal: number;
  fanPercent: number;
  capacityKw: number;
  fanKw: number;
  supplySetpointC: number;
  /** Current airflow, m³/s. */
  airflow: number;
  /** Last measured return temperature, °C. */
  returnTempC: number;
  /** Effective supply temperature after capacity limit, °C. */
  supplyTempC: number;
  /** Heat removed this step, kW. */
  removedKw: number;
}

export interface VentState {
  id: string;
  kind: 'supply' | 'return';
  cells: Int32Array;
  airflow: number;
}

export interface LoopState {
  id: string;
  coolantMassKg: number;
  coolantSupplyC: number;
  pumpPercent: number;
  chillerIds?: string[];
  coolantTempC: number;
  liquidLoadKw: number;
  /** Plant cooling allocated to this loop this step, kW. */
  chillerAvailableKw: number;
  /** Heat actually removed from the loop this step, kW. */
  removedKw: number;
}

export interface ChillerState {
  id: string;
  capacityKw: number;
  status: 'running' | 'standby' | 'failed';
}

export interface Room {
  layout: Layout;
  cell: number;
  nx: number;
  ny: number;
  nz: number;
  nCells: number;
  /** 1 if the cell holds air, 0 if solid (rack, air unit, containment). */
  air: Uint8Array;
  /** Air temperature, °C, per cell (solid cells unused). */
  T: Float64Array;
  /** Scratch buffers used by step() (double-buffered advection/diffusion). */
  Ttmp: Float64Array;
  Ttmp2: Float64Array;
  /** Scratch: per-cell supply flow while combining supply/exhaust boundary cells. */
  supplyFlowScratch: Float64Array;
  /** Potential φ, m²/s. */
  phi: Float64Array;
  /** Velocity u = −∇φ, m/s, per cell. */
  ux: Float64Array;
  uy: Float64Array;
  uz: Float64Array;
  /** Boundary mass flows per cell, m³/s. */
  qSupply: Float64Array;
  qReturn: Float64Array;
  qRackIn: Float64Array;
  qRackOut: Float64Array;
  /** Floor/ceiling vent flows per cell, m³/s (supply vents and return grilles). */
  qVentSupply: Float64Array;
  qVentReturn: Float64Array;
  racks: RackState[];
  airUnits: AirUnitState[];
  vents: VentState[];
  loops: LoopState[];
  chillers: ChillerState[];
  economizer: { enabled: boolean; capacityKw?: number; thresholdC: number };
  thresholds: Thresholds;
  outdoorTempC: number;
  ambientC: number;
  timeSec: number;
  /** Flow / velocity / SL stencil must be recomputed before the next step. */
  dirtyFlow: boolean;
  /** dt used to build the cached SL stencil. */
  stencilDt: number;
  /** Cached semi-Lagrangian stencil (8 corners per cell). */
  slIdx: Int32Array;
  slW: Float64Array;
  /** Cached air-neighbour list for diffusion (up to 6 per cell). */
  nbIdx: Int32Array;
  nbCount: Uint8Array;
  airCellCount: number;
  airVolumeM3: number;
  /** Uniform δT applied by the last step's energy-conservation projection, K. */
  energyCorrectionK: number;
  /** Energy / compute accumulators since createRoom. */
  heatAddedJ: number;
  heatRemovedJ: number;
  gpuMinutesLost: number;
  energyKwh: number;
  itEnergyKwh: number;
  coolingEnergyKwh: number;
}

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------

export interface Violation {
  rack: string;
  minute: number;
  inletC: number;
  kind: 'over_allowable' | 'trip';
  message: string;
}

export interface TimelineSample {
  minute: number;
  maxInletC: number;
  meanInletC: number;
  racksOverAllowable: number;
  racksTripped: number;
  maxCoolantC: number;
  heatAddedKw: number;
  heatRemovedKw: number;
}

export interface RackOutcome {
  id: string;
  inletC: number;
  maxInletC: number;
  status: RackStatus;
  tripped: boolean;
  overAllowable: boolean;
  gpuMinutesLost: number;
  powerKw: number;
}

export interface Score {
  /** Lower is better: 1000×tripped + 100×over_allowable + GPU-minutes lost + 0.1×energy kWh. */
  total: number;
  racksTripped: number;
  racksOverAllowable: number;
  gpuMinutesLost: number;
  energyKwh: number;
}

export interface Outcome {
  minutes: number;
  safe: boolean;
  score: Score;
  racksTripped: number;
  racksOverAllowable: number;
  gpuMinutesLost: number;
  energyKwh: number;
  heatAddedJ: number;
  heatRemovedJ: number;
  violations: Violation[];
  racks: RackOutcome[];
  timeline: TimelineSample[];
}

/** Compact JSON state for the LLM (PLAN §2.8 / §3). */
export interface StateSummary {
  tSec: number;
  outdoorC: number;
  ambientC: number;
  racks: Array<{
    id: string;
    inletC: number;
    status: RackStatus;
    kw: number;
    ratedKw: number;
    gpus: number;
    priority: RackPriority;
    liquid: number;
    cdu?: string;
    overAllowable: boolean;
  }>;
  airUnits: Array<{
    id: string;
    fanPercent: number;
    airflowM3s: number;
    supplySetpointC: number;
    supplyTempC: number;
    returnTempC: number;
    capacityKw: number;
    removedKw: number;
  }>;
  loops: Array<{
    id: string;
    coolantC: number;
    liquidLoadKw: number;
    chillerAvailableKw: number;
    removedKw: number;
    pumpPercent: number;
    coolantMaxInletC: number;
  }>;
  chillers: Array<{ id: string; status: string; capacityKw: number }>;
  economizer: { enabled: boolean; active: boolean; thresholdC: number };
  totals: {
    itKw: number;
    heatAddedKw: number;
    heatRemovedKw: number;
    gpuMinutesLost: number;
    racksOverAllowable: number;
    racksTripped: number;
    energyKwh: number;
  };
}
