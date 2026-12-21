import type { Outcome, Score } from './types';

/** PLAN §3.2: lower is better. */
export const SCORE_WEIGHTS = {
  perRackTripped: 1000,
  perRackOverAllowable: 100,
  perGpuMinuteLost: 1,
  perKwh: 0.1,
} as const;

export interface ScoreInputs {
  racksTripped: number;
  racksOverAllowable: number;
  gpuMinutesLost: number;
  energyKwh: number;
}

export function scoreOf(x: ScoreInputs): Score {
  const total =
    SCORE_WEIGHTS.perRackTripped * x.racksTripped +
    SCORE_WEIGHTS.perRackOverAllowable * x.racksOverAllowable +
    SCORE_WEIGHTS.perGpuMinuteLost * x.gpuMinutesLost +
    SCORE_WEIGHTS.perKwh * x.energyKwh;
  return {
    total,
    racksTripped: x.racksTripped,
    racksOverAllowable: x.racksOverAllowable,
    gpuMinutesLost: x.gpuMinutesLost,
    energyKwh: x.energyKwh,
  };
}

export function score(outcome: Pick<Outcome, 'racksTripped' | 'racksOverAllowable' | 'gpuMinutesLost' | 'energyKwh'>): Score {
  return scoreOf(outcome);
}
