/**
 * AC/DC stress suite. Offline only: uses @acdc/sim directly and the mock
 * planner; never calls Fireworks or any LLM API.
 *
 *   npm run stress            (root)  or  npm run stress -w @acdc/bench
 *   npm run stress -- --quick         fewer repetitions
 *   npm run stress -- --no-race       skip the mock SSE race section
 *
 * Writes bench/results/stress-<timestamp>.json and bench/STRESS.md.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import {
  AIR_HEAT_CAPACITY_PER_M3,
  COOLANT_CP,
  createRoom,
  fastForward,
  snapshot,
  step,
  type Action,
  type Layout,
  type Plan,
  type Room,
} from '@acdc/sim';
import { createMockClient, parsePlan, validatePlanForState, PlanValidationError } from '@acdc/agent';
import { LayoutSchema } from '../../apps/server/src/validation';
import { seededRandom } from './random';

const HERE = dirname(fileURLToPath(import.meta.url));
const BENCH = resolve(HERE, '..');
const RACE_PORT = 8799;

// The UI's own hall builder (apps/web/src/lib/layout.ts). Loaded by a non-literal
// path so `tsc` for the node workspaces does not type-check DOM-only web files.
interface WebBuilderState { name: string; rows: number; racksPerRow: number; width: number; depth: number; units: unknown[] }
const WEB_LAYOUT_MODULE: string = '../../apps/web/src/lib/layout.ts';
const { buildLayout, freshBuilderState, perimeterUnitsFor } = (await import(WEB_LAYOUT_MODULE)) as {
  buildLayout(state: WebBuilderState): Layout;
  freshBuilderState(): WebBuilderState;
  perimeterUnitsFor(width: number, depth: number): unknown[];
};

// ---------------------------------------------------------------------------
// Layouts
// ---------------------------------------------------------------------------

/** The browser's default hall (apps/web/src/lib/layout.ts DEFAULT_BUILDER): 6 rows × 12 racks. */
function defaultHall(): Layout {
  return buildLayout(freshBuilderState());
}

/** Same builder, more rows/racks, room grown to fit. CRAH count stays at the builder's 8 perimeter units. */
function scaledHall(rows: number, racksPerRow: number, width: number, depth: number): Layout {
  const s = freshBuilderState();
  s.rows = rows;
  s.racksPerRow = racksPerRow;
  s.width = width;
  s.depth = depth;
  s.units = perimeterUnitsFor(width, depth);
  s.name = `scaled ${rows}x${racksPerRow}`;
  return buildLayout(s);
}

function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function round(x: number, d = 3): number {
  const f = 10 ** d;
  return Math.round(x * f) / f;
}

function percentile(values: number[], p: number): number {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function allFinite(room: Room): boolean {
  for (let i = 0; i < room.nCells; i++) {
    if (room.air[i] && !Number.isFinite(room.T[i])) return false;
  }
  for (const l of room.loops) if (!Number.isFinite(l.coolantTempC)) return false;
  for (const r of room.racks) if (!Number.isFinite(r.inletTempC) || !Number.isFinite(r.powerKw)) return false;
  return Number.isFinite(room.heatAddedJ) && Number.isFinite(room.heatRemovedJ) && Number.isFinite(room.energyKwh);
}

/** Stored heat relative to 0 °C: air cells + coolant loops, J. */
function storedHeatJ(room: Room): number {
  const vol = room.cell ** 3;
  let sum = 0;
  for (let i = 0; i < room.nCells; i++) if (room.air[i]) sum += room.T[i];
  let j = sum * vol * AIR_HEAT_CAPACITY_PER_M3;
  for (const l of room.loops) j += l.coolantTempC * l.coolantMassKg * COOLANT_CP;
  return j;
}

function maxAirT(room: Room): number {
  let m = -Infinity;
  for (let i = 0; i < room.nCells; i++) if (room.air[i] && room.T[i] > m) m = room.T[i];
  return m;
}

function log(msg: string): void {
  process.stderr.write(`[stress] ${msg}\n`);
}

// ---------------------------------------------------------------------------
// 1. Solver throughput
// ---------------------------------------------------------------------------

interface ThroughputRow {
  name: string;
  racks: number;
  roomM: string;
  cellM: number;
  voxels: number;
  airVoxels: number;
  createRoomMs: number;
  stepsTimed: number;
  stepsPerSec: number;
  msPerSimMinute: number;
  realtimeFactor: number;
}

function solverThroughput(quick: boolean): ThroughputRow[] {
  const cases: Array<{ name: string; layout: Layout; steps: number }> = [];
  const d = defaultHall();
  cases.push({ name: 'default hall (UI)', layout: d, steps: quick ? 120 : 600 });
  cases.push({ name: 'default hall @0.25 m cells', layout: { ...clone(d), cellSize: 0.25 }, steps: quick ? 30 : 120 });
  cases.push({ name: '288-rack hall', layout: scaledHall(12, 24, 22, 30), steps: quick ? 60 : 240 });
  cases.push({ name: '576-rack hall', layout: scaledHall(24, 24, 22, 56), steps: quick ? 30 : 120 });
  const rows: ThroughputRow[] = [];
  for (const c of cases) {
    const t0 = performance.now();
    const room = createRoom(c.layout);
    const createMs = performance.now() - t0;
    for (let i = 0; i < 10; i++) step(room, 1); // warm-up (JIT + first flow solve)
    const t1 = performance.now();
    for (let i = 0; i < c.steps; i++) step(room, 1);
    const elapsedMs = performance.now() - t1;
    const msPerStep = elapsedMs / c.steps;
    rows.push({
      name: c.name,
      racks: room.racks.length,
      roomM: `${c.layout.room.width}×${c.layout.room.height}×${c.layout.room.depth}`,
      cellM: room.cell,
      voxels: room.nCells,
      airVoxels: room.airCellCount,
      createRoomMs: round(createMs, 1),
      stepsTimed: c.steps,
      stepsPerSec: round(1000 / msPerStep, 1),
      msPerSimMinute: round(msPerStep * 60, 1),
      realtimeFactor: round(1000 / msPerStep, 0),
    });
    log(`throughput ${c.name}: ${rows.at(-1)!.stepsPerSec} steps/s, ${rows.at(-1)!.msPerSimMinute} ms/sim-min, ${room.nCells} voxels`);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// 2. Worst cases
// ---------------------------------------------------------------------------

interface WorstCaseRow {
  name: string;
  minutes: number;
  firstTripMin: number | null;
  firstOverAllowableMin: number | null;
  racksTripped: number;
  racksTotal: number;
  peakInletC: number;
  peakAirC: number;
  finite: boolean;
  energyResidualPct: number;
  wallMs: number;
  error?: string;
}

function worstCases(): WorstCaseRow[] {
  const base = defaultHall();
  const minutes = 30;
  const cases: Array<{ name: string; layout: Layout }> = [];
  cases.push({ name: 'baseline (no failure)', layout: clone(base) });
  {
    const l = clone(base);
    for (const c of l.chillers ?? []) c.status = 'failed';
    cases.push({ name: 'all chillers failed', layout: l });
  }
  {
    const l = clone(base);
    l.outdoorTempC = 40;
    const ch = l.chillers ?? [];
    if (ch[0]) ch[0].status = 'failed';
    cases.push({ name: 'chiller fail + 40 °C heatwave', layout: l });
  }
  {
    const l = clone(base);
    for (const u of l.airUnits) u.fanPercent = 0;
    cases.push({ name: 'every CRAH dead (fans 0 %)', layout: l });
  }
  {
    const l = clone(base);
    for (const u of l.airUnits) u.fanPercent = 0;
    for (const v of l.vents ?? []) v.airflow = 0;
    cases.push({ name: 'every CRAH dead + floor tiles 0 flow', layout: l });
  }
  {
    const l = clone(base);
    for (const r of l.racks) r.kw *= 2;
    cases.push({ name: '2× rack power', layout: l });
  }
  {
    const l = clone(base);
    for (const c of l.chillers ?? []) c.status = 'failed';
    for (const u of l.airUnits) u.fanPercent = 0;
    for (const v of l.vents ?? []) v.airflow = 0;
    l.outdoorTempC = 40;
    for (const r of l.racks) r.kw *= 2;
    cases.push({ name: 'everything at once (no chillers, no CRAH, 40 °C, 2× power)', layout: l });
  }
  const rows: WorstCaseRow[] = [];
  for (const c of cases) {
    try {
      rows.push(runWorst(c.name, c.layout, minutes));
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      rows.push({ name: c.name, minutes, firstTripMin: null, firstOverAllowableMin: null, racksTripped: 0, racksTotal: c.layout.racks.length,
        peakInletC: NaN, peakAirC: NaN, finite: false, energyResidualPct: NaN, wallMs: 0, error: msg });
      log(`worst ${c.name}: THREW ${msg}`);
    }
  }
  return rows;
}

function runWorst(name: string, layout: Layout, minutes: number): WorstCaseRow {
  const c = { name, layout };
  {
    const t0 = performance.now();
    const room = createRoom(c.layout);
    const stored0 = storedHeatJ(room);
    const added0 = room.heatAddedJ;
    const removed0 = room.heatRemovedJ;
    let firstTrip: number | null = null;
    let firstOver: number | null = null;
    let peakInlet = -Infinity;
    let peakAir = -Infinity;
    let finite = true;
    const tripped = new Set<string>();
    for (let s = 1; s <= minutes * 60; s++) {
      step(room, 1);
      for (const r of room.racks) {
        if (r.inletTempC > peakInlet) peakInlet = r.inletTempC;
        if (r.tripped) {
          tripped.add(r.id);
          if (firstTrip === null) firstTrip = s / 60;
        }
        if (r.overAllowable && firstOver === null) firstOver = s / 60;
      }
      if (s % 60 === 0) {
        if (!allFinite(room)) { finite = false; break; }
        peakAir = Math.max(peakAir, maxAirT(room));
      }
    }
    const netIn = (room.heatAddedJ - added0) - (room.heatRemovedJ - removed0);
    const dStored = storedHeatJ(room) - stored0;
    const scale = Math.max(1, room.heatAddedJ - added0);
    const row: WorstCaseRow = {
      name: c.name,
      minutes,
      firstTripMin: firstTrip === null ? null : round(firstTrip, 2),
      firstOverAllowableMin: firstOver === null ? null : round(firstOver, 2),
      racksTripped: tripped.size,
      racksTotal: room.racks.length,
      peakInletC: round(peakInlet, 1),
      peakAirC: round(peakAir, 1),
      finite,
      energyResidualPct: round((Math.abs(dStored - netIn) / scale) * 100, 3),
      wallMs: round(performance.now() - t0, 0),
    };
    log(`worst ${c.name}: over32@${row.firstOverAllowableMin} trip@${row.firstTripMin} min, tripped ${row.racksTripped}, peak inlet ${row.peakInletC} °C, finite=${finite}, residual ${row.energyResidualPct}%`);
    return row;
  }
}

// ---------------------------------------------------------------------------
// 3. Plan verification throughput (same fastForward the race uses)
// ---------------------------------------------------------------------------

function incidentHall(): Layout {
  const l = defaultHall();
  const ch = l.chillers ?? [];
  if (ch[0]) ch[0].status = 'failed';
  return l;
}

function candidatePlans(room: Room, n: number, seed: number): Plan[] {
  const st = snapshot(room);
  const rnd = seededRandom(seed);
  const plans: Plan[] = [];
  for (let i = 0; i < n; i++) {
    const actions: Action[] = [];
    for (const c of st.chillers) if (c.status === 'standby' && rnd() < 0.8) actions.push({ type: 'start_backup', chiller_id: c.id });
    for (const u of st.airUnits) actions.push({ type: 'set_fan', unit: u.id, percent: Math.round(60 + rnd() * 90) });
    const capped = st.racks.filter(() => rnd() < 0.5).map((r) => r.id);
    if (capped.length) actions.push({ type: 'power_cap', racks: capped, percent: Math.round(30 + rnd() * 70) });
    for (const l of st.loops) actions.push({ type: 'coolant_flow', cdu: l.id, percent: Math.round(80 + rnd() * 70) });
    plans.push({ rationale: 'Stress candidate.', actions });
  }
  return plans;
}

interface VerifyResult {
  layout: string;
  horizonMin: number;
  plans: number;
  singleThread: { wallMs: number; plansPerSec: number; msPerPlan: number };
  workers: { threads: number; wallMs: number; plansPerSec: number; speedup: number } | { error: string };
}

async function planVerification(quick: boolean): Promise<VerifyResult> {
  const layout = incidentHall();
  const room = createRoom(layout);
  const n = quick ? 8 : 32;
  const plans = candidatePlans(room, n, 42);
  fastForward(room, plans[0], 1); // warm-up
  const t0 = performance.now();
  for (const p of plans) fastForward(room, p, 30);
  const singleMs = performance.now() - t0;
  const single = { wallMs: round(singleMs, 0), plansPerSec: round((n / singleMs) * 1000, 2), msPerPlan: round(singleMs / n, 1) };
  log(`verify single-thread: ${single.plansPerSec} plans/s (${single.msPerPlan} ms/plan, 30-min horizon)`);

  let workers: VerifyResult['workers'];
  try {
    const threads = Math.max(1, Math.min(os.availableParallelism?.() ?? os.cpus().length, 16));
    const t1 = performance.now();
    const chunks: Plan[][] = Array.from({ length: threads }, () => []);
    plans.forEach((p, i) => chunks[i % threads].push(p));
    await Promise.all(chunks.filter((c) => c.length).map((chunk) => new Promise<void>((res, rej) => {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { kind: 'verify', layout, plans: chunk } });
      w.once('message', () => { void w.terminate(); res(); });
      w.once('error', rej);
    })));
    const wMs = performance.now() - t1;
    workers = { threads, wallMs: round(wMs, 0), plansPerSec: round((n / wMs) * 1000, 2), speedup: round(singleMs / wMs, 2) };
    log(`verify ${threads} workers: ${workers.plansPerSec} plans/s (incl. worker startup)`);
  } catch (error) {
    workers = { error: error instanceof Error ? error.message : String(error) };
    log(`verify workers failed: ${workers.error}`);
  }
  return { layout: `default hall, 1 chiller failed (${room.racks.length} racks, ${room.nCells} voxels)`, horizonMin: 30, plans: n, singleThread: single, workers };
}

// ---------------------------------------------------------------------------
// 4. Mock race end-to-end over SSE
// ---------------------------------------------------------------------------

interface RaceStress {
  concurrent: number;
  port: number;
  completed: number;
  errors: string[];
  winnerMs: { p50: number; p95: number; max: number; min: number };
  wallMs: number;
  lanesPerRace: number[];
  safeWinners: number;
}

async function serveMock(port: number): Promise<void> {
  const { createApp } = await import('../../apps/server/src/app');
  // Explicit mock client: createApp never reads FIREWORKS_* env or any key.
  const app = createApp({ client: createMockClient(), logger: () => {} });
  app.listen(port, '127.0.0.1', () => process.stdout.write(`READY ${port}\n`));
}

async function oneRace(port: number, layout: Layout): Promise<{ ms: number; lanes: number; safe: boolean }> {
  const t0 = performance.now();
  const res = await fetch(`http://127.0.0.1:${port}/api/race`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ layout, incident: 'Chiller CH-01 failed.', horizonMinutes: 30 }),
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const ev = /^event: (.+)$/m.exec(chunk)?.[1];
      if (ev === 'race_error') throw new Error(chunk);
      if (ev === 'winner') {
        const data = JSON.parse(/^data: (.+)$/m.exec(chunk)![1]);
        const ms = performance.now() - t0;
        await reader.cancel().catch(() => {});
        return { ms, lanes: data.summary.laneCount, safe: Boolean(data.winner?.outcome?.safe) };
      }
    }
  }
  throw new Error('stream ended without winner');
}

async function mockRaceStress(n: number): Promise<RaceStress> {
  const child = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), '--serve-mock', String(RACE_PORT)], {
    // Scrub every key-ish env var: the child only ever builds a mock client anyway.
    env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/FIREWORKS|NEXUS|API_KEY|TOKEN/i.test(k))),
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    await new Promise<void>((res, rej) => {
      const timer = setTimeout(() => rej(new Error('mock server did not start in 20 s')), 20_000);
      child.stdout!.on('data', (d: Buffer) => { if (d.toString().includes('READY')) { clearTimeout(timer); res(); } });
      child.once('exit', (code) => rej(new Error(`mock server exited ${code}`)));
    });
    const layout = defaultHall();
    const t0 = performance.now();
    const results = await Promise.allSettled(Array.from({ length: n }, () => oneRace(RACE_PORT, layout)));
    const wallMs = performance.now() - t0;
    const ok = results.filter((r): r is PromiseFulfilledResult<{ ms: number; lanes: number; safe: boolean }> => r.status === 'fulfilled').map((r) => r.value);
    const errors = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected').map((r) => String(r.reason).slice(0, 300));
    const times = ok.map((r) => r.ms);
    const out: RaceStress = {
      concurrent: n,
      port: RACE_PORT,
      completed: ok.length,
      errors,
      winnerMs: { p50: round(percentile(times, 50), 0), p95: round(percentile(times, 95), 0), min: round(Math.min(...times), 0), max: round(Math.max(...times), 0) },
      wallMs: round(wallMs, 0),
      lanesPerRace: [...new Set(ok.map((r) => r.lanes))],
      safeWinners: ok.filter((r) => r.safe).length,
    };
    log(`mock race x${n}: ${out.completed}/${n} completed, p50 ${out.winnerMs.p50} ms, p95 ${out.winnerMs.p95} ms`);
    return out;
  } finally {
    child.kill('SIGTERM');
  }
}

// ---------------------------------------------------------------------------
// 5. Fuzz
// ---------------------------------------------------------------------------

interface FuzzResult {
  cases: number;
  layoutRejectedBySchema: number;
  layoutRejectedByCreateRoom: number;
  planRejectedByValidator: number;
  simulated: number;
  simulatedSafe: number;
  crashes: number;
  nonFiniteOutcomes: number;
  crashSamples: string[];
  rejectReasons: Record<string, number>;
  horizonMin: number;
}

function fuzz(count: number, seed: number): FuzzResult {
  const rnd = seededRandom(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const garbageNum = (): unknown => pick([NaN, Infinity, -Infinity, -1, 1e12, -1e9, '50', null, undefined, 0, 1e-12, 151, 1000]);
  const num = (lo: number, hi: number, garbage = 0.004): unknown => (rnd() < garbage ? garbageNum() : lo + rnd() * (hi - lo));
  const res: FuzzResult = {
    cases: count, layoutRejectedBySchema: 0, layoutRejectedByCreateRoom: 0, planRejectedByValidator: 0,
    simulated: 0, simulatedSafe: 0, crashes: 0, nonFiniteOutcomes: 0, crashSamples: [], rejectReasons: {}, horizonMin: 10,
  };
  const facings = ['+x', '-x', '+z', '-z', 'up', ''] as const;
  const reason = (key: string) => { res.rejectReasons[key] = (res.rejectReasons[key] ?? 0) + 1; };
  for (let i = 0; i < count; i++) {
    // --- random layout (mostly valid, sometimes hostile) ---
    const W = num(6, 18, 0.03) as number;
    const D = num(6, 18, 0.03) as number;
    const H = num(3, 5, 0.03) as number;
    const nRacks = 1 + Math.floor(rnd() * 12);
    const racks = Array.from({ length: nRacks }, (_, k) => ({
      id: rnd() < 0.02 ? 'R-0' : `R-${k}`,
      pos: [num(0, Number(W) - 0.6, 0.003), 0, num(1.5, Number(D) - 2.7, 0.003)],
      facing: rnd() < 0.01 ? pick(facings) : pick(facings.slice(0, 4)),
      kw: num(0, 140),
      utilization: rnd() < 0.5 ? num(0, 1) : undefined,
      liquidFraction: rnd() < 0.4 ? num(0, 1) : undefined,
      priority: pick(['critical', 'training', 'batch', 'training']),
      cdu: rnd() < 0.03 ? 'NOPE' : undefined,
    }));
    const nUnits = Math.floor(rnd() * 4);
    const airUnits = Array.from({ length: nUnits }, (_, k) => ({
      id: `U-${k}`,
      pos: [num(0.5, Number(W) - 2.5, 0.01), 0, k % 2 === 0 ? 1.0 : Number(D) - 2.0],
      size: [1.8, 2.0, 0.9],
      facing: k % 2 === 0 ? '+z' : '-z',
      fanPercent: num(0, 150),
      supplySetpointC: num(10, 35),
    }));
    const layoutRaw: Record<string, unknown> = {
      room: { width: W, height: H, depth: D },
      outdoorTempC: num(-20, 48),
      racks,
      airUnits,
      cduLoops: [{ id: 'CDU-1', pumpPercent: num(0, 150) }],
      chillers: [
        { id: 'CH-1', capacityKw: num(50, 1500), status: pick(['running', 'failed', 'standby']) },
        { id: 'CH-2', capacityKw: num(50, 1500), status: pick(['running', 'failed', 'standby']) },
      ],
      economizer: { enabled: rnd() < 0.5 },
      ...(rnd() < 0.25 ? { vents: [{ id: 'TILE-1', kind: 'supply', pos: [1, 0, 1], size: [0.6, 0.1, 0.6], airflow: num(0, 2) }] } : {}),
    };
    if (rnd() < 0.02) layoutRaw.cellSize = pick([0.1, 5, 0, -1, NaN]);
    const parsedLayout = LayoutSchema.safeParse(JSON.parse(JSON.stringify(layoutRaw, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v))));
    // ^ JSON round-trip mirrors the wire: NaN/Infinity become null, like a real POST body.
    if (!parsedLayout.success) {
      res.layoutRejectedBySchema++;
      const iss = parsedLayout.error.issues[0];
      reason(`schema: ${iss.path.filter((x) => typeof x === 'string').join('.')} ${iss.message}`.slice(0, 80));
      continue;
    }
    let room: Room;
    try {
      room = createRoom(parsedLayout.data as Layout);
    } catch (error) {
      res.layoutRejectedByCreateRoom++;
      reason(`createRoom: ${String(error instanceof Error ? error.message : error).replace(/\b[A-Z]+-\d+\b/g, '<id>').slice(0, 80)}`);
      continue;
    }

    // --- random plan as model text (sometimes garbage) ---
    const st = snapshot(room);
    const rackIds = st.racks.map((r) => r.id);
    const anyRack = () => (rnd() < 0.03 ? 'GHOST' : pick(rackIds));
    const actions: unknown[] = [];
    const nActions = 1 + Math.floor(rnd() * 6);
    for (let a = 0; a < nActions; a++) {
      const t = rnd() < 0.02 ? 'self_destruct' : pick(['migrate_jobs', 'power_cap', 'set_fan', 'set_supply', 'economizer', 'start_backup', 'shed', 'coolant_flow']);
      switch (t) {
        case 'migrate_jobs': actions.push({ type: t, from_racks: [anyRack()], to: rnd() < 0.3 ? 'hall_A' : anyRack(), kw: num(0, 200, 0.05) }); break;
        case 'power_cap': actions.push({ type: t, racks: [anyRack()], percent: num(0, 100, 0.05) }); break;
        case 'set_fan': actions.push({ type: t, unit: st.airUnits.length && rnd() > 0.1 ? pick(st.airUnits).id : 'U-X', percent: num(0, 150, 0.05) }); break;
        case 'set_supply': actions.push({ type: t, unit: st.airUnits.length ? pick(st.airUnits).id : 'U-X', celsius: num(10, 35, 0.05) }); break;
        case 'economizer': actions.push({ type: t, on: rnd() < 0.5 }); break;
        case 'start_backup': actions.push({ type: t, chiller_id: pick(['CH-1', 'CH-2', 'CH-9']) }); break;
        case 'shed': actions.push({ type: t, racks: [anyRack()] }); break;
        case 'coolant_flow': actions.push({ type: t, cdu: rnd() < 0.9 ? 'CDU-1' : 'CDU-9', percent: num(0, 150, 0.05) }); break;
        default: actions.push({ type: t, power: 9000 });
      }
    }
    const planObj = { rationale: rnd() < 0.05 ? 'no period' : 'Fuzz plan.', actions };
    let text = JSON.stringify(planObj, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v));
    if (rnd() < 0.04) text = text.slice(0, Math.floor(text.length / 2)); // truncated model output
    if (rnd() < 0.03) text = `Sure! Here is the plan:\n${text}`;
    if (rnd() < 0.05) text = '```json\n' + text + '\n```';
    let plan: Plan;
    try {
      plan = validatePlanForState(parsePlan(text), st);
    } catch (error) {
      if (error instanceof PlanValidationError || (error as { name?: string })?.name === 'ZodError') {
        res.planRejectedByValidator++;
        reason(`plan: ${String((error as Error).message).replace(/"[^"]*"/g, '"…"').slice(0, 70)}`);
        continue;
      }
      res.crashes++;
      res.crashSamples.push(`validator #${i}: ${String(error).slice(0, 200)}`);
      continue;
    }

    // --- solver: a validated plan on a valid room must never throw or go non-finite ---
    try {
      const out = fastForward(room, plan, res.horizonMin);
      const ok = Number.isFinite(out.score.total) && Number.isFinite(out.energyKwh) && Number.isFinite(out.gpuMinutesLost)
        && out.racks.every((r) => Number.isFinite(r.inletC) && Number.isFinite(r.maxInletC))
        && out.timeline.every((s) => Number.isFinite(s.maxInletC) && Number.isFinite(s.heatRemovedKw));
      if (!ok) {
        res.nonFiniteOutcomes++;
        res.crashSamples.push(`non-finite #${i}: ${JSON.stringify({ layout: parsedLayout.data, plan }).slice(0, 400)}`);
      }
      res.simulated++;
      if (out.safe) res.simulatedSafe++;
    } catch (error) {
      res.crashes++;
      res.crashSamples.push(`solver #${i}: ${String(error).slice(0, 200)} :: ${JSON.stringify(plan).slice(0, 200)}`);
    }
  }
  log(`fuzz: ${JSON.stringify({ ...res, crashSamples: res.crashSamples.length })}`);
  return res;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function md(results: Record<string, any>, cmd: string): string {
  const L: string[] = [];
  const m = results.machine;
  L.push('# AC/DC stress test');
  L.push('');
  L.push(`Run: ${results.startedAt} · ${m.cpu} (${m.cores} logical cores) · ${m.memGB} GB RAM · ${m.platform} ${m.arch} · Node ${m.node}`);
  L.push('');
  L.push('Offline only: the solver is called directly, races use the built-in mock planner. Zero LLM/API calls.');
  L.push('');
  L.push('```');
  L.push(cmd);
  L.push('```');
  L.push('');
  L.push(`Raw numbers: \`bench/results/${results.file}\``);
  L.push('');
  L.push('## Solver throughput (dt = 1 s)');
  L.push('');
  L.push('| Hall | Racks | Room (m) | Cell (m) | Voxels | Air voxels | Steps/s | ms per sim-minute | × real time |');
  L.push('|---|---:|---|---:|---:|---:|---:|---:|---:|');
  for (const r of results.throughput as ThroughputRow[]) {
    L.push(`| ${r.name} | ${r.racks} | ${r.roomM} | ${r.cellM} | ${r.voxels} | ${r.airVoxels} | ${r.stepsPerSec} | ${r.msPerSimMinute} | ${r.realtimeFactor}× |`);
  }
  L.push('');
  L.push('## Worst cases (default hall, 30 simulated minutes, no rescue plan)');
  L.push('');
  L.push('| Failure | First rack over 32 °C (min) | First trip (min) | Racks tripped | Peak inlet (°C) | Peak air (°C) | Finite | Energy residual |');
  L.push('|---|---:|---:|---:|---:|---:|---|---:|');
  for (const r of results.worstCases as WorstCaseRow[]) {
    L.push(`| ${r.name} | ${r.firstOverAllowableMin ?? 'none'} | ${r.firstTripMin ?? 'none'} | ${r.racksTripped}/${r.racksTotal} | ${r.peakInletC} | ${r.peakAirC} | ${r.error ? `**solver threw:** ${r.error}` : r.finite ? 'yes' : '**NO**'} | ${r.error ? '—' : `${r.energyResidualPct} %`} |`);
  }
  L.push('');
  L.push('Energy residual = |Δ stored heat (air + coolant) − (heat added − heat removed)| / heat added over the run.');
  L.push('');
  const v = results.planVerification as VerifyResult;
  L.push('## Plan verification (the race\'s own `fastForward`, 30-minute horizon)');
  L.push('');
  L.push(`Layout: ${v.layout}. ${v.plans} random candidate plans.`);
  L.push('');
  L.push(`- Single thread: **${v.singleThread.plansPerSec} plans/s** (${v.singleThread.msPerPlan} ms per 30-minute check)`);
  if ('threads' in v.workers) L.push(`- ${v.workers.threads} worker_threads: **${v.workers.plansPerSec} plans/s** (${v.workers.speedup}× vs single, wall time includes worker startup)`);
  else L.push(`- worker_threads: failed (${v.workers.error})`);
  L.push('');
  if (results.mockRace) {
    const r = results.mockRace as RaceStress;
    L.push('## Mock race over SSE (`POST /api/race`, mock planner, one Node process)');
    L.push('');
    L.push(`${r.concurrent} concurrent races on the default hall with CH-01 failed. Each race = ${r.lanesPerRace.join('/')} lanes, each lane verified by a 30-minute solver run.`);
    L.push('');
    L.push(`- Completed: **${r.completed}/${r.concurrent}**, errors: ${r.errors.length}${r.errors.length ? ` (${[...new Set(r.errors)].join('; ')})` : ''}`);
    L.push(`- Time to winner: p50 **${r.winnerMs.p50} ms**, p95 **${r.winnerMs.p95} ms** (min ${r.winnerMs.min}, max ${r.winnerMs.max})`);
    L.push(`- Wall time for all ${r.concurrent}: ${r.wallMs} ms; safe winners: ${r.safeWinners}/${r.completed}`);
    L.push('');
  }
  const f = results.fuzz as FuzzResult;
  L.push(`## Fuzz (${f.cases} random layouts + plans, incl. NaN/Infinity/out-of-range/unknown IDs/truncated JSON)`);
  L.push('');
  L.push('| Layout rejected (schema) | Layout rejected (createRoom) | Plan rejected (validator) | Simulated | Crashes | Non-finite outcomes |');
  L.push('|---:|---:|---:|---:|---:|---:|');
  L.push(`| ${f.layoutRejectedBySchema} | ${f.layoutRejectedByCreateRoom} | ${f.planRejectedByValidator} | ${f.simulated} | **${f.crashes}** | **${f.nonFiniteOutcomes}** |`);
  L.push('');
  L.push(`Simulated plans run a ${f.horizonMin}-minute fastForward. Layouts go through the server's \`LayoutSchema\`, plans through \`parsePlan\` + \`validatePlanForState\` — the same path as a live race.`);
  if (f.crashSamples.length) {
    L.push('');
    L.push('Crash samples:');
    for (const s of f.crashSamples.slice(0, 5)) L.push(`- \`${s.replace(/`/g, "'")}\``);
  }
  L.push('');
  return L.join('\n');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const serveIdx = args.indexOf('--serve-mock');
  if (serveIdx >= 0) return serveMock(Number(args[serveIdx + 1]));
  const quick = args.includes('--quick');
  const noRace = args.includes('--no-race');
  const startedAt = new Date().toISOString();
  const cpus = os.cpus();
  const machine = {
    cpu: cpus[0]?.model ?? 'unknown', cores: cpus.length, memGB: round(os.totalmem() / 2 ** 30, 0),
    platform: os.platform(), arch: os.arch(), release: os.release(), node: process.version,
  };
  log(`machine: ${JSON.stringify(machine)}`);
  const throughput = solverThroughput(quick);
  const worst = worstCases();
  const planVerificationResult = await planVerification(quick);
  const fuzzResult = fuzz(quick ? 50 : 200, 0xacdc);
  const mockRace = noRace ? null : await mockRaceStress(quick ? 5 : 20);
  const file = `stress-${startedAt.replace(/[:.]/g, '-')}.json`;
  const results = {
    schemaVersion: 1, file, startedAt, finishedAt: new Date().toISOString(), quick, machine,
    throughput, worstCases: worst, planVerification: planVerificationResult, mockRace, fuzz: fuzzResult,
  };
  mkdirSync(resolve(BENCH, 'results'), { recursive: true });
  writeFileSync(resolve(BENCH, 'results', file), JSON.stringify(results, null, 2) + '\n');
  const cmd = `npm run stress${quick || noRace ? ` -- ${[quick ? '--quick' : '', noRace ? '--no-race' : ''].filter(Boolean).join(' ')}` : ''}`;
  writeFileSync(resolve(BENCH, 'STRESS.md'), md(results, cmd));
  log(`wrote bench/results/${file} and bench/STRESS.md`);
  if (fuzzResult.crashes || fuzzResult.nonFiniteOutcomes || worst.some((w) => !w.finite && !w.error)) process.exitCode = 1;
}

if (isMainThread) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else if (workerData?.kind === 'verify') {
  const room = createRoom(workerData.layout as Layout);
  for (const p of workerData.plans as Plan[]) fastForward(room, p, 30);
  parentPort!.postMessage('done');
}
