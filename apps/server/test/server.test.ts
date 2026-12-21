import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { createMockClient } from '@acdc/agent';
import { createApp } from '../src/app';

async function withServer(run: (baseUrl: string) => Promise<void>) {
  const server = createServer(createApp({ client: createMockClient({ delayMs: 1 }), logger: () => {} }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  try { await run(`http://127.0.0.1:${address.port}`); }
  finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

describe('server', () => {
  it('streams 16 scored mock lanes and a winner for the CME incident', async () => {
    const fixture = JSON.parse(readFileSync(new URL('../examples/cme-race.json', import.meta.url), 'utf8'));
    fixture.horizonMinutes = 0.1;
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/race`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(fixture),
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toMatch(/text\/event-stream/);
      const stream = await response.text();
      expect(stream.match(/event: lane_started/g)).toHaveLength(16);
      expect(stream.match(/event: lane_scored/g)).toHaveLength(16);
      expect(stream).toContain('event: winner');
      const winnerLine = stream.split('\n').find((line) => line.startsWith('data: ') && line.includes('"type":"winner"'));
      const winner = JSON.parse(winnerLine!.slice(6));
      expect(winner.winner.outcome.safe).toBe(true);
      expect(winner.laneId).toBe(winner.winner.laneId);
      expect(winner.score).toBe(winner.winner.outcome.score.total);
      expect(winner.summary.usage.costComplete).toBe(true);
    });
  }, 30_000);

  it('returns validation errors instead of opening an SSE stream', async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/race`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"layout":{"room":{}}}',
      });
      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: string }).error).toBe('Invalid race request');
    });
  });
});
