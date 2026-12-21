import { useEffect, useRef, useState } from 'react';
import { tempColor, tempRGB } from './thermal';

/*
 * A miniature, 2D, top-down version of the AC/DC air model that runs in the
 * landing page hero. Same model class as @acdc/sim, shrunk to a 128 x 64 grid:
 *   1. potential flow: solve  lap(phi) = -q  with SOR, u = -grad(phi)
 *   2. temperature: semi-Lagrangian advection + a small diffusion step
 *   3. rack exhaust = inlet + dT, CRAH supply cells pinned to the supply temp
 * Then a loop of "chiller trips -> race -> approve -> recover" drives the
 * right-hand CRAH supply temperature. It is an illustration, not the solver.
 */

const NX = 128;
const NY = 64;
const N = NX * NY;
const RACK_X0 = 20;
const RACK_W = 4;
const RACKS_PER_ROW = 22;
const RACK_X1 = RACK_X0 + RACK_W * RACKS_PER_ROW; // 108 (exclusive)
const SUPPLY_X_L = 6;
const SUPPLY_X_R = NX - 7;

type Aisle = { y0: number; y1: number; kind: 'hot' | 'cold' };
type Row = { y0: number; y1: number; front: 'down' | 'up' };

const AISLES: Aisle[] = [
  { y0: 3, y1: 10, kind: 'hot' },
  { y0: 16, y1: 23, kind: 'cold' },
  { y0: 29, y1: 35, kind: 'hot' },
  { y0: 41, y1: 48, kind: 'cold' },
  { y0: 54, y1: 61, kind: 'hot' },
];
const ROWS: Row[] = [
  { y0: 11, y1: 15, front: 'down' },
  { y0: 24, y1: 28, front: 'up' },
  { y0: 36, y1: 40, front: 'down' },
  { y0: 49, y1: 53, front: 'up' },
];

const LOOP = 18; // seconds
export type Phase = 'nominal' | 'tripped' | 'race' | 'approved' | 'recovered';
export const STAGES: { id: Phase; t0: number; t1: number; short: string; title: string; line: string }[] = [
  { id: 'nominal', t0: 0, t1: 3.5, short: 'Normal', title: 'Normal operation', line: 'Cold air from the CRAH units feeds every rack front.' },
  { id: 'tripped', t0: 3.5, t1: 7, short: 'Chiller fails', title: 'Chiller 2 trips', line: 'The east CRAH units lose cooling. Heat spreads.' },
  { id: 'race', t0: 7, t1: 10, short: 'AI race', title: '16 AI plans race', line: 'Each plan is fast-forwarded 30 min in the solver.' },
  { id: 'approved', t0: 10, t1: 13, short: 'Approved', title: 'Operator approves', line: 'Backup chiller on, hottest racks power-capped.' },
  { id: 'recovered', t0: 13, t1: LOOP, short: 'Recovered', title: 'Hall recovers', line: 'Rack inlets fall back toward the safe band.' },
];
function phaseAt(t: number): Phase {
  for (const st of STAGES) if (t < st.t1) return st.id;
  return 'recovered';
}

const idx = (x: number, y: number) => y * NX + x;

interface Model {
  solid: Uint8Array;
  ret: Uint8Array; // 1 = CRAH return cell
  supply: Int8Array; // -1 left, +1 right, 0 none
  sinkTo: Int32Array; // rack inlet cell -> rack exhaust cell index, -1 otherwise
  exhaustFrom: Int32Array; // rack exhaust cell -> inlet cell, -1 otherwise
  ux: Float32Array;
  uy: Float32Array;
  supplyCells: number[];
  rackOf: Int16Array; // rack id per solid cell, -1 otherwise
  rackInlet: number[][]; // per rack, list of inlet cells
}

function buildModel(): Model {
  const solid = new Uint8Array(N);
  const ret = new Uint8Array(N);
  const supply = new Int8Array(N);
  const sinkTo = new Int32Array(N).fill(-1);
  const exhaustFrom = new Int32Array(N).fill(-1);
  const rackOf = new Int16Array(N).fill(-1);
  const rackInlet: number[][] = [];
  const q = new Float32Array(N);

  // walls: 1 cell border of solid
  for (let x = 0; x < NX; x++) { solid[idx(x, 0)] = 1; solid[idx(x, NY - 1)] = 1; }
  for (let y = 0; y < NY; y++) {
    for (let x = 0; x < SUPPLY_X_L; x++) solid[idx(x, y)] = 1;
    for (let x = SUPPLY_X_R + 1; x < NX; x++) solid[idx(x, y)] = 1;
  }

  // racks: solid blocks, inlet sink in the cold aisle, exhaust source in the hot aisle
  const RACK_FLOW = 1;
  ROWS.forEach((row, r) => {
    for (let k = 0; k < RACKS_PER_ROW; k++) {
      const id = r * RACKS_PER_ROW + k;
      const inlets: number[] = [];
      for (let x = RACK_X0 + k * RACK_W; x < RACK_X0 + (k + 1) * RACK_W; x++) {
        for (let y = row.y0; y <= row.y1; y++) { solid[idx(x, y)] = 1; rackOf[idx(x, y)] = id; }
        const inY = row.front === 'down' ? row.y1 + 1 : row.y0 - 1;
        const exY = row.front === 'down' ? row.y0 - 1 : row.y1 + 1;
        const i = idx(x, inY);
        const e = idx(x, exY);
        q[i] -= RACK_FLOW;
        q[e] += RACK_FLOW;
        sinkTo[i] = e;
        exhaustFrom[e] = i;
        inlets.push(i);
      }
      rackInlet[id] = inlets;
    }
  });

  // CRAH supply into cold aisles, returns from hot aisles, both walls
  const supplyCells: number[] = [];
  let supplyTotal = 0;
  let returnCount = 0;
  for (const a of AISLES) {
    for (let y = a.y0; y <= a.y1; y++) {
      for (const [x, side] of [[SUPPLY_X_L, -1], [SUPPLY_X_R, 1]] as const) {
        const i = idx(x, y);
        if (a.kind === 'cold') { q[i] += 11; supplyTotal += 11; supply[i] = side; supplyCells.push(i); }
        else { ret[i] = 1; returnCount++; }
      }
    }
  }
  for (let i = 0; i < N; i++) if (ret[i]) q[i] -= supplyTotal / returnCount;

  // SOR on lap(phi) = -q, zero-gradient at solids
  const phi = new Float32Array(N);
  const omega = 1.92;
  for (let it = 0; it < 900; it++) {
    for (let y = 1; y < NY - 1; y++) {
      for (let x = 1; x < NX - 1; x++) {
        const i = idx(x, y);
        if (solid[i]) continue;
        let s = 0;
        let n = 0;
        const nb = [i - 1, i + 1, i - NX, i + NX];
        for (const j of nb) if (!solid[j]) { s += phi[j]; n++; }
        if (n === 0) continue;
        const target = (s + q[i]) / n;
        phi[i] += omega * (target - phi[i]);
      }
    }
  }

  // u = -grad(phi), central differences; one-sided (zero) into solids
  const ux = new Float32Array(N);
  const uy = new Float32Array(N);
  const mags: number[] = [];
  for (let y = 1; y < NY - 1; y++) {
    for (let x = 1; x < NX - 1; x++) {
      const i = idx(x, y);
      if (solid[i]) continue;
      const pl = solid[i - 1] ? phi[i] : phi[i - 1];
      const pr = solid[i + 1] ? phi[i] : phi[i + 1];
      const pd = solid[i - NX] ? phi[i] : phi[i - NX];
      const pu = solid[i + NX] ? phi[i] : phi[i + NX];
      ux[i] = -(pr - pl) / 2;
      uy[i] = -(pu - pd) / 2;
      mags.push(Math.hypot(ux[i], uy[i]));
    }
  }
  mags.sort((a, b) => a - b);
  const ref = mags[Math.floor(mags.length * 0.9)] || 1;
  for (let i = 0; i < N; i++) {
    let vx = ux[i] / ref;
    let vy = uy[i] / ref;
    const m = Math.hypot(vx, vy);
    if (m > 2.2) { vx *= 2.2 / m; vy *= 2.2 / m; }
    ux[i] = vx;
    uy[i] = vy;
  }
  return { solid, ret, supply, sinkTo, exhaustFrom, ux, uy, supplyCells, rackOf, rackInlet };
}

function sample(f: Float32Array, x: number, y: number): number {
  x = Math.min(NX - 1.001, Math.max(0, x - 0.5));
  y = Math.min(NY - 1.001, Math.max(0, y - 0.5));
  const x0 = x | 0;
  const y0 = y | 0;
  const fx = x - x0;
  const fy = y - y0;
  const i = y0 * NX + x0;
  return (f[i] * (1 - fx) + f[i + 1] * fx) * (1 - fy) + (f[i + NX] * (1 - fx) + f[i + NX + 1] * fx) * fy;
}

export function HeroTwin() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const heatRef = useRef<HTMLCanvasElement>(null);
  const trailRef = useRef<HTMLCanvasElement>(null);
  const topRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<Phase>('nominal');
  const [peak, setPeak] = useState(0);

  useEffect(() => {
    const wrap = wrapRef.current!;
    const heat = heatRef.current!;
    const trail = trailRef.current!;
    const top = topRef.current!;
    const hctx = heat.getContext('2d')!;
    const tctx = trail.getContext('2d')!;
    const octx = top.getContext('2d')!;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const m = buildModel();
    const T = new Float32Array(N).fill(20);
    const T2 = new Float32Array(N);
    const img = document.createElement('canvas');
    img.width = NX;
    img.height = NY;
    const ictx = img.getContext('2d')!;
    const data = ictx.createImageData(NX, NY);

    // particles
    const P = 2600;
    const px = new Float32Array(P);
    const py = new Float32Array(P);
    const age = new Float32Array(P);
    const life = new Float32Array(P);
    const spawn = (k: number, anywhere: boolean) => {
      if (anywhere) {
        for (;;) {
          const x = 6 + Math.random() * (NX - 13);
          const y = 1 + Math.random() * (NY - 2);
          if (!m.solid[idx(x | 0, y | 0)]) { px[k] = x; py[k] = y; break; }
        }
      } else {
        const c = m.supplyCells[(Math.random() * m.supplyCells.length) | 0];
        px[k] = (c % NX) + Math.random();
        py[k] = ((c / NX) | 0) + Math.random();
      }
      age[k] = 0;
      life[k] = 4 + Math.random() * 6;
    };
    for (let k = 0; k < P; k++) spawn(k, true);

    let W = 0;
    let H = 0;
    let s = 1; // css px per cell
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      W = wrap.clientWidth;
      H = wrap.clientHeight;
      s = Math.min(W / NX, H / NY);
      for (const c of [heat, trail, top]) {
        c.width = Math.round(W * dpr);
        c.height = Math.round(H * dpr);
      }
      tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    let supplyR = 18;
    let rackDT = 10;
    let visible = true;
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }, { threshold: 0 });
    io.observe(wrap);

    const ox = () => (W - NX * s) / 2;
    const oy = () => (H - NY * s) / 2;

    const step = (dt: number, ph: Phase) => {
      // drive the incident
      let retR = 0;
      let nR = 0;
      for (let i = 0; i < N; i++) if (m.ret[i] && (i % NX) > NX / 2) { retR += T[i]; nR++; }
      retR /= nR || 1;
      if (ph === 'tripped' || ph === 'race') {
        supplyR += (retR + 4 - supplyR) * Math.min(1, dt * 1.2);
        rackDT += (10 - rackDT) * dt;
      } else if (ph === 'approved' || ph === 'recovered') {
        supplyR += (18 - supplyR) * Math.min(1, dt * 1.6);
        rackDT += (8 - rackDT) * Math.min(1, dt * 2);
      } else {
        supplyR += (18 - supplyR) * Math.min(1, dt * 2);
        rackDT += (10 - rackDT) * Math.min(1, dt);
      }
      supplyR = Math.min(36, supplyR);

      // semi-Lagrangian advection (sim time runs fast: ~4 cells/s at u=1)
      const v = 9 * dt;
      for (let y = 1; y < NY - 1; y++) {
        for (let x = SUPPLY_X_L; x <= SUPPLY_X_R; x++) {
          const i = idx(x, y);
          if (m.solid[i]) { T2[i] = T[i]; continue; }
          T2[i] = sample(T, x + 0.5 - m.ux[i] * v, y + 0.5 - m.uy[i] * v);
        }
      }
      // diffusion (one explicit pass)
      const k = 0.12;
      for (let y = 1; y < NY - 1; y++) {
        for (let x = SUPPLY_X_L; x <= SUPPLY_X_R; x++) {
          const i = idx(x, y);
          if (m.solid[i]) { T[i] = T2[i]; continue; }
          let s2 = 0;
          let n = 0;
          for (const j of [i - 1, i + 1, i - NX, i + NX]) if (!m.solid[j]) { s2 += T2[j]; n++; }
          T[i] = T2[i] + k * (s2 - n * T2[i]);
        }
      }
      // boundary conditions: supply, rack exhaust
      for (const c of m.supplyCells) T[c] = m.supply[c] < 0 ? 18 : supplyR;
      for (let i = 0; i < N; i++) {
        const from = m.exhaustFrom[i];
        if (from >= 0) T[i] = Math.min(48, T[from] + rackDT);
      }
    };

    const draw = (ph: Phase) => {
      const X = ox();
      const Y = oy();
      // heat map
      const d = data.data;
      for (let i = 0; i < N; i++) {
        const [r, g, b] = tempRGB(T[i]);
        const o = i * 4;
        const isWall = m.solid[i] && m.rackOf[i] < 0;
        d[o] = r; d[o + 1] = g; d[o + 2] = b;
        d[o + 3] = isWall ? 0 : 255;
      }
      ictx.putImageData(data, 0, 0);
      hctx.clearRect(0, 0, W, H);
      hctx.globalAlpha = 0.34;
      hctx.imageSmoothingEnabled = true;
      hctx.imageSmoothingQuality = 'high';
      hctx.drawImage(img, X, Y, NX * s, NY * s);
      hctx.globalAlpha = 1;

      // overlay: walls, racks, CRAHs
      octx.clearRect(0, 0, W, H);
      octx.strokeStyle = 'rgba(255,255,255,0.14)';
      octx.lineWidth = 1;
      octx.strokeRect(X + SUPPLY_X_L * s - 0.5, Y + 1 * s, (SUPPLY_X_R - SUPPLY_X_L + 1) * s, (NY - 2) * s);
      let hottest = 0;
      ROWS.forEach((row, r) => {
        for (let k = 0; k < RACKS_PER_ROW; k++) {
          const id = r * RACKS_PER_ROW + k;
          const inl = m.rackInlet[id];
          let tin = 0;
          for (const c of inl) tin += T[c];
          tin /= inl.length;
          hottest = Math.max(hottest, tin);
          const rx = X + (RACK_X0 + k * RACK_W) * s;
          const ry = Y + row.y0 * s;
          const rw = RACK_W * s;
          const rh = (row.y1 - row.y0 + 1) * s;
          octx.fillStyle = '#0d0f13';
          octx.fillRect(rx + 0.75, ry, rw - 1.5, rh);
          octx.strokeStyle = 'rgba(255,255,255,0.10)';
          octx.strokeRect(rx + 1.25, ry + 0.5, rw - 2.5, rh - 1);
          // inlet (front) edge glows with inlet temperature
          const fy = row.front === 'down' ? ry + rh - Math.max(2, s * 0.7) : ry;
          octx.fillStyle = tempColor(tin);
          octx.globalAlpha = 0.95;
          octx.fillRect(rx + 1.25, fy, rw - 2.5, Math.max(2, s * 0.7));
          octx.globalAlpha = 1;
          if (tin > 32) {
            octx.fillStyle = `rgba(255,70,60,${Math.min(0.5, (tin - 32) / 16)})`;
            octx.fillRect(rx + 1.25, ry + 0.5, rw - 2.5, rh - 1);
          }
        }
      });
      // CRAH units on each wall
      for (const a of AISLES) {
        for (const side of [-1, 1]) {
          const failed = side > 0 && supplyR > 22;
          const x = side < 0 ? X + 1.5 * s : X + (SUPPLY_X_R + 1) * s + 0.5 * s;
          const y = Y + a.y0 * s;
          const h = (a.y1 - a.y0 + 1) * s;
          octx.fillStyle = a.kind === 'cold' ? (failed ? 'rgba(255,80,60,0.20)' : 'rgba(80,180,255,0.16)') : 'rgba(255,255,255,0.04)';
          octx.strokeStyle = a.kind === 'cold' ? (failed ? 'rgba(255,90,70,0.85)' : 'rgba(120,200,255,0.65)') : 'rgba(255,255,255,0.18)';
          octx.beginPath();
          octx.roundRect(x, y + 1, 4 * s, h - 2, 3);
          octx.fill();
          octx.stroke();
          if (a.kind === 'cold') {
            // fan glyph
            const cx = x + 2 * s;
            const cy = y + h / 2;
            const rr = Math.min(1.5 * s, h / 4);
            octx.beginPath();
            octx.arc(cx, cy, rr, 0, Math.PI * 2);
            octx.stroke();
            const spin = failed ? 0 : performance.now() / 120;
            for (let b = 0; b < 3; b++) {
              const ang = spin + (b * Math.PI * 2) / 3;
              octx.beginPath();
              octx.moveTo(cx, cy);
              octx.lineTo(cx + Math.cos(ang) * rr * 0.85, cy + Math.sin(ang) * rr * 0.85);
              octx.stroke();
            }
          } else {
            octx.strokeStyle = 'rgba(255,255,255,0.12)';
            for (let gy = y + 4; gy < y + h - 3; gy += 3) {
              octx.beginPath();
              octx.moveTo(x + 3, gy);
              octx.lineTo(x + 4 * s - 3, gy);
              octx.stroke();
            }
          }
        }
      }
      // labels: aisles, racks, CRAH units
      const fs = Math.max(9, Math.round(s * 1.1));
      const pill = (text: string, x: number, y: number, fg: string, bg: string) => {
        octx.font = `600 ${fs}px "JetBrains Mono", monospace`;
        const w = octx.measureText(text).width + fs * 1.1;
        const h = fs * 1.7;
        octx.fillStyle = bg;
        octx.beginPath();
        octx.roundRect(x, y - h / 2, w, h, h / 2);
        octx.fill();
        octx.fillStyle = fg;
        octx.textBaseline = 'middle';
        octx.fillText(text, x + fs * 0.55, y + 0.5);
      };
      for (const a of AISLES) {
        const cy = Y + ((a.y0 + a.y1 + 1) / 2) * s;
        if (a.kind === 'cold') pill('COLD AISLE', X + 8 * s, cy, '#bfe6ff', 'rgba(20,70,130,0.72)');
        else pill('HOT AISLE', X + 8 * s, cy, '#ffd2c2', 'rgba(120,40,20,0.66)');
      }
      for (const row of [ROWS[0], ROWS[2]]) {
        octx.font = `600 ${fs}px "JetBrains Mono", monospace`;
        octx.fillStyle = 'rgba(255,255,255,0.42)';
        octx.textBaseline = 'middle';
        octx.textAlign = 'center';
        octx.fillText('RACK ROW · 22 racks', X + ((RACK_X0 + RACK_X1) / 2) * s, Y + ((row.y0 + row.y1 + 1) / 2) * s);
        octx.textAlign = 'left';
      }
      octx.font = `700 ${Math.max(8, Math.round(s * 0.9))}px "JetBrains Mono", monospace`;
      octx.textAlign = 'center';
      octx.textBaseline = 'top';
      for (const a of AISLES) {
        if (a.kind !== 'cold') continue;
        for (const side of [-1, 1]) {
          const failed = side > 0 && supplyR > 22;
          const x = side < 0 ? X + 3.5 * s : X + (SUPPLY_X_R + 3) * s;
          octx.fillStyle = failed ? '#ff8a75' : '#9fd6ff';
          octx.fillText(failed ? 'OFF' : 'CRAH', x, Y + (a.y1 + 1) * s + 2);
        }
      }
      octx.textAlign = 'left';
      void ph;
      return hottest;
    };

    const moveParticles = (dt: number) => {
      const X = ox();
      const Y = oy();
      tctx.globalCompositeOperation = 'destination-out';
      tctx.fillStyle = 'rgba(0,0,0,0.16)';
      tctx.fillRect(0, 0, W, H);
      tctx.globalCompositeOperation = 'lighter';
      tctx.lineWidth = Math.max(0.8, s * 0.22);
      tctx.lineCap = 'round';
      const buckets: Path2D[] = [];
      const BK = 14;
      for (let b = 0; b < BK; b++) buckets.push(new Path2D());
      const v = 9 * dt;
      for (let k = 0; k < P; k++) {
        const x0 = px[k];
        const y0 = py[k];
        // RK2 midpoint
        const ax = sample(m.ux, x0, y0);
        const ay = sample(m.uy, x0, y0);
        const mx = x0 + ax * v * 0.5;
        const my = y0 + ay * v * 0.5;
        const bx = sample(m.ux, mx, my);
        const by = sample(m.uy, mx, my);
        let x1 = x0 + bx * v;
        let y1 = y0 + by * v;
        age[k] += dt;
        const ci = idx(Math.min(NX - 1, Math.max(0, x1 | 0)), Math.min(NY - 1, Math.max(0, y1 | 0)));
        const ci0 = idx(Math.min(NX - 1, Math.max(0, x0 | 0)), Math.min(NY - 1, Math.max(0, y0 | 0)));
        if (m.sinkTo[ci0] >= 0 && Math.random() < 0.5) {
          // rack pulls the air through: front -> back
          const e = m.sinkTo[ci0];
          px[k] = (e % NX) + Math.random();
          py[k] = ((e / NX) | 0) + 0.5;
          continue;
        }
        if (m.ret[ci] || m.ret[ci0] || age[k] > life[k] || m.solid[ci] || Math.hypot(bx, by) < 0.01) {
          if (m.solid[ci] && !m.ret[ci] && age[k] <= life[k] && m.sinkTo[ci0] < 0) {
            // slide along the obstacle instead of dying
            x1 = x0; y1 = y0;
            age[k] += 0.4;
          } else {
            spawn(k, Math.random() < 0.25);
            continue;
          }
        }
        px[k] = x1;
        py[k] = y1;
        const t = sample(T, x1, y1);
        const b = Math.max(0, Math.min(BK - 1, Math.floor(((t - 16) / 30) * BK)));
        const p = buckets[b];
        p.moveTo(X + x0 * s, Y + y0 * s);
        p.lineTo(X + x1 * s, Y + y1 * s);
      }
      for (let b = 0; b < BK; b++) {
        tctx.strokeStyle = tempColor(16 + ((b + 0.5) / BK) * 30, 0.75);
        tctx.stroke(buckets[b]);
      }
      tctx.globalCompositeOperation = 'source-over';
    };

    // warm up to a steady state so the first frame is not a cold start
    for (let i = 0; i < 260; i++) step(1 / 30, 'nominal');

    let raf = 0;
    let last = performance.now();
    let t0 = last;
    let lastPhase: Phase = 'nominal';
    let lastPeakUpdate = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!visible) { t0 += dt * 1000; return; }
      const lt = ((now - t0) / 1000) % LOOP;
      const ph = phaseAt(lt);
      if (ph !== lastPhase) { lastPhase = ph; setPhase(ph); }
      const sub = ph === 'approved' || ph === 'recovered' ? 3 : 1;
      for (let k = 0; k < sub; k++) step(dt, ph);
      moveParticles(dt);
      const hottest = draw(ph);
      if (now - lastPeakUpdate > 250) { lastPeakUpdate = now; setPeak(hottest); }
    };
    if (reduce) {
      for (let i = 0; i < 60; i++) moveParticles(1 / 30);
      setPeak(draw('nominal'));
    } else {
      raf = requestAnimationFrame(frame);
    }
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
    };
  }, []);

  const hot = peak > 32;
  const si = STAGES.findIndex((x) => x.id === phase);
  const st = STAGES[si];
  return (
    <div className={`hero-twin phase-${phase}`}>
      <div className="tw-toolbar">
        <ol className="tw-steps">
          {STAGES.map((x, i) => (
            <li key={x.id} className={`tw-step ${i < si ? 'done' : ''} ${i === si ? 'on' : ''}`}>
              <span className="tw-step__bar"><i key={i === si ? phase : 'x'} style={{ animationDuration: `${x.t1 - x.t0}s` }} /></span>
              <span className="tw-step__lbl"><b>{i + 1}</b>{x.short}</span>
            </li>
          ))}
        </ol>
        <div className={`tw-peak ${hot ? 'is-hot' : ''}`}>
          <span>Hottest rack inlet</span>
          <strong>{peak.toFixed(1)} °C</strong>
        </div>
      </div>
      <div className="hero-twin__stage" ref={wrapRef}>
        <canvas ref={heatRef} />
        <canvas ref={trailRef} />
        <canvas ref={topRef} />
        <div className={`hero-race ${phase === 'race' ? 'is-on' : ''}`} aria-hidden="true">
          <div className="hero-race__head">4 models × 4 personas</div>
          <div className="hero-race__lanes">
            {Array.from({ length: 16 }, (_, i) => (
              <i key={i} style={{ ['--d' as string]: `${(i * 137) % 900}ms`, ['--w' as string]: `${30 + ((i * 53) % 70)}%` }} className={i === 6 ? 'win' : ''} />
            ))}
          </div>
        </div>
        <div className={`tw-caption st-${phase}`} key={phase}>
          <span className="tw-caption__n">{si + 1} / 5</span>
          <strong>{st.title}</strong>
          <span className="tw-caption__l">{st.line}</span>
        </div>
      </div>
      <div className="hero-twin__foot">
        <div className="tw-legend">
          <span className="tw-legend__t">Air temperature</span>
          <div className="tw-legend__scale">
            <div className="tw-legend__bar" />
            {[18, 27, 32, 45].map((v) => (
              <span key={v} style={{ left: `${((v - 16) / 29) * 100}%` }}>{v}°</span>
            ))}
          </div>
          <span className="tw-legend__key"><i className="k-ok" />safe 18–27 °C</span>
          <span className="tw-legend__key"><i className="k-bad" />over 32 °C</span>
        </div>
        <span className="tw-note">Live 2D illustration of the solver's model class</span>
      </div>
    </div>
  );
}
