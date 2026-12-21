import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { ALLOWABLE_MAX_C, COOLANT_MAX_INLET_C } from '@acdc/sim';
import type { Layout, Plan } from '@acdc/sim';
import { formatAction } from '../lib/layout';
import {
  localRescuePlan,
  tempColor,
} from '../lib/ghost';
import type {
  GhostFrame,
  GhostMeta,
  GhostSideFrame,
  GhostWorkerIn,
  GhostWorkerOut,
} from '../lib/ghost';
import {
  formatCompact,
  formatUsd,
  loadHeldOutScenarios,
} from '../lib/proofData';
import type { ProofResult, ProofScenario } from '../lib/proofData';

const EMIT_EVERY_SEC = 5;

interface GhostReplayProps {
  result: ProofResult | null;
  floorLayout: Layout;
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

function niceMax(value: number): number {
  const raw = Math.max(50, value);
  return Math.ceil(raw / 10) * 10;
}

// ---------------------------------------------------------------------------
// Heat-map panel (canvas): top-down temperature slice + rack inlet colours
// ---------------------------------------------------------------------------

function GhostPanel({ meta, frame, side }: { meta: GhostMeta; frame: GhostSideFrame | null; side: 'without' | 'with' }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !frame) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = canvas.clientWidth || 480;
    const cssH = canvas.clientHeight || 280;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#070d12';
    ctx.fillRect(0, 0, cssW, cssH);
    const { width, depth } = meta.room;
    const pad = 10;
    const scale = Math.min((cssW - pad * 2) / width, (cssH - pad * 2) / depth);
    const ox = (cssW - width * scale) / 2;
    const oz = (cssH - depth * scale) / 2;
    const cw = meta.cell * scale;

    ctx.fillStyle = '#0b151b';
    ctx.fillRect(ox, oz, width * scale, depth * scale);

    // temperature slice at sliceY
    for (let iz = 0; iz < meta.nz; iz++) {
      for (let ix = 0; ix < meta.nx; ix++) {
        const value = frame.slice[ix + meta.nx * iz];
        if (!Number.isFinite(value)) continue;
        const [r, g, b] = tempColor(value);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(ox + ix * cw, oz + iz * cw, cw + 0.7, cw + 0.7);
      }
    }

    // air units
    ctx.strokeStyle = 'rgba(88,225,212,.85)';
    ctx.lineWidth = 1;
    for (const unit of meta.airUnits) {
      ctx.strokeRect(ox + unit.pos[0] * scale, oz + unit.pos[2] * scale, unit.size[0] * scale, unit.size[2] * scale);
    }

    // racks coloured by inlet temperature
    const readings = new Map(frame.racks.map((rack) => [rack.id, rack]));
    for (const rack of meta.racks) {
      const reading = readings.get(rack.id);
      const [r, g, b] = tempColor(reading?.inletC ?? 22);
      const x = ox + rack.pos[0] * scale;
      const y = oz + rack.pos[2] * scale;
      const w = rack.size[0] * scale;
      const h = rack.size[2] * scale;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x, y, w, h);
      const tripped = reading?.status === 'tripped';
      ctx.strokeStyle = tripped ? '#ffffff' : 'rgba(5,10,14,.85)';
      ctx.lineWidth = tripped ? 1.6 : 1;
      ctx.strokeRect(x + 0.5, y + 0.5, Math.max(1, w - 1), Math.max(1, h - 1));
    }

    ctx.strokeStyle = 'rgba(70,104,114,.9)';
    ctx.lineWidth = 1;
    ctx.strokeRect(ox + 0.5, oz + 0.5, width * scale - 1, depth * scale - 1);
  }, [meta, frame]);

  return <canvas ref={canvasRef} className="gr-canvas" aria-label={side === 'without' ? 'Without AC/DC temperature map' : 'With AC/DC temperature map'} />;
}

// ---------------------------------------------------------------------------
// Timeline chart: max rack inlet temperature over the 30-minute horizon
// ---------------------------------------------------------------------------

type TimelineMetric = 'inlet' | 'coolant';

function fmtTemp(value: number): string {
  return Number.isFinite(value) ? `${value.toFixed(1)} °C` : '—';
}

function GhostTimeline({
  frames,
  shownIndex,
  meta,
  metric,
  onMetric,
}: {
  frames: GhostFrame[];
  shownIndex: number;
  meta: GhostMeta;
  metric: TimelineMetric;
  onMetric: (metric: TimelineMetric) => void;
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const W = 1120;
  const H = 186;
  const left = 46;
  const right = 104;
  const top = 14;
  const bottom = 26;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const horizon = meta.horizonSec;
  const visibleCount = Math.min(frames.length, shownIndex + 1);
  const visible = frames.slice(0, visibleCount);
  const pickWithout = metric === 'inlet'
    ? (frame: GhostFrame) => frame.without.maxInletC
    : (frame: GhostFrame) => frame.without.maxCoolantC;
  const pickWith = metric === 'inlet'
    ? (frame: GhostFrame) => frame.with.maxInletC
    : (frame: GhostFrame) => frame.with.maxCoolantC;
  const threshold = metric === 'inlet' ? ALLOWABLE_MAX_C : COOLANT_MAX_INLET_C;
  const thresholdLabel = metric === 'inlet' ? `allowable ${ALLOWABLE_MAX_C} °C` : `max coolant inlet ${COOLANT_MAX_INLET_C} °C`;
  const finite = (value: number) => (Number.isFinite(value) ? value : -Infinity);
  const domainMax = niceMax(Math.max(threshold + 5, ...frames.map((frame) => Math.max(finite(pickWithout(frame)), finite(pickWith(frame))))));
  const domainMin = 20;
  const x = (tSec: number) => left + (tSec / horizon) * plotW;
  const y = (value: number) => top + plotH - ((Math.min(domainMax, Math.max(domainMin, Number.isFinite(value) ? value : domainMin)) - domainMin) / (domainMax - domainMin)) * plotH;
  const pathFor = (pick: (frame: GhostFrame) => number) =>
    visible
      .filter((frame) => Number.isFinite(pick(frame)))
      .map((frame, index) => `${index === 0 ? 'M' : 'L'}${x(frame.tSec).toFixed(1)},${y(pick(frame)).toFixed(1)}`)
      .join(' ');

  const withoutPath = pathFor(pickWithout);
  const withPath = pathFor(pickWith);
  const last = visible[visible.length - 1];
  const yTicks: number[] = [];
  for (let value = domainMin; value <= domainMax; value += 10) yTicks.push(value);
  const xTicks: number[] = [];
  const xStep = horizon > 2400 ? 600 : 300;
  for (let value = 0; value <= horizon; value += xStep) xTicks.push(value);
  const hovered = hoverIndex !== null ? visible[Math.min(hoverIndex, visible.length - 1)] : null;
  const title = metric === 'inlet' ? 'Max rack inlet temperature' : 'Max CDU coolant temperature';

  const onMove = (event: ReactMouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * W;
    const t = ((px - left) / plotW) * horizon;
    if (!visible.length) return;
    let nearest = 0;
    let best = Infinity;
    for (let index = 0; index < visible.length; index++) {
      const distance = Math.abs(visible[index].tSec - t);
      if (distance < best) {
        best = distance;
        nearest = index;
      }
    }
    setHoverIndex(nearest);
  };

  const readout = hovered ?? last;

  return (
    <div className="gr-timeline">
      <div className="gr-timeline-head">
        <div>
          <h3>{title}</h3>
          <p>Both rooms start from the same state after warm-up; the AC/DC plan applies at T+00:00.</p>
        </div>
        <div className="gr-timeline-controls">
          <div className="gr-metric-toggle" role="group" aria-label="Timeline metric">
            <button className={metric === 'inlet' ? 'active' : ''} onClick={() => onMetric('inlet')}>Max rack inlet</button>
            <button className={metric === 'coolant' ? 'active' : ''} onClick={() => onMetric('coolant')}>Max coolant</button>
          </div>
          <div className="gr-timeline-legend">
            <span><i style={{ background: '#e76624' }} /> Without AC/DC</span>
            <span><i style={{ background: '#338ced' }} /> With AC/DC</span>
          </div>
        </div>
      </div>
      <div className="gr-timeline-readout" role="status">
        {readout
          ? `T+${formatClock(readout.tSec)} · Without ${fmtTemp(pickWithout(readout))} · With ${fmtTemp(pickWith(readout))}`
          : 'Waiting for the solver…'}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title} over time, without vs with AC/DC`} onMouseMove={onMove} onMouseLeave={() => setHoverIndex(null)}>
        {yTicks.map((tick) => (
          <g key={tick}>
            <line x1={left} x2={W - right} y1={y(tick)} y2={y(tick)} stroke="#1a2a31" strokeWidth={1} />
            <text x={left - 8} y={y(tick) + 3} textAnchor="end" fontSize={10} fill="#71858c" fontFamily="DM Mono, monospace">{tick} °C</text>
          </g>
        ))}
        {xTicks.map((tick) => (
          <text key={tick} x={x(tick)} y={H - 8} textAnchor="middle" fontSize={10} fill="#71858c" fontFamily="DM Mono, monospace">{tick / 60} min</text>
        ))}
        <line x1={left} x2={W - right} y1={y(threshold)} y2={y(threshold)} stroke="#8ea2a8" strokeWidth={1.5} strokeDasharray="6 4" />
        <text x={W - right + 6} y={y(threshold) + 3} fontSize={9.5} fill="#8ea2a8">{thresholdLabel}</text>
        <path d={withoutPath} fill="none" stroke="#e76624" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <path d={withPath} fill="none" stroke="#338ced" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {last && Number.isFinite(pickWithout(last)) && (
          <circle cx={x(last.tSec)} cy={y(pickWithout(last))} r={4} fill="#e76624" stroke="#0b1319" strokeWidth={2} />
        )}
        {last && Number.isFinite(pickWith(last)) && (
          <circle cx={x(last.tSec)} cy={y(pickWith(last))} r={4} fill="#338ced" stroke="#0b1319" strokeWidth={2} />
        )}
        {hovered && (
          <line x1={x(hovered.tSec)} x2={x(hovered.tSec)} y1={top} y2={top + plotH} stroke="#3a5058" strokeWidth={1} />
        )}
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function GhostReplay({ result, floorLayout }: GhostReplayProps) {
  const [mode, setMode] = useState<'bench' | 'floor'>(result ? 'bench' : 'floor');
  const [scenarios, setScenarios] = useState<Map<string, ProofScenario> | null>(null);
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const [scenarioId, setScenarioId] = useState('');
  const [meta, setMeta] = useState<GhostMeta | null>(null);
  const [shownIndex, setShownIndex] = useState(0);
  const [, setFrameCount] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(30);
  const [status, setStatus] = useState<'idle' | 'loading' | 'running' | 'done' | 'error'>('idle');
  const [runError, setRunError] = useState<string | null>(null);
  const [metric, setMetric] = useState<TimelineMetric>('inlet');

  const framesRef = useRef<GhostFrame[]>([]);
  const workerRef = useRef<Worker | null>(null);
  const runIdRef = useRef(0);
  const timeRef = useRef(0);
  const playingRef = useRef(true);
  const speedRef = useRef(30);
  const shownIdxRef = useRef(0);
  const statusRef = useRef<'idle' | 'loading' | 'running' | 'done' | 'error'>('idle');

  const candidates = useMemo(() => (result ? result.scenarios.filter((scenario) => scenario.arms.B3?.plan) : []), [result]);

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  useEffect(() => {
    let alive = true;
    loadHeldOutScenarios()
      .then((map) => { if (alive) setScenarios(map); })
      .catch((reason) => { if (alive) setScenarioError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!result) {
      setScenarioId('');
      return;
    }
    const preferred = candidates.find((scenario) => scenario.arms.B3.outcome.safe && !scenario.arms.B0.outcome.safe) ?? candidates[0];
    setScenarioId(preferred ? preferred.id : '');
  }, [result, candidates]);

  // Choose the timeline metric that tells the scenario's story: coolant for a
  // CDU-pump failure on liquid racks, rack inlet temperature otherwise.
  useEffect(() => {
    if (mode === 'bench') {
      const failure = result?.scenarios.find((scenario) => scenario.id === scenarioId)?.failure;
      setMetric(failure === 'cdu_pump' ? 'coolant' : 'inlet');
    } else {
      setMetric('inlet');
    }
  }, [mode, scenarioId, result, floorLayout]);

  useEffect(() => {
    const worker = new Worker(new URL('../workers/ghost.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.onmessage = (event: MessageEvent<GhostWorkerOut>) => {
      const message = event.data;
      if (!message || message.id !== runIdRef.current) return;
      if (message.type === 'meta') {
        setMeta(message.meta);
      } else if (message.type === 'frame') {
        framesRef.current.push(message.frame);
        setFrameCount((count) => count + 1);
      } else if (message.type === 'done') {
        statusRef.current = 'done';
        setStatus('done');
      } else if (message.type === 'error') {
        statusRef.current = 'error';
        setStatus('error');
        setRunError(message.message);
      }
    };
    worker.onerror = (event) => {
      statusRef.current = 'error';
      setStatus('error');
      setRunError(event.message || 'Ghost replay worker failed');
    };
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const startRun = useCallback((layout: Layout, withPlan: Plan, warmupMinutes: number, horizonMinutes: number) => {
    const worker = workerRef.current;
    if (!worker) return;
    runIdRef.current += 1;
    const id = runIdRef.current;
    framesRef.current = [];
    shownIdxRef.current = 0;
    timeRef.current = 0;
    playingRef.current = true;
    setMeta(null);
    setShownIndex(0);
    setFrameCount(0);
    setRunError(null);
    setStatus('running');
    statusRef.current = 'running';
    setPlaying(true);
    const message: GhostWorkerIn = {
      type: 'run',
      id,
      layout,
      withPlan,
      horizonMinutes,
      warmupMinutes,
      emitEverySec: EMIT_EVERY_SEC,
    };
    worker.postMessage(message);
  }, []);

  useEffect(() => {
    if (!result && mode === 'bench') return;
    if (mode === 'bench') {
      if (!result || !scenarioId) return;
      if (!scenarios) {
        if (!scenarioError) {
          statusRef.current = 'loading';
          setStatus('loading');
        }
        return;
      }
      const scenario = scenarios.get(scenarioId);
      if (!scenario) {
        statusRef.current = 'error';
        setStatus('error');
        setRunError(`Scenario ${scenarioId} is not in bench/scenarios/held-out.json.`);
        return;
      }
      const scenarioResult = result.scenarios.find((item) => item.id === scenarioId);
      const plan = scenarioResult?.arms.B3.plan;
      if (!plan) {
        statusRef.current = 'error';
        setStatus('error');
        setRunError('This scenario has no B3 plan recorded in the results JSON.');
        return;
      }
      startRun(scenario.layout, plan, scenario.warmupMinutes ?? 0, result.config.horizonMinutes ?? 30);
    } else {
      const tripped = structuredClone(floorLayout);
      const running = (tripped.chillers ?? []).find((chiller) => chiller.status === 'running');
      if (running) running.status = 'failed';
      else if (tripped.chillers && tripped.chillers.length > 0) tripped.chillers[0].status = 'failed';
      else tripped.chillers = [{ id: 'CH-01', capacityKw: 1000, status: 'failed' }];
      startRun(tripped, localRescuePlan(tripped), 0, 30);
    }
  }, [mode, scenarioId, scenarios, scenarioError, result, floorLayout, startRun]);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const frames = framesRef.current;
      if (playingRef.current && frames.length > 0) {
        const maxT = frames[frames.length - 1].tSec;
        const next = Math.min(maxT, timeRef.current + dt * speedRef.current);
        timeRef.current = next;
        const index = Math.min(frames.length - 1, Math.floor(next / EMIT_EVERY_SEC));
        if (index !== shownIdxRef.current) {
          shownIdxRef.current = index;
          setShownIndex(index);
        }
        if (next >= maxT && statusRef.current === 'done') {
          playingRef.current = false;
          setPlaying(false);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const frames = framesRef.current;
  const safeIndex = Math.min(shownIndex, Math.max(0, frames.length - 1));
  const frame = frames[safeIndex];
  const horizonSec = meta?.horizonSec ?? 1800;
  const currentTime = frame?.tSec ?? 0;
  const atEnd = frame ? frame.tSec >= horizonSec : false;

  const togglePlay = () => {
    const next = !playingRef.current;
    if (next && frames.length > 0 && timeRef.current >= frames[frames.length - 1].tSec) {
      timeRef.current = 0;
      shownIdxRef.current = 0;
      setShownIndex(0);
    }
    playingRef.current = next;
    setPlaying(next);
  };

  const restart = () => {
    timeRef.current = 0;
    shownIdxRef.current = 0;
    setShownIndex(0);
    playingRef.current = true;
    setPlaying(true);
  };

  const scrub = (value: number) => {
    playingRef.current = false;
    setPlaying(false);
    timeRef.current = value;
    const index = Math.min(Math.max(0, frames.length - 1), Math.round(value / EMIT_EVERY_SEC));
    shownIdxRef.current = index;
    setShownIndex(index);
  };

  const scenarioResult = result && scenarioId ? result.scenarios.find((item) => item.id === scenarioId) : undefined;
  const scenario = scenarios?.get(scenarioId);
  const benchPlan = scenarioResult?.arms.B3.plan ?? null;
  const recordedB0 = scenarioResult?.arms.B0.outcome;
  const recordedB3 = scenarioResult?.arms.B3.outcome;
  const withRationale = mode === 'bench' ? benchPlan?.rationale : localRescuePlan(floorLayout).rationale;
  const withActions = mode === 'bench' ? benchPlan?.actions ?? [] : localRescuePlan(floorLayout).actions;

  const sideStatus = (side: GhostSideFrame | undefined): { label: string; tone: 'safe' | 'unsafe' | 'live' } => {
    if (!side) return { label: '…', tone: 'live' };
    if (atEnd) return side.overTotal === 0 && side.trippedTotal === 0 ? { label: 'SAFE', tone: 'safe' } : { label: 'UNSAFE', tone: 'unsafe' };
    if (side.trippedNow > 0) return { label: 'TRIPPED', tone: 'unsafe' };
    if (side.overNow > 0) return { label: 'OVER ALLOWABLE', tone: 'unsafe' };
    return { label: 'WITHIN ENVELOPE', tone: 'safe' };
  };
  const withoutStatus = sideStatus(frame?.without);
  const withStatus = sideStatus(frame?.with);
  const finalFrame = frames.length > 0 && frames[frames.length - 1].tSec >= (meta?.horizonSec ?? 1800) ? frames[frames.length - 1] : null;

  return (
    <div className="gr-root">
      <div className="gr-controls">
        <div className="gr-mode" role="group" aria-label="Replay source">
          <button className={mode === 'bench' ? 'active' : ''} onClick={() => setMode('bench')} disabled={!result}>Bench scenario (held-out)</button>
          <button className={mode === 'floor' ? 'active' : ''} onClick={() => setMode('floor')}>Current floor</button>
        </div>
        {mode === 'bench' && result && (
          <label className="gr-select">
            <span>Scenario</span>
            <select value={scenarioId} onChange={(event) => setScenarioId(event.target.value)} aria-label="Bench scenario">
              {candidates.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.id} · {item.failure.replace(/_/g, ' ')} · {item.gpuMix} · B3 {item.arms.B3.outcome.safe ? 'safe' : 'unsafe'} / B0 {item.arms.B0.outcome.safe ? 'safe' : 'unsafe'}
                </option>
              ))}
            </select>
          </label>
        )}
        {mode === 'bench' && scenario && (
          <div className="gr-scenario-meta">
            <strong>{scenario.incident}</strong>
            <span>{scenario.template} · {scenario.gpuMix} · {scenario.weather.location} {scenario.weather.date} · {scenario.weather.outdoorTempC.toFixed(1)} °C outdoor · {result?.config.horizonMinutes ?? 30} min horizon</span>
          </div>
        )}
        {mode === 'floor' && (
          <div className="gr-scenario-meta">
            <strong>Chiller trip on the current floor</strong>
            <span>{floorLayout.name ?? 'Current floor'} · {floorLayout.racks.length} racks · {floorLayout.airUnits.length} air units · {floorLayout.outdoorTempC?.toFixed(1) ?? '—'} °C outdoor</span>
          </div>
        )}
      </div>

      {mode === 'bench' && result && scenarioResult && recordedB0 && recordedB3 && (
        <div className="gr-recorded">
          <div>
            <span>B0 · do nothing · recorded in results JSON</span>
            <strong className={recordedB0.safe ? 'safe' : 'unsafe'}>{recordedB0.safe ? 'SAFE' : 'UNSAFE'}</strong>
            <small>{recordedB0.racksTripped} tripped · {formatCompact(recordedB0.gpuMinutesLost)} GPU-min · score {recordedB0.score.toFixed(0)}</small>
          </div>
          <div>
            <span>B3 · AC/DC · recorded in results JSON</span>
            <strong className={recordedB3.safe ? 'safe' : 'unsafe'}>{recordedB3.safe ? 'SAFE' : 'UNSAFE'}</strong>
            <small>{recordedB3.racksTripped} tripped · {formatCompact(recordedB3.gpuMinutesLost)} GPU-min · score {recordedB3.score.toFixed(0)}</small>
          </div>
          <div>
            <span>Run cost (B3)</span>
            <strong>{formatUsd(scenarioResult.arms.B3.costUsd)}</strong>
            <small>{result.mode === 'mock' ? 'mock-derived, non-billing' : `${scenarioResult.arms.B3.usageSource} usage`}{scenarioResult.arms.B3.repairUsed ? ' · repair round used' : ''}</small>
          </div>
        </div>
      )}

      {mode === 'bench' && !result && <p className="gr-error">No benchmark results JSON is available for a bench replay. Use the current floor instead.</p>}
      {(runError || scenarioError) && <p className="gr-error">{runError ?? scenarioError}</p>}

      <div className="gr-playback">
        <button className="gr-play" onClick={togglePlay} aria-label={playing ? 'Pause replay' : 'Play replay'}>{playing ? '❚❚ Pause' : '▶ Play'}</button>
        <button className="gr-ghost" onClick={restart}>↺ Restart</button>
        <div className="gr-speed" role="group" aria-label="Replay speed">
          {[10, 30, 60].map((value) => (
            <button key={value} className={speed === value ? 'active' : ''} onClick={() => setSpeed(value)}>×{value}</button>
          ))}
        </div>
        <span className="gr-clock">T+{formatClock(currentTime)} / {formatClock(horizonSec)}</span>
        <input
          className="gr-scrub"
          type="range"
          min={0}
          max={horizonSec}
          step={EMIT_EVERY_SEC}
          value={Math.min(horizonSec, currentTime)}
          onChange={(event) => scrub(Number(event.target.value))}
          aria-label="Replay time"
        />
        <span className={`gr-status ${status}`}>{status === 'loading' ? 'loading scenario…' : status === 'running' ? 'solver running' : status === 'done' ? (atEnd ? 'replay complete' : 'solver done · playing') : status}</span>
      </div>

      <div className="gr-grid">
        <section className="gr-side without" aria-label="Without AC/DC">
          <header>
            <div>
              <span className="gr-eyebrow">WITHOUT AC/DC</span>
              <h3>Do nothing</h3>
              <p>{mode === 'bench' ? 'B0 · no actions applied after the incident' : 'Chiller fails, operators take no action'}</p>
            </div>
            <span className={`gr-badge ${withoutStatus.tone}`}>{withoutStatus.label}</span>
          </header>
          {meta ? <GhostPanel meta={meta} frame={frame?.without ?? null} side="without" /> : <div className="gr-canvas-placeholder"><span className="loader" />Solving…</div>}
          <div className="gr-stats">
            <div><span>Max inlet</span><strong>{frame ? `${frame.without.maxInletC.toFixed(1)} °C` : '—'}</strong></div>
            <div><span>Max coolant</span><strong>{frame ? fmtTemp(frame.without.maxCoolantC) : '—'}</strong></div>
            <div><span>Over allowable</span><strong>{frame ? `${frame.without.overNow} now · ${frame.without.overTotal} ever` : '—'}</strong></div>
            <div><span>Tripped</span><strong>{frame ? `${frame.without.trippedNow} now · ${frame.without.trippedTotal} ever` : '—'}</strong></div>
            <div><span>GPU-min lost</span><strong>{frame ? frame.without.gpuMinutesLost.toFixed(1) : '—'}</strong></div>
          </div>
        </section>

        <section className="gr-side with" aria-label="With AC/DC">
          <header>
            <div>
              <span className="gr-eyebrow">WITH AC/DC</span>
              <h3>{mode === 'bench' ? 'B3 winner plan' : 'Local rescue plan'}</h3>
              <p>{withRationale ?? '—'}</p>
            </div>
            <span className={`gr-badge ${withStatus.tone}`}>{withStatus.label}</span>
          </header>
          {meta ? <GhostPanel meta={meta} frame={frame?.with ?? null} side="with" /> : <div className="gr-canvas-placeholder"><span className="loader" />Solving…</div>}
          <div className="gr-stats">
            <div><span>Max inlet</span><strong>{frame ? `${frame.with.maxInletC.toFixed(1)} °C` : '—'}</strong></div>
            <div><span>Max coolant</span><strong>{frame ? fmtTemp(frame.with.maxCoolantC) : '—'}</strong></div>
            <div><span>Over allowable</span><strong>{frame ? `${frame.with.overNow} now · ${frame.with.overTotal} ever` : '—'}</strong></div>
            <div><span>Tripped</span><strong>{frame ? `${frame.with.trippedNow} now · ${frame.with.trippedTotal} ever` : '—'}</strong></div>
            <div><span>GPU-min lost</span><strong>{frame ? frame.with.gpuMinutesLost.toFixed(1) : '—'}</strong></div>
          </div>
          {withActions.length > 0 && (
            <details className="gr-actions">
              <summary>{mode === 'bench' ? 'B3 plan from results JSON' : 'Local rescue plan'} · {withActions.length} actions</summary>
              <ol>{withActions.map((action, index) => <li key={index}>{formatAction(action)}</li>)}</ol>
            </details>
          )}
        </section>
      </div>

      {meta && frame
        ? <GhostTimeline frames={frames} shownIndex={safeIndex} meta={meta} metric={metric} onMetric={setMetric} />
        : <div className="gr-timeline-placeholder">Waiting for replay frames…</div>}

      <div className="gr-foot">
        <div className="gr-legend">
          <span>16 °C</span>
          <i />
          <span>24 °C</span>
          <span>32 °C</span>
          <span>45+ °C</span>
        </div>
        <small>
          {meta ? `Top-down slice at ${meta.sliceY.toFixed(2)} m · ${meta.cell} m voxels · ` : ''}
          {mode === 'bench' ? 'layout + plan from bench/scenarios/held-out.json and bench/results JSON · ' : 'same @acdc/sim solver as the live twin · '}
          screening-level fast-fluid-dynamics model, not CFD-certified.
        </small>
      </div>

      {mode === 'bench' && finalFrame && recordedB0 && recordedB3 && (
        <p className="gr-check">
          Replay vs JSON check — B0: {finalFrame.without.gpuMinutesLost.toFixed(1)} vs {recordedB0.gpuMinutesLost.toFixed(1)} GPU-min; B3: {finalFrame.with.gpuMinutesLost.toFixed(1)} vs {recordedB3.gpuMinutesLost.toFixed(1)} GPU-min.
          {Math.abs(finalFrame.without.gpuMinutesLost - recordedB0.gpuMinutesLost) < 0.5 && Math.abs(finalFrame.with.gpuMinutesLost - recordedB3.gpuMinutesLost) < 0.5 ? ' Replay matches the recorded benchmark outcomes.' : ' Replay differs from the recorded outcomes.'}
        </p>
      )}
    </div>
  );
}
