import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_RECENT_WORKSPACES = 15;
const MAX_CLIPBOARD_BYTES = 256 * 1024;

function resolveRuntimeRoot() {
  const installedRuntime = path.resolve(__dirname, '..', '..', 'runtime');
  if (fs.existsSync(path.join(installedRuntime, 'src', 'constants.mjs'))) {
    return installedRuntime;
  }
  const repoRoot = path.resolve(__dirname, '..', '..', '..', '..');
  if (fs.existsSync(path.join(repoRoot, 'src', 'constants.mjs'))) {
    return repoRoot;
  }
  throw new Error('No se encontró el runtime de skill-workflow (src/constants.mjs).');
}

export async function createSidecarHandlers({ homeOverride = undefined } = {}) {
  const RUNTIME_ROOT = resolveRuntimeRoot();
  const importRuntime = (relPath) => import(pathToFileURL(path.join(RUNTIME_ROOT, relPath)).href);

  const [
    constantsMod,
    gitMod,
    gitGuideMod,
    gitGraphMod,
    jsonStoreMod,
    statusCmdMod,
    doctorCmdMod,
    releaseCmdMod,
    guideCmdMod,
    logCmdMod,
    commandsCmdMod,
    wikiMod
  ] = await Promise.all([
    importRuntime('src/constants.mjs'),
    importRuntime('src/git.mjs'),
    importRuntime('src/git-guide.mjs'),
    importRuntime('src/git-graph.mjs'),
    importRuntime('src/json-store.mjs'),
    importRuntime('src/commands/status.mjs'),
    importRuntime('src/commands/doctor.mjs'),
    importRuntime('src/commands/release.mjs'),
    importRuntime('src/commands/guide.mjs'),
    importRuntime('src/commands/log.mjs'),
    importRuntime('src/commands/commands.mjs'),
    importRuntime('src/wiki.mjs')
  ]);

  const { PACKAGE_VERSION, getGlobalPaths } = constantsMod;
  const { assertSafeBranchForWrite, inspectGitStatus } = gitMod;
  const { buildGitGuideData } = gitGuideMod;
  const { buildGitFlowGraph } = gitGraphMod;
  const { readJsonState, writeJsonAtomic } = jsonStoreMod;
  const { collectStatusData } = statusCmdMod;
  const { collectDoctorData } = doctorCmdMod;
  const { collectReleaseData } = releaseCmdMod;
  const { setGitGuideEnabled } = guideCmdMod;
  const { appendMicroLogEntry, readMicroLogEntries } = logCmdMod;
  const { collectCommandsData } = commandsCmdMod;
  const {
    addWikiGotcha,
    lintProjectWiki,
    readWikiRegistry,
    resolveProjectWiki,
    resolveWikiGotcha,
    reviewProjectWiki,
    searchProjectWiki,
    setProjectWikiEnabled
  } = wikiMod;

  const effectiveHome = homeOverride || process.env.SKILL_WORKFLOW_HOME || os.homedir();
  const activeWorkspacesPath = path.join(effectiveHome, '.skill-workflow', 'active-workspaces.json');

  function isExistingDir(dirPath) {
    if (!dirPath || typeof dirPath !== 'string') return false;
    try {
      return fs.statSync(dirPath).isDirectory();
    } catch {
      return false;
    }
  }

  function normalizeDir(dirPath) {
    try {
      return fs.realpathSync(path.resolve(dirPath));
    } catch {
      return path.resolve(dirPath);
    }
  }

  function dirKey(dirPath) {
    return process.platform === 'win32' ? dirPath.toLowerCase() : dirPath;
  }

  function readActiveWorkspaces() {
    const res = readJsonState(activeWorkspacesPath);
    if (res.status === 'ok' && res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
      return {
        lastWorkspace: typeof res.data.lastWorkspace === 'string' ? res.data.lastWorkspace : null,
        recentWorkspaces: Array.isArray(res.data.recentWorkspaces)
          ? res.data.recentWorkspaces.filter((p) => typeof p === 'string' && p.trim())
          : [],
        byConversation: res.data.byConversation && typeof res.data.byConversation === 'object' && !Array.isArray(res.data.byConversation)
          ? res.data.byConversation
          : {}
      };
    }
    return { lastWorkspace: null, recentWorkspaces: [], byConversation: {} };
  }

  function recordWorkspace(rawDir, conversationId = '') {
    if (!isExistingDir(rawDir)) return null;
    const normalized = normalizeDir(rawDir);
    const current = readActiveWorkspaces();
    const key = dirKey(normalized);
    const nextRecent = [
      normalized,
      ...current.recentWorkspaces.filter((p) => dirKey(p) !== key)
    ].slice(0, MAX_RECENT_WORKSPACES);
    const nextByConv = { ...current.byConversation };
    if (conversationId && typeof conversationId === 'string') {
      nextByConv[conversationId] = normalized;
    }
    try {
      writeJsonAtomic(activeWorkspacesPath, {
        lastWorkspace: normalized,
        recentWorkspaces: nextRecent,
        byConversation: nextByConv,
        updatedAt: new Date().toISOString()
      });
    } catch {
      // No bloquear lecturas si el directorio no es escribible.
    }
    return normalized;
  }

  function listKnownProjects() {
    const active = readActiveWorkspaces();
    const seen = new Set();
    const items = [];

    const push = (rawPath, source) => {
      if (!rawPath || typeof rawPath !== 'string' || !isExistingDir(rawPath)) return;
      const abs = normalizeDir(rawPath);
      const key = dirKey(abs);
      if (seen.has(key)) return;
      seen.add(key);
      items.push({
        path: abs,
        name: path.basename(abs) || abs,
        source,
        hasManifest: fs.existsSync(path.join(abs, '.agents', 'skill-workflow.json')),
        hasGit: fs.existsSync(path.join(abs, '.git'))
      });
    };

    if (active.lastWorkspace) push(active.lastWorkspace, 'last');
    for (const p of active.recentWorkspaces) push(p, 'recent');

    try {
      const registry = readWikiRegistry(effectiveHome);
      if (registry?.projects && typeof registry.projects === 'object') {
        for (const projectPath of Object.keys(registry.projects)) {
          push(projectPath, 'wiki-registry');
        }
      }
    } catch {
      // Registry opcional.
    }

    const cwd = process.cwd();
    if (fs.existsSync(path.join(cwd, '.git'))) {
      push(cwd, 'cwd');
    }

    return items;
  }

  function resolveWorkspace(query = {}, config = {}, { allowFallback = true } = {}) {
    const convId = String(query?.conversationId || config?.conversationId || '').trim();
    const rawCwd = query?.cwd !== undefined && query?.cwd !== null ? String(query.cwd).trim() : '';

    if (rawCwd) {
      const candidate = path.resolve(rawCwd);
      if (!isExistingDir(candidate)) {
        return { ok: false, status: 400, error: `El directorio no existe o no es accesible: ${candidate}` };
      }
      const recorded = recordWorkspace(candidate, convId) || normalizeDir(candidate);
      return { ok: true, cwd: recorded, source: 'explicit' };
    }

    if (!allowFallback) {
      return { ok: false, status: 400, error: 'Debes indicar la ruta del proyecto (cwd).' };
    }

    const active = readActiveWorkspaces();
    if (convId && active.byConversation[convId] && isExistingDir(active.byConversation[convId])) {
      return { ok: true, cwd: normalizeDir(active.byConversation[convId]), source: 'conversation' };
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

  function buildQuickFileLinks(cwd) {
    if (!cwd) return [];
    const candidates = [
      { key: 'agents', label: 'AGENTS.md', rel: 'AGENTS.md' },
      { key: 'changelog', label: 'registro-cambios.md', rel: path.join('docs', 'registro-cambios.md') },
      { key: 'wikiIndex', label: 'docs/wiki/index.md', rel: path.join('docs', 'wiki', 'index.md') },
      { key: 'manifest', label: 'skill-workflow.json', rel: path.join('.agents', 'skill-workflow.json') }
    ];
    const links = [];
    for (const item of candidates) {
      const abs = path.join(cwd, item.rel);
      if (fs.existsSync(abs)) {
        links.push({
          key: item.key,
          label: item.label,
          relPath: item.rel.replace(/\\/g, '/'),
          uri: pathToFileURL(abs).href
        });
      }
    }
    return links;
  }

  function computeStateEtag(snapshot) {
    const hashInput = JSON.stringify({
      cwd: snapshot.cwd,
      branch: snapshot.status?.branch,
      hasCommits: snapshot.status?.hasCommits,
      hooksActive: snapshot.status?.hooksActive,
      gitignoreProtected: snapshot.status?.gitignoreProtected,
      sync: snapshot.status?.branchSync,
      wt: snapshot.files?.map((f) => `${f.path}:${f.staged ? 1 : 0}${f.unstaged ? 1 : 0}${f.untracked ? 1 : 0}${f.sensitive ? 1 : 0}`),
      gitGuideEnabled: snapshot.gitGuideEnabled,
      wiki: snapshot.status?.wiki,
      activeNode: snapshot.graph?.activeNodeId,
      topCommit: snapshot.graph?.commits?.[0]?.hash || null,
      upstream: snapshot.graph?.upstream,
      latestTag: snapshot.graph?.latestTag
    });
    return createHash('sha256').update(hashInput).digest('hex').slice(0, 24);
  }

  function buildStatePayload(cwd) {
    const { payload, workingTree, git, manifest } = collectStatusData({ home: effectiveHome }, cwd);
    const graph = buildGitFlowGraph(cwd);
    const files = workingTree.files.slice(0, 80).map((f) => ({
      path: String(f.path || '').replace(/\\/g, '/'),
      status: f.status || f.code || '',
      staged: Boolean(f.staged),
      unstaged: Boolean(f.unstaged),
      untracked: Boolean(f.untracked),
      sensitive: workingTree.sensitiveFiles.includes(f.path)
    }));
    const snapshot = {
      ok: true,
      needsProject: false,
      cwd,
      name: path.basename(cwd) || cwd,
      version: PACKAGE_VERSION,
      gitGuideEnabled: Boolean(manifest && manifest.gitGuide === true),
      status: payload,
      triage: payload.triage,
      graph,
      files,
      totalFiles: workingTree.files.length,
      isGitRepo: git.isRepo,
      originUrl: git.originUrl || null,
      quickFiles: buildQuickFileLinks(cwd),
      projects: listKnownProjects()
    };
    snapshot.etag = computeStateEtag(snapshot);
    return snapshot;
  }

  function buildWikiPayload(cwd, query = '') {
    const resolved = resolveProjectWiki(cwd, effectiveHome);
    const paths = getGlobalPaths(effectiveHome);
    const status = {
      enabled: Boolean(resolved.enabled),
      active: Boolean(resolved.active),
      mode: resolved.mode || null,
      wikiDir: resolved.wikiDir || null,
      relPath: resolved.relPath || null,
      trusted: Boolean(resolved.trusted),
      unseeded: Boolean(resolved.unseeded),
      hasGlobalWikiSkill: fs.existsSync(path.join(paths.geminiWikiSkillDir, 'SKILL.md')),
      indexStats: null,
      indexUri: resolved.indexPath && fs.existsSync(resolved.indexPath)
        ? pathToFileURL(resolved.indexPath).href
        : null,
      gotchasUri: resolved.wikiDir && fs.existsSync(path.join(resolved.wikiDir, 'gotchas.md'))
        ? pathToFileURL(path.join(resolved.wikiDir, 'gotchas.md')).href
        : null
    };

    let lint = null;
    let review = null;
    let search = null;

    if (resolved.wikiDir && fs.existsSync(resolved.wikiDir)) {
      const lintRes = lintProjectWiki(cwd, effectiveHome);
      lint = {
        ok: Boolean(lintRes.ok),
        disabled: Boolean(lintRes.disabled),
        checks: (lintRes.checks || []).slice(0, 60),
        stats: lintRes.stats || {}
      };
      if (lintRes.stats) {
        status.indexStats = {
          pages: lintRes.stats.pages ?? 0,
          indexLines: lintRes.stats.indexLines ?? 0,
          indexBytes: lintRes.stats.indexBytes ?? 0,
          maxLines: 40,
          maxBytes: 2560
        };
      }

      const revRes = reviewProjectWiki(cwd, effectiveHome, { all: true });
      review = {
        ok: Boolean(revRes.ok),
        disabled: Boolean(revRes.disabled),
        total: revRes.total ?? (revRes.items ? revRes.items.length : 0),
        openCount: revRes.openCount ?? 0,
        items: (revRes.items || []).slice(0, 60),
        prompt: revRes.prompt || ''
      };

      const cleanQuery = typeof query === 'string' ? query.trim() : '';
      if (cleanQuery) {
        search = searchProjectWiki({ cwd, homeDir: effectiveHome, query: cleanQuery, limit: 30 });
      }
    }

    return { ok: true, cwd, status, lint, review, search };
  }

  function copyTextToSystemClipboard(text) {
    if (typeof text !== 'string' || text.length === 0) {
      return { ok: false, status: 400, error: 'El texto a copiar no puede estar vacío.' };
    }
    if (Buffer.byteLength(text, 'utf8') > MAX_CLIPBOARD_BYTES) {
      return { ok: false, status: 400, error: 'El texto a copiar excede el límite de 256 KB.' };
    }

    const attempts = [];
    if (process.platform === 'win32') {
      attempts.push(
        ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; $t = [Console]::In.ReadToEnd(); Set-Clipboard -Value $t']],
        ['clip.exe', []]
      );
    } else if (process.platform === 'darwin') {
      attempts.push(['pbcopy', []]);
    } else {
      attempts.push(
        ['wl-copy', []],
        ['xclip', ['-selection', 'clipboard']],
        ['xsel', ['--clipboard', '--input']]
      );
    }

    for (const [cmd, args] of attempts) {
      try {
        const res = spawnSync(cmd, args, {
          input: text,
          encoding: 'utf8',
          timeout: 5000,
          windowsHide: true,
          stdio: ['pipe', 'ignore', 'pipe']
        });
        if (res.status === 0 && !res.error) {
          return { ok: true };
        }
      } catch {
        // Siguiente binario
      }
    }

    return { ok: false, status: 500, error: 'No se encontró una utilidad del sistema para escribir en el portapapeles.' };
  }

  const ok = (body) => ({ status: 200, body });
  const fail = (status, error) => ({ status, body: { ok: false, error } });

  return {
    routes: {
      'GET /api/state': async (query = {}, config = {}) => {
        const target = resolveWorkspace(query, config, { allowFallback: true });
        if (!target.ok) return fail(target.status, target.error);
        if (target.needsProject || !target.cwd) {
          return ok({
            ok: true,
            needsProject: true,
            cwd: null,
            version: PACKAGE_VERSION,
            projects: listKnownProjects()
          });
        }
        const snapshot = buildStatePayload(target.cwd);
        if (query?.etag && query.etag === snapshot.etag) {
          return ok({ ok: true, unchanged: true, etag: snapshot.etag, cwd: snapshot.cwd });
        }
        return ok(snapshot);
      },

      'GET /api/guide': async (query = {}, config = {}) => {
        const target = resolveWorkspace(query, config, { allowFallback: true });
        if (!target.ok) return fail(target.status, target.error);
        if (!target.cwd) return fail(400, 'Selecciona un proyecto primero.');
        const flags = {};
        if (query.shell === 'ps' || query.shell === 'bash') flags.shell = query.shell;
        if (typeof query.base === 'string' && query.base.trim()) flags.base = query.base.trim();
        if (typeof query.type === 'string' && query.type.trim()) flags.type = query.type.trim();
        if (typeof query.scope === 'string' && query.scope.trim()) flags.scope = query.scope.trim();
        if (typeof query.msg === 'string' && query.msg.trim()) flags.msg = query.msg.trim();
        return ok({ ok: true, cwd: target.cwd, guide: buildGitGuideData(target.cwd, flags) });
      },

      'GET /api/doctor': async (query = {}, config = {}) => {
        const target = resolveWorkspace(query, config, { allowFallback: true });
        if (!target.ok) return fail(target.status, target.error);
        if (!target.cwd) return fail(400, 'Selecciona un proyecto primero.');
        const online = query.online === '1' || query.online === 'true' || query.online === true;
        const doctor = await collectDoctorData({ online, home: effectiveHome }, target.cwd);
        return ok({ ...doctor, cwd: target.cwd });
      },

      'GET /api/release': async (query = {}, config = {}) => {
        const target = resolveWorkspace(query, config, { allowFallback: true });
        if (!target.ok) return fail(target.status, target.error);
        if (!target.cwd) return fail(400, 'Selecciona un proyecto primero.');
        const online = query.online === '1' || query.online === 'true' || query.online === true;
        const release = await collectReleaseData({ online, home: effectiveHome }, target.cwd);
        return ok({ ...release, cwd: target.cwd });
      },

      'GET /api/changelog': async (query = {}, config = {}) => {
        const target = resolveWorkspace(query, config, { allowFallback: true });
        if (!target.ok) return fail(target.status, target.error);
        if (!target.cwd) return fail(400, 'Selecciona un proyecto primero.');
        const data = readMicroLogEntries(target.cwd);
        const git = inspectGitStatus(target.cwd);
        return ok({
          ok: true,
          cwd: target.cwd,
          exists: data.exists,
          total: data.total,
          entries: [...data.entries].reverse().slice(0, 100),
          fileUri: data.exists ? pathToFileURL(data.filePath).href : null,
          currentBranch: git.currentBranch || null,
          writeBlocked: git.currentBranch === 'main' || git.currentBranch === 'master'
        });
      },

      'GET /api/wiki': async (query = {}, config = {}) => {
        const target = resolveWorkspace(query, config, { allowFallback: true });
        if (!target.ok) return fail(target.status, target.error);
        if (!target.cwd) return fail(400, 'Selecciona un proyecto primero.');
        return ok(buildWikiPayload(target.cwd, query.query || ''));
      },

      'GET /api/commands': async () => {
        return ok({ ok: true, ...collectCommandsData() });
      },

      'POST /api/git-guide': async (body = {}, config = {}) => {
        const target = resolveWorkspace(body, config, { allowFallback: false });
        if (!target.ok) return fail(target.status, target.error);
        const res = setGitGuideEnabled(target.cwd, Boolean(body.enabled));
        if (!res.ok) return fail(403, res.error);
        return ok({ ok: true, gitGuide: res.gitGuide, manifestPath: res.manifestPath });
      },

      'POST /api/log': async (body = {}, config = {}) => {
        const target = resolveWorkspace(body, config, { allowFallback: false });
        if (!target.ok) return fail(target.status, target.error);
        const res = appendMicroLogEntry(
          {
            asked: body.asked,
            done: body.done,
            files: body.files,
            ref: body.ref
          },
          target.cwd
        );
        if (!res.ok) return fail(403, res.error);
        return ok(res);
      },

      'POST /api/wiki/toggle': async (body = {}, config = {}) => {
        const target = resolveWorkspace(body, config, { allowFallback: false });
        if (!target.ok) return fail(target.status, target.error);
        const resolved = resolveProjectWiki(target.cwd, effectiveHome);
        if (!resolved.mode) {
          return fail(400, 'No hay una LLM Wiki inicializada en este proyecto. Ejecuta "swf wiki init" primero.');
        }
        if (resolved.mode === 'repo') {
          const guard = assertSafeBranchForWrite(
            target.cwd,
            `${body.enabled ? 'activar' : 'desactivar'} la wiki en modo repo`
          );
          if (!guard.ok) return fail(403, guard.error);
        }
        const res = setProjectWikiEnabled({
          cwd: target.cwd,
          homeDir: effectiveHome,
          enabled: Boolean(body.enabled)
        });
        if (!res.ok) return fail(400, res.error);
        if (res.needsManifestUpdate) {
          const manifestPath = path.join(target.cwd, '.agents', 'skill-workflow.json');
          const mState = readJsonState(manifestPath);
          if (mState.status === 'corrupted') {
            return fail(400, `El manifiesto ${manifestPath} contiene JSON inválido.`);
          }
          const existing = mState.status === 'ok' && mState.data && typeof mState.data === 'object'
            ? mState.data
            : {};
          writeJsonAtomic(manifestPath, {
            ...existing,
            wiki: {
              ...(existing.wiki && typeof existing.wiki === 'object' ? existing.wiki : {}),
              enabled: Boolean(body.enabled)
            },
            updatedAt: new Date().toISOString()
          });
        }
        return ok(res);
      },

      'POST /api/wiki/gotcha': async (body = {}, config = {}) => {
        const target = resolveWorkspace(body, config, { allowFallback: false });
        if (!target.ok) return fail(target.status, target.error);
        const res = addWikiGotcha({
          cwd: target.cwd,
          homeDir: effectiveHome,
          title: body.title,
          type: body.type || 'gotcha',
          detail: body.detail,
          sources: body.sources || ''
        });
        if (!res.ok) return fail(400, res.error);
        return ok(res);
      },

      'POST /api/wiki/gotcha/resolve': async (body = {}, config = {}) => {
        const target = resolveWorkspace(body, config, { allowFallback: false });
        if (!target.ok) return fail(target.status, target.error);
        const res = resolveWikiGotcha({
          cwd: target.cwd,
          homeDir: effectiveHome,
          id: body.id,
          status: body.status || 'resolved',
          note: body.note || ''
        });
        if (!res.ok) return fail(400, res.error);
        return ok(res);
      },

      'POST /api/clipboard': async (body = {}) => {
        const res = copyTextToSystemClipboard(body?.text);
        if (!res.ok) return fail(res.status || 500, res.error);
        return ok({ ok: true });
      }
    }
  };
}
