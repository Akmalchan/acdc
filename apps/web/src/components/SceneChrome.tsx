import { useEffect, useMemo, useRef, useState } from 'react';
import type { Layout } from '@acdc/sim';
import type { FieldFrame } from '../lib/types';
import type { SceneView, SceneLayers } from './TwinScene';
import { colormapGradientCss, TEMP_MIN_C, TEMP_MAX_C, tempToCss } from '../scene/colormap';
import './scene.css';

const VIEWS: Array<{ id: SceneView; label: string }> = [
  { id: 'overview', label: '3D' },
  { id: 'top', label: 'Floor plan' },
];

export function ViewToolbar({
  view,
  onView,
  layers,
  onLayers,
}: {
  view: SceneView;
  onView: (view: SceneView) => void;
  layers: SceneLayers;
  onLayers: (layers: SceneLayers) => void;
}) {
  const activeView = view === 'top' ? 'top' : 'overview';
  const current: SceneLayers = layers ?? { particles: true, streamlines: false, slice: false, iso: false };
  const LAYERS: Array<{ key: keyof SceneLayers; label: string; title: string }> = [
    { key: 'particles', label: 'Particles', title: '36,864 GPU particles, midpoint RK2 through the solver velocity field' },
    { key: 'streamlines', label: 'Streamlines', title: 'RK4 streamlines through the solver velocity field' },
    { key: 'slice', label: 'Heat map', title: 'Air temperature at server-inlet height (1.2 m), drawn on the floor with 2 °C contour lines' },
  ];
  return (
    <div className="scene-toolbar" role="toolbar" aria-label="Scene view and layers">
      <div className="view-switch" role="group" aria-label="Camera view">
        {VIEWS.map((item) => (
          <button key={item.id} className={activeView === item.id ? 'active' : ''} aria-pressed={activeView === item.id} onClick={() => onView(item.id)}>
            {item.label}
          </button>
        ))}
      </div>
      {activeView !== 'top' && <div className="layer-chips" role="group" aria-label="Visual layers">
        {LAYERS.map((layer) => (
          <button
            key={layer.key}
            className={`chip ${current[layer.key] ? 'active' : ''}`}
            aria-pressed={current[layer.key]}
            title={layer.title}
            onClick={() => onLayers({ ...current, [layer.key]: !current[layer.key] })}
          >
            {layer.label}
          </button>
        ))}
      </div>}
    </div>
  );
}


export function SceneLegend({ layout, frame, layers }: { layout: Layout; frame: FieldFrame | null; layers: SceneLayers }) {
  const gradient = useMemo(() => colormapGradientCss(), []);
  const cell = frame?.cell ?? layout.cellSize ?? 0.5;
  return (
    <div className="scene-legend-block">
      <div className="scene-legend" aria-label="Temperature colour scale, 16 to 45 degrees Celsius">
        <div className="scene-legend-head">
          <span>Air temperature</span>
          <span className="scene-legend-band-label">safe 18–27 °C</span>
        </div>
        <div className="scene-legend-bar" style={{ background: gradient }} />
        <div className="scene-legend-ticks">
          <span>16°</span><span>27°</span><span>45°</span>
        </div>
      </div>
      <div className="scene-legend-meta">
        <span><i /> {layers?.particles ? '36,864 GPU particles · RK2' : layers?.streamlines ? 'Live airflow + heat map at 1.2 m' : 'Airflow hidden'}</span>
        <span>{cell.toFixed(2)} m voxels</span>
        <span>dt 1 s</span>
      </div>
      <p className="scene-honesty">
        Screening-level fast-fluid-dynamics model (semi-Lagrangian, same class as published FFD data-center models). Not CFD-certified.{' '}
        <a href="https://github.com/Akmalchan/acdc/blob/main/packages/sim/REVIEW.md" target="_blank" rel="noreferrer">
          Solver review ↗
        </a>
      </p>
    </div>
  );
}

interface Sample {
  t: number;
  supply: number;
  ret: number;
}

export function SceneHud({ layout, frame }: { layout: Layout; frame: FieldFrame | null }) {
  const [openHot, setOpenHot] = useState(false);
  const [openTrend, setOpenTrend] = useState(false);
  const [history, setHistory] = useState<Sample[]>([]);
  const lastT = useRef(-1);

  useEffect(() => {
    if (!frame) return;
    const units = frame.summary.airUnits;
    if (units.length === 0) return;
    if (frame.timeSec === lastT.current) return;
    lastT.current = frame.timeSec;
    let flow = 0;
    let supply = 0;
    let ret = 0;
    for (const u of units) {
      const q = Math.max(0.001, u.airflowM3s);
      flow += q;
      supply += q * u.supplyTempC;
      ret += q * u.returnTempC;
    }
    const sample: Sample = { t: frame.timeSec, supply: supply / flow, ret: ret / flow };
    setHistory((prev) => {
      const next = [...prev, sample];
      return next.length > 360 ? next.slice(next.length - 360) : next;
    });
  }, [frame]);

  useEffect(() => {
    // Reset the mini-chart when a new floor is loaded.
    setHistory([]);
    lastT.current = -1;
  }, [layout]);

  const hotSpots = useMemo(() => {
    if (!frame) return [];
    return [...frame.summary.racks].sort((a, b) => b.inletC - a.inletC).slice(0, 5);
  }, [frame]);

  const chart = useMemo(() => {
    const w = 196;
    const h = 44;
    if (history.length < 2) return { w, h, supply: '', ret: '', min: 0, max: 0 };
    let min = Infinity;
    let max = -Infinity;
    for (const s of history) {
      min = Math.min(min, s.supply, s.ret);
      max = Math.max(max, s.supply, s.ret);
    }
    if (max - min < 4) {
      const mid = (max + min) / 2;
      min = mid - 2;
      max = mid + 2;
    }
    const pad = (max - min) * 0.12;
    min -= pad;
    max += pad;
    const t0 = history[0].t;
    const t1 = history[history.length - 1].t;
    const spanT = Math.max(1, t1 - t0);
    const path = (key: 'supply' | 'ret') =>
      history
        .map((s, i) => {
          const x = ((s.t - t0) / spanT) * w;
          const y = h - ((s[key] - min) / (max - min)) * h;
          return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');
    return { w, h, supply: path('supply'), ret: path('ret'), min, max };
  }, [history]);

  if (!frame) return null;
  const latest = history[history.length - 1];

  return (
    <aside className="scene-hud" aria-label="Hot spots and air temperatures">
      <section className={openHot ? 'open' : 'closed'}>
        <button type="button" className="hud-toggle" aria-expanded={openHot} onClick={() => setOpenHot((v) => !v)}>
          <span>Hot spots</span>
          {!openHot && hotSpots[0] && <b style={{ color: tempToCss(hotSpots[0].inletC) }}>{hotSpots[0].inletC.toFixed(1)}°</b>}
          <i className="hud-chev" aria-hidden />
        </button>
        {openHot && <ul className="scene-hotspots">
          {hotSpots.map((rack, i) => {
            const width = Math.max(4, Math.min(100, ((rack.inletC - TEMP_MIN_C) / (TEMP_MAX_C - TEMP_MIN_C)) * 100));
            return (
              <li key={rack.id}>
                <em>{i + 1}</em>
                <span>{rack.id}</span>
                <div className="scene-hotspot-track"><i style={{ width: `${width}%`, background: tempToCss(rack.inletC) }} /></div>
                <b style={{ color: tempToCss(rack.inletC) }}>{rack.inletC.toFixed(1)}°</b>
              </li>
            );
          })}
        </ul>}
      </section>
      <section className={openTrend ? 'open' : 'closed'}>
        <button type="button" className="hud-toggle" aria-expanded={openTrend} onClick={() => setOpenTrend((v) => !v)}>
          <span>Air in / out</span>
          {!openTrend && latest && <b className="hud-pair"><em style={{ color: '#58e1d4' }}>{latest.supply.toFixed(0)}°</em> / <em style={{ color: '#ff9c42' }}>{latest.ret.toFixed(0)}°</em></b>}
          <i className="hud-chev" aria-hidden />
        </button>
        {openTrend && <div className="scene-chart">
          <svg width={chart.w} height={chart.h} viewBox={`0 0 ${chart.w} ${chart.h}`} role="img" aria-label="Mean air-unit supply and return temperature over time">
            <line x1="0" y1={chart.h} x2={chart.w} y2={chart.h} stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
            {chart.supply && <path d={chart.supply} fill="none" stroke="#58e1d4" strokeWidth="1.6" />}
            {chart.ret && <path d={chart.ret} fill="none" stroke="#ff9c42" strokeWidth="1.6" />}
          </svg>
          <div className="scene-chart-legend">
            <span><i style={{ background: '#58e1d4' }} /> Supply <b>{latest ? `${latest.supply.toFixed(1)} °C` : '—'}</b></span>
            <span><i style={{ background: '#ff9c42' }} /> Return <b>{latest ? `${latest.ret.toFixed(1)} °C` : '—'}</b></span>
          </div>
        </div>}
      </section>
    </aside>
  );
}
