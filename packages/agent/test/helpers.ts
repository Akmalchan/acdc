import { createRoom, type Layout, type Outcome, type Room } from '@acdc/sim';

export function testLayout(): Layout {
  return {
    room: { width: 6, height: 3, depth: 6 }, cellSize: 1, ambientC: 24,
    racks: [
      { id: 'R1', pos: [1, 0, 2], facing: '+z', kw: 20, gpus: 8 },
      { id: 'R2', pos: [3, 0, 2], facing: '+z', kw: 20, gpus: 8 },
    ],
    airUnits: [{ id: 'AHU1', pos: [2, 0, 4], size: [1, 2, 1], facing: '-z' }],
    cduLoops: [{ id: 'CDU1' }],
    chillers: [{ id: 'CH1', status: 'standby' }],
  };
}

export function testRoom(): Room { return createRoom(testLayout()); }

export function outcome(safe: boolean, total = safe ? 1 : 100): Outcome {
  return {
    minutes: 30, safe,
    score: { total, racksTripped: safe ? 0 : 1, racksOverAllowable: safe ? 0 : 1, gpuMinutesLost: 0, energyKwh: 0 },
    racksTripped: safe ? 0 : 1, racksOverAllowable: safe ? 0 : 1,
    gpuMinutesLost: 0, energyKwh: 0, heatAddedJ: 0, heatRemovedJ: 0,
    violations: safe ? [] : [{ rack: 'R1', minute: 12, inletC: 34, kind: 'over_allowable', message: 'rack R1 at 34 °C at minute 12' }],
    racks: [], timeline: [],
  };
}
