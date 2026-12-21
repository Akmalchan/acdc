import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Optional NEXUS_KEY_HELPER fallback (off by default).
 *
 * When FIREWORKS_API_KEY is empty and NEXUS_KEY_HELPER=1, the server runs the
 * `apiKeyHelper` command from ~/.claude/settings.json once at startup and uses
 * the key it prints. The key is held only in memory (a module-level variable):
 * it is never logged, never written to disk, and never included in an error
 * message — including failures of the helper command itself.
 */

export const DEFAULT_SETTINGS_PATH = join(homedir(), '.claude', 'settings.json');

/** Default execution of the helper command: one bounded shell invocation. */
function execHelperCommand(command: string): string {
  const result = spawnSync(command, { shell: true, encoding: 'utf8', timeout: 15_000 });
  if (result.error) throw new Error(`apiKeyHelper command could not be executed (${result.error.message})`);
  if (result.status !== 0) throw new Error(`apiKeyHelper command exited with status ${result.status}`);
  return result.stdout ?? '';
}

/** Read the apiKeyHelper command string from a Claude settings.json file. */
export function readApiKeyHelperCommand(settingsPath: string): string {
  if (!existsSync(settingsPath)) throw new Error(`apiKeyHelper: settings file not found at ${settingsPath}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(settingsPath, 'utf8'));
  } catch {
    throw new Error(`apiKeyHelper: settings file at ${settingsPath} is not valid JSON`);
  }
  const command = (parsed as { apiKeyHelper?: unknown } | null)?.apiKeyHelper;
  if (typeof command !== 'string' || command.trim() === '') {
    throw new Error('apiKeyHelper: no apiKeyHelper command is configured in the settings file');
  }
  return command;
}

export interface RunHelperOptions {
  /** Test seam for the shell execution. Receives the command, returns stdout. */
  exec?: (command: string) => string;
}

/**
 * Run the apiKeyHelper command and return the key it prints (trimmed).
 * Errors describe the failure mode only; they never contain the command's
 * output, so a partially-printed key cannot leak through a stack trace or log.
 */
export function runApiKeyHelper(command: string, options: RunHelperOptions = {}): string {
  const stdout = (options.exec ?? execHelperCommand)(command);
  const key = stdout.trim();
  if (key === '') throw new Error('apiKeyHelper command produced an empty key');
  // One line, no whitespace or control characters — reject obvious garbage.
  if (/[\r\n\0]/.test(key)) throw new Error('apiKeyHelper command produced a multi-line value; refusing to use it');
  return key;
}
