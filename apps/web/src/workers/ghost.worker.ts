/// <reference lib="webworker" />
import { applyPlan, cloneRoom, createRoom, step } from '@acdc/sim';
import type { Room } from '@acdc/sim';
import type { GhostFrame, GhostMeta, GhostSideFrame, GhostWorkerIn, GhostWorkerOut } from '../lib/ghost';

/**
 * Ghost split-screen replay worker: runs two identical clones of the room
 * (same incident, same start state) side by side through the real solver —
 * the left one does nothing (B0), the right one gets the AC/DC plan applied
 * at t = 0 — and streams top-down temperature slices + rack telemetry.
 */

let activeId = 0;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function yieldToLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

interface SideTracker {
  room: Room;
  baseGpu: number;
  seenOver: Set<string>;
  seenTrip: Set<string>;
}

function makeSide(room: Room, baseGpu: number): SideTracker {
  return { room, baseGpu, seenOver: new Set(), seenTrip: new Set() };
}

function captureSide(tracker: SideTracker, iy: number): GhostSideFrame {
  const room = tracker.room;
  let maxInlet = -Infinity;
  let sumInlet = 0;
  let overNow = 0;
  let trippedNow = 0;
  let maxCoolant = -Infinity;
  for (const loop of room.loops) maxCoolant = Math.max(maxCoolant, loop.coolantTempC);
  const racks = room.racks.map((rack) => {
    maxInlet = Math.max(maxInlet, rack.inletTempC);
    sumInlet += rack.inletTempC;
    if (rack.overAllowable) {
      overNow++;
      tracker.seenOver.add(rack.id);
    }
    if (rack.tripped) {
      trippedNow++;
      tracker.seenTrip.add(rack.id);
    }
    return { id: rack.id, inletC: round1(rack.inletTempC), status: rack.status };
  });
  const { nx, nz, ny, cell, air, T } = room;
  const slice = new Float32Array(nx * nz);
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      const index = ix + nx * (iy + ny * iz);
      slice[ix + nx * iz] = air[index] ? T[index] : NaN;
    }
  }
  return {
    maxInletC: round1(maxInlet === -Infinity ? room.ambientC : maxInlet),
    maxCoolantC: room.loops.length ? round1(maxCoolant) : NaN,
    meanInletC: round1(room.racks.length ? sumInlet / room.racks.length : room.ambientC),
    overNow,
    trippedNow,
    overTotal: tracker.seenOver.size,
    trippedTotal: tracker.seenTrip.size,
    gpuMinutesLost: round3(room.gpuMinutesLost - tracker.baseGpu),
    racks,
    slice,
  };
}

function post(message: GhostWorkerOut, transfer?: Transferable[]): void {
  if (transfer && transfer.length) self.postMessage(message, transfer);
  else self.postMessage(message);
}

self.onmessage = async (event: MessageEvent<GhostWorkerIn>) => {
  const command = event.data;
  if (!command || typeof command !== 'object') return;
  if (command.type === 'cancel') {
    activeId = command.id;
    return;
  }
  if (command.type !== 'run') return;
  const runId = command.id;
  activeId = runId;
  const stale = () => activeId !== runId;
  try {
    const base = createRoom(command.layout);
    const warmupSec = Math.max(0, Math.round(command.warmupMinutes * 60));
    for (let second = 0; second < warmupSec; second++) {
      step(base, 1);
      if (second % 30 === 29) {
        await yieldToLoop();
        if (stale()) return;
      }
    }
    const withoutRoom = cloneRoom(base);
    const withRoom = cloneRoom(base);
    applyPlan(withRoom, command.withPlan);

    const without = makeSide(withoutRoom, withoutRoom.gpuMinutesLost);
    const withSide = makeSide(withRoom, withRoom.gpuMinutesLost);
    const cell = withoutRoom.cell;
    const sliceIy = Math.min(withoutRoom.ny - 1, Math.max(0, Math.round(1.25 / cell - 0.5)));
    const horizonSec = Math.max(1, Math.round(command.horizonMinutes * 60));
    const emitEverySec = Math.max(1, Math.round(command.emitEverySec));
    const meta: GhostMeta = {
      nx: withoutRoom.nx,
      ny: withoutRoom.ny,
      nz: withoutRoom.nz,
      cell,
      room: { width: withoutRoom.nx * cell, height: withoutRoom.ny * cell, depth: withoutRoom.nz * cell },
      sliceIy,
      sliceY: (sliceIy + 0.5) * cell,
      racks: command.layout.racks.map((rack) => ({
        id: rack.id,
        pos: rack.pos,
        size: rack.size ?? [0.6, 2.2, 1.2],
        facing: rack.facing,
      })),
      airUnits: command.layout.airUnits.map((unit) => ({ id: unit.id, pos: unit.pos, size: unit.size })),
      horizonSec,
      warmupSec,
      emitEverySec,
    };
    post({ type: 'meta', id: runId, meta });

    const emit = (tSec: number) => {
      const frame: GhostFrame = {
        tSec,
        without: captureSide(without, sliceIy),
        with: captureSide(withSide, sliceIy),
      };
      post({ type: 'frame', id: runId, frame }, [frame.without.slice.buffer, frame.with.slice.buffer]);
    };

    emit(0);
    await yieldToLoop();
    if (stale()) return;
    for (let second = 1; second <= horizonSec; second++) {
      step(without.room, 1);
      step(withSide.room, 1);
      if (second % emitEverySec === 0 || second === horizonSec) {
        emit(second);
        await yieldToLoop();
        if (stale()) return;
      }
    }
    post({ type: 'done', id: runId });
  } catch (error) {
    post({ type: 'error', id: runId, message: error instanceof Error ? error.message : String(error) });
  }
};
