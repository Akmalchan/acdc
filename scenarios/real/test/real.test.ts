import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createRoom, fastForward } from '@acdc/sim';
import type { Layout } from '@acdc/sim';

interface RealScenario {
  id: string;
  title: string;
  subtitle: string;
  layout: Layout;
  incident: {
    kind: 'chiller_failures';
    label: string;
    failedChillerIds: string[];
    startedChillerIds: string[];
    horizonMinutes: number;
  };
  timeline: Array<{ time: string; event: string; source: number }>;
  weather: {
    place: string;
    latitude: number;
    longitude: number;
    date: string;
    timezone: string;
    hourlyC: number[];
    selectedHour: number;
    selectedNote: string;
    url: string;
  };
  assumed: string[];
  sources: Array<{ title: string; publisher: string; url: string; date?: string; note?: string }>;
}

const dir = fileURLToPath(new URL('..', import.meta.url));
const files = readdirSync(dir).filter((name) => name.endsWith('.json')).sort();
const scenarios = files.map((name) => JSON.parse(readFileSync(`${dir}${name}`, 'utf8')) as RealScenario);

const EXPECTED_IDS = [
  'azure-sydney-2023',
  'cme-chicago-2025',
  'google-london-2022',
  'legacy-air-hall',
  'nvidia-superpod-reference',
];

/** Apply the scenario's documented failure to a fresh room. */
function applyFailure(scenario: RealScenario) {
  const room = createRoom(scenario.layout);
  for (const id of scenario.incident.failedChillerIds) {
    const chiller = room.chillers.find((c) => c.id === id);
    if (!chiller) throw new Error(`${scenario.id}: unknown chiller ${id}`);
    chiller.status = 'failed';
  }
  for (const id of scenario.incident.startedChillerIds) {
    const chiller = room.chillers.find((c) => c.id === id);
    if (!chiller) throw new Error(`${scenario.id}: unknown chiller ${id}`);
    chiller.status = 'running';
  }
  return room;
}

describe('real incident reconstructions (PLAN §6)', () => {
  it('ships the three real incidents plus the SuperPOD reference hall and legacy room', () => {
    expect(scenarios.map((s) => s.id)).toEqual(EXPECTED_IDS);
  });

  for (const scenario of scenarios) {
    describe(scenario.id, () => {
      it('has a failure timeline, real weather for the date and place, labeled assumptions and sourced URLs', () => {
        expect(scenario.title.length).toBeGreaterThan(0);
        expect(scenario.incident.failedChillerIds.length).toBeGreaterThan(0);
        expect(scenario.incident.horizonMinutes).toBeGreaterThan(0);
        expect(scenario.timeline.length).toBeGreaterThanOrEqual(2);
        for (const entry of scenario.timeline) {
          expect(entry.event.length).toBeGreaterThan(0);
          expect(entry.source).toBeGreaterThanOrEqual(1);
          expect(entry.source).toBeLessThanOrEqual(scenario.sources.length);
        }
        expect(scenario.assumed.length).toBeGreaterThan(0);

        // Weather: a full day of hourly temperatures, matched to the layout.
        expect(scenario.weather.hourlyC).toHaveLength(24);
        for (const t of scenario.weather.hourlyC) expect(Number.isFinite(t)).toBe(true);
        expect(scenario.weather.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(scenario.weather.url).toMatch(/^https:\/\/archive-api\.open-meteo\.com\//);
        expect(scenario.layout.outdoorTempC).toBe(scenario.weather.hourlyC[scenario.weather.selectedHour]);

        // Sources: every entry carries a URL; the weather archive is cited.
        expect(scenario.sources.length).toBeGreaterThan(0);
        for (const source of scenario.sources) expect(source.url).toMatch(/^https:\/\//);
        expect(scenario.sources.some((s) => s.url === scenario.weather.url)).toBe(true);
      });

      it('loads with createRoom and its documented failure overheats the room', () => {
        const baselineRoom = createRoom(scenario.layout);
        const baseline = fastForward(baselineRoom, [], scenario.incident.horizonMinutes);
        expect(baseline.safe).toBe(true);

        const failedRoom = applyFailure(scenario);
        const failed = fastForward(failedRoom, [], scenario.incident.horizonMinutes);
        const maxInletC = Math.max(...failed.timeline.map((sample) => sample.maxInletC));
        expect(failed.safe).toBe(false);
        expect(failed.racksOverAllowable).toBeGreaterThan(0);
        expect(maxInletC).toBeGreaterThan(failedRoom.thresholds.allowableMaxC);
        expect(failed.violations.some((v) => v.kind === 'over_allowable')).toBe(true);
      });
    });
  }
});
