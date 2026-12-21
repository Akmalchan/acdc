import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import { createMockClient, createFireworksClient, runRace, type AgentClient, type RaceEvent } from '@acdc/agent';
import { createRoom, type Layout } from '@acdc/sim';
import { RaceRequestSchema, WeatherQuerySchema } from './validation';
import { WeatherService } from './weather';
import { DEFAULT_SETTINGS_PATH, readApiKeyHelperCommand, runApiKeyHelper } from './keyHelper';

export interface AppOptions {
  client?: AgentClient;
  fetchImpl?: typeof fetch;
  logger?: (entry: Record<string, unknown>) => void;
}

export interface ClientFromEnvOptions {
  /** Override the Claude settings path read by the NEXUS_KEY_HELPER fallback (tests). */
  settingsPath?: string;
  /** Override how the apiKeyHelper command is executed (tests). */
  execHelper?: (command: string) => string;
}

/** In-memory only: the helper runs once per process; the key is never logged or persisted. */
let helperKey: string | undefined;

/** Test seam: forget the cached helper key between test cases. */
export function resetApiKeyHelperCacheForTests(): void {
  helperKey = undefined;
}

export function clientFromEnv(options: ClientFromEnvOptions = {}): AgentClient {
  const configured = process.env.FIREWORKS_MODE?.toLowerCase();
  let key = process.env.FIREWORKS_API_KEY?.trim() ?? '';
  // Optional fallback, off by default: only when the env key is empty, the
  // operator opted in with NEXUS_KEY_HELPER=1, and mock mode was not forced.
  if (!key && process.env.NEXUS_KEY_HELPER === '1' && configured !== 'mock') {
    if (helperKey === undefined) {
      try {
        const command = readApiKeyHelperCommand(options.settingsPath ?? DEFAULT_SETTINGS_PATH);
        helperKey = runApiKeyHelper(command, options.execHelper ? { exec: options.execHelper } : {});
      } catch (error) {
        // The message comes from keyHelper.ts and never contains the key itself.
        throw new Error(`NEXUS_KEY_HELPER=1 but the apiKeyHelper fallback failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
    }
    key = helperKey;
  }
  const mode = configured ?? (key ? 'live' : 'mock');
  if (mode === 'mock') return createMockClient();
  if (mode !== 'live') throw new Error('FIREWORKS_MODE must be "live" or "mock"');
  if (!key) throw new Error('FIREWORKS_MODE=live requires FIREWORKS_API_KEY in .env');
  return createFireworksClient({ apiKey: key, baseUrl: process.env.FIREWORKS_BASE_URL });
}

export function createApp(options: AppOptions = {}) {
  const client = options.client ?? clientFromEnv();
  const weather = new WeatherService(options.fetchImpl);
  const log = options.logger ?? ((entry: Record<string, unknown>) => console.log(JSON.stringify(entry)));
  const app = express();
  app.disable('x-powered-by');
  app.use(cors());
  app.use(express.json({ limit: '1mb', strict: true }));

  app.get('/api/health', (_req, res) => res.json({ ok: true, mode: client.mode }));

  app.post('/api/race', async (req, res) => {
    const parsed = RaceRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid race request', issues: parsed.error.issues });
      return;
    }
    let room;
    try {
      room = createRoom(parsed.data.layout as Layout);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
      return;
    }

    res.status(200).set({
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.flushHeaders();
    const controller = new AbortController();
    let sequence = 0;
    let closed = false;
    const heartbeat = setInterval(() => { if (!closed) res.write(': heartbeat\n\n'); }, 15_000);
    res.on('close', () => {
      closed = true;
      if (!res.writableEnded) controller.abort(new Error('Client disconnected'));
    });
    const onEvent = (event: RaceEvent) => {
      if (closed || res.destroyed) return;
      res.write(`id: ${event.raceId}:${++sequence}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      if (event.type === 'lane_scored' || (event.type === 'lane_plan' && event.status === 'failed')) {
        log({
          kind: 'race_lane', raceId: event.raceId, round: event.round, laneId: event.laneId,
          model: event.modelId, persona: event.persona, status: event.status,
          latencyMs: event.latencyMs, scoringMs: event.scoringMs, totalMs: event.totalMs,
          tokens: {
            input: event.usage.inputTokens, cachedInput: event.usage.cachedInputTokens,
            output: event.usage.outputTokens, source: event.usage.source,
          },
          costUsd: event.usage.costUsd, score: event.outcome?.score.total ?? null,
          safe: event.outcome?.safe ?? null, ...(event.error ? { error: event.error } : {}),
        });
      }
    };

    try {
      await runRace({
        room, client, incident: parsed.data.incident, horizonMinutes: parsed.data.horizonMinutes,
        signal: controller.signal, onEvent,
      });
    } catch (error) {
      if (!closed) {
        const event = { type: 'race_error', error: error instanceof Error ? error.message : String(error) };
        res.write(`event: race_error\ndata: ${JSON.stringify(event)}\n\n`);
      }
    } finally {
      closed = true;
      clearInterval(heartbeat);
      if (!res.writableEnded) res.end();
    }
  });

  app.get('/api/weather', async (req, res) => {
    const parsed = WeatherQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Expected valid lat, lon and YYYY-MM-DD date', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await weather.get(parsed.data.lat, parsed.data.lon, parsed.data.date);
      res.set('cache-control', 'public, max-age=3600').json({ ...result.data, cached: result.cached });
    } catch (error) {
      res.status(502).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    if (res.headersSent) return;
    const malformedJson = error instanceof SyntaxError && 'body' in error;
    res.status(malformedJson ? 400 : 500).json({ error: malformedJson ? 'Malformed JSON body' : 'Internal server error' });
  };
  app.use(errorHandler);
  return app;
}
