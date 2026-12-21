import { describe, expect, it } from 'vitest';
import {
  applyAction,
  applyPlan,
  createRoom,
  fastForward,
  score,
  snapshot,
  step,
  type Layout,
} from '../src';
import { liquidRoom, oneRackLayout, rack, smallAirRoom } from './helpers';

describe('actions', () => {
  it('power_cap scales rack power, shed turns it off', () => {
    const room = createRoom(oneRackLayout());
    const r = rack(room, 'R1');
    applyAction(room, { type: 'power_cap', racks: ['R1'], percent: 50 });
    step(room);
    expect(r.powerKw).toBeCloseTo(5, 5);
    expect(r.airPowerKw).toBeCloseTo(5, 5);
    applyAction(room, { type: 'shed', racks: ['R1'] });
    step(room);
    expect(r.powerKw).toBe(0);
    expect(r.airPowerKw).toBe(0);
  });

  it('migrate_jobs moves load from source racks to a target rack or hall_A', () => {
    const room = createRoom(smallAirRoom(10, 10));
    applyAction(room, { type: 'migrate_jobs', from_racks: ['R1', 'R2'], to: 'R3', kw: 6 });
    // 6 kW total moved: 3 kW from each of R1 and R2, all onto R3.
    expect(rack(room, 'R1').kw).toBeCloseTo(7, 9);
    expect(rack(room, 'R2').kw).toBeCloseTo(7, 9);
    expect(rack(room, 'R3').kw).toBeCloseTo(16, 9);
    expect(rack(room, 'R4').kw).toBeCloseTo(10, 9);

    applyAction(room, { type: 'migrate_jobs', from_racks: ['R3'], to: 'hall_A', kw: 4 });
    // 4 kW from R3 spread over the other three racks.
    expect(rack(room, 'R3').kw).toBeCloseTo(12, 9);
    expect(rack(room, 'R1').kw).toBeCloseTo(7 + 4 / 3, 9);
  });

  it('set_fan changes airflow and the velocity field; set_supply changes supply temp', () => {
    const room = createRoom(oneRackLayout());
    step(room);
    const q100 = room.airUnits[0].airflow;
    const uBefore = Math.max(...Array.from(room.ux, Math.abs));
    applyAction(room, { type: 'set_fan', unit: 'AHU-1', percent: 50 });
    expect(room.dirtyFlow).toBe(true);
    step(room);
    expect(room.airUnits[0].airflow).toBeCloseTo(q100 * 0.5, 9);
    const uAfter = Math.max(...Array.from(room.ux, Math.abs));
    expect(Math.abs(uAfter - uBefore) / uBefore).toBeGreaterThan(0.1);

    applyAction(room, { type: 'set_supply', unit: 'AHU-1', celsius: 15 });
    step(room);
    expect(room.airUnits[0].supplySetpointC).toBe(15);
    expect(room.airUnits[0].supplyTempC).toBeCloseTo(15, 1);
  });

  it('economizer and coolant_flow toggle plant behaviour', () => {
    const room = createRoom(liquidRoom());
    expect(room.economizer.enabled).toBe(false);
    applyAction(room, { type: 'economizer', on: true });
    expect(room.economizer.enabled).toBe(true);
    applyAction(room, { type: 'coolant_flow', cdu: 'cdu-1', percent: 40 });
    expect(room.loops[0].pumpPercent).toBe(40);
  });

  it('throws on unknown ids instead of silently ignoring', () => {
    const room = createRoom(oneRackLayout());
    expect(() => applyAction(room, { type: 'power_cap', racks: ['nope'], percent: 50 })).toThrow(/unknown rack/);
    expect(() => applyAction(room, { type: 'set_fan', unit: 'nope', percent: 50 })).toThrow(/unknown air unit/);
    expect(() => applyAction(room, { type: 'coolant_flow', cdu: 'nope', percent: 50 })).toThrow(/unknown CDU/);
    expect(() => applyAction(room, { type: 'start_backup', chiller_id: 'nope' })).toThrow(/unknown chiller/);
    expect(() => applyPlan(room, [{ type: 'set_fan', unit: 'nope', percent: 10 }])).toThrow();
  });
});

describe('fastForward + score', () => {
  it('do-nothing after a chiller trip fails; power_cap + shed keeps racks under allowable', () => {
    const layout: Layout = smallAirRoom(10, 20, {
      thresholds: undefined,
      // One chiller, 20 kW — far below the 80 kW of rack load.
      chillers: [{ id: 'chiller-1', capacityKw: 20, status: 'running' }],
    });
    const room = createRoom(layout);
    const doNothing = fastForward(room, [], 30);
    expect(doNothing.safe).toBe(false);
    expect(doNothing.racksOverAllowable).toBeGreaterThan(0);
    expect(doNothing.violations.length).toBeGreaterThan(0);
    expect(doNothing.violations[0].message).toMatch(/rack R\d at .* °C at minute/);

    // Cut load to 25 % on two racks and shed two: total IT load 20 kW, within
    // the 20 kW chiller's 21.6 kW capacity at 25 °C outdoor.
    const plan = [
      { type: 'power_cap' as const, racks: ['R1', 'R2'], percent: 25 },
      { type: 'shed' as const, racks: ['R3', 'R4'] },
    ];
    const rescued = fastForward(room, plan, 30);
    expect(rescued.safe).toBe(true);
    expect(rescued.racksOverAllowable).toBe(0);
    expect(rescued.racksTripped).toBe(0);
    expect(rescued.score.total).toBeLessThan(doNothing.score.total);
    // Shed racks lose all compute; power-capped racks keep theirs.
    expect(rescued.racks.find((r) => r.id === 'R3')!.powerKw).toBe(0);
    expect(rescued.racks.find((r) => r.id === 'R1')!.powerKw).toBeCloseTo(5, 3);
    // energy for the horizon: IT 2×5 kW × 0.5 h = 5 kWh plus cooling.
    expect(rescued.energyKwh).toBeGreaterThan(5);
    expect(rescued.energyKwh).toBeLessThan(30);
    expect(rescued.timeline.length).toBeGreaterThan(25);
    expect(rescued.timeline[rescued.timeline.length - 1].minute).toBe(30);
  });

  it('score formula matches PLAN §3.2', () => {
    const s = score({ racksTripped: 2, racksOverAllowable: 5, gpuMinutesLost: 30, energyKwh: 400 });
    expect(s.total).toBe(1000 * 2 + 100 * 5 + 30 + 0.1 * 400);
  });

  it('snapshot is compact, JSON-serialisable and carries what a model needs', () => {
    const room = createRoom(liquidRoom());
    for (let i = 0; i < 10; i++) step(room);
    const snap = snapshot(room);
    const text = JSON.stringify(snap);
    expect(text.length).toBeLessThan(6000);
    expect(snap.racks).toHaveLength(2);
    expect(snap.racks[0].inletC).toBeGreaterThan(0);
    expect(snap.loops[0].coolantC).toBeGreaterThanOrEqual(32);
    expect(snap.chillers.map((c) => c.id)).toEqual(['chiller-1', 'chiller-2']);
    expect(snap.totals.racksOverAllowable).toBe(0);
    expect(JSON.parse(text)).toEqual(snap);
  });

  it('does not mutate the input room', () => {
    const room = createRoom(oneRackLayout());
    const before = { timeSec: room.timeSec, fan: room.airUnits[0].fanPercent, t0: room.T[0] };
    fastForward(room, [{ type: 'set_fan', unit: 'AHU-1', percent: 50 }], 1);
    expect(room.timeSec).toBe(before.timeSec);
    expect(room.airUnits[0].fanPercent).toBe(before.fan);
    expect(room.T[0]).toBe(before.t0);
    expect(() => fastForward(room, [{ type: 'set_fan', unit: 'nope', percent: 0 } as never], 1)).toThrow(/unknown air unit/);
  });
});

describe('performance', () => {
  it('30-min fast-forward of a 48-rack room takes < 1 s', () => {
    const layout = build48RackRoom();
    const room = createRoom(layout);
    expect(room.racks).toHaveLength(48);
    // Warm up JIT a little on a clone.
    fastForward(room, [], 1);
    const t0 = performance.now();
    const out = fastForward(room, [], 30);
    const ms = performance.now() - t0;
    console.log(`48-rack 30-min fast-forward: ${ms.toFixed(0)} ms (cells=${room.nCells}, tripped=${out.racksTripped})`);
    expect(out.minutes).toBe(30);
    expect(ms).toBeLessThan(1000);
  });
});

/** 2 rows × 24 H100-class air racks (10 kW each here), 8 CRAH units, 16×4×10 m room. */
export function build48RackRoom(): Layout {
  const racks: Layout['racks'] = [];
  for (let i = 0; i < 24; i++) {
    const x = 0.5 + i * 0.6;
    racks.push({ id: `A${i + 1}`, pos: [x, 0, 2.4], facing: '+z', kw: 10, airflow: 0.42, gpus: 8 });
    racks.push({ id: `B${i + 1}`, pos: [x, 0, 6.4], facing: '-z', kw: 10, airflow: 0.42, gpus: 8 });
  }
  const airUnits: Layout['airUnits'] = [];
  for (let k = 0; k < 8; k++) {
    // Supply units along the cold aisle, blowing across the rack fronts.
    airUnits.push({
      id: `AHU-${k + 1}`,
      pos: [1.5 + k * 1.75, 0, 4.5],
      size: [1.0, 2.0, 0.5],
      facing: '+x',
      airflow: 4.0,
      capacityKw: 120,
      fanKw: 10,
      supplySetpointC: 18,
    });
  }
  return {
    name: '48-rack perf room',
    room: { width: 16, height: 4, depth: 10 },
    cellSize: 0.5,
    ambientC: 22,
    outdoorTempC: 25,
    racks,
    airUnits,
    chillers: [{ id: 'chiller-1', capacityKw: 1000, status: 'running' }],
  };
}
