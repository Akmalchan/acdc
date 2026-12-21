import type { Plan, StateSummary } from '@acdc/sim';
import type { AgentClient, CompletionRequest } from './client';

export interface MockClientOptions {
  /** Base artificial latency; actual per-lane delays vary deterministically. */
  delayMs?: number;
}

/**
 * Offline deterministic planner. Token counts and dollar costs are derived from
 * mock text and explicitly tagged source="mock"; they are not provider usage.
 */
export function createMockClient(options: MockClientOptions = {}): AgentClient {
  const baseDelay = options.delayMs ?? 20;
  return {
    mode: 'mock',
    async complete(request) {
      const jitter = hash(`${request.laneId}:${request.round}`) % 17;
      await sleep(baseDelay + jitter, request.signal);
      const state = extractState(request.user);
      const plan = mockPlan(state, request.persona.id, request.round);
      const content = JSON.stringify(plan);
      return {
        content,
        usageSource: 'mock',
        usage: {
          inputTokens: Math.ceil((request.system.length + request.user.length) / 4),
          cachedInputTokens: 0,
          outputTokens: Math.ceil(content.length / 4),
        },
      };
    },
  };
}

function mockPlan(state: StateSummary, persona: string, round: 1 | 2): Plan {
  const active = state.racks.filter((rack) => rack.status !== 'tripped');
  const cap = round === 2 ? 35 : ({ safety: 70, migrator: 80, energy: 90, throttler: 50 }[persona] ?? 70);
  const actions: Plan['actions'] = [];
  for (const chiller of state.chillers) {
    if (chiller.status === 'standby') actions.push({ type: 'start_backup', chiller_id: chiller.id });
  }
  for (const unit of state.airUnits) {
    actions.push({ type: 'set_fan', unit: unit.id, percent: persona === 'energy' && round === 1 ? 110 : 150 });
    actions.push({ type: 'set_supply', unit: unit.id, celsius: persona === 'energy' && round === 1 ? 19 : 16 });
  }
  for (const loop of state.loops) actions.push({ type: 'coolant_flow', cdu: loop.id, percent: 150 });
  if (state.economizer.active) actions.push({ type: 'economizer', on: true });
  if (active.length) actions.push({ type: 'power_cap', racks: active.map((rack) => rack.id), percent: cap });

  if (persona === 'migrator' && active.length > 1 && round === 1) {
    const sorted = [...active].sort((a, b) => b.inletC - a.inletC);
    const source = sorted[0];
    const destination = sorted[sorted.length - 1];
    const kw = Math.min(5, source.ratedKw * 0.1);
    if (kw > 0) actions.push({ type: 'migrate_jobs', from_racks: [source.id], to: destination.id, kw });
  }
  return {
    rationale: round === 2
      ? 'Repair the unsafe plan with deeper power caps and maximum available cooling.'
      : `${persona} rescue restores available cooling and limits heat while preserving critical racks.`,
    actions,
  };
}

function extractState(user: string): StateSummary {
  const match = /Current compact simulator state:\n\n([\s\S]*?)\n\nRequired JSON schema:/.exec(user);
  if (!match) throw new Error('Mock prompt did not contain a simulator state');
  return JSON.parse(match[1]) as StateSummary;
}

function hash(value: string): number {
  let result = 2166136261;
  for (let i = 0; i < value.length; i++) result = Math.imul(result ^ value.charCodeAt(i), 16777619);
  return result >>> 0;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}
