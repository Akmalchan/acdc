# Visual makeover spec (Step 4b)

Goal: the live twin must read like a professional data-center CFD tool (Cadence Reality DC / 6SigmaDC / NVIDIA Omniverse DC twin) in one glance — not blobby particle clouds and unlabeled boxes. A data-center engineer must instantly see racks, air units, cold aisles, hot aisles and how air moves.

## Scene (procedural, license-clean — no downloaded models)
- **Room shell:** dark neutral floor, faint see-through walls, ceiling plane with recessed light strips, thin outlines.
- **Raised floor:** visible 0.6 m tile grid. **Perforated tiles** in cold aisles are lighter with a hole pattern and show a small upward arrow/cone each; arrow length scales with tile flow, label m³/s on hover.
- **Racks:** instanced cabinets 0.6 × 1.2 × 2.2 m, matte dark grey. Front = mesh door texture (canvas-generated grille) with U-slot lines and a column of small blinking status LEDs; rear = darker with cable/fan pattern. Front face tinted by inlet temperature. Name tag above each rack, e.g. `A07 · 24.3 °C`, colored green / amber / red against ASHRAE 27 °C recommended and 32 °C allowable.
- **CRAH units:** clearly different — larger light-grey/white boxes with a top return grille and front fan grilles with **spinning fans**; label `CRAH-01 · 18 °C supply · 92%`. Failed units: fans stop, label turns red.
- **Floor labels:** "COLD AISLE" / "HOT AISLE" painted on the floor.
- **Chiller plant + CDUs:** small schematic outside the hall (or in the side panel) with pipes; failed chiller shown red.

## Airflow (the money shot)
- **USER'S CHOSEN LOOK: anvaka/fieldplay (MIT, https://github.com/anvaka/fieldplay).** Dense GPU particles leaving thin glowing fading trails that follow the velocity field exactly, so it looks calculated, not like soft fluid. Match that look: many small particles (50k+), additive blending, short trails, color by local temperature, speed shown by trail length. Skip blobby/soft-smoke styles. The 2D smoke option below is now low priority.
- Replace cloud particles with **animated streamlines**: thin semi-transparent ribbons/lines (THREE.MeshLine-style or custom line shader) integrated with RK4 through the solver's velocity field.
- **Seeding:** from perforated tiles (cold, blue) and rack exhausts (hot, orange/red). Story must be visible: cold air rises from floor tiles → into rack fronts → out the backs hot → rises → curls over to CRAH returns. Recirculation over rack tops / row ends visible when it happens.
- **Animation:** moving dashes/pulses along lines (flow direction readable). Recompute streamlines when the velocity field changes (fan change, failure); color updates every frame from the temperature grid.
- Reference technique: anvaka/fieldplay (MIT) GPU advection with ping-pong textures + fading trails; anvaka/streamlines (MIT) evenly-spaced seeding idea. Do not copy AGPL code.
- **Optional toggles:** horizontal temperature **slice plane** at 1.2 m (Data3DTexture + colormap shader, 70% opacity, isotherm lines); **hot-air iso-surface** at 32 °C (marching cubes) instead of particles — looks more credible than particles.

## Color and legend
- One temperature colormap everywhere (blue → cyan → green → yellow → red), fixed range 16–45 °C, legend with °C, ASHRAE band 18–27 °C marked on the legend.

## Interaction
- Good default camera (¾ view down the cold aisle). Orbit, plus buttons: Overview / Cold aisle / Hot aisle / Top down.
- Hover a rack → card with inlet, exhaust, kW, utilization, state. Hover a CRAH → airflow, supply temp, capacity used.
- Side panel: hot-spots list (top 5 racks), supply/return temperature mini-chart over time.

## Performance
- 60 fps on a MacBook at the default room. Instancing for racks/tiles, one draw call for streamlines where possible.

## Honesty
- Small footer note: "Screening-level fast-fluid-dynamics model (semi-Lagrangian, same class as published FFD data-center models). Not CFD-certified." Link packages/sim/REVIEW.md.

## Optional second view: 2D top-down "smoke" mode
A toggle that shows a top-down 2D view of the hall as glowing smoke (Jos Stam stable-fluids style), colored by temperature, driven by the same solver fields (velocity + temperature slice at 1.2 m). Reference projects (check each license before borrowing anything; never copy AGPL):
- PavelDoGreat/WebGL-Fluid-Simulation (WebGL, stable fluids, famous look)
- kishimisu/WebGPU-Fluid-Simulation (WebGPU, Jos Stam method)
- bandinopla/threejs-fluid-simulation (three.js smoke via shaders, WebGL + WebGPU/TSL)
- matsuoka-601/webgpu-ocean (MIT, 3D MLS-MPM particles, ~100k particles real-time)
Do this only after the 3D makeover above is done.
