import { z } from 'zod';
import { PlanJsonSchema } from './schema';
import type { ModelSpec } from './models';
import type { Persona } from './personas';
import type { RawUsage } from './usage';

export interface CompletionRequest {
  laneId: string;
  round: 1 | 2;
  model: ModelSpec;
  persona: Persona;
  system: string;
  user: string;
  maxTokens: number;
  signal?: AbortSignal;
}

export interface CompletionResponse {
  content: string;
  usage?: RawUsage;
  usageSource: 'provider' | 'mock';
}

export interface AgentClient {
  readonly mode: 'live' | 'mock';
  complete(request: CompletionRequest): Promise<CompletionResponse>;
}

const responseSchema = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().optional(),
    message: z.object({ content: z.string().nullable() }),
  })).min(1),
  usage: z.object({
    prompt_tokens: z.number().int().nonnegative(),
    completion_tokens: z.number().int().nonnegative(),
    prompt_tokens_details: z.object({ cached_tokens: z.number().int().nonnegative() }).optional(),
  }).optional(),
});

export class FireworksError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'FireworksError';
  }
}

export interface FireworksClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Minimal OpenAI-compatible client with bounded responses and explicit usage. */
export function createFireworksClient(options: FireworksClientOptions): AgentClient {
  if (!options.apiKey.trim()) throw new Error('FIREWORKS_API_KEY is required for live mode');
  const baseUrl = (options.baseUrl ?? 'https://api.fireworks.ai/inference/v1').replace(/\/$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 45_000;

  return {
    mode: 'live',
    async complete(request) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(new Error(`Fireworks timeout after ${timeoutMs} ms`)), timeoutMs);
      const onAbort = () => controller.abort(request.signal?.reason);
      if (request.signal?.aborted) onAbort();
      else request.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const response = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: request.model.id,
            messages: [
              { role: 'system', content: request.system },
              { role: 'user', content: request.user },
            ],
            temperature: 0.2,
            reasoning_effort: 'low',
            max_tokens: request.maxTokens,
            stream: false,
            response_format: {
              type: 'json_schema',
              json_schema: { name: 'rescue_plan', schema: PlanJsonSchema },
            },
          }),
          signal: controller.signal,
        });
        if (!response.ok) {
          const detail = (await response.text()).slice(0, 500);
          throw new FireworksError(`Fireworks HTTP ${response.status}: ${detail}`, response.status);
        }
        const parsed = responseSchema.safeParse(await response.json());
        if (!parsed.success) throw new FireworksError('Fireworks returned an invalid completion envelope');
        const choice = parsed.data.choices[0];
        if (choice.finish_reason === 'length') throw new FireworksError('Fireworks truncated the plan (finish_reason=length)');
        if (typeof choice.message.content !== 'string' || !choice.message.content.trim()) {
          throw new FireworksError('Fireworks returned empty plan content');
        }
        const usage = parsed.data.usage;
        return {
          content: choice.message.content,
          usageSource: 'provider',
          ...(usage ? { usage: {
            inputTokens: usage.prompt_tokens,
            cachedInputTokens: usage.prompt_tokens_details?.cached_tokens ?? 0,
            outputTokens: usage.completion_tokens,
          } } : {}),
        };
      } catch (error) {
        if (error instanceof FireworksError) throw error;
        throw new FireworksError(error instanceof Error ? error.message : String(error));
      } finally {
        clearTimeout(timeout);
        request.signal?.removeEventListener('abort', onAbort);
      }
    },
  };
}
