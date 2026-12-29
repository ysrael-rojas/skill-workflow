import fs from 'node:fs';
import path from 'node:path';

const MAX_RECENT_WORKSPACES = 15;

export function isExistingDir(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

export function normalizeDir(dirPath) {
  try {
    return fs.realpathSync(path.resolve(dirPath));
  } catch {
    return path.resolve(dirPath);
  }
}

export function dirKey(dirPath) {
  return process.platform === 'win32' ? dirPath.toLowerCase() : dirPath;
}

export function createWorkspaceStore(effectiveHome, { readJsonState, writeJsonAtomic, readWikiRegistry }) {
  const activeWorkspacesPath = path.join(effectiveHome, '.skill-workflow', 'active-workspaces.json');

  function readActiveWorkspaces() {
    const result = readJsonState(activeWorkspacesPath);
    if (result.status !== 'ok' || !result.data || typeof result.data !== 'object' || Array.isArray(result.data)) {
      return { lastWorkspace: null, recentWorkspaces: [], byConversation: {} };
    }
    const { lastWorkspace, recentWorkspaces, byConversation } = result.data;
    return {
      lastWorkspace: typeof lastWorkspace === 'string' ? lastWorkspace : null,
      recentWorkspaces: Array.isArray(recentWorkspaces)
        ? recentWorkspaces.filter((item) => typeof item === 'string' && item.trim())
        : [],
      byConversation: byConversation && typeof byConversation === 'object' && !Array.isArray(byConversation)
        ? byConversation
        : {}
    };
  }

  function recordWorkspace(rawDir, conversationId = '') {
    if (!isExistingDir(rawDir)) return null;
    const normalized = normalizeDir(rawDir);
    const current = readActiveWorkspaces();
    const key = dirKey(normalized);
    const nextRecent = [
      normalized,
      ...current.recentWorkspaces.filter((item) => dirKey(item) !== key)
    ].slice(0, MAX_RECENT_WORKSPACES);

    const nextByConversation = { ...current.byConversation };
    if (conversationId && typeof conversationId === 'string') {
      nextByConversation[conversationId] = normalized;
    }

    try {
      writeJsonAtomic(activeWorkspacesPath, {
        lastWorkspace: normalized,
        recentWorkspaces: nextRecent,
        byConversation: nextByConversation,
        updatedAt: new Date().toISOString()
      });
    } catch {
      // Do not block reads when the state directory is read-only.
    }
    return normalized;
  }

  function listKnownProjects() {
    const active = readActiveWorkspaces();
    const seen = new Set();
    const items = [];

    const addProject = (rawPath, source) => {
      if (!rawPath || typeof rawPath !== 'string' || !isExistingDir(rawPath)) return;
      const absPath = normalizeDir(rawPath);
      const key = dirKey(absPath);
      if (seen.has(key)) return;
      seen.add(key);
      items.push({
        path: absPath,
        name: path.basename(absPath) || absPath,
        source,
        hasManifest: fs.existsSync(path.join(absPath, '.agents', 'skill-workflow.json')),
        hasGit: fs.existsSync(path.join(absPath, '.git'))
      });
    };

    if (active.lastWorkspace) addProject(active.lastWorkspace, 'last');
    for (const recentPath of active.recentWorkspaces) addProject(recentPath, 'recent');

    try {
      const registry = readWikiRegistry(effectiveHome);
      if (registry?.projects && typeof registry.projects === 'object') {
        for (const projectPath of Object.keys(registry.projects)) {
          addProject(projectPath, 'wiki-registry');
        }
      }
    } catch {
      // Wiki registry is optional.
    }

    const cwd = process.cwd();
    if (fs.existsSync(path.join(cwd, '.git'))) {
      addProject(cwd, 'cwd');
    }

    return items;
  }

  function resolveExplicitCwd(input, config) {
    const rawCwd = input?.cwd !== undefined && input?.cwd !== null ? String(input.cwd).trim() : '';
    if (!rawCwd) return null;
    const candidate = path.resolve(rawCwd);
    if (!isExistingDir(candidate)) {
      return { ok: false, status: 400, error: `El directorio no existe o no es accesible: ${candidate}` };
    }
    const conversationId = String(input?.conversationId || config?.conversationId || '').trim();
    const recorded = recordWorkspace(candidate, conversationId) || normalizeDir(candidate);
    return { ok: true, cwd: recorded, source: 'explicit' };
  }

  function resolveStrictWorkspace(input = {}, config = {}) {
    const explicit = resolveExplicitCwd(input, config);
    if (explicit) return explicit;
    return { ok: false, status: 400, error: 'Debes indicar la ruta del proyecto (cwd).' };
  }

  function resolveReadWorkspace(input = {}, config = {}) {
    const explicit = resolveExplicitCwd(input, config);
    if (explicit) return explicit;

    const conversationId = String(input?.conversationId || config?.conversationId || '').trim();
    const active = readActiveWorkspaces();
    if (conversationId && active.byConversation[conversationId] && isExistingDir(active.byConversation[conversationId])) {
      return { ok: true, cwd: normalizeDir(active.byConversation[conversationId]), source: 'conversation' };
    }

    if (active.lastWorkspace && isExistingDir(active.lastWorkspace)) {
      return { ok: true, cwd: normalizeDir(active.lastWorkspace), source: 'last' };
    }

    const known = listKnownProjects();
    if (known.length > 0) {
      return { ok: true, cwd: known[0].path, source: known[0].source };
    }

    return { ok: true, cwd: null, needsProject: true, source: 'none' };
  }

  return {
    listKnownProjects,
    resolveReadWorkspace,
    resolveStrictWorkspace
  };
}
