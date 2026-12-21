import { AIR_CP, AIR_DENSITY, createRoom, type Layout, type RackState, type Room } from '../src';

/** Thresholds high enough that rack health does not interfere with physics checks. */
export const NO_TRIP_LIMITS = {
  recommendedMinC: -50,
  recommendedMaxC: 100,
  allowableMaxC: 100,
  shutdownC: 200,
  coolantMaxInletC: 100,
  coolantShutdownC: 200,
};

/** One 10 kW air-cooled rack facing a CRAH unit across a short aisle. */
export function oneRackLayout(over: Partial<Layout> = {}): Layout {
  return {
    name: 'one-rack',
    room: { width: 8, height: 4, depth: 10 },
    cellSize: 0.5,
    ambientC: 22,
    outdoorTempC: 25,
    thresholds: NO_TRIP_LIMITS,
    racks: [{ id: 'R1', pos: [3.6, 0, 4.8], facing: '+z', kw: 10, airflow: 0.42, gpus: 8 }],
    airUnits: [
      {
        id: 'AHU-1',
        pos: [3.5, 0, 7.5],
        size: [1.0, 2.0, 1.0],
        facing: '-z',
        airflow: 2.0,
        capacityKw: 150,
        fanKw: 5,
        supplySetpointC: 18,
      },
    ],
    ...over,
  };
}

/**
 * A small air-cooled room with `nRows` rows of 2 racks (default 4 racks),
 * facing one CRAH unit. `depth` lets a test scale the room's air volume.
 */
export function smallAirRoom(depth = 10, rackKw = 10, extra: Partial<Layout> = {}): Layout {
  const racks: Layout['racks'] = [];
  for (let col = 0; col < 4; col++) {
    racks.push({
      id: `R${col + 1}`,
      pos: [1.6 + col * 1.2, 0, 4.8],
      facing: '+z',
      kw: rackKw,
      airflow: (rackKw / 10) * 0.42,
      gpus: 8,
    });
  }
  return {
    name: `small-air-${depth}`,
    room: { width: 8, height: 4, depth },
    cellSize: 0.5,
    ambientC: 22,
    outdoorTempC: 25,
    thresholds: NO_TRIP_LIMITS,
    racks,
    airUnits: [
      {
        id: 'AHU-1',
        pos: [1.5, 0, 7.5],
        size: [4.0, 2.0, 1.0],
        facing: '-z',
        airflow: 2.0,
        capacityKw: 150,
        fanKw: 5,
        supplySetpointC: 18,
      },
    ],
    ...extra,
  };
}

/** Two GB300-class liquid racks on one CDU loop + one air unit for the residual heat. */
export function liquidRoom(over: Partial<Layout> = {}): Layout {
  return {
    name: 'liquid',
    room: { width: 8, height: 4, depth: 10 },
    cellSize: 0.5,
    ambientC: 22,
    outdoorTempC: 25,
    racks: [
      { id: 'G1', pos: [1.6, 0, 4.8], facing: '+z', kw: 140, liquidFraction: 0.95, airflow: 0.55, gpus: 72, preset: 'gb300_liquid', cdu: 'cdu-1' },
      { id: 'G2', pos: [3.6, 0, 4.8], facing: '+z', kw: 140, liquidFraction: 0.95, airflow: 0.55, gpus: 72, preset: 'gb300_liquid', cdu: 'cdu-1' },
    ],
    airUnits: [
      {
        id: 'AHU-1',
        pos: [1.5, 0, 7.5],
        size: [4.0, 2.0, 1.0],
        facing: '-z',
        airflow: 2.0,
        capacityKw: 150,
        fanKw: 5,
        supplySetpointC: 18,
      },
    ],
    cduLoops: [{ id: 'cdu-1', coolantMassKg: 2000, coolantSupplyC: 32 }],
    chillers: [
      { id: 'chiller-1', capacityKw: 1000, status: 'running' },
      { id: 'chiller-2', capacityKw: 1000, status: 'standby' },
    ],
    ...over,
  };
}

export function meanTemp(room: Room, cells: Int32Array): number {
  let s = 0;
  for (let i = 0; i < cells.length; i++) s += room.T[cells[i]];
  return s / cells.length;
}

export function rack(room: Room, id: string): RackState {
  const r = room.racks.find((x) => x.id === id);
  if (!r) throw new Error(`no rack ${id}`);
  return r;
}

export function sumAirT(room: Room): number {
  let s = 0;
  for (let i = 0; i < room.nCells; i++) if (room.air[i]) s += room.T[i];
  return s;
}

/** Rack exhaust minus inlet temperature rise expected from P = ṁ·cp·ΔT. */
export function expectedRackDeltaT(kw: number, airflowM3s: number): number {
  return (kw * 1000) / (AIR_DENSITY * AIR_CP * airflowM3s);
}

export function defaultRoom(layout: Layout): Room {
  return createRoom(layout);
}
