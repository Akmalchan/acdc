import { useEffect, useState } from 'react';
import type { Layout } from '@acdc/sim';
import { ARM_IDS, loadBenchmarkRuns } from '../lib/proofData';
import type { BenchmarkRun, ProofResult } from '../lib/proofData';
import { GhostReplay } from './GhostReplay';
import '../styles/proof.css';

interface ProofScreenProps {
  layout: Layout;
  onClose: () => void;
}

const ARM_NAMES: Record<string, string> = {
  B0: 'Do nothing',
  B1: 'Paper playbook',
  B2: 'One big model',
  B3: 'AC/DC · 16-plan race',
};

function BarPanel({ title, sub, rows, fmt, max }: { title: string; sub: string; rows: Array<{ arm: string; value: number; hint?: string }>; fmt: (v: number) => string; max?: number }) {
  const top = max ?? Math.max(1, ...rows.map((row) => row.value)) * 1.05;
  return (
    <div className="pv-panel">
      <div className="pv-head"><strong>{title}</strong><span>{sub}</span></div>
      {rows.map((row) => (
        <div className={`pv-row ${row.arm === 'B3' ? 'is-us' : ''}`} key={row.arm} title={row.hint}>
          <div className="pv-line"><span className="pv-name">{ARM_NAMES[row.arm] ?? row.arm}</span><span className="pv-v">{fmt(row.value)}</span></div>
          <div className="pv-track"><div className="pv-bar" style={{ width: `${Math.max(1, (row.value / top) * 100)}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

function BenchmarkView({ result, file }: { result: ProofResult; file: string }) {
  const m = result.metrics;
  const pct = (us: number, them: number) => (them > 0 ? Math.round((1 - us / them) * 100) : 0);
  const vsPlaybook = pct(m.B3.gpuMinutesLostMean, m.B1.gpuMinutesLostMean);
  const vsModel = pct(m.B3.gpuMinutesLostMean, m.B2.gpuMinutesLostMean);
  const firstSafeS = m.B3.timeToFirstSafe.meanMs !== null ? m.B3.timeToFirstSafe.meanMs / 1000 : null;
  const n = result.config.scenarioCount;
  const int = (v: number) => Math.round(v).toLocaleString('en-US');

  return (
    <div className="pv">
      <section className="pv-hero">
        <span className="pv-eyebrow">{n} held-out incidents · {result.config.horizonMinutes}-minute horizon · {result.mode} run</span>
        <h1>Fewer GPU-minutes lost, every time cooling fails.</h1>
        <div className="pv-stats">
          <div><strong>−{vsPlaybook}%</strong><span>GPU-minutes lost<br />vs the paper playbook</span></div>
          <div><strong>−{vsModel}%</strong><span>GPU-minutes lost<br />vs one big model</span></div>
          <div><strong>{firstSafeS !== null ? `${firstSafeS.toFixed(1)} s` : '—'}</strong><span>to the first<br />physics-safe plan</span></div>
        </div>
      </section>

      <div className="pv-grid">
        <BarPanel
          title="GPU-minutes lost"
          sub="Average per incident · lower is better"
          rows={ARM_IDS.map((arm) => ({ arm, value: m[arm].gpuMinutesLostMean, hint: `95% CI ${int(m[arm].gpuMinutesLostMeanCi95.low)}–${int(m[arm].gpuMinutesLostMeanCi95.high)}` }))}
          fmt={int}
        />
        <BarPanel
          title="Racks shut down"
          sub={`Total across ${n} incidents · lower is better`}
          rows={ARM_IDS.map((arm) => ({ arm, value: m[arm].racksTrippedTotal }))}
          fmt={int}
        />
        <BarPanel
          title="Fully safe incidents"
          sub="No rack over the allowable limit for 30 min · higher is better"
          rows={ARM_IDS.map((arm) => ({ arm, value: m[arm].safeRatePct }))}
          fmt={(v) => `${v.toFixed(1)}%`}
          max={100}
        />
        <div className="pv-panel pv-note">
          <div className="pv-head"><strong>How to read this</strong><span>Same {n} incidents for every approach</span></div>
          <ul>
            <li><b>Do nothing</b> lets the room ride out the failure.</li>
            <li><b>Paper playbook</b> follows a fixed runbook: start backup, max fans.</li>
            <li><b>One big model</b> asks a single LLM for one plan.</li>
            <li><b>AC/DC</b> races 16 plans and keeps the one the physics proves best.</li>
          </ul>
          <p>Some failures can't be made fully safe by anyone. The win is damage: fewer racks shut down and fewer GPU-minutes lost.</p>
        </div>
      </div>

      <p className="pv-source">Source <code>bench/results/{file}</code> · bootstrap {result.config.bootstrapIterations.toLocaleString('en-US')} iterations · screening-level solver, not CFD-certified.</p>
    </div>
  );
}

export function ProofScreen({ layout, onClose }: ProofScreenProps) {
  const [runs, setRuns] = useState<BenchmarkRun[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [runIndex, setRunIndex] = useState(0);
  const [tab, setTab] = useState<'benchmark' | 'ghost'>('benchmark');

  useEffect(() => {
    let alive = true;
    loadBenchmarkRuns()
      .then((loaded) => { if (alive) setRuns(loaded); })
      .catch((reason) => { if (alive) setLoadError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = runs && runs[runIndex] ? runs[runIndex] : null;
  const result = run?.data ?? null;

  return (
    <div className="pr-shell" role="dialog" aria-label="Proof screen">
      <header className="pr-header">
        <button className="btn btn-ghost pr-back" onClick={onClose} aria-label="Close proof">← Back to twin</button>
        <div className="pr-title"><h2>Proof</h2><span>Measured, not claimed.</span></div>
        <div className="segmented pr-tabs" role="tablist" aria-label="Proof views">
          <button role="tab" aria-selected={tab === 'benchmark'} className={tab === 'benchmark' ? 'active' : ''} onClick={() => setTab('benchmark')}>Benchmark</button>
          <button role="tab" aria-selected={tab === 'ghost'} className={tab === 'ghost' ? 'active' : ''} onClick={() => setTab('ghost')}>Ghost replay</button>
        </div>
        <div className="pr-header-right">
          {runs && runs.length > 1 && (
            <select value={runIndex} onChange={(event) => setRunIndex(Number(event.target.value))} aria-label="Benchmark run">
              {runs.map((item, index) => (
                <option key={item.file} value={index}>{item.data.mode} · {item.file.slice(0, 10)}</option>
              ))}
            </select>
          )}
        </div>
      </header>
      <div className="pr-scroll">
        {tab === 'benchmark' && (
          result
            ? <BenchmarkView result={result} file={run!.file} />
            : loadError
              ? <div className="pr-empty">Could not load bench/results: {loadError}</div>
              : <div className="pr-empty"><span className="loader" />Loading benchmark results…</div>
        )}
        {tab === 'ghost' && <div className="pv-ghost"><GhostReplay result={result} floorLayout={layout} /></div>}
      </div>
    </div>
  );
}
