import {
  POTENTIAL_FLOW_ITERATIONS,
  POTENTIAL_FLOW_OMEGA,
  POTENTIAL_FLOW_TOLERANCE,
} from './constants';
import type { Room } from './types';
import { clamp } from './room';

/**
 * Potential-flow airflow field (PLAN §2.2 step 1).
 *
 * We solve ∇²φ = 0 on the air cells with:
 *   - sources at supply vents / air-unit supply faces (q > 0),
 *   - sinks at returns and rack intakes (q < 0),
 *   - sources at rack exhausts (the air the rack fans blow out the back),
 *   - zero normal flux (Neumann) at walls and solid objects.
 *
 * Finite-volume form on the voxel grid, cell size h, face conductance h:
 *   Σ_faces h·(φ_c − φ_nb) = q_c      (q_c in m³/s)
 * so u = −∇φ has units m/s and the net volume flow through each source cell
 * equals its specified m³/s. Sum of all q must be zero (it is, by construction).
 *
 * Solved with successive over-relaxation (SOR), 200 iterations or until the
 * largest φ update is below tolerance.
 *
 * Also rebuilds the cached semi-Lagrangian stencil for time step `dt`, since
 * the departure points x − u·dt are constant while the field is unchanged.
 */
export function recomputeFlow(room: Room, dt: number): void {
  const { nx, ny, nz, cell, air, nCells, qSupply, qReturn, qRackIn, qRackOut, qVentSupply, qVentReturn } = room;

  qSupply.fill(0);
  qReturn.fill(0);
  qRackIn.fill(0);
  qRackOut.fill(0);
  qVentSupply.fill(0);
  qVentReturn.fill(0);

  // --- air units: supply face = source, return face = sink -------------------
  let totalSupply = 0;
  let totalReturnWeight = 0;
  const unitFlow = new Float64Array(room.airUnits.length);
  room.airUnits.forEach((u, k) => {
    const q = Math.max(0, u.airflowNominal * clamp(u.fanPercent, 0, 150) / 100);
    unitFlow[k] = q;
    u.airflow = q;
    totalSupply += q;
    totalReturnWeight += q;
    const ns = u.supplyCells.length;
    if (q > 0 && ns > 0) {
      for (let i = 0; i < ns; i++) qSupply[u.supplyCells[i]] += q / ns;
    }
    const nr = u.returnCells.length;
    if (q > 0 && nr > 0) {
      for (let i = 0; i < nr; i++) qReturn[u.returnCells[i]] += q / nr;
    }
  });

  // --- vents -----------------------------------------------------------------
  for (const v of room.vents) {
    const q = Math.max(0, v.airflow);
    if (v.kind === 'supply') {
      totalSupply += q;
      if (q > 0 && v.cells.length > 0) {
        for (let i = 0; i < v.cells.length; i++) qVentSupply[v.cells[i]] += q / v.cells.length;
      }
    } else {
      totalReturnWeight += q;
      if (q > 0 && v.cells.length > 0) {
        for (let i = 0; i < v.cells.length; i++) qVentReturn[v.cells[i]] += q / v.cells.length;
      }
    }
  }

  // A sealed Neumann domain needs at least one real return path. Do not hide an
  // unbalanced layout by dumping its residual into whichever cell has max |q|.
  if (totalSupply > 0 && totalReturnWeight === 0) {
    throw new Error('airflow: supply flow requires at least one return grille or air-unit return');
  }
  // Balance returns to supply so the Laplace problem is solvable.
  if (totalReturnWeight > 0 && totalSupply > 0 && Math.abs(totalReturnWeight - totalSupply) > 1e-12) {
    const scale = totalSupply / totalReturnWeight;
    for (let i = 0; i < nCells; i++) {
      qReturn[i] *= scale;
      qVentReturn[i] *= scale;
    }
    // u.airflow stays the fan-side flow; the solver reads qReturn per cell for
    // the return-side mass balance.
  } else if (totalSupply === 0) {
    // No supply at all: nothing can be returned.
    qReturn.fill(0);
    qVentReturn.fill(0);
  }

  // --- racks: intake sink at front face, exhaust source at back face ---------
  for (const r of room.racks) {
    const q = Math.max(0, r.airflow);
    if (q <= 0) continue;
    const nf = r.frontCells.length;
    if (nf > 0) for (let i = 0; i < nf; i++) qRackIn[r.frontCells[i]] += q / nf;
    const ne = r.exhaustCells.length;
    if (ne > 0) for (let i = 0; i < ne; i++) qRackOut[r.exhaustCells[i]] += q / ne;
  }

  // --- net source per cell, exactly zero-sum ------------------------------------
  const qNet = new Float64Array(nCells);
  let sum = 0;
  let maxAbsIdx = -1;
  let maxAbs = 0;
  for (let i = 0; i < nCells; i++) {
    if (!air[i]) continue;
    const q = qSupply[i] + qVentSupply[i] + qRackOut[i] - qReturn[i] - qVentReturn[i] - qRackIn[i];
    qNet[i] = q;
    sum += q;
    if (Math.abs(q) > maxAbs) {
      maxAbs = Math.abs(q);
      maxAbsIdx = i;
    }
  }
  if (maxAbsIdx >= 0 && sum !== 0) qNet[maxAbsIdx] -= sum;

  // --- SOR solve ---------------------------------------------------------------
  const phi = room.phi;
  phi.fill(0);
  const nbIdx = room.nbIdx;
  const nbCount = room.nbCount;
  const omega = POTENTIAL_FLOW_OMEGA;
  const invCell = 1 / cell;

  // Iterate in a checkerboard-free order (SOR is sequential by design).
  for (let iter = 0; iter < POTENTIAL_FLOW_ITERATIONS; iter++) {
    let maxDelta = 0;
    for (let c = 0; c < nCells; c++) {
      const n = nbCount[c];
      if (n === 0) continue;
      let s = 0;
      const base = c * 6;
      for (let k = 0; k < n; k++) s += phi[nbIdx[base + k]];
      const target = (qNet[c] * invCell + s) / n;
      const delta = omega * (target - phi[c]);
      phi[c] += delta;
      const ad = delta < 0 ? -delta : delta;
      if (ad > maxDelta) maxDelta = ad;
    }
    if (maxDelta < POTENTIAL_TOL) break;
  }

  // --- velocity u = −∇φ ----------------------------------------------------------
  const ux = room.ux;
  const uy = room.uy;
  const uz = room.uz;
  ux.fill(0);
  uy.fill(0);
  uz.fill(0);
  const h = cell;
  const idx = (x: number, y: number, z: number) => x + nx * (y + ny * z);
  const airAt = (x: number, y: number, z: number) =>
    x >= 0 && x < nx && y >= 0 && y < ny && z >= 0 && z < nz && air[idx(x, y, z)] === 1;

  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const c = idx(x, y, z);
        if (!air[c]) continue;
        const pc = phi[c];
        // x
        {
          const l = airAt(x - 1, y, z);
          const r = airAt(x + 1, y, z);
          let g = 0;
          if (l && r) g = (phi[idx(x + 1, y, z)] - phi[idx(x - 1, y, z)]) / (2 * h);
          else if (r) g = (phi[idx(x + 1, y, z)] - pc) / h;
          else if (l) g = (pc - phi[idx(x - 1, y, z)]) / h;
          ux[c] = -g;
        }
        // y
        {
          const l = airAt(x, y - 1, z);
          const r = airAt(x, y + 1, z);
          let g = 0;
          if (l && r) g = (phi[idx(x, y + 1, z)] - phi[idx(x, y - 1, z)]) / (2 * h);
          else if (r) g = (phi[idx(x, y + 1, z)] - pc) / h;
          else if (l) g = (pc - phi[idx(x, y - 1, z)]) / h;
          uy[c] = -g;
        }
        // z
        {
          const l = airAt(x, y, z - 1);
          const r = airAt(x, y, z + 1);
          let g = 0;
          if (l && r) g = (phi[idx(x, y, z + 1)] - phi[idx(x, y, z - 1)]) / (2 * h);
          else if (r) g = (phi[idx(x, y, z + 1)] - pc) / h;
          else if (l) g = (pc - phi[idx(x, y, z - 1)]) / h;
          uz[c] = -g;
        }
      }
    }
  }

  room.dirtyFlow = false;
  buildStencil(room, dt);
}

const POTENTIAL_TOL = POTENTIAL_FLOW_TOLERANCE;

/**
 * Semi-Lagrangian departure stencil: for each air cell c, the 8 grid corners
 * around x_c − u_c·dt and their trilinear weights (non-air corners dropped and
 * remaining weights renormalised). Injection cells (supply / rack exhaust)
 * sample themselves; their temperature is set by mixing in the solver.
 */
export function buildStencil(room: Room, dt: number): void {
  const { nx, ny, nz, cell, air, nCells, ux, uy, uz, qSupply, qVentSupply, qRackOut } = room;
  if (room.slIdx.length !== nCells * 8) {
    room.slIdx = new Int32Array(nCells * 8);
    room.slW = new Float64Array(nCells * 8);
  }
  const slIdx = room.slIdx;
  const slW = room.slW;
  slIdx.fill(-1);
  slW.fill(0);
  const idx = (x: number, y: number, z: number) => x + nx * (y + ny * z);

  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const c = idx(x, y, z);
        if (!air[c]) continue;
        const base = c * 8;
        const isInjection = qSupply[c] + qVentSupply[c] + qRackOut[c] > 0;
        if (isInjection) {
          slIdx[base] = c;
          slW[base] = 1;
          continue;
        }
        // Departure point in metres.
        const px = (x + 0.5) * cell - ux[c] * dt;
        const py = (y + 0.5) * cell - uy[c] * dt;
        const pz = (z + 0.5) * cell - uz[c] * dt;
        // Grid coordinates of cell centres: g = p/cell − 0.5.
        const gx = px / cell - 0.5;
        const gy = py / cell - 0.5;
        const gz = pz / cell - 0.5;
        const i0x = nx === 1 ? 0 : Math.min(Math.max(Math.floor(gx), 0), nx - 2);
        const i0y = ny === 1 ? 0 : Math.min(Math.max(Math.floor(gy), 0), ny - 2);
        const i0z = nz === 1 ? 0 : Math.min(Math.max(Math.floor(gz), 0), nz - 2);
        const fx = nx === 1 ? 0 : Math.min(Math.max(gx - i0x, 0), 1);
        const fy = ny === 1 ? 0 : Math.min(Math.max(gy - i0y, 0), 1);
        const fz = nz === 1 ? 0 : Math.min(Math.max(gz - i0z, 0), 1);
        let total = 0;
        let k = 0;
        for (let dz = 0; dz < 2; dz++) {
          const wz = dz === 0 ? 1 - fz : fz;
          for (let dy = 0; dy < 2; dy++) {
            const wy = dy === 0 ? 1 - fy : fy;
            for (let dx = 0; dx < 2; dx++) {
              const wx = dx === 0 ? 1 - fx : fx;
              const sx = i0x + dx;
              const sy = i0y + dy;
              const sz = i0z + dz;
              const n = idx(sx, sy, sz);
              const w = wx * wy * wz;
              if (air[n] && w > 0) {
                slIdx[base + k] = n;
                slW[base + k] = w;
                total += w;
              }
              k++;
            }
          }
        }
        if (total > 0) {
          if (Math.abs(total - 1) > 1e-12) {
            for (let j = 0; j < 8; j++) {
              if (slIdx[base + j] >= 0) slW[base + j] /= total;
            }
          }
        } else {
          // Fallback: no air corner found (should not happen) — stay put.
          slIdx[base] = c;
          slW[base] = 1;
        }
      }
    }
  }
  room.stencilDt = dt;
}
