import { useEffect, useMemo } from 'react';
import type { Layout } from '@acdc/sim';
import type { FieldFrame } from '../lib/types';
import { LabelAtlas } from './labels';
import type { LabelItem } from './labels';
import { rackSize, scenePos, unitCenter } from './geometry';
import { CHILLER_X } from './Plant';

/** Every name tag in the hall: racks (temp-coloured), CRAHs and plant equipment. */
export function SceneLabels({ layout, frame }: { layout: Layout; frame: FieldFrame | null }) {
  const atlas = useMemo(() => new LabelAtlas(), []);
  useEffect(() => () => atlas.dispose(), [atlas]);

  const items = useMemo<LabelItem[]>(() => {
    const list: LabelItem[] = [];
    const telemetry = new Map((frame?.racks ?? []).map((r) => [r.id, r]));
    // Only tag the racks that matter: the 6 hottest plus anything out of spec.
    // 72 floating tags at once is noise.
    const inletOf = (id: string) => telemetry.get(id)?.inletTempC ?? 22;
    const hottest = new Set(
      [...layout.racks].sort((x, y) => inletOf(y.id) - inletOf(x.id)).slice(0, 6).map((r) => r.id),
    );
    for (const rack of layout.racks) {
      const size = rackSize(rack);
      const reading = telemetry.get(rack.id);
      const flagged = (reading?.status ?? 'ok') !== 'ok' || (reading?.inletTempC ?? 22) > 27;
      if (!hottest.has(rack.id) && !flagged) continue;
      const inlet = reading?.inletTempC ?? 22;
      const status = reading?.status ?? 'ok';
      const color =
        status === 'tripped' || status === 'throttling' || inlet > 32
          ? '#ff6a5c'
          : inlet > 27 || status === 'warning'
            ? '#f5b942'
            : '#5ee09a';
      list.push({
        text: `${rack.id} · ${inlet.toFixed(1)} °C`,
        color,
        position: scenePos(layout, rack.pos[0] + size[0] / 2, rack.pos[1] + size[1] + 0.3, rack.pos[2] + size[2] / 2),
        size: [0.98, 0.133],
      });
    }
    const airUnits = frame?.summary.airUnits ?? [];
    layout.airUnits.forEach((unit, i) => {
      const reading = airUnits[i];
      const failed = reading ? reading.fanPercent <= 0 || reading.airflowM3s <= 0.001 : false;
      const supply = reading?.supplyTempC ?? unit.supplySetpointC ?? 18;
      const fan = reading?.fanPercent ?? unit.fanPercent ?? 100;
      const c = unitCenter(unit);
      list.push({
        text: `${unit.id} · ${supply.toFixed(0)} °C supply · ${fan.toFixed(0)}%`,
        color: failed ? '#ff6a5c' : '#d3e6ea',
        position: scenePos(layout, c[0], unit.pos[1] + unit.size[1] + 0.36, c[2]),
        size: [2.1, 0.284],
      });
    });
    const chillers = layout.chillers && layout.chillers.length > 0
      ? layout.chillers
      : [{ id: 'CH-01', capacityKw: 1000, status: 'running' as const }];
    const n = chillers.length;
    chillers.forEach((chiller, i) => {
      const live = frame?.summary.chillers.find((c) => c.id === chiller.id);
      const status = live?.status ?? chiller.status ?? 'running';
      const z = (i - (n - 1) / 2) * 2.9;
      list.push({
        text: `${chiller.id} · ${live?.capacityKw ?? chiller.capacityKw ?? 1000} kW`,
        color: status === 'failed' ? '#ff6a5c' : status === 'running' ? '#58e1d4' : '#8a9aa1',
        position: [layout.room.width / 2 + CHILLER_X, 2.1, z],
        size: [1.5, 0.203],
      });
    });
    const loops = layout.cduLoops ?? [];
    loops.forEach((loop, i) => {
      const live = frame?.summary.loops.find((l) => l.id === loop.id);
      const z = ((chillers[n - 1] ? (n - 1 - (n - 1) / 2) * 2.9 : 0) + 1.9 + i * 2.0);
      const pump = live?.pumpPercent ?? loop.pumpPercent ?? 100;
      list.push({
        text: `${loop.id} · ${(live?.coolantC ?? loop.coolantSupplyC ?? 32).toFixed(0)} °C coolant`,
        color: pump <= 0 ? '#ff6a5c' : '#7fe6dc',
        position: [layout.room.width / 2 + 1.95, 1.95, z],
        size: [1.9, 0.257],
      });
    });
    return list;
  }, [layout, frame]);

  useEffect(() => {
    atlas.setItems(items);
  }, [atlas, items]);

  return <primitive object={atlas.mesh} />;
}
