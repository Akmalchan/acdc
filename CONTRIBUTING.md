# Contributing to AC/DC

Thanks for helping. AC/DC is a safety tool, so the bar is: **every claim measured, every plan verified, a human approves.**

## Setup

```bash
npm install
npm test                                  # solver, agent, bench, real-incident tests
npm run dev -w @acdc/web                  # twin at http://localhost:5173
npm start -w @acdc/server                 # race server on :8787 (mock planner without FIREWORKS_API_KEY)
```

Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) first.

## Rules

- **Never commit keys.** The Fireworks key lives in memory only; `.env` files stay out of git.
- **New actions** go in `packages/sim/src/actions.ts`, the Zod plan schema in `packages/agent/src/schema.ts`, and need a test that proves the physics responds.
- **Solver changes** must keep the energy-conservation and mixing tests green and re-run `npm run stress`.
- **Benchmark numbers are generated**, never hand-edited: `bench/REPORT.md` comes from `npm run report -w @acdc/bench`. Do not touch the frozen held-out scenarios; add new ones to a new split.
- **Human approval stays.** No change may apply a plan to the hall without an explicit operator action.

## Pull requests

Keep them small, include before/after numbers for anything performance- or benchmark-related, and run `npm run typecheck` and `npm test` before opening one.
