import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

/**
 * Headless verification of the 3D live twin scene: screenshots of the normal,
 * incident and recovered states into apps/web/artifacts/, view presets, layer
 * toggles, FPS samples and console error capture.
 */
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
  if (message.type() === 'error' && !/favicon|404/.test(message.text())) errors.push(`console: ${message.text()}`);
});

const shot = async (name) => {
  await page.screenshot({ path: `${outDir}${name}.png` });
  console.log('shot', name);
};
const peak = async () => Number(await page.locator('.primary-metric strong').first().innerText());
const fps = async (ms = 2500) =>
  page.evaluate(
    (duration) =>
      new Promise((resolve) => {
        let frames = 0;
        const start = performance.now();
        const tick = (now) => {
          frames++;
          if (now - start >= duration) resolve((frames * 1000) / (now - start));
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    ms,
  );

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.locator('.loading-twin').waitFor({ state: 'detached', timeout: 45_000 });
  await page.waitForTimeout(1100);

  // 1. Normal state (early in the run, before the reference hall heats up)
  const baseline = await peak();
  const fpsNormal = await fps(2000);
  await shot('scene-normal');
  await page.screenshot({ path: `${outDir}scene-normal-full.png`, fullPage: true });

  // 2. Incident: trip the chiller as early as possible so the rise is clear.
  await page.getByRole('button', { name: /TRIP CHILLER|REPLAY FAILURE/ }).first().click();
  await page.locator('.incident-banner').waitFor({ timeout: 10_000 });
  await page.waitForFunction((start) => Number(document.querySelector('.primary-metric strong')?.textContent) > start + 8, baseline, { timeout: 90_000 });
  await page.waitForTimeout(500);
  const failurePeak = await peak();
  const fpsIncident = await fps(1500);
  await shot('scene-incident');
  await page.getByRole('button', { name: 'Slice 1.2 m' }).click();
  await page.waitForTimeout(700);
  await shot('scene-incident-slice');
  await page.getByRole('button', { name: 'Slice 1.2 m' }).click();
  await page.getByRole('button', { name: 'Top down' }).click();
  await page.waitForTimeout(1500);
  await shot('scene-incident-top');
  await page.getByRole('button', { name: 'Overview' }).click();
  await page.waitForTimeout(1500);

  // 3. Recovered: approve the winning plan.
  await page.locator('.winner-card').waitFor({ timeout: 150_000 });
  const peakAtApprove = await peak();
  await page.getByRole('button', { name: /APPROVE & APPLY PLAN/i }).click();
  await page.locator('.recovery-banner').waitFor({ timeout: 10_000 });
  await page.waitForFunction((hot) => Number(document.querySelector('.primary-metric strong')?.textContent) <= hot - 10, peakAtApprove, { timeout: 90_000 });
  await page.waitForTimeout(500);
  const fpsRecovered = await fps(1500);
  const recovered = await peak();
  await shot('scene-recovered');

  // 4. View presets and layer toggles on the settled state.
  await page.getByRole('button', { name: 'Cold aisle' }).click();
  await page.waitForTimeout(1500);
  await shot('scene-cold-aisle');
  await page.getByRole('button', { name: 'Hot aisle' }).click();
  await page.waitForTimeout(1500);
  await shot('scene-hot-aisle');
  await page.getByRole('button', { name: 'Overview' }).click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Iso 32 °C' }).click();
  await page.waitForTimeout(800);
  await shot('scene-iso');
  await page.getByRole('button', { name: 'Iso 32 °C' }).click();

  console.log(
    JSON.stringify(
      {
        fpsNormal: Number(fpsNormal.toFixed(1)),
        fpsIncident: Number(fpsIncident.toFixed(1)),
        fpsRecovered: Number(fpsRecovered.toFixed(1)),
        baseline,
        failurePeak,
        recovered,
        errors,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
