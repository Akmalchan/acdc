import { chromium } from 'playwright';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const baseUrl = process.env.VERIFY_URL ?? 'http://127.0.0.1:5180/verify.html';
const artifacts = new URL('../artifacts/', import.meta.url).pathname;
await mkdir(artifacts, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1, acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});

const shot = async (name) => page.screenshot({ path: path.join(artifacts, name) });
const text = async (selector) => (await page.locator(selector).first().innerText()).trim();
const statValue = async (label) => {
  const card = page.locator('.rb-stats > div', { hasText: label }).first();
  return (await card.locator('strong').innerText()).replace(/\s+/g, ' ').trim();
};

const report = {};
try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.locator('#open-builder').click();
  await page.locator('.rb-shell').waitFor({ timeout: 15_000 });
  await page.waitForTimeout(400);
  await shot('builder-default.png');

  report.initial = {
    racks: await statValue('Racks'),
    itLoad: await statValue('IT load'),
    units: await statValue('Air units'),
    tiles: await statValue('Tiles / returns'),
  };

  // 1. Rack geometry changes the layout preview.
  await page.getByLabel('Rack spacing · cm').fill('80');
  await page.getByLabel('Rows', { exact: true }).fill('2');
  await page.waitForTimeout(150);
  report.afterSpacingAndRows = { racks: await statValue('Racks') };

  // 2. Per-row preset + utilization + priority.
  await page.getByLabel('Row 1 machine preset').selectOption('gb300_liquid');
  await page.getByLabel('Row 1 utilization').fill('90');
  await page.getByLabel('Row 1 priority').selectOption('critical');
  await page.waitForTimeout(150);
  report.afterRowPreset = { liquid: await statValue('Liquid share'), itLoad: await statValue('IT load') };

  // 3. Containment + raised floor.
  await page.locator('.rb-config select').filter({ has: page.locator('option[value="cold"]') }).selectOption('cold');
  await page.waitForTimeout(150);
  report.containmentRects = await page.locator('.rb-containment').count();

  // 4. Weather via /api/weather.
  await page.locator('.rb-config select').filter({ has: page.locator('option[value="aurora"]') }).selectOption('aurora');
  await page.getByLabel('Date').fill('2025-11-27');
  await page.getByRole('button', { name: /Fetch real weather/i }).click();
  await page.locator('.rb-weather').waitFor({ timeout: 30_000 });
  await page.waitForTimeout(200);
  report.weather = {
    head: await text('.rb-weather-head'),
    outdoorTemp: await page.getByLabel('Outdoor temperature').inputValue(),
    hours: await page.locator('.rb-hour').count(),
    readout: await text('.rb-readout strong'),
  };
  // pick hottest hour explicitly
  await page.locator('.rb-hour.active').click();
  report.weather.selectedTemp = await page.getByLabel('Outdoor temperature').inputValue();
  await shot('builder-edited.png');

  // 5. Placement tools: CRAH, tile, return, CDU, chiller, rack; then inspector edits.
  const plan = page.locator('.rb-plan svg');
  const box = await plan.boundingBox();
  const clickPlan = async (fx, fy) => {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.waitForTimeout(120);
  };
  const before = {
    units: await page.locator('.rb-unit').count(),
    supplyVents: await page.locator('.rb-vent-supply').count(),
    returnVents: await page.locator('.rb-vent-return').count(),
    cdus: await page.locator('.rb-cdu').count(),
    chillers: await page.locator('.rb-chiller').count(),
    racks: await page.locator('.rb-rack').count(),
  };
  await page.getByRole('button', { name: 'CRAH / CRAC', exact: true }).click();
  await clickPlan(0.5, 0.52);
  await page.getByRole('button', { name: 'Perforated tile', exact: true }).click();
  await clickPlan(0.3, 0.55);
  await page.getByRole('button', { name: 'Return grille', exact: true }).click();
  await clickPlan(0.7, 0.55);
  await page.getByRole('button', { name: 'CDU', exact: true }).click();
  await clickPlan(0.55, 0.7);
  await page.getByRole('button', { name: 'Chiller', exact: true }).click();
  await clickPlan(0.1, 0.08);
  await page.getByRole('button', { name: 'Rack', exact: true }).click();
  await clickPlan(0.5, 0.75);
  await page.waitForTimeout(200);
  report.placement = {
    before,
    after: {
      units: await page.locator('.rb-unit').count(),
      supplyVents: await page.locator('.rb-vent-supply').count(),
      returnVents: await page.locator('.rb-vent-return').count(),
      cdus: await page.locator('.rb-cdu').count(),
      chillers: await page.locator('.rb-chiller').count(),
      racks: await page.locator('.rb-rack').count(),
    },
  };

  // Raised floor off removes the automatic cold-aisle tiles; back on restores them.
  const raisedToggle = page.locator('.rb-toggle-row label', { hasText: 'Raised-floor' }).locator('input');
  await raisedToggle.uncheck();
  await page.waitForTimeout(150);
  report.raisedFloorOff = { supplyVents: await page.locator('.rb-vent-supply').count() };
  await raisedToggle.check();
  await page.waitForTimeout(150);
  report.raisedFloorOn = { supplyVents: await page.locator('.rb-vent-supply').count() };

  // Remove tool: remove the extra tile we placed, then restore it.
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.locator('.rb-vent-supply').last().click({ force: true });
  await page.waitForTimeout(150);
  report.removeTool = { supplyVents: await page.locator('.rb-vent-supply').count() };

  // Inspector: select the freshly placed extra rack.
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.locator('.rb-rack').last().click({ force: true });
  await page.waitForTimeout(150);
  report.inspector = { title: await text('.rb-form-title strong') };
  await page.locator('.rb-form select').first().selectOption('b200_air');
  await page.waitForTimeout(100);
  // Select first air unit via select tool and edit setpoint + model + fan.
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.locator('.rb-unit').first().click({ force: true });
  await page.waitForTimeout(150);
  report.inspector.unitTitle = await text('.rb-form-title strong');
  await page.locator('.rb-form select').first().selectOption('crah_14');
  await page.locator('.rb-form input[type="number"]').first().fill('19');
  await page.locator('.rb-form input[type="range"]').first().fill('130');
  await page.waitForTimeout(150);
  report.inspector.unitTitleAfter = await page.locator('.rb-unit title').first().textContent();

  // Redundancy + economizer.
  await page.locator('.rb-config select').filter({ has: page.locator('option[value="2N"]') }).selectOption('2N');
  await page.locator('.rb-toggle-row label', { hasText: 'Economizer' }).locator('input').check();
  await page.waitForTimeout(150);
  report.plant = { rows: await page.locator('.rb-plant-row').allInnerTexts() };

  // 6. Save JSON, then load it back.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Save JSON/i }).click(),
  ]);
  const savedPath = path.join(artifacts, 'saved-floor.json');
  await download.saveAs(savedPath);
  const saved = JSON.parse(await readFile(savedPath, 'utf8'));
  report.saved = {
    format: saved.format,
    hasLayout: Boolean(saved.layout?.room),
    layoutRacks: saved.layout.racks.length,
    layoutUnits: saved.layout.airUnits.length,
    layoutOutdoor: saved.layout.outdoorTempC,
    layoutVents: saved.layout.vents.length,
    layoutChillers: saved.layout.chillers.map((c) => `${c.id}:${c.status}:${c.capacityKw}`),
    layoutContainment: saved.layout.containment.length,
    firstRack: saved.layout.racks[0],
    tileVent: saved.layout.vents.find((v) => v.kind === 'supply'),
    returnVent: saved.layout.vents.find((v) => v.kind === 'return'),
    unit0: saved.layout.airUnits[0],
  };
  // change something, then load the saved file back
  await page.getByLabel('Rack spacing · cm').fill('20');
  await page.locator('.rb-header input[type="file"]').setInputFiles(savedPath);
  await page.waitForTimeout(400);
  report.loaded = {
    notice: await text('.rb-notice'),
    spacing: await page.getByLabel('Rack spacing · cm').inputValue(),
    racks: await statValue('Racks'),
    outdoor: await page.getByLabel('Outdoor temperature').inputValue(),
  };
  await shot('builder-edited.png');

  // 7. Apply to twin (harness shows the Layout the builder produced).
  await page.getByRole('button', { name: /BUILD & RUN TWIN/i }).click();
  await page.waitForTimeout(300);
  report.applied = await text('#applied');

  // 8. Proof screen.
  await page.locator('#open-proof').click();
  await page.locator('.pr-shell').waitFor({ timeout: 15_000 });
  await page.locator('.pr-kpi').first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(400);
  await shot('proof-benchmark.png');
  report.proof = {
    kpis: await page.locator('.pr-kpi').allInnerTexts(),
    chartTitles: await page.locator('.pr-card-head h3').allInnerTexts(),
    runMeta: await text('.pr-run-meta'),
    warning: await text('.pr-warning'),
    losses: await page.locator('.pr-loss-list li').allInnerTexts(),
    failureRows: await page.locator('.pr-card-wide tbody tr').count(),
    worstRows: await page.locator('.pr-two-col .pr-table tbody tr').count(),
  };
  await page.locator('.pr-scroll').evaluate((element) => { element.scrollTop = 620; });
  await page.waitForTimeout(250);
  await shot('proof-benchmark-charts.png');
  await page.locator('.pr-scroll').evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await page.waitForTimeout(250);
  await shot('proof-benchmark-bottom.png');

  // 9. Ghost replay (bench scenario).
  await page.getByRole('tab', { name: /Ghost replay/i }).click();
  await page.locator('.gr-canvas').first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(2500);
  await shot('ghost-replay-running.png');
  await page.locator('.gr-check').waitFor({ timeout: 90_000 });
  await page.getByLabel('Replay time').fill('1800');
  await page.waitForTimeout(400);
  report.ghostBench = {
    meta: await text('.gr-scenario-meta'),
    recorded: await page.locator('.gr-recorded > div').allInnerTexts(),
    check: await text('.gr-check'),
    scenario: await page.getByLabel('Bench scenario').inputValue(),
    timelineText: await text('.gr-timeline-readout'),
  };
  await page.waitForTimeout(400);
  await shot('ghost-replay-end.png');

  // 10. Ghost replay on current floor.
  await page.getByRole('button', { name: 'Current floor', exact: true }).click();
  await page.locator('.gr-scenario-meta', { hasText: 'Chiller trip on the current floor' }).waitFor({ timeout: 15_000 });
  await page.locator('.gr-status.running').waitFor({ timeout: 15_000 });
  await page.locator('.gr-status.done').waitFor({ timeout: 90_000 });
  await page.waitForTimeout(600);
  await page.getByLabel('Replay time').fill('1800');
  await page.waitForTimeout(400);
  report.ghostFloor = {
    meta: await text('.gr-scenario-meta'),
    badges: await page.locator('.gr-badge').allInnerTexts(),
    timelineText: await text('.gr-timeline-readout'),
  };
  await shot('ghost-floor.png');

  report.errors = errors;
  console.log(JSON.stringify(report, null, 2));
  if (errors.length) {
    console.error(`Browser errors:\n${errors.join('\n')}`);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
