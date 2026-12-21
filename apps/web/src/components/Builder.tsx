import { useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { HARDWARE_PRESETS } from '@acdc/sim';
import type { Facing, Layout, RackPriority } from '@acdc/sim';
import {
  AIR_UNIT_MODELS,
  DEFAULT_BUILDER,
  DEFAULT_ROW,
  DEFAULT_UNIT_MODEL,
  RACK_D,
  RACK_H,
  RACK_W,
  buildLayout,
  builderStateFromLayout,
  chillerPlan,
  createReferenceHall,
  freshBuilderState,
  rowGeometry,
  validateBuilderState,
} from '../lib/layout';
import type { BuilderState, LayoutProblem, RowConfig } from '../lib/layout';
import { CITIES, fetchWeather, hottestHour } from '../lib/weather';
import type { WeatherSnapshot } from '../lib/weather';
import '../styles/builder.css';

interface BuilderProps {
  onApply: (layout: Layout) => void;
  onClose: () => void;
  /** Optional starting layout (e.g. the floor currently running in the twin). */
  initialLayout?: Layout;
}

type Tool = 'select' | 'rack' | 'crah' | 'tile' | 'return' | 'cdu' | 'chiller' | 'remove';

type Selection =
  | { kind: 'unit'; id: string }
  | { kind: 'vent'; id: string }
  | { kind: 'cdu'; id: string }
  | { kind: 'chiller'; id: string }
  | { kind: 'rack'; id: string }
  | { kind: 'row'; id: number };

const TOOLS: Array<{ id: Tool; label: string; hint: string }> = [
  { id: 'select', label: 'Select', hint: 'Click anything on the plan to inspect it.' },
  { id: 'rack', label: 'Rack', hint: 'Click the floor to place an extra rack (edit it in the inspector).' },
  { id: 'crah', label: 'CRAH / CRAC', hint: 'Click the floor to place an air unit. It blows toward the hall centre.' },
  { id: 'tile', label: 'Perforated tile', hint: 'Click the floor to add a raised-floor supply tile.' },
  { id: 'return', label: 'Return grille', hint: 'Click the floor to add a ceiling return grille.' },
  { id: 'cdu', label: 'CDU', hint: 'Click the floor to place a coolant distribution unit (liquid racks join the nearest CDU).' },
  { id: 'chiller', label: 'Chiller', hint: 'Click the outdoor yard around the hall to place a chiller.' },
  { id: 'remove', label: 'Remove', hint: 'Click any rack, unit, vent, CDU or chiller to remove it.' },
];

const PRESET_COLORS: Record<string, string> = {
  h100_air: '#4a7f8a',
  b200_air: '#b08a3e',
  b200_liquid: '#7c6bd0',
  gb300_liquid: '#2aa79c',
};

const FACINGS: Facing[] = ['+z', '-z', '+x', '-x'];
const PRIORITIES: RackPriority[] = ['critical', 'training', 'batch'];
const YARD_PAD = 3.2;
const SNAP = 0.5;

function snap(value: number): number {
  return Math.round(value / SNAP) * SNAP;
}

function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

function nextId(prefix: string, ids: string[]): string {
  let max = 0;
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue;
    const match = /(\d+)$/.exec(id.slice(prefix.length));
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `${prefix}${String(max + 1).padStart(2, '0')}`;
}

function normalizeState(raw: Partial<BuilderState>): BuilderState {
  const base = freshBuilderState();
  const merged: BuilderState = { ...base, ...raw };
  const rows = Math.max(1, Math.round(Number(merged.rows) || base.rows));
  const rowSettings: RowConfig[] = [];
  for (let index = 0; index < rows; index++) {
    const row = raw.rowSettings?.[index];
    rowSettings.push({
      preset: row?.preset && HARDWARE_PRESETS[row.preset] ? row.preset : DEFAULT_ROW.preset,
      utilization: typeof row?.utilization === 'number' ? row.utilization : DEFAULT_ROW.utilization,
      priority: row?.priority && PRIORITIES.includes(row.priority) ? row.priority : DEFAULT_ROW.priority,
    });
  }
  merged.rows = rows;
  merged.rowSettings = rowSettings;
  merged.units = Array.isArray(raw.units) ? raw.units.map((unit) => ({ ...unit, model: AIR_UNIT_MODELS[unit.model] ? unit.model : DEFAULT_UNIT_MODEL })) : [];
  merged.vents = Array.isArray(raw.vents) ? raw.vents.map((vent) => ({ ...vent })) : [];
  merged.cdus = Array.isArray(raw.cdus) ? raw.cdus.map((cdu) => ({ ...cdu })) : [];
  merged.chillerYard = Array.isArray(raw.chillerYard) ? raw.chillerYard.map((chiller) => ({ ...chiller })) : [];
  merged.extraRacks = Array.isArray(raw.extraRacks) ? raw.extraRacks.map((rack) => ({ ...rack })) : [];
  merged.removedRackIds = Array.isArray(raw.removedRackIds) ? [...raw.removedRackIds] : [];
  merged.weather = (raw.weather as WeatherSnapshot | null | undefined) ?? null;
  return merged;
}

export function Builder({ onApply, onClose, initialLayout }: BuilderProps) {
  const [state, setState] = useState<BuilderState>(() => (initialLayout ? builderStateFromLayout(initialLayout) : freshBuilderState()));
  const [tool, setTool] = useState<Tool>('select');
  const [selected, setSelected] = useState<Selection | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const weatherAbort = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const geo = useMemo(() => rowGeometry(state), [state]);
  const layout = useMemo(() => buildLayout(state), [state]);
  const plan = useMemo(() => chillerPlan(state), [state]);
  const problems = useMemo<LayoutProblem[]>(() => validateBuilderState(state), [state]);
  const city = CITIES.find((item) => item.id === state.siteCity) ?? CITIES[0];
  const weatherStale = Boolean(state.weather && (state.weather.cityId !== state.siteCity || state.weather.date !== state.siteDate));

  const update = (patch: Partial<BuilderState>) => setState((old) => ({ ...old, ...patch }));

  const setRows = (value: number) => {
    const rows = clamp(Math.round(value) || 1, 1, 8);
    setState((old) => {
      const rowSettings = [...old.rowSettings];
      while (rowSettings.length < rows) rowSettings.push({ ...DEFAULT_ROW });
      return { ...old, rows, rowSettings: rowSettings.slice(0, rows) };
    });
  };

  const setRowSetting = (index: number, patch: Partial<RowConfig>) => {
    setState((old) => ({
      ...old,
      rowSettings: old.rowSettings.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    }));
  };

  // -------------------------------------------------------------------------
  // Placement on the plan
  // -------------------------------------------------------------------------

  const planPoint = (event: ReactMouseEvent<SVGSVGElement>): { x: number; z: number } | null => {
    const svg = event.currentTarget;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
    return { x: point.x, z: point.y };
  };

  const addUnit = (x: number, z: number) => {
    const id = nextId('CRAH-', state.units.map((unit) => unit.id));
    const unit = {
      id,
      x: snap(clamp(x, 0.5, Math.max(0.5, state.width - 1.6))),
      z: snap(clamp(z, 0.5, Math.max(0.5, state.depth - 1.6))),
      model: DEFAULT_UNIT_MODEL,
      facing: (z < state.depth / 2 ? '+z' : '-z') as Facing,
      supplySetpointC: 16,
      fanPercent: 100,
    };
    setState((old) => ({ ...old, units: [...old.units, unit] }));
    setSelected({ kind: 'unit', id });
  };

  const addVent = (kind: 'supply' | 'return', x: number, z: number) => {
    const id = nextId(kind === 'supply' ? 'TILE-U' : 'RET-', state.vents.map((vent) => vent.id));
    const vent = {
      id,
      kind,
      x: snap(clamp(x, 0.3, state.width - 0.3)),
      z: snap(clamp(z, 0.3, state.depth - 0.3)),
      airflow: kind === 'supply' ? state.tileAirflow : state.returnAirflow,
    };
    setState((old) => ({ ...old, vents: [...old.vents, vent] }));
    setSelected({ kind: 'vent', id });
  };

  const addCdu = (x: number, z: number) => {
    const id = nextId('CDU-', state.cdus.map((cdu) => cdu.id));
    const cdu = { id, x: snap(clamp(x, 0.5, state.width - 0.5)), z: snap(clamp(z, 0.5, state.depth - 0.5)), coolantSupplyC: 30, pumpPercent: 100 };
    setState((old) => ({ ...old, cdus: [...old.cdus, cdu] }));
    setSelected({ kind: 'cdu', id });
  };

  const addChiller = (x: number, z: number) => {
    const id = nextId('CH-', state.chillerYard.map((chiller) => chiller.id));
    const chiller = { id, x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 };
    setState((old) => ({ ...old, chillerYard: [...old.chillerYard, chiller] }));
    setSelected({ kind: 'chiller', id });
  };

  const addExtraRack = (x: number, z: number) => {
    const id = nextId('XR-', state.extraRacks.map((rack) => rack.id));
    const template = state.rowSettings[0] ?? DEFAULT_ROW;
    const rack = {
      id,
      x: snap(clamp(x, 0, Math.max(0, state.width - RACK_W))),
      z: snap(clamp(z, 0, Math.max(0, state.depth - RACK_D))),
      facing: '+z' as Facing,
      preset: template.preset,
      utilization: template.utilization,
      priority: template.priority,
    };
    setState((old) => ({ ...old, extraRacks: [...old.extraRacks, rack] }));
    setSelected({ kind: 'rack', id });
  };

  const removeChillerNearest = (x: number, z: number) => {
    const nearest = state.chillerYard
      .map((chiller) => ({ chiller, distance: Math.hypot(chiller.x - x, chiller.z - z) }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (nearest && nearest.distance < 1.6) {
      setState((old) => ({ ...old, chillerYard: old.chillerYard.filter((chiller) => chiller.id !== nearest.chiller.id) }));
    }
  };

  // -------------------------------------------------------------------------
  // Drag and drop: grab any placed item and move it (snaps to 0.5 m)
  // -------------------------------------------------------------------------
  type DragKind = 'units' | 'cdus' | 'chillerYard' | 'extraRacks' | 'vents';
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{ kind: DragKind; id: string; dx: number; dz: number; moved: boolean } | null>(null);
  const suppressClickUntil = useRef(0);
  const [dragging, setDragging] = useState(false);

  const toPlan = (clientX: number, clientY: number): { x: number; z: number } | null => {
    const ctm = svgRef.current?.getScreenCTM();
    if (!ctm) return null;
    const point = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: point.x, z: point.y };
  };

  const startDrag = (event: ReactPointerEvent<SVGGElement>, kind: DragKind, id: string) => {
    if (tool === 'remove' || event.button !== 0) return;
    const list = state[kind] as Array<{ id: string; x: number; z: number }>;
    const item = list.find((entry) => entry.id === id);
    const point = toPlan(event.clientX, event.clientY);
    if (!item || !point) return;
    event.stopPropagation();
    event.preventDefault();
    dragRef.current = { kind, id, dx: item.x - point.x, dz: item.z - point.z, moved: false };
    setDragging(true);
  };

  const onPlanPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const point = toPlan(event.clientX, event.clientY);
    if (!point) return;
    const yard = drag.kind === 'chillerYard';
    const nx = snap(clamp(point.x + drag.dx, yard ? -YARD_PAD + 0.9 : 0, yard ? state.width + YARD_PAD - 0.9 : state.width - 0.5));
    const nz = snap(clamp(point.z + drag.dz, yard ? -YARD_PAD + 0.6 : 0, yard ? state.depth + YARD_PAD - 0.6 : state.depth - 0.5));
    setState((old) => {
      const list = old[drag.kind] as Array<{ id: string; x: number; z: number }>;
      const current = list.find((entry) => entry.id === drag.id);
      if (!current || (current.x === nx && current.z === nz)) return old;
      drag.moved = true;
      return { ...old, [drag.kind]: list.map((entry) => (entry.id === drag.id ? { ...entry, x: nx, z: nz } : entry)) };
    });
  };

  const endDrag = () => {
    if (dragRef.current?.moved) suppressClickUntil.current = performance.now() + 250;
    dragRef.current = null;
    setDragging(false);
  };

  const onPlanClick = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (performance.now() < suppressClickUntil.current) return;
    const point = planPoint(event);
    if (!point) return;
    const { x, z } = point;
    const inRoom = x >= 0 && x <= state.width && z >= 0 && z <= state.depth;
    const inYard = !inRoom && x >= -YARD_PAD + 0.2 && x <= state.width + YARD_PAD - 0.2 && z >= -YARD_PAD + 0.2 && z <= state.depth + YARD_PAD - 0.2;
    if (inYard) {
      if (tool === 'remove') removeChillerNearest(x, z);
      else addChiller(x, z);
      return;
    }
    if (!inRoom) return;
    if (tool === 'rack') addExtraRack(x - RACK_W / 2, z - RACK_D / 2);
    else if (tool === 'crah') addUnit(x - 0.8, z - 0.55);
    else if (tool === 'tile') addVent('supply', x, z);
    else if (tool === 'return') addVent('return', x, z);
    else if (tool === 'cdu') addCdu(x, z);
    else if (tool === 'select') setSelected(null);
  };

  const removeRackById = (id: string) => {
    setState((old) => {
      if (old.extraRacks.some((rack) => rack.id === id)) {
        return { ...old, extraRacks: old.extraRacks.filter((rack) => rack.id !== id) };
      }
      if (old.removedRackIds.includes(id)) return old;
      return { ...old, removedRackIds: [...old.removedRackIds, id] };
    });
    setSelected(null);
  };

  const onRackClick = (event: ReactMouseEvent<SVGGElement>, id: string) => {
    event.stopPropagation();
    if (tool === 'remove') {
      removeRackById(id);
      return;
    }
    if (state.extraRacks.some((rack) => rack.id === id)) setSelected({ kind: 'rack', id });
    else {
      const match = /^R(\d+)-/.exec(id);
      if (match) setSelected({ kind: 'row', id: Number(match[1]) - 1 });
    }
  };

  const onUnitClick = (event: ReactMouseEvent<SVGGElement>, id: string) => {
    event.stopPropagation();
    if (tool === 'remove') {
      setState((old) => ({ ...old, units: old.units.filter((unit) => unit.id !== id) }));
      setSelected(null);
      return;
    }
    setSelected({ kind: 'unit', id });
  };

  const onVentClick = (event: ReactMouseEvent<SVGGElement>, id: string) => {
    event.stopPropagation();
    const placed = state.vents.find((vent) => vent.id === id);
    if (tool === 'remove') {
      if (placed) setState((old) => ({ ...old, vents: old.vents.filter((vent) => vent.id !== id) }));
      else setState((old) => ({ ...old, raisedFloor: false }));
      setSelected(null);
      return;
    }
    if (placed) setSelected({ kind: 'vent', id });
  };

  const onCduClick = (event: ReactMouseEvent<SVGGElement>, id: string) => {
    event.stopPropagation();
    if (tool === 'remove') {
      setState((old) => ({ ...old, cdus: old.cdus.filter((cdu) => cdu.id !== id) }));
      setSelected(null);
      return;
    }
    setSelected({ kind: 'cdu', id });
  };

  const onChillerClick = (event: ReactMouseEvent<SVGGElement>, id: string) => {
    event.stopPropagation();
    if (tool === 'remove') {
      setState((old) => ({ ...old, chillerYard: old.chillerYard.filter((chiller) => chiller.id !== id) }));
      setSelected(null);
      return;
    }
    setSelected({ kind: 'chiller', id });
  };

  // -------------------------------------------------------------------------
  // Weather
  // -------------------------------------------------------------------------

  const runWeatherFetch = async () => {
    weatherAbort.current?.abort();
    const controller = new AbortController();
    weatherAbort.current = controller;
    setWeatherLoading(true);
    setWeatherError(null);
    try {
      const snapshot = await fetchWeather(city, state.siteDate, controller.signal);
      const hour = hottestHour(snapshot.hourlyC);
      const temp = snapshot.hourlyC[hour];
      setState((old) => ({ ...old, weather: snapshot, weatherHour: hour, outdoorTempC: Math.round(temp * 10) / 10 }));
    } catch (reason) {
      if ((reason as Error)?.name !== 'AbortError') setWeatherError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (weatherAbort.current === controller) setWeatherLoading(false);
    }
  };

  const selectHour = (hour: number) => {
    setState((old) => {
      const snapshot = old.weather;
      const value = snapshot?.hourlyC[hour];
      return {
        ...old,
        weatherHour: hour,
        outdoorTempC: typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 10) / 10 : old.outdoorTempC,
      };
    });
  };

  // -------------------------------------------------------------------------
  // Save / load JSON
  // -------------------------------------------------------------------------

  const saveJson = () => {
    const payload = { format: 'acdc-floor-builder-v1', savedAt: new Date().toISOString(), builder: state, layout: buildLayout(state) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'acdc-floor.json';
    anchor.click();
    URL.revokeObjectURL(url);
    setNotice('Saved acdc-floor.json (builder state + packages/sim layout).');
  };

  const loadJson = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as {
        format?: string;
        builder?: Partial<BuilderState>;
        room?: unknown;
        racks?: unknown;
        airUnits?: unknown;
        layout?: { room?: unknown; racks?: unknown; airUnits?: unknown };
      };
      const looksLikeLayout = (value: unknown): value is Layout => {
        if (!value || typeof value !== 'object') return false;
        const candidate = value as { room?: unknown; racks?: unknown; airUnits?: unknown };
        return Boolean(candidate.room) && Array.isArray(candidate.racks) && Array.isArray(candidate.airUnits);
      };
      let next: BuilderState;
      if (parsed && parsed.format === 'acdc-floor-builder-v1' && parsed.builder) next = normalizeState(parsed.builder);
      else if (looksLikeLayout(parsed)) next = builderStateFromLayout(parsed);
      else if (parsed && looksLikeLayout(parsed.layout)) next = builderStateFromLayout(parsed.layout);
      else throw new Error('not a saved builder file, floor Layout JSON, or scenario preset JSON');
      setState(next);
      setSelected(null);
      setNotice(`Loaded ${file.name}`);
    } catch (reason) {
      setNotice(`Load failed: ${reason instanceof Error ? reason.message : String(reason)}`);
    }
  };

  // -------------------------------------------------------------------------
  // Derived display values
  // -------------------------------------------------------------------------

  const racksInLayout = layout.racks.length;
  const airUnitFlow = layout.airUnits.reduce((sum, unit) => sum + (unit.airflow ?? 0) * ((unit.fanPercent ?? 100) / 100), 0);
  const supplyTiles = (layout.vents ?? []).filter((vent) => vent.kind === 'supply');
  const returnGrilles = (layout.vents ?? []).filter((vent) => vent.kind === 'return');
  const tileFlow = supplyTiles.reduce((sum, vent) => sum + (vent.airflow ?? 0), 0);
  const returnFlow = returnGrilles.reduce((sum, vent) => sum + (vent.airflow ?? 0), 0);
  const peakHeatKw = racksInLayout > 0 ? plan.itLoadKw : 0;
  const liquidKw = layout.racks.reduce((sum, rack) => sum + rack.kw * (rack.utilization ?? 1) * (rack.liquidFraction ?? 0), 0);
  const weather = state.weather;
  const hourly = weather?.hourlyC ?? [];
  const finiteHours = hourly.filter((value) => Number.isFinite(value));
  const minHourT = finiteHours.length ? Math.min(...finiteHours) : 0;
  const maxHourT = finiteHours.length ? Math.max(...finiteHours) : 1;
  const weatherTemp = hourly[state.weatherHour];

  const selectedUnit = selected?.kind === 'unit' ? state.units.find((unit) => unit.id === selected.id) : undefined;
  const selectedVent = selected?.kind === 'vent' ? state.vents.find((vent) => vent.id === selected.id) : undefined;
  const selectedCdu = selected?.kind === 'cdu' ? state.cdus.find((cdu) => cdu.id === selected.id) : undefined;
  const selectedChiller = selected?.kind === 'chiller' ? state.chillerYard.find((chiller) => chiller.id === selected.id) : undefined;
  const selectedExtraRack = selected?.kind === 'rack' ? state.extraRacks.find((rack) => rack.id === selected.id) : undefined;
  const selectedRowIndex = selected?.kind === 'row' ? selected.id : null;
  const selectedChillerPlan = selectedChiller ? plan.rows.find((row) => row.id === selectedChiller.id) : undefined;

  const toolHint = TOOLS.find((item) => item.id === tool)?.hint ?? '';

  return (
    <div className="rb-shell" role="dialog" aria-label="Room builder">
      <header className="rb-header">
        <div className="rb-title">
          <span className="rb-eyebrow">Room builder</span>
          <h2>Shape the hall.</h2>
        </div>
        <div className="rb-header-actions">
          <input value={state.name} onChange={(event) => update({ name: event.target.value })} aria-label="Floor name" className="rb-name-input" />
          <button className="rb-ghost-button" onClick={() => { setState(freshBuilderState()); setSelected(null); setNotice('Loaded reference hall.'); }}>Reset reference</button>
          <button className="rb-ghost-button" onClick={saveJson}>↓ Save JSON</button>
          <button className="rb-ghost-button" onClick={() => fileInput.current?.click()}>↑ Load JSON</button>
          <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(event) => { void loadJson(event.target.files?.[0]); event.target.value = ''; }} />
          <button className="rb-icon-button" onClick={onClose} aria-label="Close builder">×</button>
        </div>
      </header>

      <div className="rb-body">
        {/* ------------------------------------------------------------------ */}
        {/* Left: configuration                                                */}
        {/* ------------------------------------------------------------------ */}
        <aside className="rb-config" aria-label="Builder configuration">
          <section className="rb-section">
            <h3>Room envelope</h3>
            <div className="rb-grid three">
              <label>Width · m<input type="number" min="12" max="40" step="1" value={state.width} onChange={(event) => update({ width: clamp(Number(event.target.value) || 12, 8, 60) })} /></label>
              <label>Depth · m<input type="number" min="12" max="36" step="1" value={state.depth} onChange={(event) => update({ depth: clamp(Number(event.target.value) || 12, 8, 60) })} /></label>
              <label>Height · m<input type="number" min="3.5" max="8" step="0.5" value={state.height} onChange={(event) => update({ height: clamp(Number(event.target.value) || 3.5, 3, 10) })} /></label>
            </div>
          </section>

          <section className="rb-section">
            <h3>Rack rows</h3>
            <div className="rb-grid two">
              <label>Rows<input type="number" min="1" max="8" step="1" value={state.rows} onChange={(event) => setRows(Number(event.target.value))} /></label>
              <label>Racks / row<input type="number" min="1" max="12" step="1" value={state.racksPerRow} onChange={(event) => update({ racksPerRow: clamp(Math.round(Number(event.target.value)) || 1, 1, 16) })} /></label>
              <label>Rack spacing · cm<input type="number" min="0" max="150" step="5" value={state.spacingCm} onChange={(event) => update({ spacingCm: clamp(Number(event.target.value) || 0, 0, 200) })} /></label>
              <label>Cold aisle · cm<input type="number" min="80" max="240" step="10" value={state.aisleCm} onChange={(event) => update({ aisleCm: clamp(Number(event.target.value) || 80, 60, 300) })} /></label>
              <label>Hot aisle · cm<input type="number" min="0" max="240" step="10" value={state.hotAisleCm} onChange={(event) => update({ hotAisleCm: clamp(Number(event.target.value) || 0, 0, 300) })} /></label>
              <label>Containment
                <select value={state.containment} onChange={(event) => update({ containment: event.target.value as BuilderState['containment'] })}>
                  <option value="none">None</option>
                  <option value="cold">Cold aisle</option>
                  <option value="hot">Hot aisle</option>
                </select>
              </label>
            </div>
            <div className="rb-toggle-row">
              <label><input type="checkbox" checked={state.raisedFloor} onChange={(event) => update({ raisedFloor: event.target.checked })} /> Raised-floor perforated tiles</label>
            </div>
            <div className="rb-grid two rb-subgrid">
              <label>Tile airflow · m³/s<input type="number" min="0" max="3" step="0.05" value={state.tileAirflow} onChange={(event) => update({ tileAirflow: clamp(Number(event.target.value) || 0, 0, 5) })} /></label>
              <label>Return grille · m³/s<input type="number" min="0" max="5" step="0.1" value={state.returnAirflow} onChange={(event) => update({ returnAirflow: clamp(Number(event.target.value) || 0, 0, 10) })} /></label>
            </div>
            <p className="rb-note">Rows are paired front-to-front across the cold aisle; hot aisles separate pairs. Every value rebuilds <code>layout.racks</code>, <code>vents</code> and <code>containment</code>.</p>
          </section>

          <section className="rb-section">
            <h3>Per-row hardware</h3>
            <div className="rb-row-list">
              {Array.from({ length: geo.rows }, (_, index) => {
                const row = state.rowSettings[index] ?? DEFAULT_ROW;
                const facing = geo.rowFacing(index);
                return (
                  <div key={index} className={`rb-row-card ${selectedRowIndex === index ? 'active' : ''}`} data-row={index + 1}>
                    <button className="rb-row-head" onClick={() => setSelected({ kind: 'row', id: index })} title={`Select row ${index + 1}`}>
                      <strong>Row {index + 1}</strong>
                      <span>front faces {facing}</span>
                    </button>
                    <select aria-label={`Row ${index + 1} machine preset`} value={row.preset} onChange={(event) => setRowSetting(index, { preset: event.target.value })}>
                      {Object.values(HARDWARE_PRESETS).map((preset) => <option key={preset.id} value={preset.id}>{preset.label} · {preset.rackKw} kW</option>)}
                    </select>
                    <div className="rb-row-inline">
                      <label>Util %
                        <input aria-label={`Row ${index + 1} utilization`} type="number" min="0" max="100" step="5" value={row.utilization} onChange={(event) => setRowSetting(index, { utilization: clamp(Number(event.target.value) || 0, 0, 100) })} />
                      </label>
                      <label>Priority
                        <select aria-label={`Row ${index + 1} priority`} value={row.priority} onChange={(event) => setRowSetting(index, { priority: event.target.value as RackPriority })}>
                          {PRIORITIES.map((priority) => <option key={priority} value={priority}>{priority}</option>)}
                        </select>
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="rb-section">
            <h3>Site &amp; weather</h3>
            <div className="rb-grid two">
              <label>City
                <select value={state.siteCity} onChange={(event) => update({ siteCity: event.target.value })}>
                  {CITIES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </label>
              <label>Date<input type="date" value={state.siteDate} onChange={(event) => update({ siteDate: event.target.value })} /></label>
            </div>
            <button className="rb-weather-button" onClick={() => { void runWeatherFetch(); }} disabled={weatherLoading}>
              {weatherLoading ? 'Fetching hourly weather…' : '☁ Fetch real weather via /api/weather'}
            </button>
            {weatherError && <p className="rb-error-text">{weatherError}</p>}
            {weather && (
              <div className={`rb-weather ${weatherStale ? 'stale' : ''}`}>
                <div className="rb-weather-head">
                  <span>{weather.cityLabel} · {weather.date}</span>
                  <b>{weather.source}{weather.cached ? ' · cached' : ''}{weatherStale ? ' · stale, refetch' : ''}</b>
                </div>
                <div className="rb-hourly" role="group" aria-label="Hourly temperature">
                  {hourly.map((value, hour) => {
                    const height = Number.isFinite(value) ? 8 + 36 * ((value - minHourT) / Math.max(0.1, maxHourT - minHourT)) : 4;
                    return (
                      <button
                        key={hour}
                        className={`rb-hour ${hour === state.weatherHour ? 'active' : ''}`}
                        onClick={() => selectHour(hour)}
                        title={`${String(hour).padStart(2, '0')}:00 UTC · ${Number.isFinite(value) ? `${value.toFixed(1)} °C` : 'no data'}`}
                        aria-label={`Hour ${hour}, ${Number.isFinite(value) ? `${value.toFixed(1)} °C` : 'no data'}`}
                      >
                        <i style={{ height: `${height}px` }} />
                      </button>
                    );
                  })}
                </div>
                <div className="rb-weather-foot">
                  <span>Hour {String(state.weatherHour).padStart(2, '0')}:00 UTC</span>
                  <strong>{typeof weatherTemp === 'number' && Number.isFinite(weatherTemp) ? `${weatherTemp.toFixed(1)} °C` : '—'}</strong>
                </div>
              </div>
            )}
            <div className="rb-grid two rb-subgrid">
              <label>Outdoor temp → layout.outdoorTempC
                <input aria-label="Outdoor temperature" type="number" step="0.5" value={state.outdoorTempC} onChange={(event) => update({ outdoorTempC: clamp(Number(event.target.value) || 0, -40, 60) })} />
              </label>
              <div className="rb-readout">
                <span>Effect</span>
                <strong>{state.outdoorTempC <= state.economizerThresholdC && state.economizer ? 'Free cooling active' : state.outdoorTempC > 35 ? 'Chillers derated' : 'Mechanical cooling'}</strong>
              </div>
            </div>
          </section>

          <section className="rb-section">
            <h3>Chiller plant &amp; economizer</h3>
            <div className="rb-grid two">
              <label>Redundancy
                <select value={state.redundancy} onChange={(event) => update({ redundancy: event.target.value as BuilderState['redundancy'] })}>
                  <option value="N">N · all chillers run</option>
                  <option value="N+1">N+1 · one standby</option>
                  <option value="2N">2N · half standby</option>
                </select>
              </label>
              <label>Economizer threshold · °C<input type="number" min="-10" max="30" step="1" value={state.economizerThresholdC} onChange={(event) => update({ economizerThresholdC: clamp(Number(event.target.value) || 0, -20, 40) })} /></label>
            </div>
            <div className="rb-toggle-row">
              <label><input type="checkbox" checked={state.economizer} onChange={(event) => update({ economizer: event.target.checked })} /> Economizer / free cooling enabled</label>
            </div>
            <div className="rb-plant-list">
              {plan.rows.length === 0 && <p className="rb-note">No chillers yet — click the outdoor yard on the plan to place one.</p>}
              {plan.rows.map((chiller) => (
                <button key={chiller.id} className={`rb-plant-row ${selected?.kind === 'chiller' && selected.id === chiller.id ? 'active' : ''}`} onClick={() => setSelected({ kind: 'chiller', id: chiller.id })}>
                  <i className={chiller.status} />
                  <strong>{chiller.id}</strong>
                  <span>{chiller.status}</span>
                  <b>{chiller.capacityKw} kW</b>
                </button>
              ))}
            </div>
            <p className="rb-note">Plant {plan.running} running + {plan.standby} standby · {plan.totalRunningKw} kW running capacity vs {plan.itLoadKw.toFixed(0)} kW IT load ({plan.itLoadKw > 0 ? (plan.totalRunningKw / plan.itLoadKw).toFixed(2) : '—'}×). Chillers auto-size to 1.3× IT load.</p>
          </section>
        </aside>

        {/* ------------------------------------------------------------------ */}
        {/* Middle: floor plan                                                 */}
        {/* ------------------------------------------------------------------ */}
        <main className="rb-plan-column">
          <div className="rb-toolbar" role="toolbar" aria-label="Placement tools">
            {TOOLS.map((item) => (
              <button key={item.id} className={tool === item.id ? 'active' : ''} onClick={() => setTool(item.id)}>{item.label}</button>
            ))}
          </div>
          <p className="rb-tool-hint">{toolHint}</p>
          <div className={`rb-plan ${tool === 'remove' ? 'remove' : ''}`}>
            <svg
              ref={svgRef}
              onPointerMove={onPlanPointerMove}
              onPointerUp={endDrag}
              onPointerLeave={endDrag}
              style={{ touchAction: 'none', userSelect: 'none', cursor: dragging ? 'grabbing' : undefined }}
              viewBox={`${-YARD_PAD} ${-YARD_PAD} ${state.width + YARD_PAD * 2} ${state.depth + YARD_PAD * 2}`}
              preserveAspectRatio="xMidYMid meet"
              onClick={onPlanClick}
              role="application"
              aria-label="Floor plan. Click to place or select items."
            >
              {/* outdoor chiller yard */}
              <rect x={-YARD_PAD + 0.2} y={-YARD_PAD + 0.2} width={state.width + YARD_PAD * 2 - 0.4} height={state.depth + YARD_PAD * 2 - 0.4} rx={0.3} className="rb-yard" />
              <text x={-YARD_PAD + 0.5} y={-YARD_PAD + 0.8} className="rb-yard-label">OUTDOOR CHILLER YARD</text>
              {/* room */}
              <rect x={0} y={0} width={state.width} height={state.depth} className="rb-room" />
              {/* 1 m grid */}
              {Array.from({ length: Math.floor(state.width) + 1 }, (_, index) => (
                <line key={`vx${index}`} x1={index} y1={0} x2={index} y2={state.depth} className="rb-gridline" />
              ))}
              {Array.from({ length: Math.floor(state.depth) + 1 }, (_, index) => (
                <line key={`hz${index}`} x1={0} y1={index} x2={state.width} y2={index} className="rb-gridline" />
              ))}
              {/* aisle labels — placed in the free margin beside the rack block */}
              {Array.from({ length: geo.pairs }, (_, pair) => {
                if (2 * pair + 1 >= geo.rows) return null;
                const zFront = geo.startZ + pair * geo.rowPitch + RACK_D;
                const rightMargin = state.width - (geo.startX + geo.rowWidth);
                const labelX = rightMargin > 3.2 ? geo.startX + geo.rowWidth + 0.2 : Math.max(0.2, geo.startX - 0.2);
                const anchor = rightMargin > 3.2 ? 'start' : 'end';
                return (
                  <g key={`aisles${pair}`}>
                    <text x={labelX} y={zFront + geo.cold / 2 + 0.1} className="rb-aisle-label cold" textAnchor={anchor}>COLD AISLE · {(geo.cold * 100).toFixed(0)} cm</text>
                    {pair + 1 < geo.pairs && geo.hot > 0.05 && 2 * pair + 2 < geo.rows && (
                      <text x={labelX} y={zFront + geo.cold + 2 * RACK_D + geo.hot / 2 + 0.1} className="rb-aisle-label hot" textAnchor={anchor}>HOT AISLE · {(geo.hot * 100).toFixed(0)} cm</text>
                    )}
                  </g>
                );
              })}
              {/* containment roofs */}
              {(layout.containment ?? []).map((box, index) => (
                <rect key={`cont${index}`} x={box.pos[0]} y={box.pos[2]} width={box.size[0]} height={box.size[2]} className="rb-containment" />
              ))}
              {/* vents */}
              {(layout.vents ?? []).map((vent) => (
                <g key={vent.id} onClick={(event) => onVentClick(event, vent.id)} onPointerDown={(event) => startDrag(event, 'vents', vent.id)} style={{ cursor: state.vents.some((v) => v.id === vent.id) ? 'grab' : undefined }}>
                  <rect
                    x={vent.pos[0]}
                    y={vent.pos[2]}
                    width={vent.size[0]}
                    height={vent.size[2]}
                    className={vent.kind === 'supply' ? 'rb-vent-supply' : 'rb-vent-return'}
                  >
                    <title>{`${vent.id} · ${vent.kind === 'supply' ? 'perforated tile' : 'return grille'} · ${vent.airflow ?? 0} m³/s`}</title>
                  </rect>
                </g>
              ))}
              {/* racks */}
              {layout.racks.map((rack) => {
                const [sx, , sz] = rack.size ?? [RACK_W, RACK_H, RACK_D];
                const presetId = rack.preset ?? 'h100_air';
                const color = PRESET_COLORS[presetId] ?? '#4a7f8a';
                const isSelected = (selected?.kind === 'rack' && selected.id === rack.id) || (selected?.kind === 'row' && new RegExp(`^R${selected.id + 1}-`).test(rack.id));
                return (
                  <g key={rack.id} onClick={(event) => onRackClick(event, rack.id)} onPointerDown={(event) => startDrag(event, 'extraRacks', rack.id)} style={{ cursor: state.extraRacks.some((r) => r.id === rack.id) ? 'grab' : undefined }} className="rb-rack">
                    <rect
                      x={rack.pos[0]}
                      y={rack.pos[2]}
                      width={sx}
                      height={sz}
                      fill={color}
                      className={isSelected ? 'rb-rack-rect selected' : 'rb-rack-rect'}
                    >
                      <title>{`${rack.id} · ${presetId} · ${(rack.kw * (rack.utilization ?? 1)).toFixed(1)} kW · ${rack.priority ?? 'training'} · faces ${rack.facing}`}</title>
                    </rect>
                    {rack.facing === '+z' && <line x1={rack.pos[0]} y1={rack.pos[2] + sz} x2={rack.pos[0] + sx} y2={rack.pos[2] + sz} className="rb-rack-front" />}
                    {rack.facing === '-z' && <line x1={rack.pos[0]} y1={rack.pos[2]} x2={rack.pos[0] + sx} y2={rack.pos[2]} className="rb-rack-front" />}
                    {rack.facing === '+x' && <line x1={rack.pos[0] + sx} y1={rack.pos[2]} x2={rack.pos[0] + sx} y2={rack.pos[2] + sz} className="rb-rack-front" />}
                    {rack.facing === '-x' && <line x1={rack.pos[0]} y1={rack.pos[2]} x2={rack.pos[0]} y2={rack.pos[2] + sz} className="rb-rack-front" />}
                  </g>
                );
              })}
              {/* air units */}
              {layout.airUnits.map((unit) => {
                const [sx, , sz] = unit.size;
                const isSelected = selected?.kind === 'unit' && selected.id === unit.id;
                return (
                  <g key={unit.id} onClick={(event) => onUnitClick(event, unit.id)} onPointerDown={(event) => startDrag(event, 'units', unit.id)} style={{ cursor: 'grab' }} className="rb-unit">
                    <rect x={unit.pos[0]} y={unit.pos[2]} width={sx} height={sz} className={isSelected ? 'rb-unit-rect selected' : 'rb-unit-rect'}>
                      <title>{`${unit.id} · ${unit.airflow} m³/s · ${unit.capacityKw} kW · supply ${unit.supplySetpointC} °C · fan ${unit.fanPercent}%`}</title>
                    </rect>
                    <text x={unit.pos[0] + sx / 2} y={unit.pos[2] + sz / 2 + 0.1} textAnchor="middle" className="rb-unit-label">{unit.id.replace('CRAH-', 'C')}</text>
                  </g>
                );
              })}
              {/* CDUs */}
              {state.cdus.map((cdu) => {
                const isSelected = selected?.kind === 'cdu' && selected.id === cdu.id;
                return (
                  <g key={cdu.id} onClick={(event) => onCduClick(event, cdu.id)} onPointerDown={(event) => startDrag(event, 'cdus', cdu.id)} style={{ cursor: 'grab' }} className="rb-cdu">
                    <rect x={cdu.x - 0.5} y={cdu.z - 0.5} width={1} height={1} className={isSelected ? 'rb-cdu-rect selected' : 'rb-cdu-rect'}>
                      <title>{`${cdu.id} · coolant ${cdu.coolantSupplyC} °C · pump ${cdu.pumpPercent}%`}</title>
                    </rect>
                    <text x={cdu.x} y={cdu.z + 0.1} textAnchor="middle" className="rb-cdu-label">CDU</text>
                  </g>
                );
              })}
              {/* chillers in the yard */}
              {plan.rows.map((chiller) => {
                const isSelected = selected?.kind === 'chiller' && selected.id === chiller.id;
                return (
                  <g key={chiller.id} onClick={(event) => onChillerClick(event, chiller.id)} onPointerDown={(event) => startDrag(event, 'chillerYard', chiller.id)} style={{ cursor: 'grab' }} className="rb-chiller">
                    <rect x={chiller.x - 0.9} y={chiller.z - 0.6} width={1.8} height={1.2} rx={0.15} className={`rb-chiller-rect ${chiller.status}${isSelected ? ' selected' : ''}`}>
                      <title>{`${chiller.id} · ${chiller.status} · ${chiller.capacityKw} kW`}</title>
                    </rect>
                    <text x={chiller.x} y={chiller.z + 0.12} textAnchor="middle" className="rb-chiller-label">{chiller.id}</text>
                  </g>
                );
              })}
            </svg>
          </div>
          <div className="rb-legend">
            {Object.values(HARDWARE_PRESETS).map((preset) => (
              <span key={preset.id}><i style={{ background: PRESET_COLORS[preset.id] }} /> {preset.label}</span>
            ))}
            <span><i className="lg-unit" /> Air unit</span>
            <span><i className="lg-tile" /> Perforated tile</span>
            <span><i className="lg-return" /> Return grille</span>
            <span><i className="lg-cdu" /> CDU</span>
            <span><i className="lg-chiller" /> Chiller</span>
          </div>
        </main>

        {/* ------------------------------------------------------------------ */}
        {/* Right: layout preview + inspector                                  */}
        {/* ------------------------------------------------------------------ */}
        <aside className="rb-inspector" aria-label="Layout preview and inspector">
          <section className="rb-section">
            <h3>Layout preview</h3>
            <div className="rb-stats">
              <div><span>Racks</span><strong>{racksInLayout}</strong></div>
              <div><span>IT load</span><strong>{plan.itLoadKw.toFixed(0)} <small>kW</small></strong></div>
              <div><span>Liquid share</span><strong>{liquidKw.toFixed(0)} <small>kW</small></strong></div>
              <div><span>Air units</span><strong>{layout.airUnits.length} <small>· {airUnitFlow.toFixed(1)} m³/s</small></strong></div>
              <div><span>Tiles / returns</span><strong>{supplyTiles.length} <small>/ {returnGrilles.length}</small></strong></div>
              <div><span>Tile / return flow</span><strong>{tileFlow.toFixed(2)} <small>/ {returnFlow.toFixed(2)} m³/s</small></strong></div>
              <div><span>CDUs</span><strong>{layout.cduLoops?.length ?? 0}</strong></div>
              <div><span>Outdoor</span><strong>{state.outdoorTempC.toFixed(1)} <small>°C</small></strong></div>
            </div>
            <p className="rb-note">Cell {layout.cellSize} m · {layout.room.width}×{layout.room.height}×{layout.room.depth} m · ambient {layout.ambientC} °C. This is the exact Layout object sent to <code>@acdc/sim</code>.</p>
          </section>

          <section className="rb-section rb-inspector-card">
            <h3>Inspector</h3>
            {!selected && <p className="rb-note">Select a rack, air unit, tile, CDU or chiller on the plan to edit its model and setpoints.</p>}

            {selectedUnit && (
              <div className="rb-form">
                <div className="rb-form-title"><strong>{selectedUnit.id}</strong><span>air unit</span></div>
                <label>Model preset
                  <select value={selectedUnit.model} onChange={(event) => setState((old) => ({ ...old, units: old.units.map((unit) => unit.id === selectedUnit.id ? { ...unit, model: event.target.value } : unit) }))}>
                    {Object.values(AIR_UNIT_MODELS).map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}
                  </select>
                </label>
                <p className="rb-note">{AIR_UNIT_MODELS[selectedUnit.model]?.fanCurve}</p>
                <label>Supply setpoint · °C
                  <input type="number" min="10" max="35" step="0.5" value={selectedUnit.supplySetpointC} onChange={(event) => setState((old) => ({ ...old, units: old.units.map((unit) => unit.id === selectedUnit.id ? { ...unit, supplySetpointC: clamp(Number(event.target.value) || 16, 10, 35) } : unit) }))} />
                </label>
                <label>Fan speed · % <b>{selectedUnit.fanPercent}%</b>
                  <input type="range" min="0" max="150" step="5" value={selectedUnit.fanPercent} onChange={(event) => setState((old) => ({ ...old, units: old.units.map((unit) => unit.id === selectedUnit.id ? { ...unit, fanPercent: Number(event.target.value) } : unit) }))} />
                </label>
                <label>Supply direction
                  <select value={selectedUnit.facing} onChange={(event) => setState((old) => ({ ...old, units: old.units.map((unit) => unit.id === selectedUnit.id ? { ...unit, facing: event.target.value as Facing } : unit) }))}>
                    {FACINGS.map((facing) => <option key={facing} value={facing}>blows {facing}</option>)}
                  </select>
                </label>
                <button className="rb-danger-button" onClick={() => { setState((old) => ({ ...old, units: old.units.filter((unit) => unit.id !== selectedUnit.id) })); setSelected(null); }}>Remove air unit</button>
              </div>
            )}

            {selectedVent && (
              <div className="rb-form">
                <div className="rb-form-title"><strong>{selectedVent.id}</strong><span>{selectedVent.kind === 'supply' ? 'perforated tile' : 'return grille'}</span></div>
                <label>Airflow · m³/s
                  <input type="number" min="0" max="5" step="0.05" value={selectedVent.airflow} onChange={(event) => setState((old) => ({ ...old, vents: old.vents.map((vent) => vent.id === selectedVent.id ? { ...vent, airflow: clamp(Number(event.target.value) || 0, 0, 10) } : vent) }))} />
                </label>
                <button className="rb-danger-button" onClick={() => { setState((old) => ({ ...old, vents: old.vents.filter((vent) => vent.id !== selectedVent.id) })); setSelected(null); }}>Remove vent</button>
              </div>
            )}

            {selectedCdu && (
              <div className="rb-form">
                <div className="rb-form-title"><strong>{selectedCdu.id}</strong><span>coolant distribution unit</span></div>
                <label>Coolant supply · °C
                  <input type="number" min="15" max="50" step="1" value={selectedCdu.coolantSupplyC} onChange={(event) => setState((old) => ({ ...old, cdus: old.cdus.map((cdu) => cdu.id === selectedCdu.id ? { ...cdu, coolantSupplyC: clamp(Number(event.target.value) || 30, 10, 50) } : cdu) }))} />
                </label>
                <label>Pump speed · % <b>{selectedCdu.pumpPercent}%</b>
                  <input type="range" min="0" max="150" step="5" value={selectedCdu.pumpPercent} onChange={(event) => setState((old) => ({ ...old, cdus: old.cdus.map((cdu) => cdu.id === selectedCdu.id ? { ...cdu, pumpPercent: Number(event.target.value) } : cdu) }))} />
                </label>
                <p className="rb-note">Liquid-cooled racks join their nearest CDU loop.</p>
                <button className="rb-danger-button" onClick={() => { setState((old) => ({ ...old, cdus: old.cdus.filter((cdu) => cdu.id !== selectedCdu.id) })); setSelected(null); }}>Remove CDU</button>
              </div>
            )}

            {selectedChiller && (
              <div className="rb-form">
                <div className="rb-form-title"><strong>{selectedChiller.id}</strong><span>chiller · outdoor yard</span></div>
                <div className="rb-kv"><span>Status</span><strong>{selectedChillerPlan?.status ?? '—'}</strong></div>
                <div className="rb-kv"><span>Auto capacity</span><strong>{selectedChillerPlan?.capacityKw ?? 0} kW</strong></div>
                <p className="rb-note">Capacity is sized from IT load ÷ running chillers × 1.3. Change redundancy in the left panel.</p>
                <button className="rb-danger-button" onClick={() => { setState((old) => ({ ...old, chillerYard: old.chillerYard.filter((chiller) => chiller.id !== selectedChiller.id) })); setSelected(null); }}>Remove chiller</button>
              </div>
            )}

            {selectedExtraRack && (
              <div className="rb-form">
                <div className="rb-form-title"><strong>{selectedExtraRack.id}</strong><span>extra rack</span></div>
                <label>Machine preset
                  <select value={selectedExtraRack.preset} onChange={(event) => setState((old) => ({ ...old, extraRacks: old.extraRacks.map((rack) => rack.id === selectedExtraRack.id ? { ...rack, preset: event.target.value } : rack) }))}>
                    {Object.values(HARDWARE_PRESETS).map((preset) => <option key={preset.id} value={preset.id}>{preset.label} · {preset.rackKw} kW</option>)}
                  </select>
                </label>
                <label>Utilization · %
                  <input type="number" min="0" max="100" step="5" value={selectedExtraRack.utilization} onChange={(event) => setState((old) => ({ ...old, extraRacks: old.extraRacks.map((rack) => rack.id === selectedExtraRack.id ? { ...rack, utilization: clamp(Number(event.target.value) || 0, 0, 100) } : rack) }))} />
                </label>
                <label>Priority
                  <select value={selectedExtraRack.priority} onChange={(event) => setState((old) => ({ ...old, extraRacks: old.extraRacks.map((rack) => rack.id === selectedExtraRack.id ? { ...rack, priority: event.target.value as RackPriority } : rack) }))}>
                    {PRIORITIES.map((priority) => <option key={priority} value={priority}>{priority}</option>)}
                  </select>
                </label>
                <label>Facing
                  <select value={selectedExtraRack.facing} onChange={(event) => setState((old) => ({ ...old, extraRacks: old.extraRacks.map((rack) => rack.id === selectedExtraRack.id ? { ...rack, facing: event.target.value as Facing } : rack) }))}>
                    {FACINGS.map((facing) => <option key={facing} value={facing}>{facing}</option>)}
                  </select>
                </label>
                <button className="rb-danger-button" onClick={() => removeRackById(selectedExtraRack.id)}>Remove rack</button>
              </div>
            )}

            {selectedRowIndex !== null && state.rowSettings[selectedRowIndex] && (
              <div className="rb-form">
                <div className="rb-form-title"><strong>Row {selectedRowIndex + 1}</strong><span>{geo.rows} row{geo.rows === 1 ? '' : 's'} · faces {geo.rowFacing(selectedRowIndex)}</span></div>
                <label>Machine preset
                  <select value={state.rowSettings[selectedRowIndex].preset} onChange={(event) => setRowSetting(selectedRowIndex, { preset: event.target.value })}>
                    {Object.values(HARDWARE_PRESETS).map((preset) => <option key={preset.id} value={preset.id}>{preset.label} · {preset.rackKw} kW</option>)}
                  </select>
                </label>
                <label>Utilization · %
                  <input type="number" min="0" max="100" step="5" value={state.rowSettings[selectedRowIndex].utilization} onChange={(event) => setRowSetting(selectedRowIndex, { utilization: clamp(Number(event.target.value) || 0, 0, 100) })} />
                </label>
                <label>Priority
                  <select value={state.rowSettings[selectedRowIndex].priority} onChange={(event) => setRowSetting(selectedRowIndex, { priority: event.target.value as RackPriority })}>
                    {PRIORITIES.map((priority) => <option key={priority} value={priority}>{priority}</option>)}
                  </select>
                </label>
                <p className="rb-note">All racks in row {selectedRowIndex + 1} share these settings. Removed racks stay removed until you change rows / racks-per-row.</p>
              </div>
            )}
          </section>
        </aside>
      </div>

      <footer className="rb-footer">
        <div className="rb-footer-status">
          {notice && <span className="rb-notice">{notice}</span>}
          {problems.length > 0 && (
            <ul className="rb-problems" aria-label="Layout problems">
              {problems.map((problem) => <li key={problem.code}>{problem.message}</li>)}
            </ul>
          )}
          {problems.length === 0 && !notice && <span className="rb-ok">Layout valid · {racksInLayout} racks · {layout.airUnits.length} air units · {layout.chillers?.length ?? 0} chillers</span>}
        </div>
        <button className="apply-layout rb-apply" disabled={problems.length > 0} onClick={() => onApply(buildLayout(state))}>Build &amp; run twin <span>→</span></button>
      </footer>
    </div>
  );
}

export const referenceLayoutForExport = createReferenceHall;
export const defaultBuilderForExport = DEFAULT_BUILDER;
