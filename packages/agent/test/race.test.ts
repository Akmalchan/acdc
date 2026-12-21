import { describe, expect, it } from 'vitest';
import type { AgentClient, CompletionRequest } from '../src/client';
import { runRace, type RaceEvent } from '../src/race';
import { outcome, testRoom } from './helpers';

function client(
  plan: (request: CompletionRequest) => unknown,
  onStart?: () => void,
  delayMs = 3,
): AgentClient {
  return {
    mode: 'mock',
    async complete(request) {
      onStart?.();
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      const value = plan(request);
      return {
        content: typeof value === 'string' ? value : JSON.stringify(value),
        usageSource: 'mock',
        usage: { inputTokens: 100, cachedInputTokens: 20, outputTokens: 50 },
      };
    },
  };
}

const safePlan = { rationale: 'Restore full cooling.', actions: [{ type: 'set_fan', unit: 'AHU1', percent: 150 }] };
const unsafePlan = { rationale: 'Keep fans disabled.', actions: [{ type: 'set_fan', unit: 'AHU1', percent: 0 }] };

describe('race', () => {
  it('starts all 16 model calls concurrently and reports per-lane usage and latency', async () => {
    let active = 0;
    let maxActive = 0;
    const events: RaceEvent[] = [];
    const result = await runRace({
      room: testRoom(),
      client: client(() => safePlan, () => { active++; maxActive = Math.max(maxActive, active); setTimeout(() => active--, 2); }),
      evaluate: () => outcome(true),
      onEvent: (event) => { events.push(event); },
    });
    expect(maxActive).toBe(16);
    expect(result.lanes).toHaveLength(16);
    expect(result.summary.safe).toBe(16);
    expect(result.summary.repairUsed).toBe(false);
    expect(result.winner?.outcome?.safe).toBe(true);
    expect(events.filter((event) => event.type === 'lane_started')).toHaveLength(16);
    expect(events.filter((event) => event.type === 'lane_scored')).toHaveLength(16);
    for (const lane of result.lanes) {
      expect(lane.latencyMs).toBeGreaterThan(0);
      expect(lane.usage).toMatchObject({ inputTokens: 100, cachedInputTokens: 20, outputTokens: 50, source: 'mock' });
      expect(lane.usage.costUsd).toBeTypeOf('number');
    }
  });

  it('fans the top four unsafe plans out to eight parallel repairs and stops after round two', async () => {
    const result = await runRace({
      room: testRoom(),
      client: client((request) => request.round === 1 ? unsafePlan : safePlan),
      evaluate: (_room, plan) => outcome(plan.actions[0].type === 'set_fan' && plan.actions[0].percent === 150),
    });
    expect(result.lanes).toHaveLength(24);
    const repairs = result.lanes.filter((lane) => lane.round === 2);
    expect(repairs).toHaveLength(8);
    expect(new Set(repairs.map((lane) => lane.parentLaneId))).toEqual(new Set(['r1-01', 'r1-02', 'r1-03', 'r1-04']));
    expect(repairs.every((lane) => lane.outcome?.safe)).toBe(true);
    expect(result.winner?.round).toBe(2);
    expect(result.summary.repairUsed).toBe(true);
  });

  it('marks invalid JSON failed without discarding other lanes or its usage', async () => {
    const result = await runRace({
      room: testRoom(),
      client: client((request) => request.laneId === 'r1-01' ? '{broken' : safePlan),
      evaluate: () => outcome(true),
    });
    expect(result.summary.failed).toBe(1);
    expect(result.lanes[0].error).toMatch(/Invalid JSON/);
    expect(result.lanes[0].usage.costUsd).toBeTypeOf('number');
    expect(result.winner).not.toBeNull();
  });

  it('keeps aggregate cost null if any provider omits usage', async () => {
    const custom = client(() => safePlan);
    const original = custom.complete;
    custom.complete = async (request) => {
      const response = await original(request);
      return request.laneId === 'r1-01' ? { content: response.content, usageSource: 'provider' } : response;
    };
    const result = await runRace({ room: testRoom(), client: custom, evaluate: () => outcome(true) });
    expect(result.lanes[0].usage.costUsd).toBeNull();
    expect(result.summary.usage.costUsd).toBeNull();
    expect(result.summary.usage.costComplete).toBe(false);
  });
});
