# Real incident reconstructions

Each JSON file is one preset floor. Facility layouts are not public and are
**assumed**; the failure type, date, outside weather and reported effects come
from the cited sources. Every file has:

- `layout` — a `packages/sim` `Layout`, loads with `createRoom(layout)`
- `incident` — the failure applied in the test (`failedChillerIds`, `startedChillerIds`, `horizonMinutes`)
- `timeline` — what happened and when, each entry pointing at a numbered `sources` entry
- `weather` — 24 hourly temperatures for that date and place from the Open-Meteo
  historical archive (ERA5), the API URL, and the hour used as `layout.outdoorTempC`
- `assumed` — every value that is an assumption, labeled as such
- `sources` — URLs for every fact used

| File | Event | Sources |
|---|---|---|
| `cme-chicago-2025.json` | CyrusOne CHI1, Aurora IL, Nov 27 2025: chiller plant failure, hall over 100 °F, CME trading halted 10 h (Bloomberg Dec 6 human-error claim noted as reported) | Fortune, CNBC, Bloomberg (headline only), Tom's Hardware (headline only) |
| `google-london-2022.json` | europe-west2-a, Jul 19 2022: two separate chiller unit failures during 38 °C heat | Google Cloud incident report, IT Pro |
| `azure-sydney-2023.json` | Australia East, Aug 30 2023: voltage sag faulted running chillers; standby failed to recover | iTnews, Network World (summaries of Microsoft's preliminary PIR), Azure status history pointer |
| `nvidia-superpod-reference.json` | Assumed heatwave drill on the DGX SuperPOD-style reference AI hall | NVIDIA DGX SuperPOD reference architecture (RA-11333-001 V11) |
| `legacy-air-hall.json` | Assumed drill on a legacy raised-floor air-cooled H100 room | Open-Meteo archive |

`test/real.test.ts` loads every file with `createRoom` and proves the failure
overheats the room: each baseline room is safe for 30 min, and after the
documented failure racks exceed the ASHRAE allowable inlet temperature.
