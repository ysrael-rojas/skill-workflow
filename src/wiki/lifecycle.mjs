import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getGlobalPaths, WIKI_MODES, WIKI_TEMPLATE_FILES } from '../constants.mjs';
import { normalizeLf, readTemplate, renderTemplate } from '../templates.mjs';
import { collectMarkdownFiles } from './frontmatter.mjs';
import {
  buildExternalSlug,
  canonicalizeProjectPath,
  findRegistryEntryForDir,
  getConfiguredRepoWikiPath,
  isContainedInside,
  readProjectManifestState,
  readWikiRegistryOrThrow,
  resolveContainedRepoDir,
  resolveProjectWiki,
  sanitizeRemoteUrl,
  writeWikiRegistry
} from './registry.mjs';

const VALID_WIKI_MODES = new Set(WIKI_MODES);
const SLUG_COLLISION_HASH_LEN = 4;

function formatToday() {
  return new Date().toISOString().slice(0, 10);
}

function getDirectRegistryEntry(registry, key) {
  return Object.hasOwn(registry.projects, key) ? registry.projects[key] : null;
}

function resolveProjectDisplayName(canonicalKey, projectName) {
  if (projectName && typeof projectName === 'string' && projectName.trim()) {
    return projectName.trim();
  }
  return path.posix.basename(canonicalKey) || 'proyecto';
}

function formatCorruptManifestError(manifestState) {
  return `El manifiesto .agents/skill-workflow.json está corrupto: ${manifestState.error}. Repáralo antes de continuar.`;
}

function allocateExternalSlug(canonicalKey, resolvedName, registry) {
  let slug = buildExternalSlug(canonicalKey, resolvedName);
  const takenByOther = Object.entries(registry.projects).some(
    ([projKey, entry]) => projKey !== canonicalKey && entry?.slug === slug
  );
  if (takenByOther) {
    const extra = crypto
      .createHash('sha256')
      .update(`${canonicalKey}:collision`)
      .digest('hex')
      .slice(0, SLUG_COLLISION_HASH_LEN);
    slug = `${slug}${extra}`;
  }
  return slug;
}

function resolveWikiTargetLocation({
  cwd,
  homeDir,
  mode,
  canonicalKey,
  resolvedName,
  manifest,
  registry,
  existingEntry,
  reuseExistingExternalDir = false
}) {
  if (mode === 'repo') {
    const configuredRelPath = getConfiguredRepoWikiPath(manifest);
    const contained = resolveContainedRepoDir(cwd, configuredRelPath);
    if (!contained.ok) {
      return { ok: false, error: contained.error };
    }
    return { ok: true, wikiDir: contained.absDir, relPath: contained.relPath, slug: null };
  }

  const paths = getGlobalPaths(homeDir);
  let slug;
  let wikiDir;
  if (reuseExistingExternalDir && existingEntry?.mode === 'external' && existingEntry.slug && existingEntry.wikiDir) {
    slug = existingEntry.slug;
    wikiDir = existingEntry.wikiDir;
  } else {
    slug = existingEntry?.slug || allocateExternalSlug(canonicalKey, resolvedName, registry);
    wikiDir = path.join(paths.wikisDir, slug);
  }

  if (!isContainedInside(wikiDir, paths.wikisDir)) {
    return { ok: false, error: 'La ruta de la wiki externa escapa de ~/.skill-workflow/wikis/.' };
  }
  return { ok: true, wikiDir, relPath: null, slug };
}

function writeWikiTemplates({ wikiDir, resolvedName, today, force, dryRun }) {
  const created = [];
  const skipped = [];
  const updated = [];

  for (const tmplName of WIKI_TEMPLATE_FILES) {
    const relOut = tmplName.replace(/\.tmpl$/, '');
    const targetPath = path.join(wikiDir, relOut);
    const existed = fs.existsSync(targetPath);

    if (existed && !force) {
      skipped.push(relOut);
      continue;
    }

    const rendered = normalizeLf(
      renderTemplate(readTemplate(`wiki/${tmplName}`), {
        PROJECT_NAME: resolvedName,
        DATE: today
      })
    );

    if (!dryRun) {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, rendered, 'utf8');
    }

    if (existed) {
      updated.push(relOut);
    } else {
      created.push(relOut);
    }
  }

  return { created, skipped, updated };
}

function upsertRegistryEntry({ homeDir, registry, key, entry }) {
  registry.projects[key] = {
    ...entry,
    updatedAt: new Date().toISOString()
  };
  return writeWikiRegistry(homeDir, registry);
}

export function initProjectWiki({
  cwd,
  homeDir,
  mode = 'repo',
  force = false,
  dryRun = false,
  projectName,
  remoteUrl
}) {
  if (!VALID_WIKI_MODES.has(mode)) {
    throw new Error(`Modo de wiki inválido: "${mode}". Usa "repo" o "external".`);
  }

  const manifestState = readProjectManifestState(cwd);
  if (manifestState.corrupted) {
    throw new Error(formatCorruptManifestError(manifestState));
  }

  const canonicalCwd = canonicalizeProjectPath(cwd);
  const paths = getGlobalPaths(homeDir);
  const registry = readWikiRegistryOrThrow(homeDir);
  const existingEntry = getDirectRegistryEntry(registry, canonicalCwd);
  const resolvedName = resolveProjectDisplayName(canonicalCwd, projectName);

  const target = resolveWikiTargetLocation({
    cwd,
    homeDir,
    mode,
    canonicalKey: canonicalCwd,
    resolvedName,
    manifest: manifestState.manifest,
    registry,
    existingEntry,
    reuseExistingExternalDir: true
  });
  if (!target.ok) {
    throw new Error(target.error);
  }

  const { created, skipped, updated } = writeWikiTemplates({
    wikiDir: target.wikiDir,
    resolvedName,
    today: formatToday(),
    force,
    dryRun
  });

  const registryPath = dryRun
    ? paths.wikisRegistryJson
    : upsertRegistryEntry({
        homeDir,
        registry,
        key: canonicalCwd,
        entry: {
          mode,
          enabled: true,
          slug: target.slug,
          wikiDir: target.wikiDir,
          trusted: true,
          remoteUrl: sanitizeRemoteUrl(remoteUrl)
        }
      });

  return {
    mode,
    slug: target.slug,
    wikiDir: target.wikiDir,
    ...(target.relPath ? { relPath: target.relPath } : {}),
    created,
    skipped,
    updated,
    registryPath,
    dryRun: Boolean(dryRun)
  };
}

function toggleRepoManifestWiki({ cwd, homeDir, canonicalCwd, manifest, registry, enabled, dryRun }) {
  const paths = getGlobalPaths(homeDir);
  const configuredRelPath = getConfiguredRepoWikiPath(manifest);
  const contained = resolveContainedRepoDir(cwd, configuredRelPath);
  if (!contained.ok) {
    return { ok: false, error: contained.error };
  }

  const existing = getDirectRegistryEntry(registry, canonicalCwd);
  if (!dryRun) {
    upsertRegistryEntry({
      homeDir,
      registry,
      key: canonicalCwd,
      entry: {
        mode: 'repo',
        enabled,
        slug: null,
        wikiDir: contained.absDir,
        trusted: enabled ? true : Boolean(existing?.trusted),
        remoteUrl: existing?.remoteUrl || null
      }
    });
  }

  return {
    ok: true,
    mode: 'repo',
    enabled,
    wikiDir: contained.absDir,
    relPath: contained.relPath,
    slug: null,
    registryKey: canonicalCwd,
    registryPath: paths.wikisRegistryJson,
    dryRun: Boolean(dryRun),
    needsManifestUpdate: true
  };
}

export function setProjectWikiEnabled({ cwd, homeDir, enabled, dryRun = false }) {
  const manifestState = readProjectManifestState(cwd);
  if (manifestState.corrupted) {
    return { ok: false, error: formatCorruptManifestError(manifestState) };
  }

  let registry;
  try {
    registry = readWikiRegistryOrThrow(homeDir);
  } catch (err) {
    return { ok: false, error: err.message };
  }

  const flag = Boolean(enabled);
  const canonicalCwd = canonicalizeProjectPath(cwd);
  const manifest = manifestState.manifest;

  if (manifest?.wiki?.mode === 'repo') {
    return toggleRepoManifestWiki({
      cwd,
      homeDir,
      canonicalCwd,
      manifest,
      registry,
      enabled: flag,
      dryRun
    });
  }

  const found = findRegistryEntryForDir(cwd, registry);
  if (!found) {
    return {
      ok: false,
      error: 'No hay una wiki inicializada en este proyecto. Ejecuta "swf wiki init" primero.'
    };
  }

  const { key, entry } = found;
  if (!dryRun) {
    upsertRegistryEntry({
      homeDir,
      registry,
      key,
      entry: {
        ...entry,
        enabled: flag,
        trusted: flag ? true : Boolean(entry.trusted)
      }
    });
  }

  return {
    ok: true,
    mode: entry.mode,
    enabled: flag,
    wikiDir: entry.wikiDir,
    slug: entry.slug || null,
    registryKey: key,
    registryPath: getGlobalPaths(homeDir).wikisRegistryJson,
    dryRun: Boolean(dryRun),
    needsManifestUpdate: entry.mode === 'repo'
  };
}

function validateMigratePreconditions(cwd, homeDir, toMode) {
  const targetMode = String(toMode ?? '').trim().toLowerCase();
  if (!VALID_WIKI_MODES.has(targetMode)) {
    return { ok: false, error: `Modo destino inválido "${toMode}". Usa "repo" o "external".` };
  }

  const manifestState = readProjectManifestState(cwd);
  if (manifestState.corrupted) {
    return { ok: false, error: formatCorruptManifestError(manifestState) };
  }

  const resolved = resolveProjectWiki(cwd, homeDir);
  if (!resolved.mode || !resolved.wikiDir || !fs.existsSync(resolved.wikiDir)) {
    return { ok: false, error: 'No hay una wiki inicializada para migrar. Ejecuta "swf wiki init" primero.' };
  }
  if (resolved.mode === targetMode) {
    return { ok: false, error: `La wiki ya está en modo "${targetMode}".` };
  }

  try {
    const registry = readWikiRegistryOrThrow(homeDir);
    return { ok: true, targetMode, resolved, manifest: manifestState.manifest, registry };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export function migrateProjectWiki({
  cwd,
  homeDir,
  toMode,
  force = false,
  dryRun = false,
  projectName,
  remoteUrl
} = {}) {
  const check = validateMigratePreconditions(cwd, homeDir, toMode);
  if (!check.ok) {
    return check;
  }

  const { targetMode, resolved, manifest, registry } = check;
  const registryKey = resolved.projectRoot || canonicalizeProjectPath(cwd);
  const existingEntry = getDirectRegistryEntry(registry, registryKey);
  const resolvedName = resolveProjectDisplayName(registryKey, projectName);

  const target = resolveWikiTargetLocation({
    cwd,
    homeDir,
    mode: targetMode,
    canonicalKey: registryKey,
    resolvedName,
    manifest,
    registry,
    existingEntry,
    reuseExistingExternalDir: false
  });
  if (!target.ok) {
    return target;
  }

  const fromDir = resolved.wikiDir;
  const toDir = target.wikiDir;
  const mdFiles = collectMarkdownFiles(fromDir);
  const destHasFiles = fs.existsSync(toDir) && fs.readdirSync(toDir).length > 0;
  if (destHasFiles && !force) {
    return {
      ok: false,
      error: `El destino "${toDir}" ya contiene archivos. Usa --force para sobrescribir.`
    };
  }

  const copiedFiles = mdFiles.map((f) => f.relPath);
  if (!dryRun) {
    for (const { absPath, relPath: fileRel } of mdFiles) {
      const destAbs = path.join(toDir, fileRel);
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
      fs.copyFileSync(absPath, destAbs);
    }

    upsertRegistryEntry({
      homeDir,
      registry,
      key: registryKey,
      entry: {
        mode: targetMode,
        enabled: true,
        slug: target.slug,
        wikiDir: toDir,
        trusted: true,
        remoteUrl: sanitizeRemoteUrl(remoteUrl ?? existingEntry?.remoteUrl ?? null)
      }
    });
  }

  return {
    ok: true,
    fromMode: resolved.mode,
    toMode: targetMode,
    fromDir,
    toDir,
    ...(target.relPath ? { relPath: target.relPath } : {}),
    slug: target.slug,
    copiedFiles,
    dryRun: Boolean(dryRun)
  };
}
