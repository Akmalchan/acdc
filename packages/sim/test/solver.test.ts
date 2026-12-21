import { describe, expect, it } from 'vitest';
import {
  AIR_HEAT_CAPACITY_PER_M3,
  COOLANT_CP,
  createRoom,
  fastForward,
  step,
  type Layout,
} from '../src';
import {
  expectedRackDeltaT,
  liquidRoom,
  meanTemp,
  oneRackLayout,
  rack,
  smallAirRoom,
  sumAirT,
} from './helpers';

describe('PLAN §2.7 solver credibility tests', () => {
  it('mixing check: single rack steady state has exhaust − inlet ≈ P / (ṁ·cp) within 5 %', () => {
    const room = createRoom(oneRackLayout());
    const r = rack(room, 'R1');
    // Settle for 25 minutes.
    for (let i = 0; i < 1500; i++) step(room);
    // Average over the last 2 minutes.
    let inletSum = 0;
    let exhaustSum = 0;
    const n = 120;
    for (let i = 0; i < n; i++) {
      step(room);
      inletSum += meanTemp(room, r.frontCells);
      exhaustSum += meanTemp(room, r.exhaustCells);
    }
    const delta = exhaustSum / n - inletSum / n;
    const expected = expectedRackDeltaT(r.kw * r.utilization, r.airflow);
    expect(Math.abs(delta - expected) / expected).toBeLessThan(0.05);
    // The room must actually be cooling (return warmer than supply), not just drifting up.
    const u = room.airUnits[0];
    expect(u.removedKw).toBeGreaterThan(9);
    expect(u.removedKw).toBeLessThan(10.5);
  });

  it('energy balance: heat added − heat removed = change in stored heat within 1 %', () => {
    const room = createRoom(smallAirRoom(10));
    const V = room.cell ** 3;
    const sum0 = sumAirT(room);
    for (let i = 0; i < 600; i++) step(room);
    const sum1 = sumAirT(room);
    const storedChangeJ = AIR_HEAT_CAPACITY_PER_M3 * V * (sum1 - sum0);
    const added = room.heatAddedJ;
    const removed = room.heatRemovedJ;
    expect(added).toBeGreaterThan(0);
    expect(removed).toBeGreaterThan(0);
    const relErr = Math.abs(added - removed - storedChangeJ) / added;
    expect(relErr).toBeLessThan(0.01);
  });

  it('diffusion check: a hot spot spreads symmetrically and total heat is conserved', () => {
    // 13 cells per side so the hot spot cell (6,6,6) is the geometric centre.
    const layout: Layout = {
      room: { width: 6.5, height: 6.5, depth: 6.5 },
      cellSize: 0.5,
      ambientC: 22,
      racks: [],
      airUnits: [],
    };
    const room = createRoom(layout);
    const c = (ix: number, iy: number, iz: number) => ix + room.nx * (iy + room.ny * iz);
    const mid = [6, 6, 6] as const;
    const centre = c(...mid);
    room.T[centre] = 62; // +40 K hot spot
    const excess0 = sumAirT(room) - 22 * room.airCellCount;
    const V = room.cell ** 3;
    const heat0 = AIR_HEAT_CAPACITY_PER_M3 * V * excess0;

    for (let i = 0; i < 30; i++) step(room);

    const excess1 = sumAirT(room) - 22 * room.airCellCount;
    const heat1 = AIR_HEAT_CAPACITY_PER_M3 * V * excess1;
    // Total heat conserved to machine precision.
    expect(Math.abs(heat1 - heat0) / heat0).toBeLessThan(1e-9);
    // Diffusion alone is conservative, so the energy projection does nothing.
    expect(Math.abs(room.energyCorrectionK)).toBeLessThan(1e-9);
    // Hot spot spread: centre cooled, nearest neighbours warmed.
    expect(room.T[centre]).toBeLessThan(62);
    expect(room.T[c(7, 6, 6)]).toBeGreaterThan(22);
    // Symmetric in x, y and z about the centre.
    for (const [dx, dy, dz] of [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      [2, 0, 0],
      [1, 1, 0],
    ]) {
      const plus = room.T[c(mid[0] + dx, mid[1] + dy, mid[2] + dz)];
      const minus = room.T[c(mid[0] - dx, mid[1] - dy, mid[2] - dz)];
      expect(Math.abs(plus - minus)).toBeLessThan(1e-9);
    }
  });

  it('failure check: with all cooling off every rack trips, and trip time scales with room heat capacity', () => {
    const run = (scale: number) => {
      // Real ASHRAE/A1 thresholds (32 °C allowable, 42 °C shutdown). The room is
      // scaled uniformly so the rack geometry is unchanged and only the air
      // volume (heat capacity) changes.
      const base = smallAirRoom(10, 10, { thresholds: undefined });
      const layout = {
        ...base,
        room: {
          width: Math.round(8 * scale * 2) / 2,
          height: Math.round(4 * scale * 2) / 2,
          depth: Math.round(10 * scale * 2) / 2,
        },
      };
      const room = createRoom(layout);
      const out = fastForward(room, [{ type: 'set_fan', unit: 'AHU-1', percent: 0 }], 240, { sampleSec: 30 });
      const trips = out.violations.filter((v) => v.kind === 'trip');
      const allTripped = new Set(trips.map((v) => v.rack)).size === room.racks.length;
      const meanTrip = trips.reduce((s, v) => s + v.minute, 0) / Math.max(1, trips.length);
      return { out, allTripped, meanTrip, volume: room.airVolumeM3 };
    };
    const small = run(1);
    const big = run(1.26);
    expect(small.allTripped).toBe(true);
    expect(big.allTripped).toBe(true);
    expect(small.out.racksTripped).toBe(4);
    expect(big.out.racksTripped).toBe(4);
    // ~2× the air volume (heat capacity) → ~2× the mean time to trip (± 20 %).
    const volumeRatio = big.volume / small.volume;
    expect(volumeRatio).toBeGreaterThan(1.9);
    expect(volumeRatio).toBeLessThan(2.1);
    const timeRatio = big.meanTrip / small.meanTrip;
    expect(timeRatio).toBeGreaterThan(volumeRatio * 0.8);
    expect(timeRatio).toBeLessThan(volumeRatio * 1.2);
  });

  it('determinism: same room + same plan → identical result', () => {
    const room = createRoom(smallAirRoom(10));
    const plan = [
      { type: 'set_fan' as const, unit: 'AHU-1', percent: 80 },
      { type: 'power_cap' as const, racks: ['R1', 'R2'], percent: 60 },
    ];
    const a = fastForward(room, plan, 10);
    const b = fastForward(room, plan, 10);
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
    expect(JSON.stringify(a.timeline)).toEqual(JSON.stringify(b.timeline));
    // The original room is untouched by fastForward.
    expect(room.timeSec).toBe(0);
  });
});

describe('liquid loop', () => {
  it('coolant heats at (Q_liquid − Q_removed)/C when the plant is undersized, then racks throttle and trip', () => {
    // A 30 kW chiller: far too small for 266 kW of liquid load, and still too
    // small for the ~80 kW left after the racks throttle to 30 % power.
    const layout = liquidRoom({
      chillers: [{ id: 'chiller-1', capacityKw: 30, status: 'running' }],
    });
    const room = createRoom(layout);
    const loop = room.loops[0];
    const C = loop.coolantMassKg * COOLANT_CP;
    const liquidLoadW = 2 * 140 * 0.95 * 1000; // 266 kW
    const dt = 1;
    const t0 = loop.coolantTempC;
    step(room, dt);
    // The shared plant (100 kW chiller derated for 25 °C outdoor ≈ 108 kW) is
    // fully used: the loop gets nearly all of it, minus the small air-unit share.
    const removedW = loop.removedKw * 1000;
    // 30 kW chiller derated for 25 °C outdoor = 32.4 kW; the loop gets nearly all
    // of it (minus the small air-unit share).
    expect(removedW).toBeGreaterThan(28 * 1000);
    expect(removedW).toBeLessThanOrEqual(32.4 * 1000 + 1);
    for (let i = 0; i < 119; i++) step(room, dt);
    const expectedRise = ((liquidLoadW - removedW) * 120 * dt) / C;
    expect(Math.abs(loop.coolantTempC - t0 - expectedRise) / expectedRise).toBeLessThan(0.01);
    // Below 45 °C nothing has throttled yet.
    for (const r of room.racks) expect(r.status).toBe('ok');

    // Keep going until coolant passes 45 °C → throttling, then 50 °C → tripped.
    let sawThrottle = false;
    for (let i = 0; i < 2400; i++) {
      step(room, dt);
      if (room.racks.some((r) => r.status === 'throttling')) sawThrottle = true;
    }
    expect(sawThrottle).toBe(true);
    expect(room.racks.every((r) => r.tripped)).toBe(true);
    expect(room.gpuMinutesLost).toBeGreaterThan(0);
  });

  it('start_backup brings the standby chiller online and saves the racks', () => {
    const layout = liquidRoom({
      chillers: [
        { id: 'chiller-1', capacityKw: 1000, status: 'failed' },
        { id: 'chiller-2', capacityKw: 1000, status: 'standby' },
      ],
    });
    const room = createRoom(layout);
    // Without a backup: coolant heats, racks trip within 30 min.
    const doomed = fastForward(room, [], 30);
    expect(doomed.racksTripped).toBe(2);
    // With start_backup: coolant stays near setpoint, racks safe.
    const saved = fastForward(room, [{ type: 'start_backup', chiller_id: 'chiller-2' }], 30);
    expect(saved.safe).toBe(true);
    expect(saved.racksTripped).toBe(0);
    expect(saved.score.total).toBeLessThan(doomed.score.total);
  });

  it('rejects starting a failed chiller', () => {
    const room = createRoom(
      liquidRoom({ chillers: [{ id: 'chiller-1', capacityKw: 1000, status: 'failed' }] }),
    );
    expect(() => fastForward(room, [{ type: 'start_backup', chiller_id: 'chiller-1' }], 1)).toThrow(/failed/);
  });
});

describe('economizer and outdoor weather', () => {
  it('economizer provides free cooling only below its threshold', () => {
    const layout = liquidRoom({ outdoorTempC: 5, economizer: { enabled: true } });
    const room = createRoom(layout);
    const out = fastForward(room, [], 10);
    expect(out.safe).toBe(true);
    // Free cooling: no chiller compressor energy beyond fan + pump.
    const room2 = createRoom({ ...layout, economizer: { enabled: false } });
    const out2 = fastForward(room2, [], 10);
    expect(out.energyKwh).toBeLessThan(out2.energyKwh);
    expect(out.safe).toBe(true);
    expect(out2.safe).toBe(true);
  });
});
