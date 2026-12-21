/**
 * Nexus aliases verified with live structured-output calls on 2026-12-20.
 * Prices are the published Fireworks rates in USD per one million tokens:
 * https://docs.fireworks.ai/serverless/pricing
 */
export interface ModelSpec {
  id: string;
  name: string;
  mode: 'ultra-fast' | 'fast' | 'standard';
  /** USD per one million tokens. */
  price: { input: number; cachedInput: number; output: number };
}

export const MODELS = [
  {
    id: 'glm-latest',
    name: 'GLM Latest',
    mode: 'standard',
    price: { input: 1.4, cachedInput: 0.26, output: 4.4 },
  },
  {
    id: 'kimi-k3p1-pro-ultrafast',
    name: 'Kimi K3.1 Pro Ultra-fast (Preview)',
    mode: 'ultra-fast',
    price: { input: 5, cachedInput: 0.5, output: 25 },
  },
  {
    id: 'glm-fast-latest',
    name: 'GLM Fast Latest',
    mode: 'fast',
    price: { input: 2.1, cachedInput: 0.39, output: 6.6 },
  },
  {
    id: 'minimax-m4',
    name: 'MiniMax M4',
    mode: 'standard',
    price: { input: 0.8, cachedInput: 0.05, output: 3.1 },
  },
] as const satisfies readonly ModelSpec[];
