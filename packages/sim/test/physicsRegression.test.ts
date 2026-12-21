import { describe, expect, it } from 'vitest';
import {
  AIR_HEAT_CAPACITY_PER_M3,
  COOLANT_CP,
  buildStencil,
  createRoom,
  fastForward,
  snapshot,
  step,
} from '../src';
import { liquidRoom, oneRackLayout, sumAirT } from './helpers';

describe('hostile-review regressions', () => {
  it('racks that trip on over-temperature restart once the room is cooled again', () => {
    // Real ASHRAE thresholds: trip at 42 °C, restart once inlet ≤ 30 °C.
    const room = createRoom(oneRackLayout({ thresholds: undefined }));
    // Total plant failure: every rack trips and IT load collapses to zero.
    for (const ch of room.chillers) ch.status = 'failed';
    let guard = 0;
    while (!room.racks.every((r) => r.tripped) && guard++ < 2400) step(room, 1);
    expect(room.racks.every((r) => r.tripped)).toBe(true);
    // Power is recomputed at the start of the next step from the trip state.
    step(room, 1);
    expect(snapshot(room).totals.itKw).toBe(0);

    // Restore the plant: the room cools, the rack auto-restarts and its IT
    // load comes back, so the live metrics recover instead of sticking at 0.
    room.chillers[0].status = 'running';
    guard = 0;
    while (room.racks.some((r) => r.tripped) && guard++ < 2400) step(room, 1);
    expect(room.racks.every((r) => !r.tripped)).toBe(true);
    expect(room.racks.every((r) => !r.overAllowable)).toBe(true);
    step(room, 1); // power is recomputed from the restart state on the next step
    expect(snapshot(room).totals.itKw).toBeCloseTo(10, 5);
    expect(snapshot(room).totals.heatRemovedKw).toBeGreaterThan(0);
  });

  it('counts a trip-then-recovery rack as tripped when scoring a plan', () => {
    // The room starts with the plant already failed and the rack already
    // tripped; a plan that starts the standby chiller restarts the rack, but
    // the trip still counts in the outcome (history, not just end state).
    const room = createRoom(oneRackLayout({
      thresholds: undefined,
      chillers: [
        { id: 'chiller-1', capacityKw: 1000, status: 'failed' },
        { id: 'chiller-2', capacityKw: 1000, status: 'standby' },
      ],
    }));
    let guard = 0;
    while (!room.racks.every((r) => r.tripped) && guard++ < 2400) step(room, 1);
    expect(room.racks.every((r) => r.tripped)).toBe(true);

    const recovered = fastForward(
      room,
      [{ type: 'start_backup', chiller_id: 'chiller-2' }],
      30,
    );
    expect(recovered.racksTripped).toBe(1);
    expect(recovered.racks[0].tripped).toBe(true);
    expect(recovered.racks[0].status).not.toBe('tripped');
    expect(recovered.racks[0].powerKw).toBeGreaterThan(0);
  });

  it('counts deliberate shed and power-cap compute loss in GPU-minutes', () => {
    const room = createRoom(oneRackLayout());
    const shed = fastForward(room, [{ type: 'shed', racks: ['R1'] }], 1);
    expect(shed.racks[0].powerKw).toBe(0);
    expect(shed.racks[0].gpuMinutesLost).toBeCloseTo(8, 6);
    expect(shed.gpuMinutesLost).toBeCloseTo(8, 6);

    const capped = fastForward(room, [{ type: 'power_cap', racks: ['R1'], percent: 50 }], 1);
    expect(capped.racks[0].powerKw).toBeCloseTo(5, 6);
    expect(capped.racks[0].gpuMinutesLost).toBeCloseTo(4, 6);
  });

  it('conserves combined air + coolant energy and reports total IT heat', () => {
    const room = createRoom(
      liquidRoom({ chillers: [{ id: 'chiller-1', capacityKw: 30, status: 'running' }] }),
    );
    const air0 = sumAirT(room);
    const coolant0 = room.loops.map((l) => l.coolantTempC);
    for (let i = 0; i < 120; i++) step(room);

    const storedAirJ = AIR_HEAT_CAPACITY_PER_M3 * room.cell ** 3 * (sumAirT(room) - air0);
    const storedCoolantJ = room.loops.reduce(
      (sum, l, i) => sum + l.coolantMassKg * COOLANT_CP * (l.coolantTempC - coolant0[i]),
      0,
    );
    const residual = room.heatAddedJ - room.heatRemovedJ - storedAirJ - storedCoolantJ;
    expect(Math.abs(residual) / room.heatAddedJ).toBeLessThan(1e-9);

    const snap = snapshot(room);
    expect(snap.totals.heatAddedKw).toBeCloseTo(snap.totals.itKw, 6);
    const out = fastForward(room, [], 1);
    expect(out.timeline[0].heatAddedKw).toBeCloseTo(snap.totals.itKw, 6);
    expect(out.heatAddedJ).toBeGreaterThan(250 * 1000 * 60);
  });

  it('does not double-count enthalpy when units share a return grille', () => {
    const room = createRoom(oneRackLayout());
    const first = room.airUnits[0];
    const second = structuredClone(first);
    second.id = 'AHU-2';
    // Two CRAHs discharging into a common return plenum is a normal layout.
    second.returnCells = first.returnCells;
    second.supplyCells = first.supplyCells;
    room.airUnits.push(second);
    room.dirtyFlow = true;
    step(room);

    const removedJ = room.airUnits.reduce((sum, u) => sum + u.removedKw * 1000, 0);
    expect(room.heatRemovedJ).toBeCloseTo(removedJ, 5);
  });

  it('keeps semi-Lagrangian stencils inside one-cell-wide grids', () => {
    const room = createRoom({
      room: { width: 0.5, height: 1, depth: 1 },
      cellSize: 0.5,
      racks: [],
      airUnits: [],
    });
    room.ux.fill(0.25);
    buildStencil(room, 1);
    for (let c = 0; c < room.nCells; c++) {
      for (let k = 0; k < 8; k++) {
        const i = room.slIdx[c * 8 + k];
        if (room.slW[c * 8 + k] > 0) {
          expect(i).toBeGreaterThanOrEqual(0);
          expect(i).toBe(c);
        }
      }
    }
  });

  it('integrates exactly the requested horizon when dt does not divide it', () => {
    const room = createRoom(oneRackLayout());
    const out = fastForward(room, [], 1, { dt: 7, sampleSec: 7 });
    expect(out.timeline[out.timeline.length - 1].minute).toBe(1);
    expect(out.energyKwh).toBeGreaterThan(0);
  });

  it('rejects supply into a sealed room instead of inventing a sink', () => {
    const room = createRoom({
      room: { width: 2, height: 2, depth: 2 },
      racks: [],
      airUnits: [],
      vents: [{ id: 'V1', kind: 'supply', pos: [0, 0, 0], size: [0.5, 0.5, 0.5], airflow: 1 }],
    });
    expect(() => step(room)).toThrow(/requires at least one return/);
  });

  it('rejects an air unit without a real return face', () => {
    const layout = oneRackLayout();
    layout.airUnits[0].pos = [3.5, 0, 9];
    layout.airUnits[0].facing = '-z';
    expect(() => createRoom(layout)).toThrow(/both supply and return faces/);
  });

  it('rejects non-positive or non-finite solver time steps', () => {
    const room = createRoom(oneRackLayout());
    for (const dt of [0, -1, NaN, Infinity]) {
      expect(() => step(room, dt)).toThrow(/dt must be finite/);
    }
    expect(room.timeSec).toBe(0);
  });
});
