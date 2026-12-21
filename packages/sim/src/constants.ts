/**
 * Every physical constant and modelling assumption in one place, with sources.
 * If a number here is an assumption rather than a published value, it says so.
 */

/** Air density at ~20 °C, sea level. Standard value (ASHRAE Fundamentals). kg/m³ */
export const AIR_DENSITY = 1.2;
/** Specific heat of dry air at constant pressure. ASHRAE Fundamentals. J/(kg·K) */
export const AIR_CP = 1005;
/** Volumetric heat capacity of air, ρ·cp. J/(m³·K) */
export const AIR_HEAT_CAPACITY_PER_M3 = AIR_DENSITY * AIR_CP;

/**
 * Effective turbulent diffusivity of air in a room.
 * ASSUMPTION: lumped molecular + turbulent mixing. Molecular diffusivity of air
 * is ~2.2e-5 m²/s; indoor turbulent mixing is orders of magnitude higher.
 * 0.02 m²/s is a conservative value that keeps explicit diffusion stable at
 * dt = 1 s and dx = 0.5 m (D·dt/dx² = 0.08).
 */
export const AIR_DIFFUSIVITY = 0.02;

/** Default solver time step. seconds */
export const DEFAULT_DT = 1;

/** Default voxel cell size for the benchmark / headless solver. metres */
export const DEFAULT_CELL_M = 0.5;
/** Finer cell size for the live browser view (if fast enough). metres */
export const LIVE_CELL_M = 0.25;

/** Potential-flow (Laplace) solver: SOR relaxation factor and iteration cap. */
export const POTENTIAL_FLOW_OMEGA = 1.7;
export const POTENTIAL_FLOW_ITERATIONS = 200;
/** Convergence tolerance on max |Δφ| per iteration (units: m²/s). */
export const POTENTIAL_FLOW_TOLERANCE = 1e-7;

/** Default rack geometry: 600 mm wide × 1200 mm deep × 2200 mm tall. metres */
export const DEFAULT_RACK_SIZE_M: [number, number, number] = [0.6, 2.2, 1.2];

/**
 * Rack fan flow when a rack does not specify one: sized so the rack's air-side
 * heat gives a ~20 K temperature rise across the rack. m³/s
 */
export const DEFAULT_RACK_DELTA_T_K = 20;

// ---------------------------------------------------------------------------
// Rack health thresholds
// ---------------------------------------------------------------------------

/**
 * ASHRAE TC 9.9, Thermal Guidelines for Data Processing Environments,
 * Fifth Edition (2021), Class A1:
 * - Recommended envelope: 18–27 °C inlet.
 * - Allowable envelope: 15–32 °C inlet.
 * These are equipment inlet limits, not supply-air setpoints.
 */
export const RECOMMENDED_MIN_C = 18;
export const RECOMMENDED_MAX_C = 27;
export const ALLOWABLE_MAX_C = 32;

/**
 * ASSUMPTION: inlet temperature at which a server shuts itself down to protect
 * silicon. Common server BMC shutdown thresholds sit around 42–50 °C.
 */
export const SHUTDOWN_C = 42;

/**
 * ASSUMPTION: a rack that tripped on over-temperature restarts automatically
 * once its inlet has fallen this far below the ASHRAE A1 allowable limit (and,
 * for liquid-cooled racks, the coolant is back under its max inlet). Servers
 * and BMCs auto-restart after a protective over-temp shutdown; the margin
 * gives hysteresis so racks do not flap around the trip threshold. °C
 */
export const RACK_RESTART_BELOW_ALLOWABLE_K = 2;

/** Default GPUs per rack when a rack does not specify. */
export const DEFAULT_GPUS_PER_RACK = 8;

/**
 * ASSUMPTION: maximum fraction of power/compute cut by throttling before the
 * shutdown threshold is reached. GPUs throttle clocks/TDP (to roughly 30 % of
 * rated power) rather than switching off completely; at the shutdown threshold
 * the rack trips and loses 100 %.
 */
export const THROTTLE_MAX_POWER_CUT = 0.7;

// ---------------------------------------------------------------------------
// Hardware presets (PLAN §2.5). Values are approximate, from public specs.
// ---------------------------------------------------------------------------

export interface HardwarePreset {
  id: string;
  label: string;
  /** Rated IT power per GPU, W. */
  wattsPerGpu: number;
  /** Typical full-rack IT power, kW. */
  rackKw: number;
  /** GPUs in the rack. */
  gpus: number;
  /** Fraction of rack heat removed by liquid (direct-to-chip), 0..1. */
  liquidFraction: number;
  /** Rack fan airflow, m³/s. */
  airflow: number;
  /** Source note. */
  source: string;
}

export const HARDWARE_PRESETS: Record<string, HardwarePreset> = {
  h100_air: {
    id: 'h100_air',
    label: 'H100 (DGX H100-class, air)',
    wattsPerGpu: 700,
    rackKw: 40,
    gpus: 32,
    liquidFraction: 0,
    airflow: 1.66,
    source:
      'NVIDIA DGX H100 datasheet: SXM H100 up to 700 W TDP, 8-GPU system ~10.2 kW; 40 kW rack ~ 32 GPUs, all air-cooled.',
  },
  b200_air: {
    id: 'b200_air',
    label: 'B200-class (air)',
    wattsPerGpu: 1000,
    rackKw: 60,
    gpus: 32,
    liquidFraction: 0,
    airflow: 2.5,
    source:
      'NVIDIA Blackwell B200 up to 1000 W TDP; 60 kW air-cooled rack (~32 GPUs). Values approximate.',
  },
  b200_liquid: {
    id: 'b200_liquid',
    label: 'B200-class (air/liquid)',
    wattsPerGpu: 1000,
    rackKw: 120,
    gpus: 72,
    liquidFraction: 0.85,
    airflow: 0.75,
    source:
      'NVIDIA GB200 NVL72-class: 72 GPUs, ~120 kW rack, direct-to-chip liquid with residual air heat. Values approximate.',
  },
  gb300_liquid: {
    id: 'gb300_liquid',
    label: 'GB300 NVL72-class (mostly liquid)',
    wattsPerGpu: 1400,
    rackKw: 140,
    gpus: 72,
    liquidFraction: 0.95,
    airflow: 0.55,
    source:
      'NVIDIA GB300 NVL72: 72 Blackwell Ultra GPUs at ~1400 W, ~130–140 kW rack, predominantly liquid-cooled with small residual air load.',
  },
};

// ---------------------------------------------------------------------------
// Air handling units (CRAH/CRAC) — defaults
// ---------------------------------------------------------------------------

/**
 * ASSUMPTION: default CRAH fan electrical power at 100 % speed, kW.
 * Used for energy accounting (fan affinity law: P ∝ speed³).
 */
export const DEFAULT_AIR_UNIT_FAN_KW = 15;
/** ASSUMPTION: default CRAH sensible cooling capacity, kW. */
export const DEFAULT_AIR_UNIT_CAPACITY_KW = 150;
/** ASSUMPTION: default CRAH airflow, m³/s (2.0 m³/s ≈ 4,240 CFM). */
export const DEFAULT_AIR_UNIT_AIRFLOW = 2.0;
/**
 * ASSUMPTION: default supply-air setpoint, °C. ASHRAE's 18–27 °C recommended
 * envelope applies at server inlets; it does not prescribe a supply setpoint.
 */
export const DEFAULT_SUPPLY_SETPOINT_C = 18;

// ---------------------------------------------------------------------------
// Liquid cooling loop (direct-to-chip) — default assumptions
// ---------------------------------------------------------------------------

/** ASSUMPTION: specific heat of water-like coolant; glycol mixtures differ. J/(kg·K) */
export const COOLANT_CP = 4180;
/**
 * ASSUMPTION: coolant mass in one CDU loop (CDU reservoir + piping + cold
 * plates), kg. Sets the thermal inertia C_loop = mass × COOLANT_CP.
 */
export const DEFAULT_COOLANT_MASS_KG = 2000;
/** Coolant supply setpoint from the CDU, °C. */
export const DEFAULT_COOLANT_SUPPLY_C = 32;
/**
 * NVIDIA cites coolant supply (inlet) temperatures up to 45 °C for the newest
 * systems. Above this GPUs throttle; above COOLANT_SHUTDOWN_C they shut down.
 * (PLAN §2.3; treated as an assumption for this model.)
 */
export const COOLANT_MAX_INLET_C = 45;
export const COOLANT_SHUTDOWN_C = 50;
/**
 * ASSUMPTION: after a coolant over-temperature trip, the CDU must be this far
 * below the max inlet temperature before the loop is allowed to restart racks
 * (hysteresis against trip/restart flapping on an undersized plant). °C
 */
export const COOLANT_RESTART_BELOW_MAX_INLET_K = 5;

// ---------------------------------------------------------------------------
// Chiller plant — simple engineering model, ASSUMPTIONS
// ---------------------------------------------------------------------------

/** ASSUMPTION: rated COP of a generic chiller at 35 °C outdoor; not a vendor curve. */
export const CHILLER_COP_RATED = 4.0;
/** Outdoor temperature at which the chiller is rated, °C. */
export const CHILLER_RATED_OUTDOOR_C = 35;
/**
 * Chiller capacity derate: capacity factor = 1 − DERATE_PER_K × (T_out − 35),
 * clamped to [0.25, 1.1]. ASSUMPTION: ~0.8 %/K typical air-cooled chiller derate.
 */
export const CHILLER_DERATE_PER_K = 0.008;
/** Economizer free cooling available when outdoor temp is at or below this, °C. */
export const ECONOMIZER_THRESHOLD_C = 10;
/** Default chiller nominal capacity when a layout does not specify one, kW. */
export const DEFAULT_CHILLER_CAPACITY_KW = 1000;
/** ASSUMPTION: CDU pump electrical power at 100 % speed, kW (affinity law ∝ speed³). */
export const DEFAULT_COOLANT_PUMP_KW = 5;
