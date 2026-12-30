import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PACKAGE_ROOT = path.resolve(__dirname, '..', '..');
export const CLI_PATH = path.join(PACKAGE_ROOT, 'bin', 'cli.mjs');
export const SESSION_HOOK_PATH = path.join(PACKAGE_ROOT, 'src', 'hooks', 'session-start-hook.mjs');

/**
 * Creates a temp directory and registers automatic cleanup on test teardown.
 */
export function createTempDir(t, prefix = 'swf-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  if (t && typeof t.after === 'function') {
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 150 }));
  }
  return dir;
}

/**
 * Runs the skill-workflow CLI synchronously with network checks disabled by default.
 */
export function runCli(args, { cwd = PACKAGE_ROOT, env = {}, interactive = false } = {}) {
  const childEnv = {
    ...process.env,
    SKILL_WORKFLOW_SKIP_NETWORK: '1',
    ...(interactive ? {} : { SKILL_WORKFLOW_NON_INTERACTIVE: '1' }),
    ...env
  };
  try {
    const stdout = execFileSync(process.execPath, [CLI_PATH, ...args], {
      cwd,
      encoding: 'utf8',
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout || '',
      stderr: err.stderr || ''
    };
  }
}

/**
 * Executes src/hooks/session-start-hook.mjs with an isolated HOME directory.
 */
export function runSessionHook(payload, { homeDir, cwd = PACKAGE_ROOT, args = [], extraEnv = {} } = {}) {
  const stdout = execFileSync(process.execPath, [SESSION_HOOK_PATH, ...args], {
    cwd,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: {
      ...process.env,
      SKILL_WORKFLOW_SKIP_NETWORK: '1',
      ...(homeDir ? { SKILL_WORKFLOW_HOME: homeDir } : {}),
      ...extraEnv
    }
  });
  return { raw: stdout, parsed: stdout.trim() ? JSON.parse(stdout) : null };
}

/**
 * Extracts the injected system/context message from either Antigravity or Claude Code hook JSON.
 */
export function extractHookMessage(parsed) {
  if (!parsed || typeof parsed !== 'object') return '';
  if (typeof parsed.hookSpecificOutput?.additionalContext === 'string') {
    return parsed.hookSpecificOutput.additionalContext;
  }
  return parsed.injectSteps?.[0]?.systemMessage?.systemMessage || '';
}
