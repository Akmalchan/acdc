import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { calculateComparisons, calculateMetrics } from './metrics';
import { writeReport } from './report';
import type { BenchmarkResult } from './types';

/** Recompute derived statistics after a stats fix without rerunning scenarios. */
export function recomputeResult(resultPath: string): BenchmarkResult {
  const resolved = path.resolve(resultPath);
  const result = JSON.parse(readFileSync(resolved, 'utf8')) as BenchmarkResult;
  result.metrics = calculateMetrics(result.scenarios);
  result.comparisons = calculateComparisons(result.scenarios);
  writeFileSync(resolved, `${JSON.stringify(result, null, 2)}\n`);
  writeReport(resolved);
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argument = process.argv[2];
  if (!argument) throw new Error('Usage: tsx src/recompute.ts results/<timestamp>.json');
  const result = recomputeResult(argument);
  console.log(`Recomputed ${result.scenarios.length} scenario aggregates and regenerated REPORT.md`);
}
