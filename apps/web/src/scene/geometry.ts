import type { AirUnitLayout, Facing, Layout, RackLayout, Vec3 } from '@acdc/sim';

export interface Aisle {
  kind: 'cold' | 'hot';
  /** Room-space coordinate of the aisle centre on the z axis (for z-facing rows). */
  center: number;
  width: number;
  /** Extent of the aisle along the rows (room x). */
  start: number;
  end: number;
}

export interface LayoutGeometry {
  W: number;
  H: number;
  D: number;
  coldAisles: Aisle[];
  hotAisles: Aisle[];
  /** Room-space z of a back-to-back rack seam, if any. */
  hotSeam: number | null;
  rackXMin: number;
  rackXMax: number;
  rackZMin: number;
  rackZMax: number;
}

export function facingVec(facing: Facing): [number, number] {
  switch (facing) {
    case '+x':
      return [1, 0];
    case '-x':
      return [-1, 0];
    case '+z':
      return [0, 1];
    default:
      return [0, -1];
  }
}

/** Scene-space position (room centred on the origin, floor at y = 0). */
export function scenePos(layout: Layout, roomX: number, y: number, roomZ: number): [number, number, number] {
  return [roomX - layout.room.width / 2, y, roomZ - layout.room.depth / 2];
}

export function rackSize(rack: RackLayout): Vec3 {
  return rack.size ?? [0.6, 2.2, 1.2];
}

export function rackCenter(rack: RackLayout): Vec3 {
  const s = rackSize(rack);
  return [rack.pos[0] + s[0] / 2, rack.pos[1] + s[1] / 2, rack.pos[2] + s[2] / 2];
}

/** Centres of the front (intake) and back (exhaust) faces plus the outward normal of each. */
export function rackFaces(rack: RackLayout): { front: Vec3; back: Vec3; frontNormal: [number, number]; backNormal: [number, number] } {
  const s = rackSize(rack);
  const c = rackCenter(rack);
  const [fx, fz] = facingVec(rack.facing);
  const halfAlongX = Math.abs(fx) * (s[0] / 2);
  const halfAlongZ = Math.abs(fz) * (s[2] / 2);
  return {
    front: [c[0] + fx * halfAlongX, c[1], c[2] + fz * halfAlongZ],
    back: [c[0] - fx * halfAlongX, c[1], c[2] - fz * halfAlongZ],
    frontNormal: [fx, fz],
    backNormal: [-fx, -fz],
  };
}

export function unitCenter(unit: AirUnitLayout): Vec3 {
  return [unit.pos[0] + unit.size[0] / 2, unit.pos[1] + unit.size[1] / 2, unit.pos[2] + unit.size[2] / 2];
}

export function unitSupplyFace(unit: AirUnitLayout): { center: Vec3; normal: [number, number] } {
  const c = unitCenter(unit);
  const [fx, fz] = facingVec(unit.facing);
  return {
    center: [c[0] + fx * (unit.size[0] / 2), c[1], c[2] + fz * (unit.size[2] / 2)],
    normal: [fx, fz],
  };
}

/**
 * Detect cold aisles (rack fronts facing each other) and hot aisles (backs facing each
 * other, or the hot-return zone between outer rack backs and the CRAH bank) for rows
 * whose racks face ±z. Layouts with only ±x rows simply yield no labelled aisles.
 */
export function analyzeLayout(layout: Layout): LayoutGeometry {
  const W = layout.room.width;
  const H = layout.room.height;
  const D = layout.room.depth;
  const geo: LayoutGeometry = {
    W, H, D,
    coldAisles: [],
    hotAisles: [],
    hotSeam: null,
    rackXMin: W / 2,
    rackXMax: W / 2,
    rackZMin: D / 2,
    rackZMax: D / 2,
  };
  if (layout.racks.length === 0) return geo;

  let xMin = Infinity;
  let xMax = -Infinity;
  let zMin = Infinity;
  let zMax = -Infinity;
  for (const r of layout.racks) {
    const s = rackSize(r);
    xMin = Math.min(xMin, r.pos[0]);
    xMax = Math.max(xMax, r.pos[0] + s[0]);
    zMin = Math.min(zMin, r.pos[2]);
    zMax = Math.max(zMax, r.pos[2] + s[2]);
  }
  geo.rackXMin = xMin;
  geo.rackXMax = xMax;
  geo.rackZMin = zMin;
  geo.rackZMax = zMax;

  interface Row { z: number; facing: Facing; xMin: number; xMax: number; depth: number }
  const rows = new Map<string, Row>();
  for (const r of layout.racks) {
    if (r.facing !== '+z' && r.facing !== '-z') continue;
    const s = rackSize(r);
    const key = r.pos[2].toFixed(2);
    const row = rows.get(key) ?? { z: r.pos[2], facing: r.facing, xMin: Infinity, xMax: -Infinity, depth: s[2] };
    row.xMin = Math.min(row.xMin, r.pos[0]);
    row.xMax = Math.max(row.xMax, r.pos[0] + s[0]);
    rows.set(key, row);
  }
  const sorted = [...rows.values()].sort((a, b) => a.z - b.z);
  const frontOf = (r: Row) => (r.facing === '+z' ? r.z + r.depth : r.z);
  const backOf = (r: Row) => (r.facing === '+z' ? r.z : r.z + r.depth);

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const start = Math.min(a.xMin, b.xMin);
    const end = Math.max(a.xMax, b.xMax);
    if (a.facing === '+z' && b.facing === '-z') {
      const gap = frontOf(b) - frontOf(a);
      if (gap > 0.25) {
        geo.coldAisles.push({ kind: 'cold', center: (frontOf(a) + frontOf(b)) / 2, width: gap, start, end });
      }
    } else if (a.facing === '-z' && b.facing === '+z') {
      const gap = backOf(b) - backOf(a);
      if (gap > 0.25) {
        geo.hotAisles.push({ kind: 'hot', center: (backOf(a) + backOf(b)) / 2, width: gap, start, end });
      } else if (gap > -0.05) {
        geo.hotSeam = (backOf(a) + backOf(b)) / 2;
      }
    }
  }

  // Outer hot-return zones between the outer rack backs and the air-unit bank.
  const first = sorted[0];
  if (first.facing === '+z') {
    const back = backOf(first);
    let supplyZ = -Infinity;
    for (const u of layout.airUnits) {
      if (u.facing === '+z' && u.pos[2] + u.size[2] < first.z) supplyZ = Math.max(supplyZ, u.pos[2] + u.size[2]);
    }
    if (Number.isFinite(supplyZ) && back - supplyZ > 1.0) {
      geo.hotAisles.push({ kind: 'hot', center: (supplyZ + back) / 2, width: back - supplyZ, start: xMin, end: xMax });
    }
  }
  const last = sorted[sorted.length - 1];
  if (last.facing === '-z') {
    const back = backOf(last);
    let supplyZ = Infinity;
    for (const u of layout.airUnits) {
      if (u.facing === '-z' && u.pos[2] > last.z) supplyZ = Math.min(supplyZ, u.pos[2]);
    }
    if (Number.isFinite(supplyZ) && supplyZ - back > 1.0) {
      geo.hotAisles.push({ kind: 'hot', center: (back + supplyZ) / 2, width: supplyZ - back, start: xMin, end: xMax });
    }
  }
  return geo;
}

export type SceneView = 'overview' | 'cold' | 'hot' | 'top' | 'orbit';

export interface CameraGoal {
  position: [number, number, number];
  target: [number, number, number];
}

/** Camera presets in scene coordinates (room centred on the origin). */
export function cameraGoalFor(view: SceneView, layout: Layout, geo: LayoutGeometry): CameraGoal {
  const { W, H, D } = geo;
  const span = Math.max(W, D);
  const cold = geo.coldAisles[0];
  const hot = geo.hotAisles[0];
  const xMid = (geo.rackXMin + geo.rackXMax) / 2 - W / 2;
  const xEnd = geo.rackXMax - W / 2;
  const xStart = geo.rackXMin - W / 2;

  if (view === 'top') {
    const tx = 2.5;
    return { position: [tx, Math.max(span * 1.5, 30), 0.6], target: [tx, 0, 0] };
  }
  if (view === 'cold' && cold) {
    const z = cold.center - D / 2;
    return { position: [xEnd + 2.6, 1.7, z], target: [xStart - 0.5, 1.15, z] };
  }
  if (view === 'hot' && hot) {
    const z = hot.center - D / 2;
    return { position: [xEnd + 4.4, 4.2, z], target: [xStart, 1.2, z] };
  }
  if (view === 'hot' && geo.hotSeam !== null) {
    const z = geo.hotSeam - D / 2;
    return { position: [xEnd + 4.4, 4.2, z], target: [xStart, 1.3, z] };
  }
  // Overview: high three-quarter view of the whole hall.
  return {
    position: [W * 0.78, Math.max(H * 3.2, 16), D * 1.25],
    target: [0, 0.6, 0.4],
  };
}
