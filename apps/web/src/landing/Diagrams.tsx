import type { ReactElement } from 'react';
import { tempColor, THERMAL_GRADIENT } from './thermal';

/* ------------------------------------------------------------------ */
/* Architecture                                                        */
/* ------------------------------------------------------------------ */

function Box({ x, y, w, h, title, sub, tone = 'plain', icon }: {
  x: number; y: number; w: number; h: number; title: string; sub?: string; tone?: 'plain' | 'accent' | 'warn' | 'data' | 'human'; icon?: string;
}) {
  return (
    <g transform={`translate(${x} ${y})`} className={`ax-box ax-box--${tone}`}>
      <rect width={w} height={h} rx="10" />
      {icon && <text x="14" y={h / 2 + (sub ? -6 : 5)} className="ax-icon">{icon}</text>}
      <text x={icon ? 38 : 14} y={sub ? h / 2 - 3 : h / 2 + 5} className="ax-title">{title}</text>
      {sub && <text x={icon ? 38 : 14} y={h / 2 + 15} className="ax-sub">{sub}</text>}
    </g>
  );
}

function Zone({ x, y, w, h, label }: { x: number; y: number; w: number; h: number; label: string }) {
  return (
    <g className="ax-zone">
      <rect x={x} y={y} width={w} height={h} rx="16" />
      <text x={x + 16} y={y + 24}>{label}</text>
    </g>
  );
}

const PATHS: { id: string; d: string; label?: string; lx?: number; ly?: number; anchor?: 'start' | 'middle' | 'end'; tone?: string; dur?: number }[] = [
  { id: 'p-snap', d: 'M262 118 H318', label: 'snapshot', lx: 290, ly: 106 },
  { id: 'p-prompt', d: 'M520 118 H580', label: '×16', lx: 550, ly: 106 },
  { id: 'p-plans', d: 'M760 268 V312', label: '16 plans', lx: 770, ly: 294, anchor: 'start' },
  { id: 'p-score', d: 'M940 372 H990', label: 'scores', lx: 965, ly: 360 },
  { id: 'p-repair', d: 'M1080 340 V222', label: 'none safe?', lx: 1090, ly: 286, anchor: 'start', tone: 'warn' },
  { id: 'p-back', d: 'M990 180 H942', label: 'top 4 + violations', lx: 1060, ly: 146, tone: 'warn' },
  { id: 'p-win', d: 'M1080 404 V470', label: 'best safe', lx: 1090, ly: 442, anchor: 'start' },
  { id: 'p-sse', d: 'M990 500 H520', label: 'SSE: lanes, scores, winner', lx: 755, ly: 490 },
  { id: 'p-show', d: 'M318 500 H262', label: '', lx: 0, ly: 0 },
  { id: 'p-approve', d: 'M58 462 V158', label: 'Approve', lx: 66, ly: 380, anchor: 'start', tone: 'human' },
  { id: 'p-weather', d: 'M318 236 H262', label: '', lx: 0, ly: 0, tone: 'data', dur: 2.6 },
  { id: 'p-scen', d: 'M171 206 V160', label: '', lx: 0, ly: 0, tone: 'data', dur: 2.6 },
];

const MODEL_ROWS = ['GLM Latest', 'Kimi K3.1 Pro UF', 'GLM Fast Latest', 'MiniMax M4'];
const PERSONA_KEYS = ['Safety', 'Migrate', 'Energy', 'Throttle'];

export function ArchitectureDiagram() {
  return (
    <svg className="arch" viewBox="0 0 1200 600" role="img" aria-label="AC/DC system architecture">
      <defs>
        <marker id="ax-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0 10 5 0 10z" fill="currentColor" />
        </marker>
        <filter id="ax-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>

      <Zone x={20} y={40} w={262} h={530} label="BROWSER" />
      <Zone x={300} y={40} w={240} h={530} label="API SERVER · Node" />
      <Zone x={560} y={40} w={400} h={250} label="FIREWORKS · via Nexus" />
      <Zone x={560} y={300} w={400} h={150} label="PHYSICS · @acdc/sim" />
      <Zone x={970} y={40} w={210} h={530} label="DECISION" />

      <Box x={40} y={80} w={222} h={76} title="Live 3D twin" sub="solver in a Web Worker" icon="◧" />
      <Box x={80} y={206} w={182} h={62} title="Real incidents" sub="scenarios/real" tone="data" icon="⌁" />
      <Box x={40} y={462} w={222} h={76} title="Operator" sub="reads plans · clicks Approve" tone="human" icon="◉" />

      <Box x={318} y={80} w={202} h={76} title="POST /api/race" sub="holds the API key" tone="accent" icon="⇄" />
      <Box x={318} y={206} w={202} h={62} title="/api/weather" sub="Open-Meteo archive" tone="data" icon="☁" />
      <Box x={318} y={462} w={202} h={76} title="SSE stream" sub="lanes arrive live" tone="accent" icon="≋" />

      {/* 4 models x 4 personas = 16 lanes */}
      <g className="ax-lanes">
        {MODEL_ROWS.map((m, r) => (
          <g key={m} transform={`translate(592 ${84 + r * 44})`}>
            <text x="0" y="22" className="ax-model">{m}</text>
            {PERSONA_KEYS.map((p, c) => (
              <g key={p} transform={`translate(${122 + c * 56} 4)`}>
                <rect width="52" height="28" rx="7" className="ax-lane" style={{ animationDelay: `${(r * 4 + c) * 110}ms` }} />
                <text x="26" y="18" textAnchor="middle" className="ax-lane__t">{p}</text>
              </g>
            ))}
          </g>
        ))}
      </g>

      {/* 16 solver workers */}
      <g className="ax-workers">
        {Array.from({ length: 16 }, (_, i) => (
          <g key={i} transform={`translate(${580 + (i % 8) * 46} ${340 + Math.floor(i / 8) * 34})`}>
            <rect width="40" height="22" rx="5" className="ax-worker" />
            <rect width="40" height="22" rx="5" className={`ax-worker__fill ${i === 5 ? 'win' : ''} ${i === 2 || i === 13 ? 'bad' : ''}`} style={{ animationDelay: `${(i * 173) % 1400}ms` }} />
          </g>
        ))}
        <text x="580" y="436" className="ax-sub">fastForward(plan, 30 min) × 16, in parallel</text>
      </g>

      <Box x={990} y={340} w={170} h={64} title="Score + rank" sub="safety first" tone="accent" icon="Σ" />
      <Box x={990} y={150} w={170} h={72} title="Repair round" sub="8 new plans, once" tone="warn" icon="↻" />
      <Box x={990} y={470} w={170} h={64} title="Winner" sub="plain-word plan" tone="accent" icon="★" />

      {PATHS.map((p) => (
        <g key={p.id} className={`ax-path ${p.tone ? `ax-path--${p.tone}` : ''}`}>
          <path id={p.id} d={p.d} markerEnd="url(#ax-arrow)" />
          {p.label && <text x={p.lx} y={p.ly} textAnchor={p.anchor ?? 'middle'} className="ax-label">{p.label}</text>}
          {[0, 1].map((k) => (
            <circle key={k} r="3.2" className="ax-packet" filter="url(#ax-glow)">
              <animateMotion dur={`${p.dur ?? 1.6}s`} begin={`${k * ((p.dur ?? 1.6) / 2)}s`} repeatCount="indefinite">
                <mpath href={`#${p.id}`} />
              </animateMotion>
            </circle>
          ))}
        </g>
      ))}
      <text x="150" y="590" textAnchor="middle" className="ax-sub">plan applies to the twin only after Approve</text>
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Rack power density: stacked air vs liquid, from HARDWARE_PRESETS     */
/* ------------------------------------------------------------------ */

const RACKS = [
  { name: 'H100 · air', kw: 40, liquid: 0 },
  { name: 'B200 · air', kw: 60, liquid: 0 },
  { name: 'GB200-class · liquid', kw: 120, liquid: 0.85 },
  { name: 'GB300 NVL72-class', kw: 140, liquid: 0.95 },
];

export function PowerDensity() {
  const max = 150;
  return (
    <div className="pd">
      <div className="pd__legend">
        <span><i className="pd-air" />Heat into room air</span>
        <span><i className="pd-liq" />Heat into liquid loop</span>
      </div>
      {RACKS.map((r) => {
        const air = r.kw * (1 - r.liquid);
        const liq = r.kw * r.liquid;
        return (
          <div className="pd__row" key={r.name}>
            <div className="pd__name">{r.name}</div>
            <div className="pd__track">
              {[50, 100, 150].map((g) => <i key={g} className="pd__grid" style={{ left: `${(g / max) * 100}%` }} />)}
              <div className="pd__bar">
                <span className="pd-air" style={{ width: `${(air / max) * 100}%` }} />
                <span className="pd-liq" style={{ width: `${(liq / max) * 100}%` }} />
                <b>{r.kw} kW</b>
              </div>
            </div>
          </div>
        );
      })}
      <div className="pd__axis">
        <div />
        <div className="pd__ticks">{[0, 50, 100, 150].map((v) => <span key={v} style={{ left: `${(v / max) * 100}%` }}>{v} kW</span>)}</div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Thresholds: rack inlet air + coolant, from packages/sim constants    */
/* ------------------------------------------------------------------ */

export function ThermalRuler() {
  const lo = 15;
  const hi = 55;
  const x = (t: number) => `${((t - lo) / (hi - lo)) * 100}%`;
  const w = (a: number, b: number) => `${((b - a) / (hi - lo)) * 100}%`;
  return (
    <div className="tr">
      <div className="tr__row">
        <div className="tr__name">Rack inlet air</div>
        <div className="tr__track">
          <span className="tr__z z-warn" style={{ left: x(lo), width: w(lo, 18) }} />
          <span className="tr__z z-ok" style={{ left: x(18), width: w(18, 27) }}>OK</span>
          <span className="tr__z z-warn" style={{ left: x(27), width: w(27, 32) }}>Allowed</span>
          <span className="tr__z z-hot" style={{ left: x(32), width: w(32, 42) }}>Throttle</span>
          <span className="tr__z z-trip" style={{ left: x(42), width: w(42, hi) }}>Trip</span>
        </div>
      </div>
      <div className="tr__row">
        <div className="tr__name">Coolant loop</div>
        <div className="tr__track">
          <span className="tr__z z-ok" style={{ left: x(lo), width: w(lo, 45) }}>OK</span>
          <span className="tr__z z-hot" style={{ left: x(45), width: w(45, 50) }}>Throttle</span>
          <span className="tr__z z-trip" style={{ left: x(50), width: w(50, hi) }}>Trip</span>
        </div>
      </div>
      <div className="tr__row tr__row--axis">
        <div />
        <div className="tr__ticks">
          {[18, 27, 32, 42, 45, 50].map((v) => <span key={v} style={{ left: x(v) }}>{v}°</span>)}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Benchmark: live run, 150 held-out scenarios (bench/REPORT.md)       */
/* ------------------------------------------------------------------ */

const ARMS = [
  { k: 'B0', name: 'Do nothing', gpu: 10041.9, lo: 9017.84, hi: 11099.47, tripped: 815, safe: 18.7 },
  { k: 'B1', name: 'Paper playbook', gpu: 7373.11, lo: 6609.5, hi: 8178.19, tripped: 600, safe: 29.3 },
  { k: 'B2', name: 'One big model (Kimi K3.1 Pro)', gpu: 7890.45, lo: 7100.73, hi: 8720.58, tripped: 587, safe: 28.7 },
  { k: 'B3', name: 'AC/DC · 16-plan race', gpu: 4030.76, lo: 3102.23, hi: 5008.97, tripped: 497, safe: 29.3 },
];

function BenchPanel({ title, sub, value, max, fmt }: { title: string; sub: string; value: (a: (typeof ARMS)[number]) => number; max: number; fmt: (v: number, a: (typeof ARMS)[number]) => string }) {
  return (
    <div className="bc__panel">
      <div className="bc__head"><strong>{title}</strong><span>{sub}</span></div>
      {ARMS.map((a) => (
        <div className={`bc__row ${a.k === 'B3' ? 'is-us' : ''}`} key={a.k} title={a.k === 'B3' || title.startsWith('GPU') ? `95% CI ${Math.round(a.lo).toLocaleString('en-US')}–${Math.round(a.hi).toLocaleString('en-US')}` : undefined}>
          <div className="bc__line">
            <span className="bc__name">{a.name}</span>
            <span className="bc__v">{fmt(value(a), a)}</span>
          </div>
          <div className="bc__track"><div className="bc__bar" style={{ width: `${(value(a) / max) * 100}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

export function BenchChart() {
  return (
    <div className="bc">
      <BenchPanel title="GPU-minutes lost" sub="Average per incident · lower is better" value={(a) => a.gpu} max={10500} fmt={(v) => Math.round(v).toLocaleString('en-US')} />
      <BenchPanel title="Racks shut down" sub="Total across 150 incidents · lower is better" value={(a) => a.tripped} max={850} fmt={(v) => String(v)} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Voxel grid illustration                                             */
/* ------------------------------------------------------------------ */

export function VoxelGrid() {
  // exploded view: three horizontal slices of 0.5 m cells, coloured by a smooth
  // made-up field that is hotter downstream of a rack row (illustration only)
  const cells: ReactElement[] = [];
  const S = 21;
  const NXv = 9;
  const NYv = 6;
  const iso = (x: number, y: number, z: number) => [176 + (x - y) * S * 0.866, 160 + (x + y) * S * 0.5 - z * 58];
  for (let z = 0; z < 3; z++) {
    const [lx, ly] = iso(NXv, 0, z);
    cells.push(<text key={`l${z}`} x={lx + 10} y={ly + 4} className="voxel__cap">{`z = ${(0.25 + z * 0.75).toFixed(2)} m`}</text>);
    for (let y = NYv - 1; y >= 0; y--) {
      for (let x = 0; x < NXv; x++) {
        const rack = y === 2 || y === 3;
        const t = rack ? 0 : 18 + Math.max(0, x - 1) * 1.6 + z * 2.4 + (y < 2 ? 5 : 0) - Math.abs(y - 2.5) * 0.4;
        const pts = [iso(x, y, z), iso(x + 1, y, z), iso(x + 1, y + 1, z), iso(x, y + 1, z)].map((p) => p.join(',')).join(' ');
        cells.push(
          <polygon
            key={`${x}-${y}-${z}`}
            points={pts}
            fill={rack ? 'rgba(10,12,15,0.9)' : tempColor(t, 0.22 + z * 0.08)}
            stroke={rack ? 'rgba(255,255,255,0.18)' : tempColor(t, 0.6)}
            strokeWidth="0.75"
          />,
        );
      }
    }
  }
  return (
    <svg className="voxel" viewBox="0 0 440 345" aria-hidden="true">
      {cells}
      <text x="14" y="338" className="voxel__cap">Δx = 0.5 m · T, u, φ stored per cell · dark cells = rack row</text>
    </svg>
  );
}
