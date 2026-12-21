# AC/DC server

```sh
npm start -w @acdc/server
curl -N -H 'content-type: application/json' \
  --data-binary @apps/server/examples/cme-race.json \
  http://localhost:8787/api/race
```

The server reads the repository-root `.env`. With `FIREWORKS_API_KEY` set it uses live Fireworks; without a key it deliberately uses deterministic offline mock plans. Set `FIREWORKS_MODE=live` to require a key, or `FIREWORKS_MODE=mock` to force offline mode. Mock token counts and costs are labeled `source: "mock"` and are not Fireworks measurements.

Optional fallback (off by default): if `FIREWORKS_API_KEY` is empty and `NEXUS_KEY_HELPER=1`, the server runs the `apiKeyHelper` command from `~/.claude/settings.json` once at startup and uses the key it prints. The key stays in memory only — it is never logged or written to disk. Leave `NEXUS_KEY_HELPER` unset (or anything other than `1`) to disable the fallback.

`POST /api/race` accepts `{ layout, incident?, horizonMinutes? }` and emits `lane_started`, `lane_plan`, `lane_scored`, `round_done`, and `winner` SSE events. Failed JSON/schema/equipment validation remains visible in `lane_plan`. If round one has no safe plan, eight repair lanes run; no third round is attempted.

`GET /api/weather?lat=41.8&lon=-88.4&date=2025-11-27` proxies Open-Meteo's historical archive with a bounded 24-hour cache.
