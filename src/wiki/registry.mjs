import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isPlainObject } from '../commands/_shared/cli-io.mjs';
import { getGlobalPaths, WIKI_REPO_DIR } from '../constants.mjs';
import { readJsonState, writeJsonAtomic } from '../json-store.mjs';
import { parseFrontmatter } from './frontmatter.mjs';

const REGISTRY_VERSION = 1;
const SLUG_MAX_BASE_LEN = 48;
const SLUG_HASH_LEN = 6;
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * Canonicaliza rutas de proyecto resolviendo symlinks/junctions incluso cuando
 * el destino aún no existe en disco.
 * Mantener una copia idéntica en src/hooks/session-start-hook.mjs
 * (hook autocontenido sin imports relativos).
 */
export function canonicalizeProjectPath(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return '';
  let current = path.resolve(dirPath);
  const missingSegments = [];

  while (true) {
    try {
      const real = fs.realpathSync(current);
      current = missingSegments.length > 0
        ? path.join(real, ...missingSegments.reverse())
        : real;
      break;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) {
        current = missingSegments.length > 0
          ? path.join(current, ...missingSegments.reverse())
          : current;
        break;
      }
      missingSegments.push(path.basename(current));
      current = parent;
    }
  }

  let normalized = current.replace(/\\/g, '/');
  if (/^\/+$/.test(normalized)) {
    normalized = '/';
  } else if (/^[a-zA-Z]:\/+$/.test(normalized)) {
    normalized = `${normalized.slice(0, 2)}/`;
  } else {
    normalized = normalized.replace(/\/+$/, '');
  }
  if (process.platform === 'win32') {
    normalized = normalized.toLowerCase();
  }
  return normalized;
}

export function isContainedInside(childPath, parentPath) {
  const childCanonical = canonicalizeProjectPath(childPath);
  const parentCanonical = canonicalizeProjectPath(parentPath);
  if (!parentCanonical || !childCanonical) return false;
  if (parentCanonical.endsWith('/')) {
    return childCanonical.startsWith(parentCanonical) && childCanonical.length > parentCanonical.length;
  }
  return childCanonical.startsWith(`${parentCanonical}/`);
}

export function resolveContainedRepoDir(cwd, relPath = WIKI_REPO_DIR) {
  if (!relPath || typeof relPath !== 'string') {
    return { ok: false, error: 'Ruta de wiki inválida.' };
  }
  const trimmed = relPath.trim();
  if (!trimmed) {
    return { ok: false, error: 'Ruta de wiki inválida.' };
  }
  if (path.isAbsolute(trimmed) || /^[a-zA-Z]:/.test(trimmed) || /^\\\\/.test(trimmed)) {
    return { ok: false, error: 'La ruta de la wiki repo debe ser relativa.' };
  }
  const normalizedRel = trimmed.replace(/\\/g, '/').replace(/\/+$/, '');
  const segments = normalizedRel.split('/');
  if (!normalizedRel || segments.some((s) => s === '..' || s === '')) {
    return { ok: false, error: 'La ruta de la wiki repo no puede salir del proyecto.' };
  }

  const rootAbs = path.resolve(cwd);
  const absDir = path.resolve(rootAbs, normalizedRel);
  const rel = path.relative(rootAbs, absDir).replace(/\\/g, '/');
  if (!rel || rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) {
    return { ok: false, error: 'La ruta de la wiki repo no puede salir del proyecto.' };
  }
  if (!isContainedInside(absDir, rootAbs)) {
    return { ok: false, error: 'La ruta de la wiki repo escapa de la raíz del proyecto.' };
  }
  return { ok: true, absDir, relPath: normalizedRel };
}

export function buildExternalSlug(projectPath, projectName) {
  const canonical = canonicalizeProjectPath(projectPath);
  const rawBase =
    projectName && typeof projectName === 'string' && projectName.trim()
      ? projectName.trim()
      : path.posix.basename(canonical) || 'project';

  let safe = rawBase
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!safe) {
    safe = 'project';
  }
  if (safe.length > SLUG_MAX_BASE_LEN) {
    safe = safe.slice(0, SLUG_MAX_BASE_LEN).replace(/-+$/g, '') || 'project';
  }
  if (WINDOWS_RESERVED_NAMES.test(safe)) {
    safe = `p-${safe}`;
  }

  const hash = crypto.createHash('sha256').update(canonical).digest('hex').slice(0, SLUG_HASH_LEN);
  return `${safe}-${hash}`;
}

export function sanitizeRemoteUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/^(https?:\/\/)[^/@\s]+@/i, '$1');
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    return trimmed.replace(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/@\s:]+:[^/@\s]+@/, '$1');
  }
  return trimmed;
}

export function readWikiRegistry(homeDir) {
  const { wikisRegistryJson } = getGlobalPaths(homeDir);
  const state = readJsonState(wikisRegistryJson);
  if (state.status === 'missing') {
    return { version: REGISTRY_VERSION, projects: {} };
  }
  if (state.status === 'corrupted') {
    return {
      version: REGISTRY_VERSION,
      projects: {},
      corrupted: true,
      error: state.error?.message || String(state.error || 'JSON inválido en registry.json')
    };
  }
  const parsed = state.data;
  if (!isPlainObject(parsed)) {
    return {
      version: REGISTRY_VERSION,
      projects: {},
      corrupted: true,
      error: 'Formato inválido en registry.json (se esperaba un objeto).'
    };
  }
  if (parsed.projects !== undefined && !isPlainObject(parsed.projects)) {
    return {
      version: REGISTRY_VERSION,
      projects: {},
      corrupted: true,
      error: 'Formato inválido en registry.json ("projects" debe ser un objeto).'
    };
  }
  return { version: REGISTRY_VERSION, projects: parsed.projects || {} };
}

export function readWikiRegistryOrThrow(homeDir) {
  const { wikisRegistryJson } = getGlobalPaths(homeDir);
  const registry = readWikiRegistry(homeDir);
  if (registry.corrupted) {
    throw new Error(
      `El registro de wikis (${wikisRegistryJson}) está corrupto: ${registry.error}. Repáralo o haz backup antes de continuar.`
    );
  }
  return { version: REGISTRY_VERSION, projects: registry.projects };
}

export function writeWikiRegistry(homeDir, registry) {
  const { wikisRegistryJson } = getGlobalPaths(homeDir);
  const projects = isPlainObject(registry) && isPlainObject(registry.projects)
    ? registry.projects
    : {};
  writeJsonAtomic(wikisRegistryJson, { version: REGISTRY_VERSION, projects });
  return wikisRegistryJson;
}

function getParentDirCanonical(dir) {
  if (!dir || dir === '/' || /^[a-zA-Z]:\/$/.test(dir)) {
    return dir;
  }
  const parent = path.posix.dirname(dir);
  return /^[a-zA-Z]:$/.test(parent) ? `${parent}/` : parent;
}

export function findRegistryEntryForDir(cwd, registry) {
  const projects = registry?.projects;
  if (!isPlainObject(projects)) return null;

  let current = canonicalizeProjectPath(cwd);
  if (!current) return null;

  const visited = new Set();
  while (current && !visited.has(current)) {
    visited.add(current);
    if (Object.hasOwn(projects, current)) {
      return { key: current, entry: projects[current] };
    }
    const parent = getParentDirCanonical(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

export function readProjectManifestState(cwd) {
  const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
  const state = readJsonState(manifestPath);
  if (state.status === 'missing') {
    return { manifest: null, corrupted: false, error: null };
  }
  if (state.status === 'corrupted') {
    return {
      manifest: null,
      corrupted: true,
      error: state.error?.message || String(state.error || 'JSON inválido en .agents/skill-workflow.json')
    };
  }
  if (!isPlainObject(state.data)) {
    return {
      manifest: null,
      corrupted: true,
      error: 'Formato inválido en .agents/skill-workflow.json (se esperaba un objeto).'
    };
  }
  return { manifest: state.data, corrupted: false, error: null };
}

function isIndexFileUnseeded(indexPath) {
  if (!indexPath || !fs.existsSync(indexPath)) return false;
  try {
    const content = fs.readFileSync(indexPath, 'utf8');
    return parseFrontmatter(content).status === 'unseeded';
  } catch {
    return false;
  }
}

export function getConfiguredRepoWikiPath(manifest) {
  if (typeof manifest?.wiki?.path === 'string' && manifest.wiki.path.trim()) {
    return manifest.wiki.path.trim();
  }
  return WIKI_REPO_DIR;
}

function buildResolvedWiki(overrides, meta) {
  return {
    active: false,
    enabled: false,
    mode: null,
    wikiDir: null,
    indexPath: null,
    exists: false,
    trusted: false,
    unseeded: false,
    ...overrides,
    ...meta
  };
}

function resolveDisabledManifestWiki(ctx) {
  const { cwd, configuredRelPath, manifest, directRegEntry, meta } = ctx;
  const mode = manifest.wiki.mode || 'repo';
  let wikiDir = null;
  let relPath = null;

  if (mode === 'repo') {
    const contained = resolveContainedRepoDir(cwd, configuredRelPath);
    if (contained.ok) {
      wikiDir = contained.absDir;
      relPath = contained.relPath;
    }
  } else if (directRegEntry?.wikiDir) {
    wikiDir = directRegEntry.wikiDir;
  }

  return buildResolvedWiki(
    {
      mode,
      wikiDir,
      indexPath: wikiDir ? path.join(wikiDir, 'index.md') : null,
      exists: Boolean(wikiDir && fs.existsSync(wikiDir)),
      trusted: directRegEntry?.mode === mode && Boolean(directRegEntry?.trusted),
      ...(relPath ? { relPath } : {})
    },
    meta
  );
}

function resolveRepoManifestWiki(ctx) {
  const { cwd, canonicalCwd, configuredRelPath, directRegEntry, meta } = ctx;
  const contained = resolveContainedRepoDir(cwd, configuredRelPath);
  if (!contained.ok) {
    return buildResolvedWiki(
      {
        enabled: true,
        mode: 'repo',
        invalidPath: true,
        error: contained.error
      },
      meta
    );
  }

  const wikiDir = contained.absDir;
  const indexPath = path.join(wikiDir, 'index.md');
  const exists = fs.existsSync(wikiDir);
  // Coincidencia exacta de clave: jamás heredar trusted de un directorio padre.
  const trusted = directRegEntry?.mode === 'repo' && Boolean(directRegEntry?.trusted);

  return buildResolvedWiki(
    {
      active: true,
      enabled: true,
      mode: 'repo',
      wikiDir,
      indexPath,
      exists,
      trusted,
      unseeded: exists ? isIndexFileUnseeded(indexPath) : false,
      relPath: contained.relPath,
      manifestKey: canonicalCwd
    },
    meta
  );
}

function resolveExternalRegistryWiki(cwd, registry, meta) {
  const found = findRegistryEntryForDir(cwd, registry);
  if (!found || found.entry?.mode !== 'external') {
    return null;
  }

  const { key, entry } = found;
  const enabled = entry.enabled !== false;
  const wikiDir = entry.wikiDir || null;
  const indexPath = wikiDir ? path.join(wikiDir, 'index.md') : null;
  const exists = Boolean(wikiDir && fs.existsSync(wikiDir));

  return buildResolvedWiki(
    {
      active: enabled,
      enabled,
      mode: 'external',
      wikiDir,
      slug: entry.slug || null,
      indexPath,
      exists,
      trusted: true,
      unseeded: exists ? isIndexFileUnseeded(indexPath) : false,
      projectRoot: key,
      remoteUrl: entry.remoteUrl || null
    },
    meta
  );
}

export function resolveProjectWiki(cwd, homeDir) {
  const canonicalCwd = canonicalizeProjectPath(cwd);
  const manifestState = readProjectManifestState(cwd);
  const manifest = manifestState.manifest;
  const registry = readWikiRegistry(homeDir);
  const directRegEntry = Object.hasOwn(registry.projects, canonicalCwd)
    ? registry.projects[canonicalCwd]
    : null;

  const meta = {};
  if (manifestState.corrupted) {
    meta.manifestCorrupted = true;
    meta.manifestError = manifestState.error;
  }
  if (registry.corrupted) {
    meta.registryCorrupted = true;
    meta.registryError = registry.error;
  }

  const ctx = {
    cwd,
    canonicalCwd,
    configuredRelPath: getConfiguredRepoWikiPath(manifest),
    manifest,
    directRegEntry,
    meta
  };

  if (manifest?.wiki?.enabled === false) {
    return resolveDisabledManifestWiki(ctx);
  }
  if (manifest?.wiki?.enabled === true && manifest.wiki.mode === 'repo') {
    return resolveRepoManifestWiki(ctx);
  }
  return resolveExternalRegistryWiki(cwd, registry, meta) || buildResolvedWiki({}, meta);
}

function formatOrphanEntry(projectPath, entry, { includeMode = false } = {}) {
  const formatted = {
    projectPath,
    ...(includeMode ? { mode: entry?.mode || null } : {}),
    slug: entry?.slug || null,
    wikiDir: entry?.wikiDir || null,
    remoteUrl: entry?.remoteUrl || null,
    updatedAt: entry?.updatedAt || null
  };
  return formatted;
}

/**
 * Lists orphaned external wiki entries whose project directories no longer exist.
 * Intentionally scoped to mode === 'external' (unlike pruneWikiRegistry, which prunes all modes).
 */
export function listOrphanedRegistryEntries(homeDir) {
  const registry = readWikiRegistry(homeDir);
  const orphans = [];
  for (const [projectPath, entry] of Object.entries(registry.projects)) {
    if (entry?.mode === 'external' && !fs.existsSync(projectPath)) {
      orphans.push(formatOrphanEntry(projectPath, entry));
    }
  }
  return orphans;
}

/**
 * Removes registry entries (across all modes) whose project directories no longer exist.
 */
export function pruneWikiRegistry({ homeDir, dryRun = false } = {}) {
  const { wikisRegistryJson } = getGlobalPaths(homeDir);
  const registry = readWikiRegistryOrThrow(homeDir);
  const removed = [];
  const nextProjects = {};

  for (const [projectPath, entry] of Object.entries(registry.projects)) {
    if (!fs.existsSync(projectPath)) {
      removed.push(formatOrphanEntry(projectPath, entry, { includeMode: true }));
    } else {
      nextProjects[projectPath] = entry;
    }
  }

  if (!dryRun && removed.length > 0) {
    writeWikiRegistry(homeDir, { version: REGISTRY_VERSION, projects: nextProjects });
  }

  return {
    ok: true,
    removed,
    kept: Object.keys(nextProjects).length,
    dryRun: Boolean(dryRun),
    registryPath: wikisRegistryJson
  };
}
