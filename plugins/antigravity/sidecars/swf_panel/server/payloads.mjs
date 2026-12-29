import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_STATE_FILES = 80;
const ETAG_LENGTH = 24;
const MAX_WIKI_ITEMS = 60;
const MAX_WIKI_SEARCH_HITS = 30;
const DEFAULT_WIKI_MAX_LINES = 40;
const DEFAULT_WIKI_MAX_BYTES = 2560;

export function buildQuickFileLinks(cwd) {
  if (!cwd) return [];
  const candidates = [
    { key: 'agents', label: 'AGENTS.md', rel: 'AGENTS.md' },
    { key: 'changelog', label: 'registro-cambios.md', rel: path.join('docs', 'registro-cambios.md') },
    { key: 'wikiIndex', label: 'docs/wiki/index.md', rel: path.join('docs', 'wiki', 'index.md') },
    { key: 'manifest', label: 'skill-workflow.json', rel: path.join('.agents', 'skill-workflow.json') }
  ];

  const links = [];
  for (const item of candidates) {
    const absPath = path.join(cwd, item.rel);
    if (!fs.existsSync(absPath)) continue;
    links.push({
      key: item.key,
      label: item.label,
      relPath: item.rel.replace(/\\/g, '/'),
      uri: pathToFileURL(absPath).href
    });
  }
  return links;
}

export function computeStateEtag(snapshot) {
  const hashInput = JSON.stringify({
    cwd: snapshot.cwd,
    branch: snapshot.status?.branch,
    hasCommits: snapshot.status?.hasCommits,
    hooksActive: snapshot.status?.hooksActive,
    gitignoreProtected: snapshot.status?.gitignoreProtected,
    sync: snapshot.status?.branchSync,
    wt: snapshot.files?.map((file) =>
      `${file.path}:${file.staged ? 1 : 0}${file.unstaged ? 1 : 0}${file.untracked ? 1 : 0}${file.sensitive ? 1 : 0}`
    ),
    gitGuideEnabled: snapshot.gitGuideEnabled,
    wiki: snapshot.status?.wiki,
    activeNode: snapshot.graph?.activeNodeId,
    topCommit: snapshot.graph?.commits?.[0]?.hash || null,
    upstream: snapshot.graph?.upstream,
    latestTag: snapshot.graph?.latestTag
  });
  return createHash('sha256').update(hashInput).digest('hex').slice(0, ETAG_LENGTH);
}

export function createPayloadBuilders({ effectiveHome, modules, workspaceStore }) {
  const { constantsMod, statusCmdMod, gitGraphMod, wikiMod } = modules;
  const { PACKAGE_VERSION, getGlobalPaths } = constantsMod;
  const maxWikiLines = constantsMod.WIKI_MAX_LINES ?? DEFAULT_WIKI_MAX_LINES;
  const maxWikiBytes = constantsMod.WIKI_MAX_BYTES ?? DEFAULT_WIKI_MAX_BYTES;

  function buildStatePayload(cwd) {
    const { payload, workingTree, git, manifest } = statusCmdMod.collectStatusData(
      { home: effectiveHome },
      cwd
    );
    const graph = gitGraphMod.buildGitFlowGraph(cwd);
    const sensitiveSet = new Set(workingTree.sensitiveFiles);
    const files = workingTree.files.slice(0, MAX_STATE_FILES).map((file) => ({
      path: String(file.path || '').replace(/\\/g, '/'),
      status: file.status || file.code || '',
      staged: Boolean(file.staged),
      unstaged: Boolean(file.unstaged),
      untracked: Boolean(file.untracked),
      sensitive: sensitiveSet.has(file.path)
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
      projects: workspaceStore.listKnownProjects()
    };
    snapshot.etag = computeStateEtag(snapshot);
    return snapshot;
  }

  function buildWikiPayload(cwd, query = '') {
    const resolved = wikiMod.resolveProjectWiki(cwd, effectiveHome);
    const paths = getGlobalPaths(effectiveHome);
    const gotchasPath = resolved.wikiDir ? path.join(resolved.wikiDir, 'gotchas.md') : null;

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
      gotchasUri: gotchasPath && fs.existsSync(gotchasPath)
        ? pathToFileURL(gotchasPath).href
        : null
    };

    if (!resolved.wikiDir || !fs.existsSync(resolved.wikiDir)) {
      return { ok: true, cwd, status, lint: null, review: null, search: null };
    }

    const lintResult = wikiMod.lintProjectWiki(cwd, effectiveHome);
    const lint = {
      ok: Boolean(lintResult.ok),
      disabled: Boolean(lintResult.disabled),
      checks: (lintResult.checks || []).slice(0, MAX_WIKI_ITEMS),
      stats: lintResult.stats || {}
    };
    if (lintResult.stats) {
      status.indexStats = {
        pages: lintResult.stats.pages ?? 0,
        indexLines: lintResult.stats.indexLines ?? 0,
        indexBytes: lintResult.stats.indexBytes ?? 0,
        maxLines: maxWikiLines,
        maxBytes: maxWikiBytes
      };
    }

    const reviewResult = wikiMod.reviewProjectWiki(cwd, effectiveHome, { all: true });
    const review = {
      ok: Boolean(reviewResult.ok),
      disabled: Boolean(reviewResult.disabled),
      total: reviewResult.total ?? (reviewResult.items ? reviewResult.items.length : 0),
      openCount: reviewResult.openCount ?? 0,
      items: (reviewResult.items || []).slice(0, MAX_WIKI_ITEMS),
      prompt: reviewResult.prompt || ''
    };

    const cleanQuery = typeof query === 'string' ? query.trim() : '';
    const search = cleanQuery
      ? wikiMod.searchProjectWiki({
          cwd,
          homeDir: effectiveHome,
          query: cleanQuery,
          limit: MAX_WIKI_SEARCH_HITS
        })
      : null;

    return { ok: true, cwd, status, lint, review, search };
  }

  return { buildStatePayload, buildWikiPayload };
}
