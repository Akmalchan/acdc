import { createFireworksClient, createMockClient, FireworksError, MODELS, type AgentClient, type CompletionRequest } from '@acdc/agent';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { ARM_DESCRIPTIONS, B2_MODEL, B2_PERSONA, runScenario } from './arms';
import { BENCH_ROOT, generateAndFreeze, HELD_OUT_FILE, sha256 } from './generate';
import { calculateComparisons, calculateMetrics } from './metrics';
import { writeReport } from './report';
import { BOOTSTRAP_ITERATIONS, BOOTSTRAP_SEED } from './stats';
import { loadFireworksKey as loadNexusHelperKey } from './keyHelper';
import type { BenchmarkResult, ScenarioFile, ScenarioRunResult } from './types';

export async function runBenchmark(mode: 'mock' | 'live'): Promise<BenchmarkResult> {
  const { heldOutSha256 } = generateAndFreeze();
  const scenarioFile = JSON.parse(readFileSync(HELD_OUT_FILE, 'utf8')) as ScenarioFile;
  if (scenarioFile.count !== 150 || scenarioFile.scenarios.length !== 150) throw new Error('Held-out benchmark requires exactly 150 scenarios');
  if (sha256(readFileSync(HELD_OUT_FILE)) !== heldOutSha256) throw new Error('Held-out file changed after hash verification');

  // Optional fixed, evenly spaced subset of the frozen 150 (BENCH_LIMIT=30 takes
  // every 5th scenario). Chosen by position only, never by outcome.
  const limit = Number(process.env.BENCH_LIMIT ?? 0);
  if (Number.isInteger(limit) && limit > 0 && limit < scenarioFile.scenarios.length) {
    const stride = scenarioFile.scenarios.length / limit;
    scenarioFile.scenarios = Array.from({ length: limit }, (_, i) => scenarioFile.scenarios[Math.floor(i * stride)]);
    console.log(`BENCH_LIMIT=${limit}: evenly spaced subset of the frozen held-out set`);
  }

  const client = createClient(mode);
  const concurrency = readConcurrency();
  const startedAt = new Date().toISOString();
  const start = performance.now();
  const scenarios: ScenarioRunResult[] = new Array(scenarioFile.scenarios.length);
  let nextIndex = 0;
  let completed = 0;
  const worker = async () => {
    while (nextIndex < scenarioFile.scenarios.length) {
      const index = nextIndex++;
      scenarios[index] = await runScenario(scenarioFile.scenarios[index], client, 30);
      completed++;
      if (completed % 5 === 0 || completed === scenarioFile.scenarios.length) {
        console.log(`${mode}: completed ${completed}/${scenarioFile.scenarios.length} scenarios`);
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const finishedAt = new Date().toISOString();
  const result: BenchmarkResult = {
    schemaVersion: 1,
    runId: `${startedAt.replace(/[:.]/g, '-')}-${mode}`,
    mode,
    startedAt,
    finishedAt,
    durationMs: Math.round((performance.now() - start) * 1000) / 1000,
    config: {
      generatorSeed: scenarioFile.generatorSeed,
      heldOutFile: 'scenarios/held-out.json',
      heldOutSha256,
      scenarioCount: scenarios.length,
      horizonMinutes: 30,
      bootstrapIterations: BOOTSTRAP_ITERATIONS,
      bootstrapSeed: BOOTSTRAP_SEED,
      b2Model: B2_MODEL.id,
      b2Persona: B2_PERSONA.name,
      raceModels: MODELS.map((model) => model.id),
      maxOutputTokensPerCall: 1024,
      concurrency,
    },
    arms: ARM_DESCRIPTIONS,
    scenarios,
    metrics: calculateMetrics(scenarios),
    comparisons: calculateComparisons(scenarios),
  };
  const resultsDirectory = path.join(BENCH_ROOT, 'results');
  mkdirSync(resultsDirectory, { recursive: true });
  const resultPath = path.join(resultsDirectory, `${result.runId}.json`);
  writeFileSync(resultPath, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
  writeReport(resultPath);
  console.log(`Results: ${path.relative(BENCH_ROOT, resultPath)}`);
  console.log(`Report: REPORT.md`);
  for (const arm of ['B0', 'B1', 'B2', 'B3'] as const) {
    const metric = result.metrics[arm];
    console.log(`${arm}: safe ${metric.safeRatePct.toFixed(1)}% (${metric.safeCount}/${metric.scenarios}); mean GPU-min ${metric.gpuMinutesLostMean.toFixed(2)}; mean $/incident ${metric.cost.meanUsdPerIncident?.toFixed(6) ?? 'incomplete'}`);
  }
  return result;
}

function createClient(mode: 'mock' | 'live'): AgentClient {
  if (mode === 'mock') return createMockClient({ delayMs: 0 });
  const apiKey = loadFireworksKey();
  if (!apiKey) throw new Error('Live mode requires FIREWORKS_API_KEY in the environment or .env');
  return withRetries(createFireworksClient({ apiKey, timeoutMs: 90_000 }));
}

function readConcurrency(): number {
  const value = Number(process.env.BENCH_CONCURRENCY ?? 3);
  if (!Number.isInteger(value) || value < 1 || value > 8) throw new Error('BENCH_CONCURRENCY must be an integer from 1 to 8');
  return value;
}

/** Retry only transient upstream/network failures; schema and validation errors stay honest failures. */
function withRetries(client: AgentClient): AgentClient {
  return {
    mode: client.mode,
    async complete(request: CompletionRequest) {
      for (let attempt = 1; ; attempt++) {
        try {
          return await client.complete(request);
        } catch (error) {
          if (attempt >= 6 || request.signal?.aborted || !isTransient(error)) throw error;
          const delayMs = Math.min(15_000, 750 * 2 ** (attempt - 1)) * (0.5 + Math.random());
          console.log(`Transient Fireworks failure for ${request.laneId}; retry ${attempt}/5 after ${Math.round(delayMs)} ms`);
          await sleep(delayMs, request.signal);
        }
      }
    },
  };
}

function isTransient(error: unknown): boolean {
  if (error instanceof FireworksError && error.status !== undefined) {
    return error.status === 408 || error.status === 409 || error.status === 425 || error.status === 429 || error.status >= 500;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /timeout|fetch failed|socket|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i.test(message);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error('Aborted'));
    }, { once: true });
  });
}

function loadFireworksKey(): string | null {
  if (process.env.FIREWORKS_API_KEY?.trim()) return process.env.FIREWORKS_API_KEY.trim();
  // Match the server: an explicitly empty environment key plus opt-in uses the
  // helper, without allowing a stale .env value to take precedence.
  if (process.env.NEXUS_KEY_HELPER === '1') return loadNexusHelperKey('');
  const envPath = path.join(BENCH_ROOT, '..', '.env');
  if (existsSync(envPath)) {
    const match = /^FIREWORKS_API_KEY\s*=\s*(.*)$/m.exec(readFileSync(envPath, 'utf8'));
    const value = match?.[1].trim().replace(/^(['"])(.*)\1$/, '$2').trim();
    if (value) return value;
  }
  return loadNexusHelperKey('');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv.includes('--live') ? 'live' : 'mock';
  runBenchmark(mode).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
