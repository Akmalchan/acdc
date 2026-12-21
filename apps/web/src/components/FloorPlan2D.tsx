import { useEffect, useRef } from 'react';
import type { Layout } from '@acdc/sim';
import type { FieldFrame } from '../lib/types';
import { tempColor, tempRGB } from '../landing/thermal';

/*
 * Clean 2D top-down view of the real solver state (not the landing-page toy):
 *   - heat map  = air temperature at server-inlet height (1.2 m) from the live field
 *   - airflow   = 2D tracer streaks advected through the same slice's (ux, uz)
 *   - racks     = dark blocks, inlet edge coloured by measured inlet temperature
 * Everything is read from `frame`; nothing here is simulated separately.
 */

const SLICE_HEIGHT_M = 1.2;
const TRACERS = 2600;

interface Props {
  layout: Layout;
  frame: FieldFrame | null;
  speed: number;
}

export function FloorPlan2D({ layout, frame, speed }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const heatRef = useRef<HTMLCanvasElement>(null);
  const trailRef = useRef<HTMLCanvasElement>(null);
  const topRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const speedRef = useRef(speed);
  speedRef.current = speed;

  useEffect(() => {
    const wrap = wrapRef.current!;
    const heat = heatRef.current!;
    const trail = trailRef.current!;
    const top = topRef.current!;
    const hctx = heat.getContext('2d')!;
    const tctx = trail.getContext('2d')!;
    const octx = top.getContext('2d')!;
    const roomW = layout.room.width;
    const roomD = layout.room.depth;

    let W = 0;
    let H = 0;
    let s = 1; // css px per metre
    let fitS = 1;
    let X0 = 0;
    let Y0 = 0;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      W = wrap.clientWidth;
      H = wrap.clientHeight;
      const padTop = 64;
      const padBottom = 96;
      const padLeft = 96; // aisle labels
      const padRight = 24;
      s = Math.max(1, Math.min((W - padLeft - padRight) / roomW, (H - padTop - padBottom) / roomD));
      fitS = s;
      X0 = padLeft + (W - padLeft - padRight - roomW * s) / 2;
      Y0 = padTop + (H - padTop - padBottom - roomD * s) / 2;
      for (const c of [heat, trail, top]) {
        c.width = Math.round(W * dpr);
        c.height = Math.round(H * dpr);
      }
      for (const ctx of [hctx, tctx, octx]) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    // slice buffers, rebuilt when a new frame arrives
    let sliceFor: FieldFrame | null = null;
    let nx = 0;
    let nz = 0;
    let cell = 0.5;
    let T = new Float32Array(0);
    let UX = new Float32Array(0);
    let UZ = new Float32Array(0);
    let AIR = new Uint8Array(0);
    const img = document.createElement('canvas');
    const ictx = img.getContext('2d')!;

    const rebuildSlice = (f: FieldFrame) => {
      sliceFor = f;
      nx = f.nx;
      nz = f.nz;
      cell = f.cell;
      const iy = Math.min(f.ny - 1, Math.max(0, Math.floor(SLICE_HEIGHT_M / cell)));
      if (T.length !== nx * nz) {
        T = new Float32Array(nx * nz);
        UX = new Float32Array(nx * nz);
        UZ = new Float32Array(nx * nz);
        AIR = new Uint8Array(nx * nz);
        img.width = nx;
        img.height = nz;
      }
      for (let iz = 0; iz < nz; iz++) {
        for (let ix = 0; ix < nx; ix++) {
          const i3 = ix + nx * (iy + f.ny * iz);
          const i2 = ix + nx * iz;
          const p = i3 * 4;
          AIR[i2] = f.air[i3] ? 1 : 0;
          T[i2] = 10 + 50 * f.field[p + 3];
          UX[i2] = f.field[p];
          UZ[i2] = f.field[p + 2];
        }
      }
      const data = ictx.createImageData(nx, nz);
      for (let i = 0; i < nx * nz; i++) {
        const [r, g, b] = tempRGB(T[i]);
        const o = i * 4;
        data.data[o] = r;
        data.data[o + 1] = g;
        data.data[o + 2] = b;
        data.data[o + 3] = AIR[i] ? 255 : 0;
      }
      ictx.putImageData(data, 0, 0);
    };

    const sampleU = (x: number, z: number): [number, number] => {
      const fx = x / cell - 0.5;
      const fz = z / cell - 0.5;
      const ix = Math.max(0, Math.min(nx - 2, Math.floor(fx)));
      const iz = Math.max(0, Math.min(nz - 2, Math.floor(fz)));
      const tx = Math.min(1, Math.max(0, fx - ix));
      const tz = Math.min(1, Math.max(0, fz - iz));
      const i = ix + nx * iz;
      const lerp = (a: Float32Array) =>
        (a[i] * (1 - tx) + a[i + 1] * tx) * (1 - tz) + (a[i + nx] * (1 - tx) + a[i + nx + 1] * tx) * tz;
      return [lerp(UX), lerp(UZ)];
    };
    const isAir = (x: number, z: number) => {
      const ix = Math.floor(x / cell);
      const iz = Math.floor(z / cell);
      if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) return false;
      return AIR[ix + nx * iz] === 1;
    };

    // tracers (metres)
    const px = new Float32Array(TRACERS);
    const pz = new Float32Array(TRACERS);
    const age = new Float32Array(TRACERS);
    const life = new Float32Array(TRACERS);
    const supplyVents = (layout.vents ?? []).filter((v) => v.kind === 'supply');
    const rackBacks = layout.racks.map((rack) => {
      const [sx, , sz] = rack.size ?? [0.6, 2.2, 1.2];
      const o = 0.2;
      if (rack.facing === '+z') return { x: rack.pos[0], z: rack.pos[2] - o, w: sx, d: 0.01 };
      if (rack.facing === '-z') return { x: rack.pos[0], z: rack.pos[2] + sz + o, w: sx, d: 0.01 };
      if (rack.facing === '+x') return { x: rack.pos[0] - o, z: rack.pos[2], w: 0.01, d: sz };
      return { x: rack.pos[0] + sx + o, z: rack.pos[2], w: 0.01, d: sz };
    });
    const spawn = (k: number) => {
      const r = Math.random();
      age[k] = 0;
      life[k] = 3 + Math.random() * 5;
      if (r < 0.5 && supplyVents.length) {
        const v = supplyVents[(Math.random() * supplyVents.length) | 0];
        px[k] = v.pos[0] + Math.random() * v.size[0];
        pz[k] = v.pos[2] + Math.random() * v.size[2];
        return;
      }
      if (r < 0.85 && rackBacks.length) {
        const b = rackBacks[(Math.random() * rackBacks.length) | 0];
        px[k] = b.x + Math.random() * b.w;
        pz[k] = b.z + Math.random() * b.d;
        return;
      }
      for (let tries = 0; tries < 30; tries++) {
        const x = Math.random() * roomW;
        const z = Math.random() * roomD;
        if (!nx || isAir(x, z)) {
          px[k] = x;
          pz[k] = z;
          break;
        }
      }
      age[k] = 0;
      life[k] = 2.5 + Math.random() * 4;
    };
    for (let k = 0; k < TRACERS; k++) {
      spawn(k);
      age[k] = Math.random() * life[k];
    }

    const rows = new Map<number, { z0: number; z1: number; x0: number; facing: string }>();
    for (const rack of layout.racks) {
      const sz = (rack.size ?? [0.6, 2.2, 1.2])[2];
      const key = Math.round(rack.pos[2] * 10);
      const row = rows.get(key);
      if (row) row.x0 = Math.min(row.x0, rack.pos[0]);
      else rows.set(key, { z0: rack.pos[2], z1: rack.pos[2] + sz, x0: rack.pos[0], facing: rack.facing });
    }
    const sorted = [...rows.values()].sort((a, b) => a.z0 - b.z0);
    const aisles: Array<{ z: number; x0: number; cold: boolean }> = [];
    for (let i = 0; i + 1 < sorted.length; i++) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (b.z0 - a.z1 < 0.4) continue;
      aisles.push({ z: (a.z1 + b.z0) / 2, x0: Math.min(a.x0, b.x0), cold: a.facing === '+z' && b.facing === '-z' });
    }

    const mouse = { x: -1, y: -1 };
    const onMove = (e: PointerEvent) => {
      const r = wrap.getBoundingClientRect();
      mouse.x = e.clientX - r.left;
      mouse.y = e.clientY - r.top;
    };
    // zoom (wheel / pinch) around the cursor, drag to pan, double-click to fit
    let drag: { x: number; y: number } | null = null;
    const onLeave = () => { mouse.x = -1; mouse.y = -1; drag = null; };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = wrap.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
      const next = Math.min(12 * fitS, Math.max(0.6 * fitS, s * f));
      const k = next / s;
      X0 = mx - (mx - X0) * k;
      Y0 = my - (my - Y0) * k;
      s = next;
      tctx.clearRect(0, 0, W, H);
    };
    const onDown = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY }; wrap.style.cursor = 'grabbing'; };
    const onUp = () => { drag = null; wrap.style.cursor = ''; };
    const onDrag = (e: PointerEvent) => {
      onMove(e);
      if (!drag) return;
      X0 += e.clientX - drag.x;
      Y0 += e.clientY - drag.y;
      drag = { x: e.clientX, y: e.clientY };
      tctx.clearRect(0, 0, W, H);
    };
    const onDbl = () => { resize(); };
    wrap.addEventListener('pointermove', onDrag);
    wrap.addEventListener('pointerleave', onLeave);
    wrap.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    wrap.addEventListener('wheel', onWheel, { passive: false });
    wrap.addEventListener('dblclick', onDbl);

    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const f = frameRef.current;
      if (f && f !== sliceFor) rebuildSlice(f);

      // heat map
      hctx.clearRect(0, 0, W, H);
      if (nx) {
        hctx.imageSmoothingEnabled = true;
        hctx.imageSmoothingQuality = 'high';
        hctx.globalAlpha = 0.42;
        hctx.drawImage(img, X0, Y0, nx * cell * s, nz * cell * s);
        hctx.globalAlpha = 1;
      }

      // tracer streaks: fade old trail, draw new segments
      tctx.globalCompositeOperation = 'destination-out';
      tctx.fillStyle = 'rgba(0,0,0,0.12)';
      tctx.fillRect(0, 0, W, H);
      tctx.globalCompositeOperation = 'source-over';
      if (nx) {
        const visual = speedRef.current >= 60 ? 3.2 : speedRef.current >= 10 ? 2.6 : 2;
        tctx.lineWidth = 1.4;
        tctx.lineCap = 'round';
        const BINS = [18, 22, 26, 30, 35, 40, 46];
        const paths = BINS.map(() => new Path2D());
        for (let k = 0; k < TRACERS; k++) {
          age[k] += dt;
          if (age[k] > life[k] || !isAir(px[k], pz[k])) { spawn(k); continue; }
          const [ux, uz] = sampleU(px[k], pz[k]);
          if (ux * ux + uz * uz < 0.0004) { age[k] += dt * 4; }
          const x1 = px[k] + ux * visual * dt;
          const z1 = pz[k] + uz * visual * dt;
          const ti = Math.max(0, Math.min(nx * nz - 1, Math.floor(px[k] / cell) + nx * Math.floor(pz[k] / cell)));
          let b = 0;
          while (b < BINS.length - 1 && T[ti] > BINS[b]) b++;
          paths[b].moveTo(X0 + px[k] * s, Y0 + pz[k] * s);
          paths[b].lineTo(X0 + x1 * s, Y0 + z1 * s);
          px[k] = x1;
          pz[k] = z1;
        }
        paths.forEach((path, b) => {
          tctx.strokeStyle = tempColor(BINS[b] - 2, 0.9);
          tctx.stroke(path);
        });
      }

      // overlay: room, racks, air units, CDUs
      octx.clearRect(0, 0, W, H);
      octx.strokeStyle = 'rgba(255,255,255,0.16)';
      octx.lineWidth = 1;
      octx.strokeRect(X0 - 0.5, Y0 - 0.5, roomW * s + 1, roomD * s + 1);

      for (const v of layout.vents ?? []) {
        const vx = X0 + v.pos[0] * s;
        const vy = Y0 + v.pos[2] * s;
        const supplyTile = v.kind === 'supply';
        octx.fillStyle = supplyTile ? 'rgba(90,170,255,0.22)' : 'rgba(255,255,255,0.05)';
        octx.strokeStyle = supplyTile ? 'rgba(120,190,255,0.55)' : 'rgba(255,255,255,0.18)';
        octx.fillRect(vx + 1, vy + 1, v.size[0] * s - 2, v.size[2] * s - 2);
        octx.strokeRect(vx + 1.5, vy + 1.5, v.size[0] * s - 3, v.size[2] * s - 3);
      }
      octx.font = '600 10px "JetBrains Mono", monospace';
      octx.textBaseline = 'middle';
      for (const aisle of aisles) {
        const cy = Y0 + aisle.z * s;
        const text = aisle.cold ? 'COLD AISLE' : 'HOT AISLE';
        const w = octx.measureText(text).width + 14;
        const bx = X0 + aisle.x0 * s - w - 10;
        octx.fillStyle = aisle.cold ? 'rgba(20,70,130,0.85)' : 'rgba(130,40,30,0.85)';
        octx.beginPath();
        octx.roundRect(bx, cy - 9, w, 18, 9);
        octx.fill();
        octx.fillStyle = aisle.cold ? '#bfe6ff' : '#ffd2c4';
        octx.fillText(text, bx + 7, cy + 0.5);
      }

      const inlet = new Map<string, number>();
      for (const r of f?.racks ?? []) inlet.set(r.id, r.inletTempC);
      let hover: { id: string; t: number; x: number; y: number } | null = null;
      const edge = Math.max(2, s * 0.12);
      for (const rack of layout.racks) {
        const [sx, , sz] = rack.size ?? [0.6, 2.2, 1.2];
        const rx = X0 + rack.pos[0] * s;
        const ry = Y0 + rack.pos[2] * s;
        const rw = sx * s;
        const rh = sz * s;
        const t = inlet.get(rack.id) ?? 22;
        octx.fillStyle = '#0d0f13';
        octx.fillRect(rx + 0.6, ry, rw - 1.2, rh);
        if (t > 27) {
          octx.fillStyle = `rgba(255,70,60,${Math.min(0.55, (t - 27) / 20)})`;
          octx.fillRect(rx + 0.6, ry, rw - 1.2, rh);
        }
        octx.fillStyle = tempColor(t);
        if (rack.facing === '+z') octx.fillRect(rx + 0.6, ry + rh - edge, rw - 1.2, edge);
        else if (rack.facing === '-z') octx.fillRect(rx + 0.6, ry, rw - 1.2, edge);
        else if (rack.facing === '+x') octx.fillRect(rx + rw - edge, ry, edge, rh);
        else octx.fillRect(rx, ry, edge, rh);
        if (mouse.x >= rx && mouse.x <= rx + rw && mouse.y >= ry && mouse.y <= ry + rh) {
          hover = { id: rack.id, t, x: rx + rw / 2, y: ry };
          octx.strokeStyle = 'rgba(255,255,255,0.9)';
          octx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);
        }
      }

      const running = !(f?.incident.active && !f.approved);
      for (const unit of layout.airUnits) {
        const [sx, , sz] = unit.size;
        const ux = X0 + unit.pos[0] * s;
        const uy = Y0 + unit.pos[2] * s;
        const uw = sx * s;
        const uh = sz * s;
        octx.fillStyle = running ? 'rgba(80,180,255,0.14)' : 'rgba(255,170,60,0.16)';
        octx.strokeStyle = running ? 'rgba(130,205,255,0.75)' : 'rgba(255,180,90,0.85)';
        octx.beginPath();
        octx.roundRect(ux, uy, uw, uh, 3);
        octx.fill();
        octx.stroke();
        const cx = ux + uw / 2;
        const cy = uy + uh / 2;
        const rr = Math.min(uw, uh) * 0.32;
        octx.beginPath();
        octx.arc(cx, cy, rr, 0, Math.PI * 2);
        octx.stroke();
        const spin = (now / 1000) * (unit.fanPercent ?? 100) / 25;
        for (let b = 0; b < 3; b++) {
          const ang = spin + (b * Math.PI * 2) / 3;
          octx.beginPath();
          octx.moveTo(cx, cy);
          octx.lineTo(cx + Math.cos(ang) * rr * 0.85, cy + Math.sin(ang) * rr * 0.85);
          octx.stroke();
        }
      }

      if (hover) {
        const text = `${hover.id}  ${hover.t.toFixed(1)} °C`;
        octx.font = '600 12px "JetBrains Mono", monospace';
        const w = octx.measureText(text).width + 18;
        const h = 24;
        const bx = Math.min(W - w - 8, Math.max(8, hover.x - w / 2));
        const by = hover.y - h - 8;
        octx.fillStyle = 'rgba(12,14,18,0.92)';
        octx.strokeStyle = 'rgba(255,255,255,0.14)';
        octx.beginPath();
        octx.roundRect(bx, by, w, h, 12);
        octx.fill();
        octx.stroke();
        octx.fillStyle = tempColor(hover.t);
        octx.beginPath();
        octx.arc(bx + 10, by + h / 2, 3.5, 0, Math.PI * 2);
        octx.fill();
        octx.fillStyle = '#e9edf2';
        octx.textBaseline = 'middle';
        octx.fillText(text, bx + 18, by + h / 2 + 0.5);
      }
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      wrap.removeEventListener('pointermove', onDrag);
      wrap.removeEventListener('pointerleave', onLeave);
      wrap.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      wrap.removeEventListener('wheel', onWheel);
      wrap.removeEventListener('dblclick', onDbl);
    };
  }, [layout]);

  return (
    <div ref={wrapRef} className="floorplan-2d" aria-label="Top-down floor plan: air temperature at 1.2 m with live airflow">
      <canvas ref={heatRef} />
      <canvas ref={trailRef} />
      <canvas ref={topRef} />
      <div className="fp-key" tabIndex={0} aria-label="How the air moves">
        <span className="fp-key-pill">How the air moves</span>
        <ol>
          <li><i className="fp-dot cold" /><span>Cold air rises from the <b>floor tiles</b></span></li>
          <li><i className="fp-dot cold" /><span>Servers pull it in the <b>front</b></span></li>
          <li><i className="fp-dot hot" /><span>Hot air leaves the <b>back</b></span></li>
          <li><i className="fp-dot ac" /><span><b>AC units</b> cool it and send it back under the floor</span></li>
        </ol>
      </div>
      <div className="fp-zoom-hint">Scroll to zoom · drag to move · double-click to fit</div>
    </div>
  );
}
