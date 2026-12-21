import * as THREE from 'three';
import type { Layout } from '@acdc/sim';
import type { FieldFrame } from '../lib/types';
import { COLORMAP_GLSL } from './colormap';
import { rackFaces, rackSize, unitSupplyFace } from './geometry';

/**
 * Streamlines integrated with RK4 through the solver's own velocity field
 * (frame.field.rgb, m/s on the voxel grid) — no synthetic motion.
 *
 * Each streamline is emitted as a camera-facing ribbon (2 vertices per sample)
 * so all lines render in ONE draw call. Flow direction is shown by pulses that
 * travel along arclength, and colour is sampled from the solver's temperature
 * volume in the vertex shader, so it updates every frame.
 */

const STEP_M = 0.085;
const MAX_LENGTH_M = 15;
const MAX_POINTS = Math.floor(MAX_LENGTH_M / STEP_M) + 2;
const MAX_LINES = 420;

interface Sampler {
  nx: number;
  ny: number;
  nz: number;
  cell: number;
  field: Float32Array;
  air: Float32Array;
}

/** Trilinear sample of the solver velocity; solid neighbours are dropped and
 *  weights renormalised (same idea as the solver's semi-Lagrangian stencil). */
function sampleVelocity(s: Sampler, x: number, y: number, z: number, out: Float32Array): boolean {
  const gx = x / s.cell - 0.5;
  const gy = y / s.cell - 0.5;
  const gz = z / s.cell - 0.5;
  const ix0 = Math.floor(gx);
  const iy0 = Math.floor(gy);
  const iz0 = Math.floor(gz);
  if (ix0 < -1 || iy0 < -1 || iz0 < -1 || ix0 >= s.nx || iy0 >= s.ny || iz0 >= s.nz) return false;
  const fx = gx - ix0;
  const fy = gy - iy0;
  const fz = gz - iz0;
  let vx = 0;
  let vy = 0;
  let vz = 0;
  let wsum = 0;
  for (let dz = 0; dz < 2; dz++) {
    const iz = iz0 + dz;
    if (iz < 0 || iz >= s.nz) continue;
    const wz = dz === 0 ? 1 - fz : fz;
    if (wz <= 0) continue;
    for (let dy = 0; dy < 2; dy++) {
      const iy = iy0 + dy;
      if (iy < 0 || iy >= s.ny) continue;
      const wy = dy === 0 ? 1 - fy : fy;
      if (wy <= 0) continue;
      for (let dx = 0; dx < 2; dx++) {
        const ix = ix0 + dx;
        if (ix < 0 || ix >= s.nx) continue;
        const wx = dx === 0 ? 1 - fx : fx;
        if (wx <= 0) continue;
        const w = wx * wy * wz;
        const idx = ix + s.nx * (iy + s.ny * iz);
        if (!s.air[idx]) continue;
        const p = idx * 4;
        vx += s.field[p] * w;
        vy += s.field[p + 1] * w;
        vz += s.field[p + 2] * w;
        wsum += w;
      }
    }
  }
  if (wsum < 0.3) return false;
  out[0] = vx / wsum;
  out[1] = vy / wsum;
  out[2] = vz / wsum;
  return true;
}

const k1 = new Float32Array(3);
const k2 = new Float32Array(3);
const k3 = new Float32Array(3);
const k4 = new Float32Array(3);

function normalize(v: Float32Array): number {
  const m = Math.hypot(v[0], v[1], v[2]);
  if (m < 1e-6) return 0;
  v[0] /= m;
  v[1] /= m;
  v[2] /= m;
  return m;
}

/** Integrate one streamline forward; returns flat xyz room-local points. */
function integrate(s: Sampler, sx: number, sy: number, sz: number, out: number[]): number {
  let x = sx;
  let y = sy;
  let z = sz;
  const W = s.nx * s.cell;
  const H = s.ny * s.cell;
  const D = s.nz * s.cell;
  const half = STEP_M * 0.5;
  const sixth = STEP_M / 6;
  out.push(x, y, z);
  let count = 1;
  for (let step = 0; step < MAX_POINTS - 1; step++) {
    if (!sampleVelocity(s, x, y, z, k1)) break;
    const speed = normalize(k1);
    if (speed < 0.02 || speed > 7) break;
    if (!sampleVelocity(s, x + k1[0] * half, y + k1[1] * half, z + k1[2] * half, k2)) break;
    if (normalize(k2) === 0) break;
    if (!sampleVelocity(s, x + k2[0] * half, y + k2[1] * half, z + k2[2] * half, k3)) break;
    if (normalize(k3) === 0) break;
    if (!sampleVelocity(s, x + k3[0] * STEP_M, y + k3[1] * STEP_M, z + k3[2] * STEP_M, k4)) break;
    if (normalize(k4) === 0) break;
    x += (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]) * sixth;
    y += (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]) * sixth;
    z += (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]) * sixth;
    if (x < 0.02 || x > W - 0.02 || y < 0.01 || y > H - 0.02 || z < 0.02 || z > D - 0.02) break;
    out.push(x, y, z);
    count++;
  }
  return count;
}

interface Seed {
  x: number;
  y: number;
  z: number;
}

function buildSeeds(layout: Layout): Seed[] {
  const seeds: Seed[] = [];
  const golden = 2.399963;

  // 1. Cold supply: perforated floor tiles. Streamlines rise, then get pulled into rack fronts.
  for (const vent of layout.vents ?? []) {
    if (vent.kind !== 'supply') continue;
    const airflow = vent.airflow ?? 0;
    if (airflow <= 0) continue;
    const count = Math.max(2, Math.min(4, Math.round(airflow * 12)));
    const cx = vent.pos[0] + vent.size[0] / 2;
    const cz = vent.pos[2] + vent.size[2] / 2;
    const rad = Math.min(0.22, Math.min(vent.size[0], vent.size[2]) * 0.34);
    for (let i = 0; i < count; i++) {
      const a = i * golden;
      const r = rad * Math.sqrt((i + 0.5) / count);
      seeds.push({ x: cx + Math.cos(a) * r, y: vent.pos[1] + 0.28, z: cz + Math.sin(a) * r });
    }
  }

  // 2. Hot exhaust: behind every rack, spread over the rear face.
  for (const rack of layout.racks) {
    const size = rackSize(rack);
    const faces = rackFaces(rack);
    const [bx, bz] = faces.backNormal;
    const perpX = Math.abs(bz);
    const perpZ = Math.abs(bx);
    const faceWidth = perpX > 0.5 ? size[0] : size[2];
    const perRack = 3;
    for (let i = 0; i < perRack; i++) {
      const ty = i / (perRack - 1);
      const y = rack.pos[1] + 0.4 + ty * (size[1] - 0.8);
      const u = ((i % 2 === 0 ? -1 : 1) * 0.24 + (i - 1) * 0.05) * faceWidth;
      seeds.push({
        x: faces.back[0] + bx * 0.16 + perpX * u,
        y,
        z: faces.back[2] + bz * 0.16 + perpZ * u,
      });
    }
  }

  // 3. Cold supply from air-unit faces.
  for (const unit of layout.airUnits) {
    const face = unitSupplyFace(unit);
    const [nx, nz] = face.normal;
    const perpX = Math.abs(nz);
    const perpZ = Math.abs(nx);
    const faceWidth = perpX > 0.5 ? unit.size[0] : unit.size[2];
    const heights = [0.7, 1.4, 2.1];
    heights.forEach((h, i) => {
      if (h > unit.size[1] - 0.25) return;
      const u = (i - 1) * 0.28 * faceWidth;
      seeds.push({
        x: face.center[0] + nx * 0.18 + perpX * u,
        y: unit.pos[1] + h,
        z: face.center[2] + nz * 0.18 + perpZ * u,
      });
    });
  }

  return seeds.slice(0, MAX_LINES);
}

export interface StreamlineBuild {
  geometry: THREE.BufferGeometry;
  lineCount: number;
  pointCount: number;
}

/** Integrate all seeds and pack them into one ribbon geometry (room-local coords). */
export function buildStreamlines(layout: Layout, frame: FieldFrame): StreamlineBuild {
  const sampler: Sampler = {
    nx: frame.nx,
    ny: frame.ny,
    nz: frame.nz,
    cell: frame.cell,
    field: frame.field,
    air: frame.air,
  };
  const seeds = buildSeeds(layout);
  const lines: number[][] = [];
  let pointCount = 0;
  for (const seed of seeds) {
    const pts: number[] = [];
    const n = integrate(sampler, seed.x, seed.y, seed.z, pts);
    if (n >= 3) {
      lines.push(pts);
      pointCount += n;
    }
  }

  const vertexCount = pointCount * 2;
  const positions = new Float32Array(vertexCount * 3);
  const dirs = new Float32Array(vertexCount * 3);
  const sides = new Float32Array(vertexCount);
  const sArr = new Float32Array(vertexCount);
  const lenArr = new Float32Array(vertexCount);
  const indices = new Uint32Array(Math.max(0, (pointCount - lines.length) * 6));

  let v = 0;
  let ii = 0;
  for (const pts of lines) {
    const n = pts.length / 3;
    const base = v;
    const len = (n - 1) * STEP_M;
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(n - 1, i + 1);
      let dx = pts[i1 * 3] - pts[i0 * 3];
      let dy = pts[i1 * 3 + 1] - pts[i0 * 3 + 1];
      let dz = pts[i1 * 3 + 2] - pts[i0 * 3 + 2];
      const m = Math.hypot(dx, dy, dz) || 1;
      dx /= m;
      dy /= m;
      dz /= m;
      for (let side = 0; side < 2; side++) {
        const o = v * 3;
        positions[o] = pts[i * 3];
        positions[o + 1] = pts[i * 3 + 1];
        positions[o + 2] = pts[i * 3 + 2];
        dirs[o] = dx;
        dirs[o + 1] = dy;
        dirs[o + 2] = dz;
        sides[v] = side === 0 ? -1 : 1;
        sArr[v] = i * STEP_M;
        lenArr[v] = len;
        v++;
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2;
      indices[ii++] = a;
      indices[ii++] = a + 1;
      indices[ii++] = a + 2;
      indices[ii++] = a + 1;
      indices[ii++] = a + 3;
      indices[ii++] = a + 2;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aDir', new THREE.BufferAttribute(dirs, 3));
  geometry.setAttribute('aSide', new THREE.BufferAttribute(sides, 1));
  geometry.setAttribute('aS', new THREE.BufferAttribute(sArr, 1));
  geometry.setAttribute('aLen', new THREE.BufferAttribute(lenArr, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(layout.room.width / 2, layout.room.height / 2, layout.room.depth / 2),
    Math.hypot(layout.room.width, layout.room.height, layout.room.depth),
  );
  return { geometry, lineCount: lines.length, pointCount };
}

/** Cheap checksum of the velocity field, used to detect fan / failure changes. */
export function flowSignature(frame: FieldFrame): number {
  const f = frame.field;
  const n = frame.nx * frame.ny * frame.nz;
  let s = 0;
  for (let i = 0; i < n; i += 5) {
    const p = i * 4;
    s += f[p] * 1.31 + f[p + 1] * 2.17 + f[p + 2] * 3.71;
  }
  return s;
}

const vertexShader = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  in vec3 aDir;
  in float aSide;
  in float aS;
  in float aLen;
  uniform sampler3D uTemp;
  uniform vec3 uRoom;
  uniform float uWidth;
  out float vS;
  out float vSide;
  out vec3 vColor;
  out float vAlpha;
  ${COLORMAP_GLSL}
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vec3 tangent = normalize(aDir + vec3(1e-5, 0.0, 0.0));
    vec3 toCam = normalize(cameraPosition - world.xyz);
    vec3 sideVec = normalize(cross(tangent, toCam) + vec3(1e-5, 0.0, 0.0));
    float taper = smoothstep(0.0, 0.3, aS) * smoothstep(0.0, 0.8, aLen - aS);
    world.xyz += sideVec * aSide * uWidth * (0.4 + 0.6 * taper);
    gl_Position = projectionMatrix * viewMatrix * world;
    float tempC = 10.0 + 50.0 * texture(uTemp, clamp(position / uRoom, vec3(0.002), vec3(0.998))).r;
    vColor = tempColor(tempC);
    vS = aS;
    vSide = aSide;
    vAlpha = taper;
  }
`;

const fragmentShader = /* glsl */ `
  precision highp float;
  in float vS;
  in float vSide;
  in vec3 vColor;
  in float vAlpha;
  uniform float uTime;
  uniform float uPulseSpeed;
  uniform float uBrightness;
  out vec4 fragColor;
  void main() {
    float edge = smoothstep(1.0, 0.15, abs(vSide));
    float lambda = 1.45;
    float f = fract(vS / lambda - uTime * uPulseSpeed / lambda);
    float dash = smoothstep(0.0, 0.06, f) * (1.0 - smoothstep(0.24, 0.38, f));
    float bright = 0.22 + 0.85 * dash;
    vec3 col = vColor * (0.78 + 0.6 * dash) * uBrightness;
    float alpha = edge * vAlpha * bright * 0.6;
    fragColor = vec4(col, alpha);
  }
`;

export function createStreamlineMaterial(volume: { tempTex: THREE.Texture }, layout: Layout): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    uniforms: {
      uTemp: { value: volume.tempTex },
      uRoom: { value: new THREE.Vector3(layout.room.width, layout.room.height, layout.room.depth) },
      uWidth: { value: 0.032 },
      uTime: { value: 0 },
      uPulseSpeed: { value: 1.4 },
      uBrightness: { value: 1.0 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}
