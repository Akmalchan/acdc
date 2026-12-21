import type { Room, StateSummary } from './types';

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Compact JSON state for the LLM (PLAN §2.8). One rack per object, temperatures
 * rounded to 0.1 °C, enough for a model to decide actions without the grid.
 */
export function snapshot(room: Room): StateSummary {
  let itKw = 0;
  let heatAddedKw = 0;
  let heatRemovedKw = 0;
  let over = 0;
  let tripped = 0;
  for (const r of room.racks) {
    itKw += r.powerKw;
    heatAddedKw += r.airPowerKw + r.liquidPowerKw;
    if (r.overAllowable) over++;
    if (r.tripped) tripped++;
  }
  for (const u of room.airUnits) heatRemovedKw += u.removedKw;
  for (const l of room.loops) heatRemovedKw += l.removedKw;

  return {
    tSec: room.timeSec,
    outdoorC: r1(room.outdoorTempC),
    ambientC: r1(room.ambientC),
    racks: room.racks.map((r) => ({
      id: r.id,
      inletC: r1(r.inletTempC),
      status: r.status,
      kw: r2(r.powerKw),
      ratedKw: r2(r.kw),
      gpus: r.gpus,
      priority: r.priority,
      liquid: r2(r.liquidFraction),
      ...(r.cdu ? { cdu: r.cdu } : {}),
      overAllowable: r.overAllowable,
    })),
    airUnits: room.airUnits.map((u) => ({
      id: u.id,
      fanPercent: u.fanPercent,
      airflowM3s: r2(u.airflow),
      supplySetpointC: r1(u.supplySetpointC),
      supplyTempC: r1(u.supplyTempC),
      returnTempC: r1(u.returnTempC),
      capacityKw: u.capacityKw,
      removedKw: r1(u.removedKw),
    })),
    loops: room.loops.map((l) => ({
      id: l.id,
      coolantC: r1(l.coolantTempC),
      liquidLoadKw: r1(l.liquidLoadKw),
      chillerAvailableKw: r1(l.chillerAvailableKw),
      removedKw: r1(l.removedKw),
      pumpPercent: l.pumpPercent,
      coolantMaxInletC: room.thresholds.coolantMaxInletC,
    })),
    chillers: room.chillers.map((c) => ({ id: c.id, status: c.status, capacityKw: c.capacityKw })),
    economizer: {
      enabled: room.economizer.enabled,
      active: room.economizer.enabled && room.outdoorTempC <= room.economizer.thresholdC,
      thresholdC: room.economizer.thresholdC,
    },
    totals: {
      itKw: r1(itKw),
      heatAddedKw: r1(heatAddedKw),
      heatRemovedKw: r1(heatRemovedKw),
      gpuMinutesLost: r2(room.gpuMinutesLost),
      racksOverAllowable: over,
      racksTripped: tripped,
      energyKwh: r2(room.energyKwh),
    },
  };
}
