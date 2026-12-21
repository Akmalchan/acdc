import type { Layout, RackStatus, StateSummary } from '@acdc/sim';

export interface RackTelemetry {
  id: string;
  inletTempC: number;
  status: RackStatus;
  powerKw: number;
}

export interface FieldFrame {
  nx: number;
  ny: number;
  nz: number;
  cell: number;
  field: Float32Array;
  air: Float32Array;
  summary: StateSummary;
  racks: RackTelemetry[];
  timeSec: number;
  incident: { active: boolean; chillerId?: string; startedAt?: number };
  approved: boolean;
}

export type LiveWorkerResponse =
  | ({ type: 'field' } & FieldFrame)
  | { type: 'incident'; room: unknown }
  | { type: 'error'; message: string };

export interface FloorSource {
  x: number;
  y: number;
  z: number;
  cold: boolean;
}

export function sourcesForLayout(layout: Layout): FloorSource[] {
  const sources: FloorSource[] = [];
  for (const rack of layout.racks) {
    const size = rack.size ?? [0.6, 2.2, 1.2];
    const x = rack.pos[0] + size[0] / 2;
    const z = rack.pos[2] + size[2] / 2;
    const back = 0.28;
    sources.push({
      x: rack.facing === '+x' ? rack.pos[0] - back : rack.facing === '-x' ? rack.pos[0] + size[0] + back : x,
      y: 1.25,
      z: rack.facing === '+z' ? rack.pos[2] - back : rack.facing === '-z' ? rack.pos[2] + size[2] + back : z,
      cold: false,
    });
  }
  for (const unit of layout.airUnits) {
    const [sx, , sz] = unit.size;
    sources.push({
      x: unit.facing === '+x' ? unit.pos[0] + sx + 0.25 : unit.facing === '-x' ? unit.pos[0] - 0.25 : unit.pos[0] + sx / 2,
      y: 1.1,
      z: unit.facing === '+z' ? unit.pos[2] + sz + 0.25 : unit.facing === '-z' ? unit.pos[2] - 0.25 : unit.pos[2] + sz / 2,
      cold: true,
    });
  }
  for (const vent of layout.vents ?? []) {
    if (vent.kind !== 'supply') continue;
    sources.push({
      x: vent.pos[0] + vent.size[0] / 2,
      y: vent.pos[1] + 0.18,
      z: vent.pos[2] + vent.size[2] / 2,
      cold: true,
    });
  }
  return sources;
}
