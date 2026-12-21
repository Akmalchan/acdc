import type { Layout, RackLayout } from '@acdc/sim';
import { hash32, seededRandom, shuffled } from './random';
import type { FailureType, Scenario, ScenarioFile, WeatherDay } from './types';

export const GENERATOR_SEED = 'acdc-step5-scenarios-v1';
export const DEV_COUNT = 50;
export const HELD_OUT_COUNT = 150;

// Daily maxima retrieved from Open-Meteo's historical archive on 2026-12-20.
// These are fixed inputs, not live calls, so the frozen suite is reproducible.
export const WEATHER_DAYS: readonly WeatherDay[] = [
  {
    date: '2022-07-18', location: 'London, UK', latitude: 51.5072, longitude: -0.1276, outdoorTempC: 35.1,
    source: 'https://archive-api.open-meteo.com/v1/archive?latitude=51.5072&longitude=-0.1276&start_date=2022-07-18&end_date=2022-07-18&daily=temperature_2m_max&timezone=UTC',
  },
  {
    date: '2022-07-19', location: 'London, UK', latitude: 51.5072, longitude: -0.1276, outdoorTempC: 38.1,
    source: 'https://archive-api.open-meteo.com/v1/archive?latitude=51.5072&longitude=-0.1276&start_date=2022-07-19&end_date=2022-07-19&daily=temperature_2m_max&timezone=UTC',
  },
  {
    date: '2022-07-20', location: 'London, UK', latitude: 51.5072, longitude: -0.1276, outdoorTempC: 25.7,
    source: 'https://archive-api.open-meteo.com/v1/archive?latitude=51.5072&longitude=-0.1276&start_date=2022-07-20&end_date=2022-07-20&daily=temperature_2m_max&timezone=UTC',
  },
  {
    date: '2023-08-29', location: 'Sydney, Australia', latitude: -33.8688, longitude: 151.2093, outdoorTempC: 20.8,
    source: 'https://archive-api.open-meteo.com/v1/archive?latitude=-33.8688&longitude=151.2093&start_date=2023-08-29&end_date=2023-08-29&daily=temperature_2m_max&timezone=UTC',
  },
  {
    date: '2023-08-30', location: 'Sydney, Australia', latitude: -33.8688, longitude: 151.2093, outdoorTempC: 25,
    source: 'https://archive-api.open-meteo.com/v1/archive?latitude=-33.8688&longitude=151.2093&start_date=2023-08-30&end_date=2023-08-30&daily=temperature_2m_max&timezone=UTC',
  },
  {
    date: '2025-11-27', location: 'Aurora, Illinois', latitude: 41.7606, longitude: -88.3201, outdoorTempC: 0.7,
    source: 'https://archive-api.open-meteo.com/v1/archive?latitude=41.7606&longitude=-88.3201&start_date=2025-11-27&end_date=2025-11-27&daily=temperature_2m_max&timezone=UTC',
  },
];

const TEMPLATES = [
  { id: 'legacy_8', rackCount: 8, unitCount: 2, containment: false },
  { id: 'dual_row_10', rackCount: 10, unitCount: 3, containment: false },
  { id: 'contained_12', rackCount: 12, unitCount: 4, containment: true },
] as const;
const GPU_MIXES = ['h100_air', 'b200_mixed', 'gb300_liquid'] as const;
const FAILURES: readonly FailureType[] = ['one_chiller', 'all_chillers', 'crah_fan_bank', 'cdu_pump', 'heatwave_partial_chiller'];

export function generateScenarioSuite(seed = GENERATOR_SEED): { dev: ScenarioFile; heldOut: ScenarioFile } {
  const combinations: Array<{ template: number; mix: number; failure: FailureType; weather: WeatherDay }> = [];
  for (let template = 0; template < TEMPLATES.length; template++) {
    for (let mix = 0; mix < GPU_MIXES.length; mix++) {
      for (const failure of FAILURES) {
        const eligibleWeather = failure === 'heatwave_partial_chiller'
          ? WEATHER_DAYS.filter((day) => day.outdoorTempC >= 35)
          : WEATHER_DAYS;
        for (const weather of eligibleWeather) combinations.push({ template, mix, failure, weather });
      }
    }
  }
  const selected = shuffled(combinations, hash32(seed)).slice(0, DEV_COUNT + HELD_OUT_COUNT);
  const scenarios = selected.map((combination, index) => {
    const split = index < DEV_COUNT ? 'dev' : 'held-out';
    const splitIndex = split === 'dev' ? index : index - DEV_COUNT;
    const id = `${split}-${String(splitIndex).padStart(3, '0')}`;
    const scenarioSeed = hash32(`${seed}:${combination.template}:${combination.mix}:${combination.failure}:${combination.weather.date}`);
    return makeScenario(id, scenarioSeed, split, combination.template, combination.mix, combination.failure, combination.weather);
  });
  return {
    dev: { schemaVersion: 1, generatorSeed: seed, split: 'dev', count: DEV_COUNT, scenarios: scenarios.slice(0, DEV_COUNT) },
    heldOut: { schemaVersion: 1, generatorSeed: seed, split: 'held-out', count: HELD_OUT_COUNT, scenarios: scenarios.slice(DEV_COUNT) },
  };
}

function makeScenario(
  id: string,
  seed: number,
  split: 'dev' | 'held-out',
  templateIndex: number,
  mixIndex: number,
  failure: FailureType,
  weather: WeatherDay,
): Scenario {
  const template = TEMPLATES[templateIndex];
  const gpuMix = GPU_MIXES[mixIndex];
  const random = seededRandom(seed);
  const columns = template.rackCount / 2;
  const width = 5 + columns * 1.1;
  const racks: RackLayout[] = [];
  for (let index = 0; index < template.rackCount; index++) {
    const row = index % 2;
    const column = Math.floor(index / 2);
    const preset = gpuMix === 'h100_air' ? 'h100_air' : gpuMix === 'gb300_liquid' ? 'gb300_liquid' : index % 2 === 0 ? 'b200_air' : 'b200_liquid';
    const ratedKw = preset === 'h100_air' ? 40 : preset === 'b200_air' ? 60 : preset === 'b200_liquid' ? 120 : 140;
    const gpus = preset === 'h100_air' || preset === 'b200_air' ? 32 : 72;
    const liquidFraction = preset === 'b200_liquid' ? 0.85 : preset === 'gb300_liquid' ? 0.95 : 0;
    racks.push({
      id: `rack-${String(index + 1).padStart(2, '0')}`,
      pos: [3 + column * 1.1, 0, row === 0 ? 2.25 : 6.25],
      facing: row === 0 ? '+z' : '-z',
      kw: ratedKw,
      utilization: 0.82 + random() * 0.13,
      preset,
      gpus,
      liquidFraction,
      cdu: liquidFraction > 0 ? 'cdu-1' : undefined,
      priority: index % 5 === 0 ? 'critical' : index % 2 === 0 ? 'training' : 'batch',
    });
  }
  const totalItKw = racks.reduce((sum, rack) => sum + rack.kw * (rack.utilization ?? 1), 0);
  const chillerCapacityKw = Math.ceil((totalItKw * 0.48) / 10) * 10;
  const layout: Layout = {
    name: `${id}: ${template.id} / ${gpuMix} / ${failure}`,
    room: { width, height: 4, depth: 10 },
    cellSize: 0.5,
    ambientC: 22 + random() * 2,
    outdoorTempC: weather.outdoorTempC,
    racks,
    airUnits: Array.from({ length: template.unitCount }, (_, index) => ({
      id: `crah-${index + 1}`,
      pos: [1, 0, 1.25 + index * (7.5 / Math.max(1, template.unitCount - 1))] as [number, number, number],
      size: [1, 2.5, 1] as [number, number, number],
      facing: '+x' as const,
      airflow: Math.max(2, totalItKw / template.unitCount / 45),
      capacityKw: Math.ceil(totalItKw / template.unitCount),
      fanPercent: 100,
      supplySetpointC: 18,
    })),
    cduLoops: gpuMix === 'h100_air' ? [] : [{ id: 'cdu-1', coolantMassKg: 2000, coolantSupplyC: 32, pumpPercent: 100 }],
    chillers: [
      { id: 'chiller-1', capacityKw: chillerCapacityKw, status: 'running' },
      { id: 'chiller-2', capacityKw: chillerCapacityKw, status: 'running' },
      { id: 'chiller-3', capacityKw: chillerCapacityKw, status: 'standby' },
    ],
    economizer: { enabled: false, thresholdC: 10 },
    containment: template.containment
      ? [{ pos: [2.75, 2.5, 3.75], size: [columns * 1.1, 0.5, 2.5] }]
      : [],
  };
  applyFailure(layout, failure);
  return {
    id, seed, split, template: template.id, gpuMix, failure, weather,
    incident: incidentText(failure), warmupMinutes: 2, layout,
  };
}

function applyFailure(layout: Layout, failure: FailureType): void {
  const chillers = layout.chillers!;
  if (failure === 'one_chiller') chillers[0].status = 'failed';
  if (failure === 'all_chillers') for (const chiller of chillers) chiller.status = 'failed';
  if (failure === 'heatwave_partial_chiller') {
    chillers[0].status = 'failed';
    chillers[2].status = 'standby';
  }
  if (failure === 'crah_fan_bank') {
    for (let index = 0; index < layout.airUnits.length; index += 2) layout.airUnits[index].fanPercent = 0;
  }
  if (failure === 'cdu_pump') {
    if (!layout.cduLoops?.length) layout.cduLoops = [{ id: 'cdu-1', pumpPercent: 0 }];
    else layout.cduLoops[0].pumpPercent = 0;
  }
}

function incidentText(failure: FailureType): string {
  switch (failure) {
    case 'one_chiller': return 'Chiller 1 has failed; remaining and standby plant are available.';
    case 'all_chillers': return 'The entire chiller plant has failed and cannot be restarted.';
    case 'crah_fan_bank': return 'Alternating CRAH fan banks have stopped.';
    case 'cdu_pump': return 'CDU pump 1 has stopped; liquid heat removal is impaired.';
    case 'heatwave_partial_chiller': return 'A real hot-weather day coincides with partial chiller failure.';
  }
}
