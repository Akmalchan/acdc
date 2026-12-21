import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Optional, in-memory-only Nexus key fallback shared in behavior with the server. */
export const DEFAULT_SETTINGS_PATH = join(homedir(), '.claude', 'settings.json');

export function readApiKeyHelperCommand(settingsPath = DEFAULT_SETTINGS_PATH): string {
  if (!existsSync(settingsPath)) throw new Error('apiKeyHelper: settings file not found');
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(settingsPath, 'utf8'));
  } catch {
    throw new Error('apiKeyHelper: settings file is not valid JSON');
  }
  const command = (parsed as { apiKeyHelper?: unknown } | null)?.apiKeyHelper;
  if (typeof command !== 'string' || !command.trim()) {
    throw new Error('apiKeyHelper: no apiKeyHelper command is configured');
  }
  return command;
}

export function runApiKeyHelper(command: string): string {
  const result = spawnSync(command, { shell: true, encoding: 'utf8', timeout: 15_000 });
  if (result.error) throw new Error('apiKeyHelper command could not be executed');
  if (result.status !== 0) throw new Error(`apiKeyHelper command exited with status ${result.status}`);
  const key = (result.stdout ?? '').trim();
  if (!key) throw new Error('apiKeyHelper command produced an empty key');
  if (/[\r\n\0]/.test(key)) throw new Error('apiKeyHelper command produced a multi-line value');
  return key;
}

let helperKey: string | undefined;

/** Resolve a key without logging or persisting helper output. */
export function loadFireworksKey(envKey = process.env.FIREWORKS_API_KEY): string | null {
  const configured = envKey?.trim();
  if (configured) return configured;
  if (process.env.NEXUS_KEY_HELPER !== '1') return null;
  helperKey ??= runApiKeyHelper(readApiKeyHelperCommand());
  return helperKey;
}
