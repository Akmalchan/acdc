import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const baseUrl = process.env.WEB_URL ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error' && /THREE|shader|WebGL|worker/i.test(message.text())) errors.push(message.text());
});
const peak = async () => Number(await page.locator('.primary-metric strong').innerText());

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.locator('.loading-twin').waitFor({ state: 'detached', timeout: 30_000 });

  // Exercise the builder rather than relying only on the initial preset.
  await page.getByRole('button', { name: /Build floor/i }).click();
  await page.getByLabel('Rack spacing · cm').fill('45');
  await page.getByRole('button', { name: /BUILD & RUN TWIN/i }).click();
  await page.locator('.loading-twin').waitFor({ state: 'detached', timeout: 30_000 });
  await page.waitForTimeout(1200);
  const baseline = await peak();

  await page.getByRole('button', { name: /TRIP CHILLER/i }).click();
  await page.locator('.incident-banner').waitFor({ timeout: 10_000 });
  await page.waitForFunction((start) => Number(document.querySelector('.primary-metric strong')?.textContent) > start + 3, baseline, { timeout: 60_000 });
  await page.locator('.lane').nth(15).waitFor({ timeout: 10_000 });
  await page.locator('.winner-card').waitFor({ timeout: 120_000 });
  const failurePeak = await peak();
  const laneCount = await page.locator('.lane').count();
  await mkdir(new URL('../artifacts/', import.meta.url), { recursive: true });
  await page.screenshot({ path: new URL('../artifacts/incident-race.png', import.meta.url).pathname, fullPage: true });

  await page.getByRole('button', { name: /APPROVE & APPLY PLAN/i }).click();
  await page.locator('.recovery-banner').waitFor({ timeout: 10_000 });
  await page.waitForFunction((start) => Number(document.querySelector('.primary-metric strong')?.textContent) <= start + 1.5, baseline, { timeout: 90_000 });
  const recovered = await peak();
  await page.screenshot({ path: new URL('../artifacts/recovered.png', import.meta.url).pathname, fullPage: true });

  if (laneCount !== 16) throw new Error(`Expected 16 lanes, got ${laneCount}`);
  if (errors.length) throw new Error(`Browser errors:\n${errors.join('\n')}`);
  console.log(JSON.stringify({ ok: true, baseline, failurePeak, laneCount, recovered, screenshots: ['artifacts/incident-race.png', 'artifacts/recovered.png'] }, null, 2));
} finally {
  await browser.close();
}
