import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clientFromEnv, resetApiKeyHelperCacheForTests } from '../src/app';

const ENV_KEYS = ['FIREWORKS_API_KEY', 'FIREWORKS_MODE', 'NEXUS_KEY_HELPER'] as const;

let saved: Record<string, string | undefined>;
let tempDir: string;
let settingsPath: string;
let counterPath: string;

function withSettings(settings: unknown): string {
  writeFileSync(settingsPath, JSON.stringify(settings));
  return settingsPath;
}

/** A helper command that prints a key and records each execution. */
function countingHelperCommand(): string {
  const scriptPath = join(tempDir, 'helper.mjs');
  writeFileSync(
    scriptPath,
    `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(counterPath)}, 'x');\nprocess.stdout.write('fw-helper-key-123');\n`,
  );
  return `"${process.execPath}" "${scriptPath}"`;
}

beforeEach(() => {
  saved = {};
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  resetApiKeyHelperCacheForTests();
  tempDir = mkdtempSync(join(tmpdir(), 'acdc-keyhelper-'));
  settingsPath = join(tempDir, 'settings.json');
  counterPath = join(tempDir, 'runs.txt');
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetApiKeyHelperCacheForTests();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('NEXUS_KEY_HELPER fallback', () => {
  it('is off by default: no key and no flag gives mock mode without touching settings', () => {
    const client = clientFromEnv({ settingsPath: join(tempDir, 'missing.json') });
    expect(client.mode).toBe('mock');
  });

  it('prefers FIREWORKS_API_KEY from the environment and never runs the helper', () => {
    process.env.FIREWORKS_API_KEY = 'fw-env-key';
    process.env.NEXUS_KEY_HELPER = '1';
    const client = clientFromEnv({ settingsPath: join(tempDir, 'missing.json') });
    expect(client.mode).toBe('live');
  });

  it('runs the apiKeyHelper command once when enabled and the env key is empty', () => {
    withSettings({ apiKeyHelper: countingHelperCommand() });
    process.env.NEXUS_KEY_HELPER = '1';
    // Call twice: the helper must run only once (cached in memory afterwards).
    const first = clientFromEnv({ settingsPath });
    const second = clientFromEnv({ settingsPath });
    expect(first.mode).toBe('live');
    expect(second.mode).toBe('live');
    expect(readFileSync(counterPath, 'utf8')).toBe('x');
  });

  it('mock mode is never upgraded: FIREWORKS_MODE=mock skips the helper entirely', () => {
    process.env.FIREWORKS_MODE = 'mock';
    process.env.NEXUS_KEY_HELPER = '1';
    const client = clientFromEnv({ settingsPath: join(tempDir, 'missing.json') });
    expect(client.mode).toBe('mock');
  });

  it('fails with a clear message when no apiKeyHelper command is configured', () => {
    withSettings({ model: 'opus' });
    process.env.NEXUS_KEY_HELPER = '1';
    expect(() => clientFromEnv({ settingsPath })).toThrow(/no apiKeyHelper command/);
  });

  it('fails when the helper command exits non-zero, without leaking its output', () => {
    const node = process.execPath;
    withSettings({
      apiKeyHelper: `"${node}" -e "process.stdout.write('fw-secret-output'); process.exit(3)"`,
    });
    process.env.NEXUS_KEY_HELPER = '1';
    try {
      clientFromEnv({ settingsPath });
      expect.unreachable('clientFromEnv should have thrown');
    } catch (thrown) {
      expect(String(thrown)).toMatch(/exited with status 3/);
      expect(String(thrown)).not.toContain('fw-secret-output');
    }
  });

  it('fails when the helper prints an empty key', () => {
    const node = process.execPath;
    withSettings({ apiKeyHelper: `"${node}" -e "process.stdout.write('  ')"` });
    process.env.NEXUS_KEY_HELPER = '1';
    expect(() => clientFromEnv({ settingsPath })).toThrow(/empty key/);
  });

  it('live mode without any key source still fails explicitly', () => {
    process.env.FIREWORKS_MODE = 'live';
    expect(() => clientFromEnv({ settingsPath: join(tempDir, 'missing.json') })).toThrow(
      /FIREWORKS_MODE=live requires FIREWORKS_API_KEY/,
    );
  });
});
