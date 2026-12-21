import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateScenarioSuite } from './scenarios';

export const BENCH_ROOT = fileURLToPath(new URL('..', import.meta.url));
export const DEV_FILE = path.join(BENCH_ROOT, 'scenarios', 'dev.json');
export const HELD_OUT_FILE = path.join(BENCH_ROOT, 'scenarios', 'held-out.json');
export const FROZEN_FILE = path.join(BENCH_ROOT, 'FROZEN.txt');

export function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function generateAndFreeze(): { heldOutSha256: string; alreadyFrozen: boolean } {
  if (existsSync(FROZEN_FILE)) {
    const frozen = readFileSync(FROZEN_FILE, 'utf8');
    const match = /^SHA-256:\s*([0-9a-f]{64})$/m.exec(frozen);
    if (!match) throw new Error(`${FROZEN_FILE} does not contain a SHA-256 line`);
    if (!existsSync(HELD_OUT_FILE)) throw new Error('Frozen held-out scenario file is missing');
    const actual = sha256(readFileSync(HELD_OUT_FILE));
    if (actual !== match[1]) throw new Error(`Held-out file hash mismatch: expected ${match[1]}, got ${actual}`);
    console.log(`Held-out split verified: ${actual}`);
    return { heldOutSha256: actual, alreadyFrozen: true };
  }
  if (existsSync(DEV_FILE) || existsSync(HELD_OUT_FILE)) {
    throw new Error('Scenario files exist without FROZEN.txt; refusing to overwrite an unrecorded split');
  }
  const { dev, heldOut } = generateScenarioSuite();
  mkdirSync(path.dirname(HELD_OUT_FILE), { recursive: true });
  const devJson = `${JSON.stringify(dev, null, 2)}\n`;
  const heldOutJson = `${JSON.stringify(heldOut, null, 2)}\n`;
  writeFileSync(DEV_FILE, devJson, { flag: 'wx' });
  writeFileSync(HELD_OUT_FILE, heldOutJson, { flag: 'wx' });
  const heldOutSha256 = sha256(heldOutJson);
  const frozen = [
    '# Frozen benchmark split — generated before the first benchmark test run.',
    `Generator seed: ${heldOut.generatorSeed}`,
    `Held-out file: ${path.relative(BENCH_ROOT, HELD_OUT_FILE)}`,
    `Held-out scenarios: ${heldOut.count}`,
    `SHA-256: ${heldOutSha256}`,
    `Frozen at: ${new Date().toISOString()}`,
    'Do not edit or regenerate the held-out file. Prompt tuning is restricted to scenarios/dev.json.',
    '',
  ].join('\n');
  writeFileSync(FROZEN_FILE, frozen, { flag: 'wx' });
  console.log(`Generated ${dev.count} dev and ${heldOut.count} held-out scenarios.`);
  console.log(`Frozen held-out SHA-256: ${heldOutSha256}`);
  return { heldOutSha256, alreadyFrozen: false };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) generateAndFreeze();
