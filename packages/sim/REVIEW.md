# Hostile thermal-solver review

Scope: `PLAN.md` §0 and §2, all of `packages/sim`. Review stance: data-center thermal / CFD correctness, not code style. No public §2.8 API signatures or result shapes were changed, and no files outside `packages/sim` were edited.

## Verdict

The original suite was green while several important results were wrong. In particular, shedding every rack was a zero-GPU-loss rescue, liquid heat disappeared from reported heat totals, and shared return grilles could multiply heat removal. The original energy and rack-ΔT tests also partly test equations that the solver imposes directly; passing them is not independent CFD validation.

## Real bugs fixed

### 1. Deliberate load shedding and power caps were free in the score

**Original behavior:** `gpuMinutesLost` used only thermal `lostFraction`. `shed` set power to zero but left `lostFraction = 0`; `power_cap` likewise reduced power without recording compute loss. A plan could shed all IT load, remain thermally safe, and receive almost no compute penalty.

**Fix:** GPU-minute loss now includes shed racks (100%) and the capped fraction, combined with thermal throttling without double-counting. Shed/capped racks report `throttling` rather than a misleading `ok`. Thermal `lostFraction` remains separate so power is not capped twice.

**Regression:** `physicsRegression.test.ts` → `counts deliberate shed and power-cap compute loss in GPU-minutes`. One 8-GPU rack shed for one minute loses 8 GPU-minutes; a 50% cap loses 4.

The pre-existing rescue scenario now uses a 20 kW chiller rather than 60 kW. With correct compute accounting, the old mildly undersized case legitimately scored the late-failure do-nothing arm better than immediately shedding half the fleet; the stronger failure preserves that test's intended comparison without hiding the cost of shedding.

### 2. Liquid heat was omitted from heat accounting

**Original behavior:** `heatAddedJ`, snapshots, and timelines counted only `airPowerKw`, while liquid heat went into the CDU. `heatRemovedJ` likewise omitted CDU heat. For a mostly liquid rack, reported heat added could be close to zero while the coolant heated. Outcome fields named `heatAddedJ` therefore did not represent total IT heat.

**Fix:** room and outcome accumulators now include air + liquid heat and air + CDU removal. The air-only projection still uses air-boundary terms, while coolant storage uses `m·cp·ΔT`. Snapshot/timeline `heatAddedKw` now equals current total IT power.

**Regression:** `conserves combined air + coolant energy and reports total IT heat` checks

`heatAddedJ - heatRemovedJ = ΔH_air + Σ(m_coolant·cp·ΔT_coolant)`

to relative error `< 1e-9` on an undersized liquid plant, and checks reported total heat.

### 3. Shared return grilles double-counted return enthalpy

**Original behavior:** each air unit iterated over `qReturn[cell]`, which is already the sum of all attached units. Two units sharing a grille each consumed the combined flow, inflating return enthalpy and heat removal.

**Fix:** return enthalpy is integrated once per cell using the aggregated flow and local cell temperature. For an unshared multi-cell return this is algebraically identical to the old calculation; for a shared return it removes the multiplicity.

**Regression:** `does not double-count enthalpy when units share a return grille` compares accumulated heat removal with the sum of the two units' actual coil removal.

### 4. One-cell-wide grids could wrap stencil indices across boundaries

**Original behavior:** the trilinear base index was clamped to `n - 2`. For `n = 1` this produced `-1`; `idx(-1, y, z)` could alias a cell in another row. A departure point outside a wall could therefore sample unrelated air.

**Fix:** each one-cell axis now uses base 0 and fraction 0, so the stencil stays in that cell on that axis.

**Regression:** `keeps semi-Lagrangian stencils inside one-cell-wide grids` verifies every nonzero stencil weight references the original cell.

### 5. `fastForward` did not integrate the requested horizon

**Original behavior:** `round(minutes·60/dt)` could run long or short. A one-minute run with `dt = 7` executed 63 seconds while reporting `minutes: 1`.

**Fix:** execute `floor(horizon/dt)` full steps and one final remainder step. Timeline and all accumulators therefore cover exactly the requested horizon. Invalid `dt`, horizon, and sampling intervals are rejected.

**Regression:** `integrates exactly the requested horizon when dt does not divide it` finishes at minute 1 with `dt = 7`.

### 6. Unbalanced sealed rooms received an arbitrary hidden sink

**Original behavior:** after constructing sources, the residual was subtracted from the cell with largest `|q|`. With supply but no return, this invented a sink at an arbitrary location instead of enforcing a physical boundary condition.

**Fix:** a positive supply with no return path now throws a descriptive error. The small round-off residual correction remains for otherwise balanced problems, but a fundamentally unsolvable sealed-room layout is no longer silently changed.

**Regression:** `rejects supply into a sealed room instead of inventing a sink`.

### 7. An air unit with no return face could still cool the room

**Original behavior:** a unit backed against a wall used its supply face as its return. That gave zero net flow through the location but still ran the coil demand and global heat removal, i.e. cooling without a physical air path.

**Fix:** `createRoom` rejects air units unless both supply and return faces exist inside the room.

**Regression:** `rejects an air unit without a real return face`.

### 8. Direct `step` calls accepted invalid time steps

**Original behavior:** zero, negative, NaN, or infinite `dt` could corrupt state or produce nonphysical integration even though `fastForward` now validates its own options.

**Fix:** `step` requires finite `dt > 0` before mutating the room.

**Regression:** `rejects non-positive or non-finite solver time steps`, including verification that room time remains unchanged.

## Constants and source audit

- ASHRAE values are identified as **ASHRAE TC 9.9, Thermal Guidelines for Data Processing Environments, Fifth Edition (2021), Class A1**: recommended inlet 18–27 °C and allowable inlet 15–32 °C. The code correctly applies these at rack inlets.
- The old comment calling 16–18 °C an “ASHRAE recommended supply” was wrong. ASHRAE's envelope is at equipment inlets. The 18 °C supply default is now explicitly labelled an assumption.
- The old airflow comment claimed 2 m³/s was roughly 2,000–4,000 CFM; it is approximately **4,240 CFM**. The comment is corrected and the default is labelled an assumption.
- Generic chiller COP 4.0, 0.8%/K capacity derate, 42 °C rack shutdown, 50 °C coolant shutdown, 2,000 kg coolant inventory, and 0.02 m²/s effective diffusivity are assumptions, not universal vendor/ASHRAE limits. Comments now make the chiller COP and coolant-cp assumptions explicit.
- Hardware presets are plausible approximate classes, not exact product guarantees: DGX H100-class 700 W SXM GPU / roughly 10.2 kW per 8-GPU system; GB200/GB300 NVL72-class 72-GPU liquid racks. The preset source strings should not be represented as independent validation of every rack power/airflow choice.

## Important remaining model limitations

These are not silently fixed by a uniform energy offset and should be disclosed in any demo:

1. **This is not CFD-grade airflow.** Potential flow is inviscid and irrotational; it has no buoyancy, jet entrainment, turbulence model, pressure-based fan curves, or hot-aisle recirculation physics. Cell-centred central gradients are not exactly discretely divergence-free, and the fixed 200-iteration SOR cap has no final residual certificate.
2. **Semi-Lagrangian advection is non-conservative.** The uniform enthalpy projection enforces the global air balance but can alter local temperatures and can conceal advection/boundary errors. The original energy test passes partly by construction.
3. **The rack mixing test is partly imposed.** Exhaust temperature is assigned from `Tin + P/(ρ·cp·q)`, so checking that same ΔT is not an independent prediction of rack flow or mixing.
4. **Thermal inertia is incomplete.** Room air and a lumped coolant inventory are included; rack metal, cold plates, walls, floor, and IT thermal capacitance are not. Cooling-failure trip times are therefore not qualified predictions for a real facility.
5. **The liquid loop is a single lumped temperature.** There is no coolant flow/heat-transfer relation, cold-plate approach temperature, CDU approach, or per-loop hydraulic balancing. Pump percentages above 100% increase pump energy but not the capped heat-removal factor.
6. **Chiller behavior is a generic assumption, not a manufacturer map.** Do not use the COP/capacity curves for equipment selection or incident reconstruction without calibration.
7. **Return flows are globally rescaled to balance supply.** This makes the Neumann problem solvable but is not a pressure-network solution and can change the specified return split when layouts are unbalanced.

## Verification

Command run from repository root (the workspace-local Vitest config otherwise finds no tests):

```text
npx vitest run packages/sim/test
Test Files  4 passed (4)
Tests       28 passed (28)
48-rack 30-min fast-forward: 185 ms (5,120 cells)

npx tsc -p packages/sim/tsconfig.json --noEmit
passed
```

Performance requirement: `< 1 s`; measured **185 ms** in the final run on this machine. No `npm install` was run.
