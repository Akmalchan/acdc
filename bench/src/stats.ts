import { hash32, seededRandom } from './random';
import type { Interval } from './types';

export const BOOTSTRAP_ITERATIONS = 10_000;
export const BOOTSTRAP_SEED = 'acdc-step5-bootstrap-v1';

export function mean(values: readonly number[]): number {
  if (!values.length) throw new Error('mean requires at least one value');
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function quantile(values: ArrayLike<number>, probability: number): number {
  if (!values.length) throw new Error('quantile requires at least one value');
  const sorted = Array.from(values).sort((a, b) => a - b);
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position);
  const fraction = position - lower;
  return sorted[lower] + ((sorted[lower + 1] ?? sorted[lower]) - sorted[lower]) * fraction;
}

/** Percentile bootstrap CI for a mean, with reproducible resampling. */
export function bootstrapMeanCi(
  values: readonly number[],
  seed: string,
  iterations = BOOTSTRAP_ITERATIONS,
): Interval {
  if (!values.length) throw new Error('bootstrap requires at least one value');
  if (!Number.isInteger(iterations) || iterations < 1) throw new Error('bootstrap iterations must be positive');
  const random = seededRandom(hash32(seed));
  const samples = new Float64Array(iterations);
  for (let iteration = 0; iteration < iterations; iteration++) {
    let total = 0;
    for (let index = 0; index < values.length; index++) total += values[Math.floor(random() * values.length)];
    samples[iteration] = total / values.length;
  }
  return {
    low: quantile(samples, 0.025),
    high: quantile(samples, 0.975),
    confidence: 0.95,
    iterations,
    method: 'deterministic percentile bootstrap',
  };
}

/** Exact two-sided McNemar test: conditional on b+c discordant pairs, p=0.5. */
export function mcnemarExact(b: number, c: number): number {
  if (!Number.isInteger(b) || !Number.isInteger(c) || b < 0 || c < 0) throw new Error('discordant counts must be non-negative integers');
  const n = b + c;
  if (n === 0) return 1;
  const tail = Math.min(b, c);
  let logProbability = -Infinity;
  for (let k = 0; k <= tail; k++) logProbability = logAdd(logProbability, logChoose(n, k) - n * Math.LN2);
  return Math.min(1, 2 * Math.exp(logProbability));
}

function logChoose(n: number, k: number): number {
  const r = Math.min(k, n - k);
  let result = 0;
  for (let index = 1; index <= r; index++) result += Math.log(n - r + index) - Math.log(index);
  return result;
}

function logAdd(a: number, b: number): number {
  if (a === -Infinity) return b;
  if (b === -Infinity) return a;
  const high = Math.max(a, b);
  return high + Math.log(Math.exp(a - high) + Math.exp(b - high));
}
