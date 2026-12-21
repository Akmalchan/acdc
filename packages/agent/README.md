# AC/DC agent

Four verified Fireworks model IDs × four personas run concurrently. Every response is parsed as JSON, checked with strict zod schemas, checked against current equipment IDs, then evaluated with `@acdc/sim`. If no plan is safe, the four lowest-scoring plans each receive two repair attempts in parallel.

Model IDs and prices are sourced from:

- https://docs.fireworks.ai/serverless/serverless-modes
- https://docs.fireworks.ai/serverless/pricing
- https://fireworks.ai/models/fireworks/minimax-m3p1-flash

Per-lane `latencyMs` measures only the completion request; `scoringMs` separately measures validation and physics. Costs use provider token usage when available. Missing usage produces `costUsd: null`, never a fabricated estimate. Offline mock usage is explicitly labeled `source: "mock"`.
