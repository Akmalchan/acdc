import type { Layout } from '@acdc/sim';
import type { RaceEvent } from './raceContract';

/** A cheap availability probe; no model request is made until an incident. */
export async function probeRaceServer(signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch('/api/health', { signal, cache: 'no-store' });
    if (!response.ok) return false;
    const body = await response.json() as { ok?: boolean };
    return body.ok === true;
  } catch (error) {
    if (signal.aborted) throw error;
    return false;
  }
}

function dispatchBlock(block: string, onEvent: (event: RaceEvent) => void): void {
  let eventName = 'message';
  const data: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) eventName = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (data.length === 0) return;
  const payload = JSON.parse(data.join('\n')) as { type?: string; error?: string };
  const type = eventName === 'message' ? payload.type : eventName;
  if (type === 'race_error') throw new Error(payload.error ?? 'Race server failed');
  if (type === 'lane_started' || type === 'lane_plan' || type === 'lane_scored' || type === 'round_done' || type === 'winner') {
    onEvent({ type, data: payload } as RaceEvent);
  }
}

/** POST + readable-stream SSE, using the exact event envelopes from apps/server. */
export async function streamLiveRace(
  layout: Layout,
  incident: string | undefined,
  signal: AbortSignal,
  onEvent: (event: RaceEvent) => void,
): Promise<void> {
  const response = await fetch('/api/race', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify({ layout, incident, horizonMinutes: 30 }),
    cache: 'no-store',
    signal,
  });
  if (!response.ok) {
    const message = await response.text();
    throw new Error(`Race server returned ${response.status}: ${message.slice(0, 240)}`);
  }
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new Error('Race server did not return an SSE stream');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    let boundary: RegExpExecArray | null;
    while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
      const block = buffer.slice(0, boundary.index);
      buffer = buffer.slice(boundary.index + boundary[0].length);
      dispatchBlock(block, onEvent);
    }
    if (done) break;
  }
  if (buffer.trim()) dispatchBlock(buffer, onEvent);
}
