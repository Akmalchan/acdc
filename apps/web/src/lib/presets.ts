import type { Layout } from '@acdc/sim';
import cme from '../../../../scenarios/real/cme-chicago-2025.json';
import google from '../../../../scenarios/real/google-london-2022.json';
import azure from '../../../../scenarios/real/azure-sydney-2023.json';
import superpod from '../../../../scenarios/real/nvidia-superpod-reference.json';
import legacy from '../../../../scenarios/real/legacy-air-hall.json';

/**
 * The five preset floors from scenarios/real — the same JSON the solver tests
 * play, so the UI can never drift from the physics. Each carries its real
 * incident timeline, sourced URLs and weather for the date and place.
 */
export interface RealScenario {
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
    date: string;
    timezone: string;
    hourlyC: number[];
    selectedHour: number;
    url: string;
  };
  assumed: string[];
  sources: Array<{ title: string; publisher: string; url: string; date?: string; note?: string }>;
}

export const REAL_PRESETS: RealScenario[] = [
  cme,
  google,
  azure,
  superpod,
  legacy,
].map((scenario) => scenario as unknown as RealScenario);

export function presetForLayout(layout: Layout): RealScenario | undefined {
  return REAL_PRESETS.find((preset) => preset.layout.name === layout.name);
}
