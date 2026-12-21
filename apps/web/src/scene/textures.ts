import * as THREE from 'three';

/**
 * Procedural, canvas-generated textures. Nothing is downloaded: every grille,
 * perforation pattern, fan blade and floor stencil is drawn at startup.
 */

function canvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function finish(c: HTMLCanvasElement, repeat = false): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

// Rack faces are drawn at the real rack aspect (0.6 m x 2.2 m = 0.273) so round
// fans stay round and servers are not stretched. 42U rack holding 8 GPU servers
// (4U each) plus a top-of-rack switch and PDU space.
const RACK_TEX_W = 240;
const RACK_TEX_H = 880;
const SERVERS = 8;

function serverSlots(): { y: number; h: number }[] {
  const top = 70; // switch + cable mgmt at the top
  const bottom = RACK_TEX_H - 30;
  const h = (bottom - top) / SERVERS;
  return Array.from({ length: SERVERS }, (_, i) => ({ y: top + i * h, h }));
}

/** Rack front: stacked GPU servers (bezel, honeycomb intake, drive bays).
 *  Near-greyscale so the per-instance inlet-temperature colour tints it. */
export function makeRackFrontTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(RACK_TEX_W, RACK_TEX_H);
  ctx.fillStyle = '#c9d2d6';
  ctx.fillRect(0, 0, RACK_TEX_W, RACK_TEX_H);
  ctx.fillStyle = '#1a2024';
  ctx.fillRect(8, 8, RACK_TEX_W - 16, RACK_TEX_H - 16);
  // top-of-rack switch with ports
  ctx.fillStyle = '#3a4449';
  ctx.fillRect(16, 18, RACK_TEX_W - 32, 40);
  ctx.fillStyle = '#0d1114';
  for (let x = 24; x < RACK_TEX_W - 28; x += 11) {
    ctx.fillRect(x, 26, 8, 9);
    ctx.fillRect(x, 40, 8, 9);
  }
  for (const { y, h } of serverSlots()) {
    // chassis bezel
    ctx.fillStyle = '#aab5ba';
    ctx.fillRect(14, y + 3, RACK_TEX_W - 28, h - 6);
    // honeycomb intake grille
    ctx.fillStyle = '#2b3338';
    ctx.fillRect(22, y + 10, RACK_TEX_W - 44, h * 0.55);
    ctx.fillStyle = '#0c1013';
    for (let yy = y + 15; yy < y + 10 + h * 0.55 - 4; yy += 7) {
      const off = (Math.round((yy - y) / 7) % 2) * 4;
      for (let xx = 27 + off; xx < RACK_TEX_W - 26; xx += 8) {
        ctx.beginPath();
        ctx.arc(xx, yy, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // drive bays
    const by = y + 14 + h * 0.55;
    const bh = h - (by - y) - 10;
    for (let k = 0; k < 6; k++) {
      const bx = 22 + k * ((RACK_TEX_W - 44) / 6);
      ctx.fillStyle = '#5d686e';
      ctx.fillRect(bx + 1, by, (RACK_TEX_W - 44) / 6 - 3, bh);
      ctx.fillStyle = '#1b2125';
      ctx.fillRect(bx + 4, by + bh * 0.35, (RACK_TEX_W - 44) / 6 - 9, 3);
    }
    // handles
    ctx.fillStyle = '#e4eaec';
    ctx.fillRect(16, y + 8, 4, h - 16);
    ctx.fillRect(RACK_TEX_W - 20, y + 8, 4, h - 16);
  }
  return finish(c);
}

/** Rack rear: each server shows a row of round exhaust fans and two PSUs. */
export function makeRackBackTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(RACK_TEX_W, RACK_TEX_H);
  ctx.fillStyle = '#7d898f';
  ctx.fillRect(0, 0, RACK_TEX_W, RACK_TEX_H);
  ctx.fillStyle = '#20272b';
  ctx.fillRect(8, 8, RACK_TEX_W - 16, RACK_TEX_H - 16);
  // switch rear + cable bundle
  ctx.fillStyle = '#2f383d';
  ctx.fillRect(16, 18, RACK_TEX_W - 32, 40);
  const cableColors = ['#7c8a90', '#5a8ea0', '#c2a45a', '#8b7fb0'];
  for (let i = 0; i < 6; i++) {
    ctx.strokeStyle = cableColors[i % cableColors.length];
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(20, 24 + i * 5.5);
    ctx.lineTo(RACK_TEX_W - 20, 26 + i * 5.5);
    ctx.stroke();
  }
  for (const { y, h } of serverSlots()) {
    ctx.fillStyle = '#4a555b';
    ctx.fillRect(14, y + 3, RACK_TEX_W - 28, h - 6);
    // 3 round fans, sized from the slot height so they stay circles
    const r = Math.min(h * 0.3, (RACK_TEX_W - 40) / 6 - 3);
    const cy = y + h * 0.42;
    for (let k = 0; k < 3; k++) {
      const cx = 20 + r + 2 + k * ((RACK_TEX_W - 40 - 2 * r) / 2);
      ctx.fillStyle = '#121619';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#8e999e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#5b666c';
      ctx.lineWidth = 2.5;
      for (let b = 0; b < 7; b++) {
        const a0 = (b / 7) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.62, a0, a0 + 0.55);
        ctx.stroke();
      }
      ctx.fillStyle = '#9aa5aa';
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.22, 0, Math.PI * 2);
      ctx.fill();
    }
    // PSUs along the bottom of each chassis
    const py = y + h * 0.78;
    ctx.fillStyle = '#2a3236';
    ctx.fillRect(22, py, (RACK_TEX_W - 52) / 2, h * 0.14);
    ctx.fillRect(30 + (RACK_TEX_W - 52) / 2, py, (RACK_TEX_W - 52) / 2, h * 0.14);
    ctx.fillStyle = '#58d68d';
    ctx.fillRect(26, py + 3, 4, 4);
    ctx.fillRect(34 + (RACK_TEX_W - 52) / 2, py + 3, 4, 4);
  }
  // side rails
  ctx.fillStyle = '#9aa6ab';
  ctx.fillRect(8, 8, 5, RACK_TEX_H - 16);
  ctx.fillRect(RACK_TEX_W - 13, 8, 5, RACK_TEX_H - 16);
  return finish(c);
}

/** Perforated raised-floor tile (supply) or dark return grille. */
export function makeTileTexture(kind: 'supply' | 'return'): THREE.CanvasTexture {
  const [c, ctx] = canvas(128, 128);
  if (kind === 'supply') {
    ctx.fillStyle = '#d3e3e9';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#eef6f8';
    ctx.fillRect(0, 0, 128, 5);
    ctx.fillRect(0, 123, 128, 5);
    ctx.fillRect(0, 0, 5, 128);
    ctx.fillRect(123, 0, 5, 128);
    ctx.fillStyle = '#16232a';
    for (let y = 16; y <= 112; y += 12) {
      for (let x = 16; x <= 112; x += 12) {
        ctx.beginPath();
        ctx.arc(x + ((Math.round((y - 16) / 12) % 2) ? 6 : 0), y, 3.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.fillStyle = 'rgba(120,190,215,0.35)';
    ctx.fillRect(6, 6, 116, 116);
  } else {
    ctx.fillStyle = '#4a565c';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#1b2226';
    for (let y = 12; y < 120; y += 9) ctx.fillRect(10, y, 108, 4);
    ctx.strokeStyle = '#8a979d';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 124, 124);
  }
  return finish(c);
}

/** Spinning fan blades (transparent background) for CRAH supply faces and chillers. */
export function makeFanBladeTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(128, 128);
  ctx.translate(64, 64);
  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((i / 6) * Math.PI * 2);
    ctx.fillStyle = '#c4d0d5';
    ctx.strokeStyle = '#5d696f';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-5, -12);
    ctx.quadraticCurveTo(-24, -36, -8, -58);
    ctx.quadraticCurveTo(8, -50, 12, -26);
    ctx.quadraticCurveTo(8, -16, 5, -12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = '#2c353a';
  ctx.beginPath();
  ctx.arc(0, 0, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#8e9ba1';
  ctx.beginPath();
  ctx.arc(0, 0, 6, 0, Math.PI * 2);
  ctx.fill();
  const tex = finish(c);
  return tex;
}

/** Dark slatted return grille for the top of air units. */
export function makeGrilleTexture(): THREE.CanvasTexture {
  const [c, ctx] = canvas(128, 128);
  ctx.fillStyle = '#1c2428';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 6; y < 124; y += 8) {
    ctx.fillStyle = '#5c686e';
    ctx.fillRect(6, y, 116, 3);
  }
  ctx.strokeStyle = '#8d9aa0';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 124, 124);
  return finish(c);
}

/** Floor stencil text ("COLD AISLE" / "HOT AISLE"). */
export function makeAisleLabelTexture(text: string, color: string): THREE.CanvasTexture {
  const [c, ctx] = canvas(512, 128);
  ctx.clearRect(0, 0, 512, 128);
  ctx.font = '600 58px Inter, "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  // manual letter spacing
  const spacing = 10;
  const chars = [...text];
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1);
  let x = 256 - total / 2;
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x + widths[i] / 2, 66);
    x += widths[i] + spacing;
  }
  // thin rules either side
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.55;
  ctx.fillRect(20, 22, total + 40, 2);
  ctx.fillRect(20, 104, total + 40, 2);
  ctx.globalAlpha = 1;
  return finish(c);
}
