import path from 'node:path';
import {
  FETCH_TIMEOUT_MS,
  PACKAGE_VERSION,
  PLACEHOLDER_OWNER,
  UPDATE_CACHE_TTL_MS,
  getGlobalPaths,
  resolveRepoSlug
} from './constants.mjs';
import { readJsonIfExists, writeJsonAtomic } from './json-store.mjs';
import { compareSemver } from './semver.mjs';

export { compareSemver, readJsonIfExists };

export function isPlaceholderRepo(repo) {
  return !repo || repo.includes(PLACEHOLDER_OWNER) || !repo.includes('/');
}

export function readUpdateCache(homeDir) {
  const { updateCacheJson } = getGlobalPaths(homeDir);
  return readJsonIfExists(updateCacheJson);
}

export function writeUpdateCache(homeDir, data) {
  const { updateCacheJson } = getGlobalPaths(homeDir);
  writeJsonAtomic(updateCacheJson, data);
}

export async function fetchLatestVersionFromGitHub(
  repo,
  { timeoutMs = FETCH_TIMEOUT_MS, fetchImpl = globalThis.fetch } = {}
) {
  if (isPlaceholderRepo(repo) || typeof fetchImpl !== 'function') {
    return null;
  }

  const url = `https://raw.githubusercontent.com/${repo}/main/package.json`;
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? AbortSignal.timeout(timeoutMs)
        : undefined
    });
    if (!response || !response.ok) {
      return null;
    }
    const pkg = await response.json();
    if (!pkg || typeof pkg.version !== 'string') {
      return null;
    }
    return {
      version: pkg.version.trim(),
      url
    };
  } catch {
    return null;
  }
}

function isFreshCacheForRepo(cache, repo, now) {
  return Boolean(
    cache &&
    cache.repo === repo &&
    typeof cache.checkedAt === 'number' &&
    now - cache.checkedAt < UPDATE_CACHE_TTL_MS &&
    typeof cache.latestVersion === 'string'
  );
}

function tryPersistUpdateCache(homeDir, entry) {
  try {
    writeUpdateCache(homeDir, entry);
  } catch {
    // Update checks are best-effort and must never break CLI execution.
  }
}

async function resolveRemoteVersion({ repo, homeDir, forceRefresh, fetchImpl }) {
  if (isPlaceholderRepo(repo)) {
    return { remoteVersion: null, source: 'none', checkedAt: null };
  }

  const cache = readUpdateCache(homeDir);
  const now = Date.now();
  if (!forceRefresh && isFreshCacheForRepo(cache, repo, now)) {
    return {
      remoteVersion: cache.latestVersion,
      source: 'cache',
      checkedAt: cache.checkedAt
    };
  }

  const fetched = await fetchLatestVersionFromGitHub(repo, { fetchImpl });
  if (fetched && fetched.version) {
    tryPersistUpdateCache(homeDir, {
      repo,
      latestVersion: fetched.version,
      checkedAt: now
    });
    return {
      remoteVersion: fetched.version,
      source: 'github',
      checkedAt: now
    };
  }

  if (cache && cache.repo === repo && typeof cache.latestVersion === 'string') {
    return {
      remoteVersion: cache.latestVersion,
      source: 'stale-cache',
      checkedAt: cache.checkedAt || null
    };
  }

  return { remoteVersion: null, source: 'none', checkedAt: null };
}

function buildUpdateNotices({ repo, globalVersion, projectVersion, remoteVersion, latestKnown }) {
  const hasGlobalUpdate = Boolean(
    globalVersion && remoteVersion && compareSemver(remoteVersion, globalVersion) > 0
  );
  const hasProjectUpdate = Boolean(
    projectVersion && compareSemver(latestKnown, projectVersion) > 0
  );

  const notices = [];
  if (hasGlobalUpdate) {
    notices.push(
      `Actualización global disponible en GitHub (${repo}): v${globalVersion} -> v${remoteVersion}.`
    );
  }
  if (hasProjectUpdate) {
    notices.push(
      `Este proyecto usa skill-workflow v${projectVersion} y está disponible v${latestKnown}.`
    );
  }

  return { hasGlobalUpdate, hasProjectUpdate, notices };
}

export async function checkForUpdates({
  cwd = process.cwd(),
  homeDir,
  repoOverride,
  forceRefresh = false,
  fetchImpl = globalThis.fetch
} = {}) {
  const paths = getGlobalPaths(homeDir);
  const meta = readJsonIfExists(paths.metaJson);
  const projectManifest = readJsonIfExists(path.join(cwd, '.agents', 'skill-workflow.json'));

  const repo = resolveRepoSlug(repoOverride || projectManifest?.repo || meta?.repo);
  const globalVersion = meta?.version || null;
  const projectVersion = projectManifest?.version || null;

  const { remoteVersion, source, checkedAt } = await resolveRemoteVersion({
    repo,
    homeDir,
    forceRefresh,
    fetchImpl
  });

  const latestKnown = [PACKAGE_VERSION, globalVersion, remoteVersion]
    .filter(Boolean)
    .sort((a, b) => compareSemver(b, a))[0] || PACKAGE_VERSION;

  const { hasGlobalUpdate, hasProjectUpdate, notices } = buildUpdateNotices({
    repo,
    globalVersion,
    projectVersion,
    remoteVersion,
    latestKnown
  });

  return {
    currentPackageVersion: PACKAGE_VERSION,
    globalVersion,
    projectVersion,
    remoteVersion,
    latestKnown,
    hasGlobalUpdate,
    hasProjectUpdate,
    hasAnyUpdate: hasGlobalUpdate || hasProjectUpdate,
    repo,
    source,
    checkedAt,
    message: notices.join(' ')
  };
}
