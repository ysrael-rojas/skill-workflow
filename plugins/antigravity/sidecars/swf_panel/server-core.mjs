import os from 'node:os';
import path from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { copyTextToSystemClipboard } from './server/clipboard.mjs';
import { createPayloadBuilders } from './server/payloads.mjs';
import { loadRuntimeModules } from './server/runtime-loader.mjs';
import { createWorkspaceStore } from './server/workspaces.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MAX_CHANGELOG_ENTRIES = 100;
const FALLBACK_PROTECTED_BRANCHES = new Set(['main', 'master']);

const ok = (body) => ({ status: 200, body });
const fail = (status, error) => ({ status, body: { ok: false, error } });

function isBranchProtectionFailure(result) {
  return Boolean(result?.branch) || /prohibid|rama protegida/i.test(result?.error || '');
}

function parseGuideFlags(query) {
  const flags = {};
  if (query.shell === 'ps' || query.shell === 'bash') flags.shell = query.shell;
  for (const key of ['base', 'type', 'scope', 'msg']) {
    if (typeof query[key] === 'string' && query[key].trim()) {
      flags[key] = query[key].trim();
    }
  }
  return flags;
}

function isOnlineQuery(query) {
  return query.online === '1' || query.online === 'true' || query.online === true;
}

async function toggleWikiWithManifest({ cwd, enabled, effectiveHome, modules }) {
  const { gitMod, jsonStoreMod, wikiMod } = modules;
  const resolved = wikiMod.resolveProjectWiki(cwd, effectiveHome);
  if (!resolved.mode) {
    return fail(400, 'No hay una LLM Wiki inicializada en este proyecto. Ejecuta "swf wiki init" primero.');
  }

  if (resolved.mode === 'repo') {
    const guard = gitMod.assertSafeBranchForWrite(
      cwd,
      `${enabled ? 'activar' : 'desactivar'} la wiki en modo repo`
    );
    if (!guard.ok) return fail(403, guard.error);
  }

  const result = wikiMod.setProjectWikiEnabled({ cwd, homeDir: effectiveHome, enabled });
  if (!result.ok) return fail(400, result.error);

  if (result.needsManifestUpdate) {
    const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
    const manifestState = jsonStoreMod.readJsonState(manifestPath);
    if (manifestState.status === 'corrupted') {
      return fail(400, `El manifiesto ${manifestPath} contiene JSON inválido.`);
    }
    const existing = manifestState.status === 'ok' && manifestState.data && typeof manifestState.data === 'object'
      ? manifestState.data
      : {};
    jsonStoreMod.writeJsonAtomic(manifestPath, {
      ...existing,
      wiki: {
        ...(existing.wiki && typeof existing.wiki === 'object' ? existing.wiki : {}),
        enabled
      },
      updatedAt: new Date().toISOString()
    });
  }

  return ok(result);
}

export async function createSidecarHandlers({ homeOverride = undefined } = {}) {
  const modules = await loadRuntimeModules(__dirname);
  const {
    constantsMod,
    gitMod,
    gitGuideMod,
    jsonStoreMod,
    doctorCmdMod,
    releaseCmdMod,
    guideCmdMod,
    logCmdMod,
    commandsCmdMod,
    wikiMod,
    verifyCmdMod
  } = modules;
  const isProtected = typeof gitMod.isProtectedBranch === 'function'
    ? gitMod.isProtectedBranch
    : (branch) => Boolean(branch && FALLBACK_PROTECTED_BRANCHES.has(branch));

  const effectiveHome = homeOverride || process.env.SKILL_WORKFLOW_HOME || os.homedir();
  const workspaceStore = createWorkspaceStore(effectiveHome, {
    readJsonState: jsonStoreMod.readJsonState,
    writeJsonAtomic: jsonStoreMod.writeJsonAtomic,
    readWikiRegistry: wikiMod.readWikiRegistry
  });
  const { buildStatePayload, buildWikiPayload, buildSpecsPayload } = createPayloadBuilders({
    effectiveHome,
    modules,
    workspaceStore
  });

  function withWorkspace(handler, { strict = false, allowEmpty = false } = {}) {
    return async (input = {}, config = {}) => {
      const target = strict
        ? workspaceStore.resolveStrictWorkspace(input, config)
        : workspaceStore.resolveReadWorkspace(input, config);
      if (!target.ok) return fail(target.status, target.error);
      if (!target.cwd && !allowEmpty) {
        return fail(400, 'Selecciona un proyecto primero.');
      }
      return handler(target, input);
    };
  }

  return {
    routes: {
      'GET /api/state': withWorkspace(async (target, query) => {
        if (target.needsProject || !target.cwd) {
          return ok({
            ok: true,
            needsProject: true,
            cwd: null,
            version: constantsMod.PACKAGE_VERSION,
            projects: workspaceStore.listKnownProjects()
          });
        }
        const snapshot = buildStatePayload(target.cwd);
        if (query?.etag && query.etag === snapshot.etag) {
          return ok({ ok: true, unchanged: true, etag: snapshot.etag, cwd: snapshot.cwd });
        }
        return ok(snapshot);
      }, { allowEmpty: true }),

      'GET /api/guide': withWorkspace(async (target, query) => {
        const flags = parseGuideFlags(query);
        return ok({ ok: true, cwd: target.cwd, guide: gitGuideMod.buildGitGuideData(target.cwd, flags) });
      }),

      'GET /api/doctor': withWorkspace(async (target, query) => {
        const doctor = await doctorCmdMod.collectDoctorData(
          { online: isOnlineQuery(query), home: effectiveHome },
          target.cwd
        );
        return ok({ ...doctor, cwd: target.cwd });
      }),

      'GET /api/release': withWorkspace(async (target, query) => {
        const release = await releaseCmdMod.collectReleaseData(
          { online: isOnlineQuery(query), home: effectiveHome },
          target.cwd
        );
        return ok({ ...release, cwd: target.cwd });
      }),

      'GET /api/changelog': withWorkspace(async (target) => {
        const data = logCmdMod.readMicroLogEntries(target.cwd);
        const git = gitMod.inspectGitStatus(target.cwd);
        return ok({
          ok: true,
          cwd: target.cwd,
          exists: data.exists,
          total: data.total,
          entries: [...data.entries].reverse().slice(0, MAX_CHANGELOG_ENTRIES),
          fileUri: data.exists ? pathToFileURL(data.filePath).href : null,
          currentBranch: git.currentBranch || null,
          writeBlocked: isProtected(git.currentBranch)
        });
      }),

      'GET /api/wiki': withWorkspace(async (target, query) => {
        return ok(buildWikiPayload(target.cwd, query.query || ''));
      }),

      'GET /api/specs': withWorkspace(async (target) => {
        return ok(buildSpecsPayload(target.cwd));
      }),

      'GET /api/verify': withWorkspace(async (target) => {
        const result = verifyCmdMod.collectVerifyData({ 'diff-only': true }, target.cwd);
        return ok({ ...result, cwd: target.cwd });
      }),

      'POST /api/verify/run': withWorkspace(async (target, body) => {
        if (body?.confirm !== true) {
          return fail(400, 'Confirmación explícita requerida (confirm: true) para ejecutar comandos de verificación.');
        }
        const resolvedWiki = wikiMod.resolveProjectWiki(target.cwd, effectiveHome);
        if (
          resolvedWiki.mode === 'repo' &&
          resolvedWiki.enabled &&
          !resolvedWiki.trusted &&
          body?.trustConfirmed !== true
        ) {
          return fail(
            403,
            'Este repositorio aún no está aprobado localmente; confirma confianza explícita (trustConfirmed: true) o aprueba con "swf wiki on".'
          );
        }
        const result = verifyCmdMod.collectVerifyData({ 'diff-only': false }, target.cwd);
        return ok({ ...result, cwd: target.cwd });
      }, { strict: true }),

      'GET /api/commands': async () => {
        return ok({ ok: true, ...commandsCmdMod.collectCommandsData() });
      },

      'POST /api/git-guide': withWorkspace(async (target, body) => {
        const res = guideCmdMod.setGitGuideEnabled(target.cwd, Boolean(body.enabled));
        if (!res.ok) return fail(isBranchProtectionFailure(res) ? 403 : 400, res.error);
        return ok({ ok: true, gitGuide: res.gitGuide, manifestPath: res.manifestPath });
      }, { strict: true }),

      'POST /api/log': withWorkspace(async (target, body) => {
        const res = logCmdMod.appendMicroLogEntry(
          { asked: body.asked, done: body.done, files: body.files, ref: body.ref },
          target.cwd
        );
        if (!res.ok) return fail(isBranchProtectionFailure(res) ? 403 : 400, res.error);
        return ok(res);
      }, { strict: true }),

      'POST /api/wiki/toggle': withWorkspace(async (target, body) => {
        return toggleWikiWithManifest({
          cwd: target.cwd,
          enabled: Boolean(body.enabled),
          effectiveHome,
          modules
        });
      }, { strict: true }),

      'POST /api/wiki/gotcha': withWorkspace(async (target, body) => {
        const res = wikiMod.addWikiGotcha({
          cwd: target.cwd,
          homeDir: effectiveHome,
          title: body.title,
          type: body.type || 'gotcha',
          detail: body.detail,
          sources: body.sources || ''
        });
        if (!res.ok) return fail(isBranchProtectionFailure(res) ? 403 : 400, res.error);
        return ok(res);
      }, { strict: true }),

      'POST /api/wiki/gotcha/resolve': withWorkspace(async (target, body) => {
        const res = wikiMod.resolveWikiGotcha({
          cwd: target.cwd,
          homeDir: effectiveHome,
          id: body.id,
          status: body.status || 'resolved',
          note: body.note || ''
        });
        if (!res.ok) return fail(isBranchProtectionFailure(res) ? 403 : 400, res.error);
        return ok(res);
      }, { strict: true }),

      'POST /api/clipboard': async (body = {}) => {
        const res = copyTextToSystemClipboard(body?.text);
        if (!res.ok) return fail(res.status || 500, res.error);
        return ok({ ok: true });
      }
    }
  };
}
