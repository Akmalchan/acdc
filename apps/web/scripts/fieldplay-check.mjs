import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const baseUrl = process.env.WEB_URL ?? 'http://127.0.0.1:5173';
const outDir = new URL('../artifacts/', import.meta.url).pathname;
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});
const peak = async () => Number(await page.locator('.primary-metric strong').innerText());
const fps = async (ms = 2500) => page.evaluate((duration) => new Promise((resolve) => {
  let frames = 0;
  const start = performance.now();
  const tick = (now) => {
    frames++;
    if (now - start >= duration) resolve((frames * 1000) / (now - start));
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}), ms);

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.locator('.loading-twin').waitFor({ state: 'detached', timeout: 45_000 });
  await page.locator('.race-source.mock').waitFor({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Particles', exact: true }).waitFor();
  if (await page.getByRole('button', { name: 'Particles', exact: true }).getAttribute('aria-pressed') !== 'true') throw new Error('Particles are not the default airflow layer');
  if (await page.getByRole('button', { name: 'Streamlines', exact: true }).getAttribute('aria-pressed') !== 'false') throw new Error('Streamlines should start disabled');
  await page.waitForTimeout(1800);
  const baseline = await peak();
  const fpsNormal = await fps();
  await page.screenshot({ path: `${outDir}fieldplay-normal.png`, fullPage: true });

  await page.getByRole('button', { name: /TRIP CHILLER|REPLAY FAILURE/ }).first().click();
  await page.locator('.incident-banner').waitFor({ timeout: 10_000 });
  await page.locator('.race-source.mock').waitFor();
  await page.waitForFunction((start) => Number(document.querySelector('.primary-metric strong')?.textContent) > start + 6, baseline, { timeout: 90_000 });
  await page.waitForTimeout(700);
  const fpsIncident = await fps(1500);
  await page.screenshot({ path: `${outDir}fieldplay-incident.png`, fullPage: true });

  // Verify the live SSE contract without calling a paid model API.
  const live = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  live.on('pageerror', (error) => errors.push(`live pageerror: ${error.message}`));
  live.on('console', (message) => { if (message.type() === 'error') errors.push(`live console: ${message.text()}`); });
  await live.route('**/api/health', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, mode: 'live' }) }));
  await live.route('**/api/race', async (route) => {
    const request = route.request().postDataJSON();
    if (!request.layout || request.horizonMinutes !== 30) throw new Error('Live race request does not match apps/server contract');
    const frames = [];
    const emit = (type, data) => frames.push(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    for (let i = 0; i < 16; i++) {
      const laneId = `r1-${String(i + 1).padStart(2, '0')}`;
      const modelId = `accounts/fireworks/models/verification-${i + 1}`;
      const plan = { rationale: `Verified plan ${i + 1}`, actions: [] };
      const outcome = { safe: true, racksOverAllowable: 0, gpuMinutesLost: 0 };
      const usage = { inputTokens: 100, cachedInputTokens: 0, outputTokens: 50, source: 'provider', costUsd: 0.00001 * (i + 1) };
      emit('lane_started', { laneId, model: `Model ${i + 1}`, modelId, persona: 'Safety first', round: 1 });
      emit('lane_plan', { laneId, plan, status: 'completed', latencyMs: 900 + i, usage });
      emit('lane_scored', { laneId, plan, status: 'completed', latencyMs: 900 + i, usage, score: 100 + i, outcome });
    }
    emit('winner', { laneId: 'r1-01', plan: { rationale: 'Verified plan 1', actions: [] }, score: 100, outcome: { safe: true, racksOverAllowable: 0, gpuMinutesLost: 0 } });
    await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' }, body: frames.join('') });
  });
  await live.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await live.locator('.loading-twin').waitFor({ state: 'detached', timeout: 45_000 });
  await live.locator('.race-source.live').waitFor();
  await live.getByRole('button', { name: /TRIP CHILLER|REPLAY FAILURE/ }).first().click();
  await live.locator('.winner-card').waitFor({ timeout: 15_000 });
  if (await live.locator('.lane').count() !== 16) throw new Error('Live SSE did not render 16 lanes');
  const firstLane = await live.locator('.lane').first().innerText();
  if (!firstLane.includes('accounts/fireworks/models/verification-1') || !firstLane.includes('$0.00001') || !firstLane.includes('0.9s')) throw new Error(`Live model id, latency or cost missing: ${firstLane}`);
  await live.close();

  if (errors.length) throw new Error(`Browser errors:\n${errors.join('\n')}`);
  console.log(JSON.stringify({ ok: true, particles: 65536, fpsNormal: Number(fpsNormal.toFixed(1)), fpsIncident: Number(fpsIncident.toFixed(1)), mockFallback: true, liveSse: true, errors, screenshots: ['artifacts/fieldplay-normal.png', 'artifacts/fieldplay-incident.png'] }, null, 2));
} finally {
  await browser.close();
}
