import {
  AIR_DIFFUSIVITY,
  AIR_HEAT_CAPACITY_PER_M3,
  CHILLER_COP_RATED,
  CHILLER_DERATE_PER_K,
  CHILLER_RATED_OUTDOOR_C,
  COOLANT_CP,
  COOLANT_RESTART_BELOW_MAX_INLET_K,
  DEFAULT_COOLANT_PUMP_KW,
  DEFAULT_DT,
  RACK_RESTART_BELOW_ALLOWABLE_K,
  THROTTLE_MAX_POWER_CUT,
} from './constants';
import { buildStencil, recomputeFlow } from './airflow';
import { clamp } from './room';
import type { Room } from './types';

/**
 * Advance the room by one time step (PLAN §2.2 – §2.4).
 *
 * 1. Rack powers from the current health state.
 * 2. Chilled-water plant capacity: running chillers (derated by outdoor temp) +
 *    economizer free cooling when the outdoor air is cold enough. The plant is
 *    shared by every cooling load: air-unit coils and CDU liquid loops. If demand
 *    exceeds capacity, every load is scaled down proportionally.
 * 3. Air units: return temperature → demand (ṁ·cp·(T_return − T_setpoint), capped
 *    by coil capacity) → heat removed → effective supply temperature.
 *    Rack exhaust temperature = rack intake + P/(ṁ·cp).
 * 4. Liquid loops: C_loop · dT_coolant/dt = Q_liquid − Q_chiller_available.
 * 5. Semi-Lagrangian advection of T along the potential-flow velocity field.
 * 6. Explicit diffusion (sub-stepped for stability), zero-flux at solids/walls.
 * 7. Dirichlet boundary temperatures at supply faces and rack exhaust faces.
 * 8. Global energy-conservation correction (see note below).
 * 9. Rack health: inlet / coolant thresholds → ok / warning / throttling / tripped.
 * 10. Energy and GPU-minute accumulators.
 *
 * Energy conservation note: semi-Lagrangian advection is unconditionally stable
 * but not strictly conservative. After steps 5–7 we shift the whole air field by
 * one uniform offset δT so that the total stored air enthalpy matches the exact
 * air-boundary heat balance. The local distribution comes from the physics; the
 * global air energy is pinned. Liquid heat and coolant storage are accumulated
 * separately, so room.heatAddedJ / heatRemovedJ cover both air and liquid.
 */
export function step(room: Room, dt: number = DEFAULT_DT): void {
  if (!Number.isFinite(dt) || dt <= 0) throw new Error('step: dt must be finite and > 0');
  if (room.dirtyFlow) recomputeFlow(room, dt);
  else if (room.stencilDt !== dt) buildStencil(room, dt);

  const { nCells, cell, air, T, slIdx, slW, nbIdx, nbCount, qReturn, qVentSupply, qVentReturn, thresholds } = room;
  const V = cell * cell * cell;
  const rhoCp = AIR_HEAT_CAPACITY_PER_M3;
  const eps = 1e-12;

  // -------------------------------------------------------------------------
  // 1. Rack powers and liquid loads
  // -------------------------------------------------------------------------
  let itPowerW = 0;
  let liquidPowerW = 0;
  for (const l of room.loops) l.liquidLoadKw = 0;
  const loopById = new Map(room.loops.map((l) => [l.id, l]));
  for (const r of room.racks) {
    const p = r.kw * 1000 * r.utilization * r.powerCap * (r.shed ? 0 : 1) * (1 - r.lostFraction);
    r.powerKw = p / 1000;
    r.airPowerKw = (p * (1 - r.liquidFraction)) / 1000;
    r.liquidPowerKw = (p * r.liquidFraction) / 1000;
    itPowerW += p;
    liquidPowerW += r.liquidPowerKw * 1000;
    if (r.liquidFraction > 0 && r.cdu) {
      const loop = loopById.get(r.cdu);
      if (loop) loop.liquidLoadKw += r.liquidPowerKw;
    }
  }

  // -------------------------------------------------------------------------
  // 2. Chilled-water plant capacity
  // -------------------------------------------------------------------------
  const T_out = room.outdoorTempC;
  const T_out_K = T_out + 273.15;
  const derate = clamp(1 - CHILLER_DERATE_PER_K * (T_out - CHILLER_RATED_OUTDOOR_C), 0.25, 1.1);
  // ASSUMPTION: simple inverse-absolute-temperature COP trend, clamped to COP ≥ 1.
  // This is not a manufacturer performance map and must not be used for design.
  const cop = Math.max(1, CHILLER_COP_RATED * ((CHILLER_RATED_OUTDOOR_C + 273.15) / T_out_K));
  const economizerActive = room.economizer.enabled && T_out <= room.economizer.thresholdC;
  let chillerNominalKw = 0;
  let runningChillerKw = 0;
  for (const ch of room.chillers) {
    chillerNominalKw += ch.capacityKw;
    if (ch.status === 'running') runningChillerKw += ch.capacityKw * derate;
  }
  const econCapKw = economizerActive ? (room.economizer.capacityKw ?? chillerNominalKw) : 0;
  const plantCapW = (runningChillerKw + econCapKw) * 1000;

  // -------------------------------------------------------------------------
  // 3. Air units: return temperature and coil demand (pre-update T)
  // -------------------------------------------------------------------------
  let fanPowerW = 0;
  let supplyTempWeighted = 0;
  let supplyFlowTotal = 0;
  const nUnits = room.airUnits.length;
  const unitReturn = new Float64Array(nUnits);
  const unitDemandW = new Float64Array(nUnits);
  let totalDemandW = 0;
  for (let k = 0; k < nUnits; k++) {
    const u = room.airUnits[k];
    const q = u.airflow;
    const nRet = u.returnCells.length;
    let Tret = room.ambientC;
    if (nRet > 0) {
      let s = 0;
      for (let i = 0; i < nRet; i++) s += T[u.returnCells[i]];
      Tret = s / nRet;
    }
    unitReturn[k] = Tret;
    let demand = 0;
    if (q > 0 && nRet > 0) {
      demand = clamp(rhoCp * q * (Tret - u.supplySetpointC), 0, u.capacityKw * 1000);
    }
    unitDemandW[k] = demand;
    totalDemandW += demand;
    const fanFrac = clamp(u.fanPercent, 0, 150) / 100;
    fanPowerW += u.fanKw * 1000 * fanFrac * fanFrac * fanFrac;
  }
  for (const l of room.loops) totalDemandW += l.liquidLoadKw * 1000;

  // Shared plant: scale every load by the same factor when demand exceeds capacity.
  const plantFactor = totalDemandW > 0 ? Math.min(1, plantCapW / totalDemandW) : 1;
  let removedTotalW = 0;
  let usedPlantW = 0;

  // -------------------------------------------------------------------------
  // 4. Air units: heat removed, effective supply temperature, boundary enthalpy
  // -------------------------------------------------------------------------
  let supplyEnthalpyRate = 0; // m³/s · °C
  let returnEnthalpyRate = 0;
  for (let k = 0; k < nUnits; k++) {
    const u = room.airUnits[k];
    const q = u.airflow;
    const Tret = unitReturn[k];
    const QremW = unitDemandW[k] * plantFactor;
    let Tsup = u.supplySetpointC;
    if (q > 0 && u.returnCells.length > 0) {
      Tsup = Tret - QremW / (rhoCp * q);
      supplyEnthalpyRate += q * Tsup;
      supplyTempWeighted += q * Tsup;
      supplyFlowTotal += q;
    }
    u.returnTempC = Tret;
    u.supplyTempC = Tsup;
    u.removedKw = QremW / 1000;
    removedTotalW += QremW;
    usedPlantW += QremW;
  }
  // qReturn is already aggregated per grille. Using each unit's average here
  // would multiply a shared grille's flow once per attached unit.
  for (let c = 0; c < nCells; c++) {
    if (qReturn[c] > 0) returnEnthalpyRate += qReturn[c] * T[c];
  }
  const TsupVent = supplyFlowTotal > 0 ? supplyTempWeighted / supplyFlowTotal : room.ambientC;
  for (const v of room.vents) {
    if (v.kind === 'supply') {
      for (let i = 0; i < v.cells.length; i++) {
        const c = v.cells[i];
        supplyEnthalpyRate += qVentSupply[c] * TsupVent;
      }
    } else {
      for (let i = 0; i < v.cells.length; i++) {
        const c = v.cells[i];
        returnEnthalpyRate += qVentReturn[c] * T[c];
      }
    }
  }

  // -------------------------------------------------------------------------
  // 5. Liquid loops: C_loop · dT/dt = Q_liquid − Q_chiller_available
  // -------------------------------------------------------------------------
  const loopBaseW = new Float64Array(room.loops.length);
  let loopBaseTotalW = 0;
  let liquidRemovedW = 0;
  for (let k = 0; k < room.loops.length; k++) {
    const l = room.loops[k];
    const pumpLimit = Math.min(1, clamp(l.pumpPercent, 0, 150) / 100);
    loopBaseW[k] = l.liquidLoadKw * 1000 * plantFactor * pumpLimit;
    loopBaseTotalW += loopBaseW[k];
  }
  // Spare plant capacity (beyond all current loads) pulls a warm loop back down
  // toward its supply setpoint.
  let leftoverW = Math.max(0, plantCapW - usedPlantW - loopBaseTotalW);
  for (let k = 0; k < room.loops.length; k++) {
    const l = room.loops[k];
    const C = l.coolantMassKg * COOLANT_CP; // J/K
    const Ql = l.liquidLoadKw * 1000;
    const pumpLimit = Math.min(1, clamp(l.pumpPercent, 0, 150) / 100);
    let Qrem = loopBaseW[k];
    if (l.coolantTempC > l.coolantSupplyC && leftoverW > 0) {
      const extra = Math.min(leftoverW, (((l.coolantTempC - l.coolantSupplyC) * C) / dt) * pumpLimit);
      Qrem += extra;
      leftoverW -= extra;
    }
    l.removedKw = Qrem / 1000;
    l.chillerAvailableKw = Qrem / 1000;
    l.coolantTempC = Math.max(l.coolantSupplyC, l.coolantTempC + ((Ql - Qrem) * dt) / C);
    removedTotalW += Qrem;
    liquidRemovedW += Qrem;
    usedPlantW += Qrem;
  }

  // Plant electrical energy: free cooling first, then chiller compressors at COP(T_out).
  const freeUsedW = Math.min(removedTotalW, econCapKw * 1000);
  const chillerUsedW = Math.max(0, removedTotalW - freeUsedW);
  let coolingEnergyWh = ((chillerUsedW / cop) * dt) / 3600;
  for (const l of room.loops) {
    const pf = clamp(l.pumpPercent, 0, 150) / 100;
    coolingEnergyWh += (DEFAULT_COOLANT_PUMP_KW * 1000 * pf * pf * pf * dt) / 3600;
  }

  // -------------------------------------------------------------------------
  // 6. Rack boundary temperatures (pre-update T)
  // -------------------------------------------------------------------------
  const nRacks = room.racks.length;
  const rackInlet = new Float64Array(nRacks);
  const rackExhaust = new Float64Array(nRacks);
  let rackExhaustEnthalpy = 0;
  let rackIntakeEnthalpy = 0;
  for (let k = 0; k < nRacks; k++) {
    const r = room.racks[k];
    let Tin = room.ambientC;
    const nf = r.frontCells.length;
    if (nf > 0) {
      let s = 0;
      for (let i = 0; i < nf; i++) s += T[r.frontCells[i]];
      Tin = s / nf;
    }
    const q = r.airflow;
    const Tout = q > 0 ? Tin + (r.airPowerKw * 1000) / (rhoCp * q) : Tin;
    rackInlet[k] = Tin;
    rackExhaust[k] = Tout;
    rackExhaustEnthalpy += q * Tout;
    rackIntakeEnthalpy += q * Tin;
  }

  // -------------------------------------------------------------------------
  // 7. Semi-Lagrangian advection  → Tn
  // -------------------------------------------------------------------------
  let Tn = room.Ttmp;
  for (let c = 0; c < nCells; c++) {
    if (!air[c]) continue;
    const base = c * 8;
    let s = 0;
    for (let k = 0; k < 8; k++) {
      const i = slIdx[base + k];
      if (i >= 0) s += slW[base + k] * T[i];
    }
    Tn[c] = s;
  }

  // -------------------------------------------------------------------------
  // 8. Explicit diffusion (sub-stepped for stability)  → Tn
  // -------------------------------------------------------------------------
  const diffusivityNumber = (AIR_DIFFUSIVITY * dt) / (cell * cell);
  const nSub = Math.max(1, Math.ceil(diffusivityNumber / 0.15));
  const dtSub = dt / nSub;
  const kDiff = (AIR_DIFFUSIVITY * dtSub) / (cell * cell);
  let Tout = room.Ttmp2;
  for (let s = 0; s < nSub; s++) {
    for (let c = 0; c < nCells; c++) {
      if (!air[c]) continue;
      const n = nbCount[c];
      if (n === 0) {
        Tout[c] = Tn[c];
        continue;
      }
      const base = c * 6;
      let sum = 0;
      for (let j = 0; j < n; j++) sum += Tn[nbIdx[base + j]] - Tn[c];
      Tout[c] = Tn[c] + kDiff * sum;
    }
    const tmp = Tn;
    Tn = Tout;
    Tout = tmp;
  }

  // -------------------------------------------------------------------------
  // 9. Dirichlet boundary temperatures at supply and rack exhaust faces
  // -------------------------------------------------------------------------
  // The cell right at a vent or rack exit is filled by the air leaving it:
  // supply at T_sup, rack exhaust at T_out = T_in + P/(ṁ·cp). This is the
  // standard inlet/outlet boundary treatment and makes ΔT_rack = P/(ṁ·cp) exact.
  const supplyFlowAt = room.supplyFlowScratch;
  for (let k = 0; k < nUnits; k++) {
    const u = room.airUnits[k];
    const q = u.airflow;
    const n = u.supplyCells.length;
    if (q <= 0 || n <= 0) continue;
    for (let i = 0; i < n; i++) {
      const c = u.supplyCells[i];
      Tn[c] = u.supplyTempC;
      supplyFlowAt[c] += q / n;
    }
  }
  for (const v of room.vents) {
    if (v.kind !== 'supply') continue;
    const n = v.cells.length;
    const q = Math.max(0, v.airflow);
    if (q <= 0 || n <= 0) continue;
    for (let i = 0; i < n; i++) {
      const c = v.cells[i];
      Tn[c] = TsupVent;
      supplyFlowAt[c] += q / n;
    }
  }
  for (let k = 0; k < nRacks; k++) {
    const r = room.racks[k];
    const q = r.airflow;
    const n = r.exhaustCells.length;
    if (q <= 0 || n <= 0) continue;
    const Tex = rackExhaust[k];
    for (let i = 0; i < n; i++) {
      const c = r.exhaustCells[i];
      const qs = supplyFlowAt[c];
      Tn[c] = qs > 0 ? (qs * Tn[c] + (q / n) * Tex) / (qs + q / n) : Tex;
    }
  }
  supplyFlowAt.fill(0);

  // -------------------------------------------------------------------------
  // 10. Energy projection: pin total stored enthalpy to the exact heat balance
  // -------------------------------------------------------------------------
  const netEnthalpyRate = supplyEnthalpyRate + rackExhaustEnthalpy - returnEnthalpyRate - rackIntakeEnthalpy;
  const airHeatAddedJ = rhoCp * (rackExhaustEnthalpy - rackIntakeEnthalpy) * dt;
  const airHeatRemovedJ = rhoCp * (returnEnthalpyRate - supplyEnthalpyRate) * dt;
  let sumOld = 0;
  let sumNew = 0;
  for (let c = 0; c < nCells; c++) {
    if (!air[c]) continue;
    sumOld += T[c];
    sumNew += Tn[c];
  }
  const expectedDeltaSum = (netEnthalpyRate * dt) / V;
  const deltaT = (sumOld + expectedDeltaSum - sumNew) / room.airCellCount;
  room.energyCorrectionK = deltaT;
  if (deltaT !== 0) {
    for (let c = 0; c < nCells; c++) {
      if (air[c]) Tn[c] += deltaT;
    }
  }

  // Rotate buffers: Tn becomes the live field; old T and the other scratch
  // buffer become the two scratch buffers. All three must stay distinct.
  room.T = Tn;
  room.Ttmp = T;
  room.Ttmp2 = Tout;
  const newT = room.T;

  // -------------------------------------------------------------------------
  // 11. Rack health
  // -------------------------------------------------------------------------
  let stepGpuMinutesLost = 0;
  for (let k = 0; k < nRacks; k++) {
    const r = room.racks[k];
    let inlet = room.ambientC;
    const nf = r.frontCells.length;
    if (nf > 0) {
      let s = 0;
      for (let i = 0; i < nf; i++) s += newT[r.frontCells[i]];
      inlet = s / nf;
    }
    const coolant = r.cdu ? (loopById.get(r.cdu)?.coolantTempC ?? room.ambientC) : -Infinity;
    const hasLiquid = r.liquidFraction > 0;
    if (inlet > r.maxInletTempC) r.maxInletTempC = inlet;
    // Live state: true while the inlet is currently above the allowable limit.
    // History is kept in maxInletTempC and in fastForward's violation list.
    r.overAllowable = inlet > thresholds.allowableMaxC;
    if (!r.tripped) {
      if (inlet > thresholds.shutdownC || (hasLiquid && coolant > thresholds.coolantShutdownC)) {
        r.tripped = true;
      }
    } else if (
      // Auto-restart with hysteresis once the room is safely cool again.
      inlet <= thresholds.allowableMaxC - RACK_RESTART_BELOW_ALLOWABLE_K &&
      (!hasLiquid || coolant <= thresholds.coolantMaxInletC - COOLANT_RESTART_BELOW_MAX_INLET_K)
    ) {
      r.tripped = false;
    }
    let lost = 0;
    if (r.tripped) {
      lost = 1;
    } else {
      const fAir = clamp(
        (inlet - thresholds.allowableMaxC) / Math.max(eps, thresholds.shutdownC - thresholds.allowableMaxC),
        0,
        1,
      );
      const fLiq = hasLiquid
        ? clamp(
            (coolant - thresholds.coolantMaxInletC) / Math.max(eps, thresholds.coolantShutdownC - thresholds.coolantMaxInletC),
            0,
            1,
          )
        : 0;
      lost = Math.max(fAir, fLiq) * THROTTLE_MAX_POWER_CUT;
    }
    r.lostFraction = lost;
    r.inletTempC = inlet;
    r.status = r.tripped
      ? 'tripped'
      : r.shed || lost > 0 || r.powerCap < 1
        ? 'throttling'
        : inlet > thresholds.recommendedMaxC || inlet < thresholds.recommendedMinC
          ? 'warning'
          : 'ok';
    // lostFraction is the thermal multiplier used by the power model. Compute
    // loss also includes deliberate caps/shedding; otherwise shedding every rack
    // would incorrectly score as a zero-loss rescue.
    const computeLost = r.tripped || r.shed ? 1 : 1 - (1 - lost) * r.powerCap;
    const lostGpuMin = (r.gpus * computeLost * dt) / 60;
    r.gpuMinutesLost += lostGpuMin;
    stepGpuMinutesLost += lostGpuMin;
  }

  // -------------------------------------------------------------------------
  // 12. Accumulators
  // -------------------------------------------------------------------------
  room.heatAddedJ += airHeatAddedJ + liquidPowerW * dt;
  room.heatRemovedJ += airHeatRemovedJ + liquidRemovedW * dt;
  room.gpuMinutesLost += stepGpuMinutesLost;
  room.itEnergyKwh += (itPowerW * dt) / 3.6e6;
  room.coolingEnergyKwh += (fanPowerW * dt) / 3.6e6 + coolingEnergyWh / 1000;
  room.energyKwh = room.itEnergyKwh + room.coolingEnergyKwh;
  room.timeSec += dt;
}
