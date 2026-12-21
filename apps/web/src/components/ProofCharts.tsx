import { useState } from 'react';

/**
 * Small SVG chart set for the Proof screen. Colours follow the validated
 * dark-surface palette (categorical slots 1–4 for arms in grouped charts;
 * one accent highlight on a neutral series for single-measure emphasis charts;
 * blue↔red diverging pair for signed differences). Every chart carries a hover
 * tooltip and a data table so identity never depends on colour alone.
 */

const HIGHLIGHT = '#7c7cff';
const NEUTRAL = '#3a3c46';
const TEXT = '#ededf0';
const MUTED = '#8b8c95';
const GRID = '#1b1c22';
const SURFACE = '#0c0d10';
const DIVERGE_POS = '#338ced';
const DIVERGE_NEG = '#eb6263';
const THRESHOLD = '#8ea2a8';

/** Validated categorical slots 1–4 on the dark chart surface #0b1319. */
export const ARM_SERIES_COLORS: Record<string, string> = {
  B0: '#338ced',
  B1: '#e76624',
  B2: '#00a888',
  B3: '#d28e05',
};

export interface ChartTable {
  columns: string[];
  rows: string[][];
}

interface BaseProps {
  title: string;
  subtitle?: string;
  note?: string;
  table: ChartTable;
  ariaLabel: string;
}

function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return step * mag;
}

function roundedTopPath(x: number, y: number, w: number, h: number, radius = 4): string {
  if (h <= 0.01 || w <= 0) return '';
  const r = Math.min(radius, w / 2, h);
  return `M${x},${y + h} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + h} Z`;
}

function roundedEndPath(x0: number, x1: number, y: number, h: number, radius = 4): string {
  const dir = x1 >= x0 ? 1 : -1;
  const w = Math.abs(x1 - x0);
  if (w <= 0.01) return '';
  const r = Math.min(radius, h / 2, w);
  const start = Math.min(x0, x1);
  if (dir > 0) {
    return `M${start},${y} L${start + w - r},${y} Q${start + w},${y} ${start + w},${y + r} L${start + w},${y + h - r} Q${start + w},${y + h} ${start + w - r},${y + h} L${start},${y + h} Z`;
  }
  return `M${start + w},${y} L${start + r},${y} Q${start},${y} ${start},${y + r} L${start},${y + h - r} Q${start},${y + h} ${start + r},${y + h} L${start + w},${y + h} Z`;
}

function DataTable({ table }: { table: ChartTable }) {
  return (
    <details className="pr-data">
      <summary>Data table</summary>
      <div className="pr-data-scroll">
        <table>
          <thead>
            <tr>{table.columns.map((column) => <th key={column}>{column}</th>)}</tr>
          </thead>
          <tbody>
            {table.rows.map((row, index) => (
              <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function CardHeader({ title, subtitle, hoverText, note }: { title: string; subtitle?: string; hoverText?: string | null; note?: string }) {
  return (
    <div className="pr-card-head">
      <div>
        <h3>{title}</h3>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {hoverText && <div className="pr-hover-readout" role="status">{hoverText}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Vertical columns: one measure across arms, B3 highlighted, optional CI bars
// ---------------------------------------------------------------------------

export interface ColumnDatum {
  key: string;
  label: string;
  value: number | null;
  display: string;
  detail?: string;
  highlight?: boolean;
  low?: number;
  high?: number;
}

export function ColumnChart({
  title,
  subtitle,
  data,
  axisFormat,
  threshold,
  yMax: fixedYMax,
  note,
  table,
  ariaLabel,
}: BaseProps & {
  data: ColumnDatum[];
  axisFormat: (value: number) => string;
  threshold?: { value: number; label: string };
  yMax?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 540;
  const H = 238;
  const left = 52;
  const right = 16;
  const top = 28;
  const bottom = 34;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const maxCandidate = Math.max(
    1e-9,
    ...data.map((datum) => datum.value ?? 0),
    ...data.map((datum) => datum.high ?? 0),
    threshold?.value ?? 0,
  );
  const autoStep = niceStep(maxCandidate / 4);
  const yMax = fixedYMax ?? Math.ceil(maxCandidate / autoStep) * autoStep;
  const y = (value: number) => top + plotH - (value / yMax) * plotH;
  const band = plotW / Math.max(1, data.length);
  const barW = Math.min(24, band * 0.46);
  const tickStep = niceStep(yMax / 4);
  const ticks: number[] = [];
  for (let tick = 0; tick <= yMax + tickStep * 0.001; tick += tickStep) ticks.push(Number(tick.toPrecision(12)));
  const hovered = hover !== null ? data[hover] : null;
  const hoverText = hovered ? `${hovered.label} · ${hovered.display}${hovered.detail ? ` · ${hovered.detail}` : ''}` : null;

  return (
    <section className="pr-card" aria-label={ariaLabel}>
      <CardHeader title={title} subtitle={subtitle} hoverText={hoverText} note={note} />
      <div className="pr-chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={left} x2={W - right} y1={y(tick)} y2={y(tick)} stroke={GRID} strokeWidth={1} />
              <text x={left - 8} y={y(tick) + 3} textAnchor="end" fontSize={9} fill={MUTED} fontFamily="DM Mono, monospace">{axisFormat(tick)}</text>
            </g>
          ))}
          <line x1={left} x2={W - right} y1={top + plotH} y2={top + plotH} stroke="#2a2b33" strokeWidth={1} />
          {threshold && (
            <g>
              <line x1={left} x2={W - right} y1={y(threshold.value)} y2={y(threshold.value)} stroke={THRESHOLD} strokeWidth={1.5} strokeDasharray="6 4" />
              <text x={W - right} y={y(threshold.value) - 5} textAnchor="end" fontSize={9} fill={MUTED}>{threshold.label}</text>
            </g>
          )}
          {data.map((datum, index) => {
            const cx = left + band * (index + 0.5);
            const value = datum.value ?? 0;
            const barTop = y(value);
            const height = top + plotH - barTop;
            const color = datum.highlight ? HIGHLIGHT : NEUTRAL;
            return (
              <g key={datum.key} onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)}>
                <rect x={cx - band / 2} y={top} width={band} height={plotH} fill="transparent" />
                {datum.value !== null && datum.value > 0 && (
                  <path d={roundedTopPath(cx - barW / 2, barTop, barW, height)} fill={color} opacity={hover === null || hover === index ? 1 : 0.72} />
                )}
                {datum.value !== null && datum.value <= 0 && (
                  <rect x={cx - barW / 2} y={top + plotH - 1.5} width={barW} height={1.5} fill={color} />
                )}
                {datum.low !== undefined && datum.high !== undefined && datum.value !== null && (
                  <g stroke="#b7c9cd" strokeWidth={1.5}>
                    <line x1={cx} x2={cx} y1={y(datum.low)} y2={y(datum.high)} />
                    <line x1={cx - 5} x2={cx + 5} y1={y(datum.low)} y2={y(datum.low)} />
                    <line x1={cx - 5} x2={cx + 5} y1={y(datum.high)} y2={y(datum.high)} />
                  </g>
                )}
                <text x={cx} y={Math.min(y(datum.high ?? value) - 7, top + 8)} textAnchor="middle" fontSize={10} fill={TEXT} fontFamily="DM Mono, monospace">{datum.display}</text>
                <text x={cx} y={H - 12} textAnchor="middle" fontSize={10} fill={datum.highlight ? TEXT : MUTED} fontWeight={datum.highlight ? 600 : 400}>{datum.label}</text>
              </g>
            );
          })}
        </svg>
      </div>
      {note && <p className="pr-card-note">{note}</p>}
      <DataTable table={table} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Horizontal diverging bars: signed differences vs zero, optional CI whisker
// ---------------------------------------------------------------------------

export interface DiffDatum {
  key: string;
  label: string;
  value: number;
  low?: number;
  high?: number;
  display: string;
  detail?: string;
}

export function DifferenceChart({
  title,
  subtitle,
  data,
  axisFormat,
  note,
  table,
  ariaLabel,
}: BaseProps & {
  data: DiffDatum[];
  axisFormat: (value: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 540;
  const rowH = 46;
  const left = 52;
  const right = 78;
  const top = 20;
  const bottom = 26;
  const H = top + bottom + data.length * rowH;
  const plotW = W - left - right;
  const rawLo = Math.min(0, ...data.map((datum) => datum.low ?? Math.min(0, datum.value)));
  const rawHi = Math.max(0, ...data.map((datum) => datum.high ?? Math.max(0, datum.value)));
  const step = niceStep((rawHi - rawLo) / 4 || 1);
  const lo = Math.floor(rawLo / step) * step;
  const hi = Math.ceil(rawHi / step) * step || step;
  const span = hi - lo || 1;
  const x = (value: number) => left + ((value - lo) / span) * plotW;
  const zeroX = x(0);
  const ticks: number[] = [];
  for (let tick = lo; tick <= hi + step * 0.001; tick += step) ticks.push(Number(tick.toPrecision(12)));
  const hovered = hover !== null ? data[hover] : null;
  const hoverText = hovered ? `${hovered.label} · ${hovered.display}${hovered.detail ? ` · ${hovered.detail}` : ''}` : null;

  return (
    <section className="pr-card" aria-label={ariaLabel}>
      <CardHeader title={title} subtitle={subtitle} hoverText={hoverText} />
      <div className="pr-chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={x(tick)} x2={x(tick)} y1={top - 4} y2={top + rowH * data.length} stroke={tick === 0 ? '#2b4048' : GRID} strokeWidth={1} />
              <text x={x(tick)} y={H - 10} textAnchor="middle" fontSize={9} fill={MUTED} fontFamily="DM Mono, monospace">{axisFormat(tick)}</text>
            </g>
          ))}
          {data.map((datum, index) => {
            const cy = top + rowH * index + rowH / 2;
            const barH = 18;
            const color = datum.value >= 0 ? DIVERGE_POS : DIVERGE_NEG;
            const endX = x(datum.value);
            const outerX = datum.value >= 0
              ? Math.max(endX, zeroX, datum.high !== undefined ? x(datum.high) : endX)
              : Math.min(endX, zeroX, datum.low !== undefined ? x(datum.low) : endX);
            const labelX = datum.value >= 0 ? outerX + 8 : outerX - 8;
            return (
              <g key={datum.key} onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)}>
                <rect x={left} y={cy - rowH / 2} width={plotW} height={rowH} fill="transparent" />
                <text x={left - 10} y={cy + 3} textAnchor="end" fontSize={10} fill={TEXT}>{datum.label}</text>
                <path d={roundedEndPath(zeroX, endX, cy - barH / 2, barH)} fill={color} opacity={hover === null || hover === index ? 1 : 0.72} />
                {datum.low !== undefined && datum.high !== undefined && (
                  <g stroke="#b7c9cd" strokeWidth={1.5}>
                    <line x1={x(datum.low)} x2={x(datum.high)} y1={cy} y2={cy} />
                    <line x1={x(datum.low)} x2={x(datum.low)} y1={cy - 5} y2={cy + 5} />
                    <line x1={x(datum.high)} x2={x(datum.high)} y1={cy - 5} y2={cy + 5} />
                  </g>
                )}
                <text x={labelX} y={cy + 3.5} textAnchor={datum.value >= 0 ? 'start' : 'end'} fontSize={10} fill={TEXT} fontFamily="DM Mono, monospace">{datum.display}</text>
              </g>
            );
          })}
        </svg>
      </div>
      {note && <p className="pr-card-note">{note}</p>}
      <DataTable table={table} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Grouped columns: safe rate by failure type for the four arms
// ---------------------------------------------------------------------------

export interface GroupDatum {
  key: string;
  label: string;
  n: number;
  values: Record<string, number>;
  details?: Record<string, string>;
}

export function GroupedColumns({
  title,
  subtitle,
  series,
  data,
  note,
  table,
  ariaLabel,
}: BaseProps & {
  series: Array<{ key: string; label: string; color: string }>;
  data: GroupDatum[];
}) {
  const [hover, setHover] = useState<{ group: number; series: string } | null>(null);
  const W = 540;
  const H = 252;
  const left = 42;
  const right = 14;
  const top = 20;
  const bottom = 44;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const yMax = 100;
  const y = (value: number) => top + plotH - (value / yMax) * plotH;
  const band = plotW / Math.max(1, data.length);
  const gap = 2;
  const barW = Math.max(4, Math.min(14, (band * 0.8 - gap * (series.length - 1)) / series.length));
  const groupW = barW * series.length + gap * (series.length - 1);
  const ticks = [0, 25, 50, 75, 100];
  const hoveredGroup = hover ? data[hover.group] : null;
  const hoveredSeries = hover ? series.find((item) => item.key === hover.series) : null;
  const hoverText = hoveredGroup && hoveredSeries && hover
    ? `${hoveredGroup.label} · ${hoveredSeries.label} · ${hoveredGroup.values[hover.series].toFixed(1)}%${hoveredGroup.details?.[hover.series] ? ` (${hoveredGroup.details[hover.series]})` : ''}`
    : null;

  return (
    <section className="pr-card pr-card-wide" aria-label={ariaLabel}>
      <CardHeader title={title} subtitle={subtitle} hoverText={hoverText} />
      <div className="pr-legend-row">
        {series.map((item) => (
          <span key={item.key}><i style={{ background: item.color }} />{item.label}</span>
        ))}
      </div>
      <div className="pr-chart-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={left} x2={W - right} y1={y(tick)} y2={y(tick)} stroke={GRID} strokeWidth={1} />
              <text x={left - 8} y={y(tick) + 3} textAnchor="end" fontSize={9} fill={MUTED} fontFamily="DM Mono, monospace">{tick}%</text>
            </g>
          ))}
          {data.map((group, groupIndex) => {
            const cx = left + band * (groupIndex + 0.5);
            const startX = cx - groupW / 2;
            return (
              <g key={group.key}>
                {series.map((item, seriesIndex) => {
                  const value = group.values[item.key] ?? 0;
                  const bx = startX + seriesIndex * (barW + gap);
                  const barTop = y(value);
                  const height = top + plotH - barTop;
                  const active = hover && hover.group === groupIndex && hover.series === item.key;
                  return (
                    <g key={item.key} onMouseEnter={() => setHover({ group: groupIndex, series: item.key })} onMouseLeave={() => setHover(null)}>
                      <rect x={bx - gap / 2} y={top} width={barW + gap} height={plotH} fill="transparent" />
                      <path d={roundedTopPath(bx, barTop, barW, height, 3)} fill={item.color} opacity={hover === null || active ? 1 : 0.68} />
                    </g>
                  );
                })}
                <text x={cx} y={H - 26} textAnchor="middle" fontSize={8.5} fill={MUTED}>{group.label.split(' ').slice(0, 2).join(' ')}</text>
                <text x={cx} y={H - 15} textAnchor="middle" fontSize={8} fill="#4f646b">n={group.n}</text>
              </g>
            );
          })}
        </svg>
      </div>
      {note && <p className="pr-card-note">{note}</p>}
      <DataTable table={table} />
    </section>
  );
}

export const CHART_SURFACE = SURFACE;
