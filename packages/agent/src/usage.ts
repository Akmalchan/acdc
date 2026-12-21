import type { ModelSpec } from './models';

export interface RawUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}

export interface LaneUsage extends RawUsage {
  source: 'provider' | 'mock' | 'unavailable';
  /** Null when the provider omitted usage. Never silently substitute estimates. */
  costUsd: number | null;
}

export function unavailableUsage(): LaneUsage {
  return { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, source: 'unavailable', costUsd: null };
}

export function calculateUsage(
  model: ModelSpec,
  raw: RawUsage | undefined,
  source: 'provider' | 'mock',
): LaneUsage {
  if (!raw) return unavailableUsage();
  const cached = Math.min(raw.cachedInputTokens, raw.inputTokens);
  const billableInput = raw.inputTokens - cached;
  const costUsd = (
    billableInput * model.price.input +
    cached * model.price.cachedInput +
    raw.outputTokens * model.price.output
  ) / 1_000_000;
  return { ...raw, cachedInputTokens: cached, source, costUsd };
}

export function sumUsage(lanes: Array<{ usage: LaneUsage }>) {
  let inputTokens = 0;
  let cachedInputTokens = 0;
  let outputTokens = 0;
  let costUsd = 0;
  let costComplete = true;
  for (const { usage } of lanes) {
    inputTokens += usage.inputTokens;
    cachedInputTokens += usage.cachedInputTokens;
    outputTokens += usage.outputTokens;
    if (usage.costUsd === null) costComplete = false;
    else costUsd += usage.costUsd;
  }
  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    costUsd: costComplete ? costUsd : null,
    costComplete,
  };
}
