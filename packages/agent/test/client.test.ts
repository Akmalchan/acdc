import { describe, expect, it } from 'vitest';
import { createFireworksClient, FireworksError } from '../src/client';
import { MODELS } from '../src/models';
import { PERSONAS } from '../src/personas';

const request = {
  laneId: 'test', round: 1 as const, model: MODELS[0], persona: PERSONAS[0],
  system: 'Return JSON.', user: 'Return a rescue plan.', maxTokens: 100,
};

describe('Fireworks client', () => {
  it('uses the verified Nexus model, structured output, and provider token usage', async () => {
    let captured: { url: string; init?: RequestInit } | undefined;
    const fetchImpl = async (url: string | URL | Request, init?: RequestInit) => {
      captured = { url: String(url), init };
      return new Response(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: '{"rationale":"Restore cooling.","actions":[]}' } }],
        usage: { prompt_tokens: 120, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 20 } },
      }), { status: 200 });
    };
    const client = createFireworksClient({ apiKey: 'test-secret', fetchImpl: fetchImpl as typeof fetch });
    const response = await client.complete(request);
    const body = JSON.parse(String(captured?.init?.body));
    expect(captured?.url).toBe('https://api.fireworks.ai/inference/v1/chat/completions');
    expect(body.model).toBe('glm-latest');
    expect(body.response_format.type).toBe('json_schema');
    expect(response.usage).toEqual({ inputTokens: 120, cachedInputTokens: 20, outputTokens: 30 });
  });

  it('does not include the API key in upstream error messages', async () => {
    const client = createFireworksClient({
      apiKey: 'test-secret',
      fetchImpl: (async () => new Response('unauthorized', { status: 401 })) as typeof fetch,
    });
    const failure = await client.complete(request).catch((error) => error);
    expect(failure).toBeInstanceOf(FireworksError);
    expect(failure.message).toContain('401');
    expect(failure.message).not.toContain('test-secret');
  });
});
