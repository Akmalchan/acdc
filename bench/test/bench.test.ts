import { createRoom } from '@acdc/sim';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fixedPlaybook } from '../src/arms';
import { DEV_FILE, FROZEN_FILE, HELD_OUT_FILE, sha256 } from '../src/generate';
import { calculateComparisons } from '../src/metrics';
import { generateScenarioSuite } from '../src/scenarios';
import { bootstrapMeanCi, mcnemarExact, quantile } from '../src/stats';
import type { ArmScenarioResult, ScenarioFile, ScenarioRunResult } from '../src/types';

describe('frozen scenario suite', () => {
  it('generates the same 50 dev / 150 held-out scenarios deterministically', () => {
    const generated = generateScenarioSuite();
    const dev = JSON.parse(readFileSync(DEV_FILE, 'utf8')) as ScenarioFile;
    const heldOut = JSON.parse(readFileSync(HELD_OUT_FILE, 'utf8')) as ScenarioFile;
    expect(generated.dev).toEqual(dev);
    expect(generated.heldOut).toEqual(heldOut);
    expect(dev.scenarios).toHaveLength(50);
    expect(heldOut.scenarios).toHaveLength(150);
    expect(new Set([...dev.scenarios, ...heldOut.scenarios].map((scenario) => scenario.id)).size).toBe(200);
    expect(new Set(heldOut.scenarios.map((scenario) => scenario.template)).size).toBe(3);
    expect(new Set(heldOut.scenarios.map((scenario) => scenario.failure)).size).toBe(5);
    expect(heldOut.scenarios.every((scenario) => scenario.weather.source.startsWith('https://archive-api.open-meteo.com/'))).toBe(true);
  });

  it('matches the SHA-256 recorded before the first test run', () => {
    const hash = sha256(readFileSync(HELD_OUT_FILE));
    expect(readFileSync(FROZEN_FILE, 'utf8')).toContain(`SHA-256: ${hash}`);
  });

  it('builds a valid solver room for every frozen layout', () => {
    const { dev, heldOut } = generateScenarioSuite();
    for (const scenario of [...dev.scenarios, ...heldOut.scenarios]) {
      expect(() => createRoom(scenario.layout), scenario.id).not.toThrow();
    }
  });

  it('uses only observed hot days for the heatwave failure', () => {
    const { heldOut } = generateScenarioSuite();
    const heatwaves = heldOut.scenarios.filter((scenario) => scenario.failure === 'heatwave_partial_chiller');
    expect(heatwaves.length).toBeGreaterThan(0);
    expect(heatwaves.every((scenario) => scenario.weather.outdoorTempC >= 35)).toBe(true);
  });
});

describe('statistics', () => {
  it('computes the exact McNemar p-value for b=10, c=2', () => {
    expect(mcnemarExact(10, 2)).toBeCloseTo(0.03857421875, 12);
    expect(mcnemarExact(0, 0)).toBe(1);
  });

  it('pairs McNemar discordants and GPU-minute differences by scenario', () => {
    const arm = (safe: boolean, gpuMinutesLost: number): ArmScenarioResult => ({
      outcome: { safe, racksTripped: 0, racksOverAllowable: safe ? 0 : 1, gpuMinutesLost, energyKwh: 1, score: gpuMinutesLost },
      timeToFirstSafeMs: safe ? 10 : null, wallTimeMs: 10, costUsd: 0, costComplete: true,
      usageSource: 'none', plan: null, error: null,
    });
    const rows: ScenarioRunResult[] = [
      { b3: true, b0: false, b3Gpu: 5, b0Gpu: 10 },
      { b3: true, b0: false, b3Gpu: 7, b0Gpu: 10 },
      { b3: false, b0: true, b3Gpu: 20, b0Gpu: 10 },
      { b3: true, b0: true, b3Gpu: 10, b0Gpu: 10 },
    ].map((row, index) => ({
      id: `synthetic-${index}`, seed: index, template: 'test', gpuMix: 'test', failure: 'one_chiller',
      weatherDate: '2022-07-19', outdoorTempC: 38.1,
      arms: { B0: arm(row.b0, row.b0Gpu), B1: arm(row.b0, row.b0Gpu), B2: arm(row.b0, row.b0Gpu), B3: arm(row.b3, row.b3Gpu) },
    }));
    const comparison = calculateComparisons(rows)[0];
    expect(comparison.mcnemar.b3SafeBaselineUnsafe).toBe(2);
    expect(comparison.mcnemar.b3UnsafeBaselineSafe).toBe(1);
    expect(comparison.gpuMinutesMeanDifference).toBe(0.5);
  });

  it('uses deterministic bootstrap resampling and interpolated quantiles', () => {
    const values = [0, 10, 20, 30, 40];
    expect(bootstrapMeanCi(values, 'repeatable', 500)).toEqual(bootstrapMeanCi(values, 'repeatable', 500));
    expect(quantile([0, 10], 0.5)).toBe(5);
    expect(quantile([10, 20], 0.5)).toBe(15);
  });
});

describe('B1 fixed playbook', () => {
  it('maximizes every fan and caps the hotter half more deeply', () => {
    const { dev } = generateScenarioSuite();
    const room = createRoom(dev.scenarios[0].layout);
    const plan = fixedPlaybook(room);
    const fanActions = plan.actions.filter((action) => action.type === 'set_fan');
    expect(fanActions).toHaveLength(room.airUnits.length);
    expect(fanActions.every((action) => action.type === 'set_fan' && action.percent === 150)).toBe(true);
    const caps = plan.actions.filter((action) => action.type === 'power_cap');
    expect(caps.map((action) => action.type === 'power_cap' && action.percent)).toEqual([60, 85]);
    expect(new Set(caps.flatMap((action) => action.type === 'power_cap' ? action.racks : [])).size).toBe(room.racks.length);
  });
});
