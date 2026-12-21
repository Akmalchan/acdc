import { useCallback, useEffect, useRef, useState } from 'react';
import type { Layout } from '@acdc/sim';
import { TwinScene } from './components/TwinScene';
import { FloorPlan2D } from './components/FloorPlan2D';
import type { SceneLayers, SceneView } from './components/TwinScene';
import { SceneHud, SceneLegend, ViewToolbar } from './components/SceneChrome';
import { RacePanel } from './components/RacePanel';
import { Builder } from './components/Builder';
import { ProofScreen } from './components/ProofScreen';
import { createReferenceHall } from './lib/layout';
import { REAL_PRESETS, presetForLayout } from './lib/presets';
import type { FieldFrame, LiveWorkerResponse } from './lib/types';
import type { LaneView, RaceEvent, RaceSource, WinnerData } from './lib/raceContract';
import { probeRaceServer, streamLiveRace } from './lib/liveRace';
import { colormapGradientCss, tempToCss } from './scene/colormap';
import './styles.css';

type RightTab = 'rescue' | 'models' | 'incidents' | 'build';

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

export default function App() {
  const [layout, setLayout] = useState<Layout>(() => createReferenceHall());
  const [frame, setFrame] = useState<FieldFrame | null>(null);
  const [speed, setSpeed] = useState(10);
  const [view, setView] = useState<SceneView>('overview');
  const [layers, setLayers] = useState<SceneLayers>({ particles: true, streamlines: false, slice: false, iso: false });
  const [builderOpen, setBuilderOpen] = useState(false);
  const [proofOpen, setProofOpen] = useState(false);
  const [rightTab, setRightTab] = useState<RightTab>('rescue');
  const [lanes, setLanes] = useState<LaneView[]>([]);
  const [winner, setWinner] = useState<WinnerData | null>(null);
  const [racing, setRacing] = useState(false);
  const [raceSource, setRaceSource] = useState<RaceSource>('connecting');
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const liveWorker = useRef<Worker | null>(null);
  const raceWorker = useRef<Worker | null>(null);
  const raceAbort = useRef<AbortController | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const fileInput = useRef<HTMLInputElement>(null);

  const handleRaceEvent = useCallback((event: RaceEvent) => {
    if (event.type === 'lane_started') {
      setLanes((current) => [...current.filter((lane) => lane.laneId !== event.data.laneId), { ...event.data, status: 'running' as const }].sort((a, b) => a.laneId.localeCompare(b.laneId)));
    } else if (event.type === 'lane_plan') {
      setLanes((current) => current.map((lane) => lane.laneId === event.data.laneId ? { ...lane, ...event.data, status: event.data.status === 'failed' ? 'failed' : 'planned' } : lane));
    } else if (event.type === 'lane_scored') {
      setLanes((current) => current.map((lane) => lane.laneId === event.data.laneId ? { ...lane, ...event.data, status: event.data.status === 'failed' || !event.data.outcome ? 'failed' : 'scored' } : lane));
    } else if (event.type === 'winner') {
      if (event.data.laneId && event.data.plan && event.data.outcome && event.data.score !== undefined) setWinner(event.data);
      setRacing(false);
    }
  }, []);

  const startRace = useCallback((room: unknown) => {
    raceWorker.current?.terminate();
    raceAbort.current?.abort();
    const controller = new AbortController();
    raceAbort.current = controller;
    setLanes([]);
    setWinner(null);
    setApproved(false);
    setRacing(true);
    setRaceSource('connecting');

    const startMock = () => {
      if (controller.signal.aborted) return;
      setRaceSource('mock');
      const worker = new Worker(new URL('./workers/race.worker.ts', import.meta.url), { type: 'module' });
      raceWorker.current = worker;
      worker.onmessage = (message: MessageEvent<RaceEvent>) => handleRaceEvent(message.data);
      worker.onerror = (event) => { setError(`Race worker: ${event.message}`); setRacing(false); };
      worker.postMessage({ type: 'race', room });
    };

    void (async () => {
      const available = await probeRaceServer(controller.signal);
      if (controller.signal.aborted) return;
      if (!available) {
        startMock();
        return;
      }
      setRaceSource('live');
      let receivedEvent = false;
      const preset = presetForLayout(layoutRef.current);
      try {
        await streamLiveRace(layoutRef.current, preset?.incident.label, controller.signal, (event) => {
          receivedEvent = true;
          handleRaceEvent(event);
        });
      } catch (error) {
        // A network failure before the first event means the server went down
        // between probe and POST. HTTP/schema/stream errors remain visible.
        if (!receivedEvent && error instanceof TypeError && !controller.signal.aborted) startMock();
        else throw error;
      }
    })().catch((reason) => {
      if (controller.signal.aborted) return;
      setError(`Live race: ${reason instanceof Error ? reason.message : String(reason)}`);
      setRacing(false);
    });
  }, [handleRaceEvent]);

  useEffect(() => {
    const controller = new AbortController();
    void probeRaceServer(controller.signal).then((available) => {
      if (!controller.signal.aborted) setRaceSource(available ? 'live' : 'mock');
    }).catch(() => { /* A newer race/probe owns the source state. */ });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const worker = new Worker(new URL('./workers/live.worker.ts', import.meta.url), { type: 'module' });
    liveWorker.current = worker;
    worker.onmessage = (message: MessageEvent<LiveWorkerResponse>) => {
      const data = message.data;
      if (data.type === 'field') {
        setFrame({ ...data });
        setApproved(data.approved);
      } else if (data.type === 'incident') {
        startRace(data.room);
      } else {
        setError(data.message);
      }
    };
    worker.onerror = (event) => setError(`Simulation worker: ${event.message}`);
    worker.postMessage({ type: 'init', layout });
    return () => { worker.terminate(); raceWorker.current?.terminate(); raceAbort.current?.abort(); };
    // The worker is created once; later layouts are sent through applyLayout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startRace]);

  const applyLayout = (next: Layout) => {
    raceWorker.current?.terminate();
    raceAbort.current?.abort();
    setLayout(next);
    setFrame(null);
    setLanes([]);
    setWinner(null);
    setRacing(false);
    setApproved(false);
    setError(null);
    setBuilderOpen(false);
    liveWorker.current?.postMessage({ type: 'init', layout: next });
  };

  const tripChiller = () => {
    setError(null);
    // On a preset floor, replay that incident's documented chiller failure.
    const scenario = presetForLayout(layout);
    if (scenario) {
      liveWorker.current?.postMessage({
        type: 'trip',
        chillerIds: scenario.incident.failedChillerIds,
        startChillerIds: scenario.incident.startedChillerIds,
      });
      return;
    }
    liveWorker.current?.postMessage({ type: 'trip' });
  };

  const approve = () => {
    if (!winner) return;
    liveWorker.current?.postMessage({ type: 'approve', plan: winner.plan });
  };

  const changeSpeed = (next: number) => {
    setSpeed(next);
    liveWorker.current?.postMessage({ type: 'speed', speed: next });
  };

  const exportLayout = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(layout, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'acdc-floor.json';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const importLayout = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as Layout;
      if (!parsed.room || !Array.isArray(parsed.racks) || !Array.isArray(parsed.airUnits)) throw new Error('Invalid AC/DC floor JSON');
      applyLayout(parsed);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const summary = frame?.summary;
  const maxInlet = summary ? Math.max(...summary.racks.map((rack) => rack.inletC)) : 22;
  const safeRacks = summary?.racks.filter((rack) => !rack.overAllowable && rack.status !== 'tripped').length ?? 0;
  const servedMw = summary ? summary.totals.itKw / 1000 : null;
  const ratedMw = summary ? summary.racks.reduce((sum, rack) => sum + rack.ratedKw, 0) / 1000 : null;
  const heatRemovedKw = summary?.totals.heatRemovedKw ?? null;
  const heatAddedKw = summary?.totals.heatAddedKw ?? null;
  const incidentActive = frame?.incident.active ?? false;
  const activePreset = presetForLayout(layout);

  const thermalState = maxInlet > 42 ? 'danger' : maxInlet > 32 ? 'warn' : 'ok';
  const realIncidents = REAL_PRESETS.filter((preset) => preset.title.includes(' · '));
  const drills = REAL_PRESETS.filter((preset) => !preset.title.includes(' · '));
  const rackRows = (() => {
    const rows = new Map<string, Array<{ id: string; inletC: number; status: string }>>();
    for (const rack of summary?.racks ?? []) {
      const key = rack.id.includes('-') ? rack.id.split('-')[0] : 'R';
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key)!.push(rack);
    }
    return [...rows.entries()];
  })();
  const presetCard = (preset: (typeof REAL_PRESETS)[number], real: boolean) => {
    const operator = real ? preset.title.split(' · ')[0] : preset.title;
    const place = preset.weather.place.split(' (')[0].split(', ').slice(0, 2).join(', ');
    return (
      <button
        key={preset.id}
        className={`preset-button ${activePreset?.id === preset.id ? 'active' : ''}`}
        onClick={() => { applyLayout(preset.layout); setRightTab('rescue'); }}
        title={`${preset.subtitle} · weather ${preset.weather.date} (Open-Meteo archive)`}
      >
        <span className="preset-top"><strong>{operator}</strong><b>{preset.weather.date.slice(0, 4)}</b></span>
        <span className="preset-place">{place}</span>
        <small>{preset.subtitle}</small>
      </button>
    );
  };
  const tripButton = (
    <button className="btn btn-primary btn-block btn-lg" aria-label={activePreset ? 'REPLAY FAILURE' : 'TRIP CHILLER'} onClick={tripChiller}>
      <svg viewBox="0 0 30 50" aria-hidden="true"><path d="M21 0 3 28h10L8 50 28 19H17z" /></svg>{activePreset ? 'Replay failure' : 'Trip chiller'}
    </button>
  );
  const TABS: Array<{ id: RightTab; label: string }> = [
    { id: 'rescue', label: 'Rescue' },
    { id: 'models', label: 'Models' },
    { id: 'incidents', label: 'Incidents' },
    { id: 'build', label: 'Build' },
  ];

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#/" aria-label="AC/DC — back to the landing page">
          <span className="logo" aria-hidden="true">
            <span>AC</span>
            <svg className="logo-bolt" viewBox="0 0 30 50" focusable="false">
              <defs>
                <linearGradient id="acdc-bolt" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#40c4ff" />
                  <stop offset="1" stopColor="#ff7a3d" />
                </linearGradient>
              </defs>
              <path d="M21 0 3 28h10L8 50 28 19H17z" fill="url(#acdc-bolt)" />
            </svg>
            <span>DC</span>
          </span>
          <span className="tagline">AC for your DC</span>
        </a>
        <div className="topbar-divider" />
        <div className="hall-title"><span>Floor</span><strong>{layout.name}</strong></div>
        <div className="topbar-actions">
          <span className="connection"><i /> Local twin</span>
          <button className="btn btn-secondary" onClick={() => setBuilderOpen(true)}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z" /></svg><span>Build floor</span></button>
          <button className="btn btn-secondary" onClick={() => setProofOpen(true)} title="Benchmark proof charts and ghost replay"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14V8M6 14V4M10 14V9M14 14V2" /></svg><span>Proof</span></button>
          <div className="segmented speed-control" role="group" aria-label="Simulation speed">{[1, 10, 60].map((value) => <button key={value} className={speed === value ? 'active' : ''} aria-pressed={speed === value} onClick={() => changeSpeed(value)}>{value}×</button>)}</div>
        </div>
      </header>

      <aside className="left-panel">
        <div className="left-scroll">
          <div className="panel-title"><h2>Cooling status</h2><span className="live-label"><i /><b>T+{formatTime(frame?.timeSec ?? 0)}</b></span></div>

          <section className="status-block">
            <div className="primary-metric">
              <span className="label">Peak rack inlet</span>
              <div className={thermalState}><strong>{maxInlet.toFixed(1)}</strong><b>°C</b></div>
              <small className={`status-line ${thermalState}`}><i />{maxInlet > 42 ? 'Shutdown threshold exceeded' : maxInlet > 32 ? 'Above ASHRAE allowable' : 'Within thermal envelope'}</small>
            </div>
            <div className="metric-grid">
              <div><span>Racks safe</span><strong>{safeRacks}<small> / {summary?.racks.length ?? layout.racks.length}</small></strong></div>
              <div><span>IT load</span><strong>{servedMw !== null ? servedMw.toFixed(2) : '—'}<small> / {ratedMw !== null ? ratedMw.toFixed(2) : '—'} MW</small></strong></div>
              <div><span>Heat removed</span><strong>{heatRemovedKw !== null ? heatRemovedKw.toFixed(0) : '—'}<small> / {heatAddedKw !== null ? heatAddedKw.toFixed(0) : '—'} kW</small></strong></div>
              <div><span>GPU-min lost</span><strong className={(summary?.totals.gpuMinutesLost ?? 0) > 0 ? 'danger-text' : ''}>{summary?.totals.gpuMinutesLost.toFixed(1) ?? '0.0'}</strong></div>
            </div>
          </section>

          <section className="block">
            <div className="block-head"><span className="label">Rack inlet map</span><span className="block-meta">{rackRows.reduce((n, [, racks]) => n + racks.length, 0)} racks</span></div>
            <div className="heatmap" role="img" aria-label="Rack inlet temperatures by row">
              {rackRows.map(([row, racks]) => (
                <div className="heat-row" key={row}>
                  <span>{row}</span>
                  <div className="heat-cells" style={{ gridTemplateColumns: `repeat(${racks.length}, 1fr)` }}>
                    {racks.map((rack) => <i key={rack.id} className={rack.status === 'tripped' ? 'tripped' : ''} style={{ background: tempToCss(rack.inletC) }} title={`${rack.id} · ${rack.inletC.toFixed(1)} °C · ${rack.status}`} />)}
                  </div>
                </div>
              ))}
              {rackRows.length === 0 && <div className="heat-empty">Waiting for the first frame…</div>}
            </div>
            <div className="heat-scale"><span>16°</span><i style={{ background: colormapGradientCss() }} /><span>45°</span></div>
          </section>

          <section className="block">
            <div className="block-head"><span className="label">Chiller plant</span><span className="block-meta">N+1</span></div>
            {summary?.chillers.map((chiller) => <div className="plant-row" key={chiller.id}><span className={`plant-icon ${chiller.status}`} /><strong>{chiller.id}</strong><span>{chiller.status}</span><b>{chiller.capacityKw} kW</b></div>)}
          </section>

          <section className="block">
            <div className="block-head"><span className="label">Air units</span><span className="block-meta">fan · supply</span></div>
            <div className="unit-grid">
              {summary?.airUnits.map((unit) => (
                <div className="unit" key={unit.id} title={`${unit.id} · fan ${unit.fanPercent.toFixed(0)}% · supply ${unit.supplyTempC.toFixed(1)} °C · return ${unit.returnTempC.toFixed(1)} °C · removing ${unit.removedKw.toFixed(0)} kW`}>
                  <strong>{unit.id}</strong>
                  <div className="unit-bar"><i style={{ width: `${Math.min(100, unit.fanPercent / 1.2)}%` }} /></div>
                  <span>{unit.fanPercent.toFixed(0)}%</span>
                  <b style={{ color: tempToCss(unit.supplyTempC) }}>{unit.supplyTempC.toFixed(1)}°</b>
                </div>
              ))}
            </div>
          </section>
        </div>
      </aside>

      <main className="viewport">
        <div className="viewport-top">
          <ViewToolbar view={view} onView={setView} layers={layers} onLayers={setLayers} />
        </div>
        {incidentActive && <div className="incident-banner"><span className="banner-dot" /><strong>Cooling failure</strong><p>Chiller {frame?.incident.chillerId} died · every AC unit lost its cold water · AI plans racing</p><b>T+{formatTime(frame?.timeSec ?? 0)}</b></div>}
        {approved && !incidentActive && <div className="recovery-banner"><span className="banner-dot" /><strong>Operator-approved recovery</strong><p>Winning plan is live in the solver</p></div>}
        {view === 'top' ? (
          <FloorPlan2D layout={layout} frame={frame} speed={speed} />
        ) : (
          <TwinScene layout={layout} frame={frame} speed={speed} view="overview" layers={layers} />
        )}
        <SceneHud layout={layout} frame={frame} />
        {!frame && <div className="loading-twin"><span className="loader" /><strong>Initializing thermal field</strong><small>Running @acdc/sim in a Web Worker</small></div>}
        <div className="viewport-bottom">
          <SceneLegend layout={layout} frame={frame} layers={view === 'top' ? { particles: false, streamlines: true, slice: true, iso: false } : layers} />
        </div>
      </main>

      <aside className="race-panel">
        <div className="tabbar segmented" role="tablist" aria-label="Panel">
          {TABS.map((tab) => <button key={tab.id} role="tab" aria-selected={rightTab === tab.id} className={rightTab === tab.id ? 'active' : ''} onClick={() => setRightTab(tab.id)}>{tab.label}{tab.id === 'rescue' && incidentActive && <i className="tab-dot" />}</button>)}
        </div>

        {(rightTab === 'rescue' || rightTab === 'models') && (
          <>
            {rightTab === 'rescue' && (
              <div className={`incident-head ${incidentActive ? 'active' : approved ? 'resolved' : ''}`}>
                <span className="incident-dot" />
                <div>
                  <small>{incidentActive ? 'Active incident' : approved ? 'Recovery active' : 'Ready'}</small>
                  <strong>{incidentActive ? `${frame?.incident.chillerId} tripped` : approved ? 'Approved plan applied' : activePreset ? activePreset.title : 'Reference hall'}</strong>
                </div>
              </div>
            )}
            <RacePanel
              view={rightTab}
              lanes={lanes}
              winner={winner}
              racing={racing}
              approved={approved}
              source={raceSource}
              onApprove={approve}
              onShowModels={() => setRightTab('models')}
              idle={
                <div className="rescue-idle">
                  <p>{activePreset ? `${activePreset.incident.label}.` : 'Fail the primary chiller and watch the room heat up.'}</p>
                  <p className="muted">{lanes.length || 16} AI rescue plans then race, and each one is checked in the physics solver.</p>
                  {tripButton}
                  <button className="link-button" onClick={() => setRightTab('incidents')}>Or replay a real incident →</button>
                </div>
              }
              footer={incidentActive || approved ? <button className="btn btn-secondary btn-block" onClick={() => applyLayout(layout)}>↻ Reset drill</button> : null}
            />
          </>
        )}

        {rightTab === 'incidents' && (
          <div className="tab-body">
            <div className="tab-head"><div><h2>Real incidents</h2><p>Documented outages, rebuilt as floors with that day's weather.</p></div></div>
            <div className="preset-list">{realIncidents.map((preset) => presetCard(preset, true))}</div>
            {drills.length > 0 && <div className="label preset-group">Stress drills</div>}
            <div className="preset-list">{drills.map((preset) => presetCard(preset, false))}</div>
            {activePreset && <a className="link-button sources" href={activePreset.sources[0].url} target="_blank" rel="noreferrer">Sources for {activePreset.title} ↗</a>}
          </div>
        )}

        {rightTab === 'build' && (
          <div className="tab-body">
            <div className="tab-head"><div><h2>Your own hall</h2><p>Design a floor or import one, then run it in the twin.</p></div></div>
            <div className="build-card">
              <svg viewBox="0 0 120 64" aria-hidden="true" className="build-art">
                {Array.from({ length: 3 }, (_, r) => Array.from({ length: 8 }, (_, c) => <rect key={`${r}-${c}`} x={22 + c * 10} y={10 + r * 16} width="8" height="10" rx="1.5" />))}
                <rect className="crah" x="4" y="14" width="10" height="36" rx="2" />
                <rect className="crah" x="106" y="14" width="10" height="36" rx="2" />
              </svg>
              <ul>
                <li>Place racks, CRAH units, tiles, CDUs and chillers on a 2D plan</li>
                <li>Pick hardware per row and real weather for any date</li>
                <li>Build & run: the 3D twin and solver reload instantly</li>
              </ul>
              <button className="btn btn-primary btn-block btn-lg" onClick={() => setBuilderOpen(true)}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z" /></svg>Open floor builder</button>
              <div className="btn-row">
                <button className="btn btn-secondary" onClick={() => fileInput.current?.click()}>Load JSON</button>
                <button className="btn btn-secondary" onClick={exportLayout}>Save floor</button>
              </div>
            </div>
          </div>
        )}
        <input ref={fileInput} type="file" accept="application/json" hidden onChange={(event) => importLayout(event.target.files?.[0])} />
      </aside>

      {builderOpen && <div className="builder-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setBuilderOpen(false); }}><Builder onApply={applyLayout} onClose={() => setBuilderOpen(false)} initialLayout={layout} /></div>}
      {proofOpen && <ProofScreen layout={layout} onClose={() => setProofOpen(false)} />}
      {error && <div className="error-toast"><strong>Simulation notice</strong><span>{error}</span><button onClick={() => setError(null)} aria-label="Dismiss">×</button></div>}
    </div>
  );
}
