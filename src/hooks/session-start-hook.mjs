#!/usr/bin/env node
/**
 * Hook SessionStart autocontenido para Antigravity / agentes compatibles.
 * IMPORTANTE: No usar imports relativos aquí, porque este archivo se copia
 * directamente a ~/.skill-workflow/session-start-hook.mjs durante install-global.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 2000;
const PLACEHOLDER_OWNER = '<tu-usuario>';

function readStdinSync() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function compareSemver(a, b) {
  const parse = (v) =>
    String(v || '0.0.0')
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);

  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff > 0) return 1;
    if (diff < 0) return -1;
  }
  return 0;
}

function isPlaceholderRepo(repo) {
  return !repo || repo.includes(PLACEHOLDER_OWNER) || !repo.includes('/');
}

async function resolveRemoteVersion(homeDir, repo) {
  if (isPlaceholderRepo(repo)) return null;

  const stateDir = path.join(homeDir, '.skill-workflow');
  const cachePath = path.join(stateDir, 'update-check.json');
  const cache = readJsonSafe(cachePath);
  const now = Date.now();

  if (
    cache &&
    cache.repo === repo &&
    typeof cache.checkedAt === 'number' &&
    now - cache.checkedAt < CACHE_TTL_MS &&
    typeof cache.latestVersion === 'string'
  ) {
    return cache.latestVersion;
  }

  if (process.env.SKILL_WORKFLOW_SKIP_NETWORK === '1' || typeof globalThis.fetch !== 'function') {
    return cache && cache.repo === repo ? cache.latestVersion || null : null;
  }

  try {
    const url = `https://raw.githubusercontent.com/${repo}/main/package.json`;
    const response = await globalThis.fetch(url, {
      headers: { Accept: 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? AbortSignal.timeout(FETCH_TIMEOUT_MS)
        : undefined
    });
    if (!response || !response.ok) {
      return cache && cache.repo === repo ? cache.latestVersion || null : null;
    }
    const pkg = await response.json();
    if (!pkg || typeof pkg.version !== 'string') {
      return null;
    }
    const latestVersion = pkg.version.trim();
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      fs.writeFileSync(
        cachePath,
        JSON.stringify({ repo, latestVersion, checkedAt: now }, null, 2) + '\n',
        'utf8'
      );
    } catch {
      // Ignorar fallo de escritura en caché
    }
    return latestVersion;
  } catch {
    return cache && cache.repo === repo ? cache.latestVersion || null : null;
  }
}

function inspectGitQuick(cwd) {
  try {
    const inside = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
    if (inside !== 'true') {
      return { isRepo: false, hasOrigin: false, branch: null };
    }
  } catch {
    return { isRepo: false, hasOrigin: false, branch: null };
  }

  let branch = null;
  try {
    branch = execFileSync('git', ['branch', '--show-current'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim() || null;
  } catch {
    branch = null;
  }

  let hasOrigin = false;
  try {
    const origin = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
    hasOrigin = origin.length > 0;
  } catch {
    hasOrigin = false;
  }

  return { isRepo: true, hasOrigin, branch };
}

function usesSkillWorkflow(cwd, projectManifest) {
  if (projectManifest) return true;
  if (fs.existsSync(path.join(cwd, '.agents', 'rules', 'contract.md'))) return true;
  const agentsPath = path.join(cwd, 'AGENTS.md');
  if (fs.existsSync(agentsPath)) {
    try {
      const content = fs.readFileSync(agentsPath, 'utf8');
      if (content.includes('skill-workflow')) return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function main() {
  const rawInput = readStdinSync();
  let payload = {};
  if (rawInput && rawInput.trim()) {
    try {
      payload = JSON.parse(rawInput);
    } catch {
      payload = {};
    }
  }

  const cwd =
    (typeof payload.cwd === 'string' && payload.cwd) ||
    (Array.isArray(payload.workspacePaths) && payload.workspacePaths[0]) ||
    process.cwd();

  const homeDir = process.env.SKILL_WORKFLOW_HOME
    ? path.resolve(process.env.SKILL_WORKFLOW_HOME)
    : os.homedir();

  const meta = readJsonSafe(path.join(homeDir, '.skill-workflow', 'meta.json'));
  const projectManifest = readJsonSafe(path.join(cwd, '.agents', 'skill-workflow.json'));

  const repo =
    process.env.SKILL_WORKFLOW_REPO ||
    projectManifest?.repo ||
    meta?.repo ||
    'ysrael-rojas/skill-workflow';

  const globalVersion = meta?.version || null;
  const projectVersion = projectManifest?.version || null;
  const remoteVersion = await resolveRemoteVersion(homeDir, repo);

  const updateNotices = [];
  const gitNotices = [];

  if (globalVersion && remoteVersion && compareSemver(remoteVersion, globalVersion) > 0) {
    updateNotices.push(
      `Hay una nueva versión global de skill-workflow en GitHub (${repo}): v${globalVersion} -> v${remoteVersion}.`
    );
  }

  const targetVersion = [globalVersion, remoteVersion]
    .filter(Boolean)
    .sort((a, b) => compareSemver(b, a))[0];

  if (projectVersion && targetVersion && compareSemver(targetVersion, projectVersion) > 0) {
    updateNotices.push(
      `Este proyecto usa skill-workflow v${projectVersion}, pero está disponible v${targetVersion}.`
    );
  }

  if (usesSkillWorkflow(cwd, projectManifest)) {
    const git = inspectGitQuick(cwd);
    if (!git.isRepo) {
      gitNotices.push('Aviso Git: este directorio aún no tiene Git iniciado.');
    } else if (!git.hasOrigin) {
      gitNotices.push('Aviso GitHub: el repositorio aún no tiene remoto "origin" conectado.');
    } else if (git.branch === 'main' || git.branch === 'master') {
      gitNotices.push(`Aviso de rama: la rama actual es "${git.branch}". Recuerda cambiar a "dev" antes de editar.`);
    }
  }

  const guideEnabled = Boolean(projectManifest && projectManifest.gitGuide === true);

  if (updateNotices.length === 0 && gitNotices.length === 0 && !guideEnabled) {
    process.stdout.write('{}\n');
    return;
  }

  const segments = [];
  if (updateNotices.length > 0 || gitNotices.length > 0) {
    const combined = [...updateNotices, ...gitNotices].join(' ');
    if (updateNotices.length > 0) {
      segments.push(
        `[skill-workflow] ${combined} Informa esto brevemente al usuario al inicio de la respuesta y pregunta si desea actualizar ahora (nunca actualices ni modifiques archivos del contrato sin su confirmación explícita).`
      );
    } else {
      segments.push(
        `[skill-workflow] ${combined} Informa esto brevemente al usuario antes de editar archivos.`
      );
    }
  }

  if (guideEnabled) {
    segments.push(
      '[skill-workflow] Modo guía Git activo (gitGuide: true): al terminar cambios o cuando corresponda hacer commit, push o PR, incluye la recomendación de commit, comandos listos para copiar en la rama actual y título/contenido/pasos de PR (consola y web GitHub) o sugiere ejecutar "swf guide", sin ejecutar commit ni push por tu cuenta.'
    );
  }

  const instruction = segments.join(' ');

  const output = {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: instruction
        }
      }
    ]
  };

  process.stdout.write(JSON.stringify(output) + '\n');
}

main().catch(() => {
  process.stdout.write('{}\n');
  process.exit(0);
});
