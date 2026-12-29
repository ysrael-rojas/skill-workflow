import fs from 'node:fs';
import path from 'node:path';
import {
  PACKAGE_VERSION,
  WIKI_GOTCHA_TYPES,
  WIKI_MODES,
  WIKI_REPO_DIR,
  getGlobalPaths,
  resolveRepoSlug
} from '../../constants.mjs';
import { detectProjectProfile } from '../../detect.mjs';
import { isPlainObject, emitCommandError } from '../_shared/cli-io.mjs';
import { readJsonIfExists, readJsonState, writeJsonAtomic } from '../../json-store.mjs';
import {
  normalizeLf,
  removeWikiAgentsBlock,
  upsertWikiAgentsBlock
} from '../../templates.mjs';

export const VALID_WIKI_MODES = new Set(WIKI_MODES);
export const VALID_GOTCHA_TYPE_SET = new Set(WIKI_GOTCHA_TYPES);

export function emitError(flags, message, extra = null) {
  emitCommandError(message, { json: Boolean(flags?.json), extra });
}

export function emitJson(payload) {
  console.log(JSON.stringify(payload, null, 2));
}

export function resolveDisplayPath(resolved) {
  return resolved.mode === 'repo'
    ? resolved.relPath || WIKI_REPO_DIR
    : resolved.wikiDir;
}

export function resolveProjectDisplayName(cwd) {
  return detectProjectProfile(cwd).projectName || path.basename(cwd);
}

export function updateProjectManifestWiki(cwd, wikiPatch) {
  const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
  const state = readJsonState(manifestPath);
  if (state.status === 'corrupted') {
    return {
      ok: false,
      error: `El manifiesto ${manifestPath} está corrupto (${state.error?.message || state.error}). Repáralo antes de continuar.`
    };
  }

  const existing = state.status === 'ok' && isPlainObject(state.data) ? state.data : null;
  const next = existing
    ? {
        ...existing,
        wiki: {
          ...(isPlainObject(existing.wiki) ? existing.wiki : {}),
          ...wikiPatch
        },
        updatedAt: new Date().toISOString()
      }
    : {
        version: PACKAGE_VERSION,
        repo: resolveRepoSlug(),
        gitGuide: false,
        wiki: { ...wikiPatch },
        updatedAt: new Date().toISOString()
      };

  writeJsonAtomic(manifestPath, next);
  return { ok: true, manifestPath, updated: true };
}

export function clearProjectManifestWiki(cwd) {
  const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
  const state = readJsonState(manifestPath);
  if (state.status === 'missing') {
    return { ok: true, manifestPath, updated: false };
  }
  if (state.status === 'corrupted') {
    return {
      ok: false,
      error: `El manifiesto ${manifestPath} está corrupto (${state.error?.message || state.error}). Repáralo antes de continuar.`
    };
  }

  const existing = state.data;
  if (!isPlainObject(existing) || !Object.hasOwn(existing, 'wiki')) {
    return { ok: true, manifestPath, updated: false };
  }

  const next = { ...existing, updatedAt: new Date().toISOString() };
  delete next.wiki;
  writeJsonAtomic(manifestPath, next);
  return { ok: true, manifestPath, updated: true };
}

export function upsertProjectAgentsWikiBlock(cwd) {
  const agentsPath = path.join(cwd, 'AGENTS.md');
  if (!fs.existsSync(agentsPath)) {
    return { updated: false, exists: false };
  }

  const currentNorm = normalizeLf(fs.readFileSync(agentsPath, 'utf8'));
  const next = normalizeLf(upsertWikiAgentsBlock(currentNorm));
  if (next === currentNorm) {
    return { updated: false, exists: true };
  }
  fs.writeFileSync(agentsPath, next, 'utf8');
  return { updated: true, exists: true };
}

export function removeProjectAgentsWikiBlock(cwd) {
  const agentsPath = path.join(cwd, 'AGENTS.md');
  if (!fs.existsSync(agentsPath)) {
    return { updated: false, exists: false };
  }

  const currentNorm = normalizeLf(fs.readFileSync(agentsPath, 'utf8'));
  const removed = removeWikiAgentsBlock(currentNorm);
  if (!removed.found) {
    return { updated: false, exists: true };
  }

  const next = normalizeLf(removed.content);
  if (next === currentNorm) {
    return { updated: false, exists: true };
  }
  fs.writeFileSync(agentsPath, next, 'utf8');
  return { updated: true, exists: true };
}

export function syncRepoWikiConfig(cwd, wikiPatch) {
  const manifestResult = updateProjectManifestWiki(cwd, wikiPatch);
  if (!manifestResult.ok) {
    return { ok: false, error: manifestResult.error, manifestUpdated: false, agentsUpdated: false };
  }
  const agentsResult = wikiPatch.enabled
    ? upsertProjectAgentsWikiBlock(cwd)
    : removeProjectAgentsWikiBlock(cwd);
  return {
    ok: true,
    manifestUpdated: true,
    agentsUpdated: agentsResult.updated
  };
}

export function checkGlobalWikiSkill(homeDir) {
  const paths = getGlobalPaths(homeDir);
  const meta = readJsonIfExists(paths.metaJson);
  return {
    metaEnabled: meta?.wikiEnabled === true,
    geminiInstalled: fs.existsSync(path.join(paths.geminiWikiSkillDir, 'SKILL.md')),
    globalInstalled: fs.existsSync(path.join(paths.globalWikiSkillDir, 'SKILL.md'))
  };
}
