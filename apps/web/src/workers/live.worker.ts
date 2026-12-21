/// <reference lib="webworker" />
import { applyPlan, createRoom, recomputeFlow, snapshot, step } from '@acdc/sim';
import type { Layout, Plan, Room } from '@acdc/sim';
import type { FieldFrame, LiveWorkerResponse } from '../lib/types';

type LiveCommand =
  | { type: 'init'; layout: Layout }
  | { type: 'speed'; speed: number }
  | { type: 'trip'; chillerId?: string; chillerIds?: string[]; startChillerIds?: string[] }
  | { type: 'approve'; plan: Plan };

let room: Room | undefined;
let speed = 10;
let lastTick = performance.now();
let accumulator = 0;
let lastEmit = 0;
let incident = { active: false } as FieldFrame['incident'];
let approved = false;

function emit(): void {
  if (!room) return;
  const n = room.nCells;
  const field = new Float32Array(n * 4);
  const air = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    field[p] = room.ux[i];
    field[p + 1] = room.uy[i];
    field[p + 2] = room.uz[i];
    field[p + 3] = (room.T[i] - 10) / 50;
    air[i] = room.air[i];
  }
  const response: LiveWorkerResponse = {
    type: 'field',
    nx: room.nx,
    ny: room.ny,
    nz: room.nz,
    cell: room.cell,
    field,
    air,
    summary: snapshot(room),
    racks: room.racks.map((rack) => ({
      id: rack.id,
      inletTempC: rack.inletTempC,
      status: rack.status,
      powerKw: rack.powerKw,
    })),
    timeSec: room.timeSec,
    incident,
    approved,
  };
  self.postMessage(response, [field.buffer, air.buffer]);
}

self.onmessage = (event: MessageEvent<LiveCommand>) => {
  const command = event.data;
  try {
    if (command.type === 'init') {
      room = createRoom(command.layout);
      recomputeFlow(room, 1);
      accumulator = 0;
      lastTick = performance.now();
      incident = { active: false };
      approved = false;
      emit();
      return;
    }
    if (!room) return;
    // Capture the narrowed room: TS cannot keep the narrowing of a module-level
    // let inside the callbacks below.
    const live = room;
    if (command.type === 'speed') {
      speed = command.speed;
    } else if (command.type === 'trip') {
      // A preset floor replays its documented multi-chiller failure; a custom
      // floor simply trips the first running chiller.
      const requestedIds = command.chillerIds ?? (command.chillerId ? [command.chillerId] : []);
      const targets = requestedIds.length > 0
        ? requestedIds
            .map((id) => live.chillers.find((item) => item.id === id))
            .filter((item): item is NonNullable<typeof item> => Boolean(item))
        : [live.chillers.find((item) => item.status === 'running')].filter(
            (item): item is NonNullable<typeof item> => Boolean(item),
          );
      if (targets.length === 0) throw new Error('No running chiller is available to trip');
      for (const chiller of targets) chiller.status = 'failed';
      for (const id of command.startChillerIds ?? []) {
        const chiller = live.chillers.find((item) => item.id === id);
        if (chiller && chiller.status !== 'failed') chiller.status = 'running';
      }
      incident = { active: true, chillerId: targets.map((chiller) => chiller.id).join(', '), startedAt: live.timeSec };
      approved = false;
      self.postMessage({ type: 'incident', room: live } satisfies LiveWorkerResponse);
      emit();
    } else if (command.type === 'approve') {
      applyPlan(room, command.plan);
      incident = { ...incident, active: false };
      approved = true;
      emit();
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};

// The solver runs only here, off the UI/GPU thread. Wall-clock accumulation keeps
// ×1/×10/×60 speeds consistent even when a render frame is slow.
setInterval(() => {
  if (!room) return;
  const now = performance.now();
  accumulator += Math.min(0.25, (now - lastTick) / 1000) * speed;
  lastTick = now;
  let steps = 0;
  while (accumulator >= 1 && steps < 120) {
    step(room, 1);
    accumulator -= 1;
    steps++;
  }
  if (steps === 120) accumulator = Math.min(accumulator, 1);
  if (now - lastEmit >= 180) {
    emit();
    lastEmit = now;
  }
}, 50);
