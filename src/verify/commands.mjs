import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isPlainObject } from '../commands/_shared/cli-io.mjs';

export const DEFAULT_COMMAND_TIMEOUT_MS = 120_000;
const VERIFY_MAX_BUFFER_BYTES = 10 * 1024 * 1024;
const MAX_OUTPUT_PREVIEW_CHARS = 400;
const COMMAND_KEYS = ['lint', 'typecheck', 'test', 'build'];

const AGENTS_COMMAND_PATTERNS = {
  lint: /^-\s+\**Lint:\**\s*`([^`]+)`/im,
  typecheck: /^-\s+\**Typecheck:\**\s*`([^`]+)`/im,
  test: /^-\s+\**Tests?:\**\s*`([^`]+)`/im,
  build: /^-\s+\**Build:\**\s*`([^`]+)`/im
};

export function isPlaceholderCommand(cmd) {
  const value = String(cmd ?? '').trim();
  if (!value) return true;
  if (value.toUpperCase() === 'N/A') return true;
  if (/^<comando\b/i.test(value)) return true;
  if (/\((?:o\s+)?configurar\b/i.test(value)) return true;
  if (/\(o\s+N\/A\b/i.test(value)) return true;
  return false;
}

export function parseAgentsVerifyCommands(cwd) {
  const agentsPath = path.join(cwd, 'AGENTS.md');
  if (!fs.existsSync(agentsPath)) return null;

  let content;
  try {
    content = fs.readFileSync(agentsPath, 'utf8');
  } catch {
    return null;
  }

  const commands = {};
  let foundAny = false;
  for (const key of COMMAND_KEYS) {
    const match = content.match(AGENTS_COMMAND_PATTERNS[key]);
    if (match) {
      commands[key] = match[1].trim();
      foundAny = true;
    } else {
      commands[key] = null;
    }
  }
  return foundAny ? commands : null;
}

function resolveTimeoutMs(flagTimeout, manifest) {
  if (flagTimeout !== undefined) {
    const parsed = Number(flagTimeout);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  const manifestTimeout = manifest?.verify?.timeoutMs;
  if (Number.isInteger(manifestTimeout) && manifestTimeout > 0) {
    return manifestTimeout;
  }
  return DEFAULT_COMMAND_TIMEOUT_MS;
}

export function resolveVerifyCommands(cwd, manifest = null, flagTimeout = undefined) {
  const timeoutMs = resolveTimeoutMs(flagTimeout, manifest);

  if (isPlainObject(manifest?.verify?.commands)) {
    const commands = {};
    for (const key of COMMAND_KEYS) {
      const raw = manifest.verify.commands[key];
      commands[key] = typeof raw === 'string' && raw.trim() ? raw.trim() : null;
    }
    return { source: 'manifest', timeoutMs, commands };
  }

  const fromAgents = parseAgentsVerifyCommands(cwd);
  if (fromAgents) {
    return { source: 'agents-md', timeoutMs, commands: fromAgents };
  }

  return {
    source: 'none',
    timeoutMs,
    commands: { lint: null, typecheck: null, test: null, build: null }
  };
}

function buildOutputPreview(stdout, stderr) {
  const combined = [stderr, stdout]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join('\n');
  if (!combined) return '';
  if (combined.length <= MAX_OUTPUT_PREVIEW_CHARS) return combined;
  return `${combined.slice(0, MAX_OUTPUT_PREVIEW_CHARS - 1)}…`;
}

function makeSkippedCheck(name, command, summary = 'No configurado (N/A).') {
  return {
    name,
    command: command || null,
    status: 'SKIP',
    exitCode: null,
    durationMs: 0,
    timedOut: false,
    summary
  };
}

function makeNotRunCheck(name, command, summary = 'Omitido por --diff-only (no ejecutado).') {
  return {
    name,
    command: command || null,
    status: 'NOT_RUN',
    exitCode: null,
    durationMs: 0,
    timedOut: false,
    summary
  };
}

export function executeSingleCommand({ name, command, cwd, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS }) {
  if (isPlaceholderCommand(command)) {
    return makeSkippedCheck(name, command);
  }

  const startMs = Date.now();
  const spawnOptions = {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: timeoutMs,
    maxBuffer: VERIFY_MAX_BUFFER_BYTES
  };
  const res = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', command], spawnOptions)
    : spawnSync('sh', ['-c', command], spawnOptions);
  const durationMs = Date.now() - startMs;

  if (res.error?.code === 'ETIMEDOUT') {
    return {
      name,
      command,
      status: 'FAIL',
      exitCode: null,
      durationMs,
      timedOut: true,
      summary: `Timeout tras ${timeoutMs}ms.`
    };
  }
  if (res.error) {
    return {
      name,
      command,
      status: 'FAIL',
      exitCode: null,
      durationMs,
      timedOut: false,
      summary: res.error.message || String(res.error)
    };
  }
  if (res.status === 0) {
    return {
      name,
      command,
      status: 'OK',
      exitCode: 0,
      durationMs,
      timedOut: false,
      summary: `OK (${durationMs}ms).`
    };
  }

  const preview = buildOutputPreview(res.stdout, res.stderr);
  const suffix = preview ? ` — ${preview.replace(/\r?\n/g, ' | ')}` : '';
  return {
    name,
    command,
    status: 'FAIL',
    exitCode: res.status ?? null,
    durationMs,
    timedOut: false,
    summary: `Falló (exit ${res.status ?? 'desconocido'})${suffix}`
  };
}

export function runVerifyCommands({ cwd, manifest = null, diffOnly = false, timeoutMs = undefined }) {
  const resolved = resolveVerifyCommands(cwd, manifest, timeoutMs);
  const checks = [];

  if (resolved.source === 'none') {
    const msg = 'Sin comandos declarados en .agents/skill-workflow.json ni AGENTS.md (NOT RUN).';
    for (const name of COMMAND_KEYS) {
      checks.push(makeNotRunCheck(name, null, msg));
    }
    return { source: resolved.source, timeoutMs: resolved.timeoutMs, checks };
  }

  for (const name of COMMAND_KEYS) {
    const command = resolved.commands[name];
    if (diffOnly) {
      checks.push(
        isPlaceholderCommand(command)
          ? makeSkippedCheck(name, command)
          : makeNotRunCheck(name, command)
      );
      continue;
    }
    checks.push(executeSingleCommand({ name, command, cwd, timeoutMs: resolved.timeoutMs }));
  }

  return { source: resolved.source, timeoutMs: resolved.timeoutMs, checks };
}
