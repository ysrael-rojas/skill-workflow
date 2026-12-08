import fs from 'node:fs';
import path from 'node:path';
import {
  FETCH_TIMEOUT_MS,
  PACKAGE_VERSION,
  PLACEHOLDER_OWNER,
  UPDATE_CACHE_TTL_MS,
  getGlobalPaths,
  resolveRepoSlug
} from './constants.mjs';

export function compareSemver(a, b) {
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

export function isPlaceholderRepo(repo) {
  return !repo || repo.includes(PLACEHOLDER_OWNER) || !repo.includes('/');
}

export function readJsonIfExists(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function readUpdateCache(homeDir) {
  const { updateCacheJson } = getGlobalPaths(homeDir);
  return readJsonIfExists(updateCacheJson);
}

export function writeUpdateCache(homeDir, data) {
  const { stateDir, updateCacheJson } = getGlobalPaths(homeDir);
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(updateCacheJson, JSON.stringify(data, null, 2) + '\n', 'utf8');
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

  let remoteVersion = null;
  let source = 'none';
  let checkedAt = null;

  if (!isPlaceholderRepo(repo)) {
    const cache = readUpdateCache(homeDir);
    const now = Date.now();
    const cacheValid =
      !forceRefresh &&
      cache &&
      cache.repo === repo &&
      typeof cache.checkedAt === 'number' &&
      now - cache.checkedAt < UPDATE_CACHE_TTL_MS &&
      typeof cache.latestVersion === 'string';

    if (cacheValid) {
      remoteVersion = cache.latestVersion;
      checkedAt = cache.checkedAt;
      source = 'cache';
    } else {
      const fetched = await fetchLatestVersionFromGitHub(repo, { fetchImpl });
      if (fetched && fetched.version) {
        remoteVersion = fetched.version;
        checkedAt = now;
        source = 'github';
        try {
          writeUpdateCache(homeDir, {
            repo,
            latestVersion: fetched.version,
            checkedAt: now
          });
        } catch {
          // Ignore cache write errors
        }
      } else if (cache && cache.repo === repo && typeof cache.latestVersion === 'string') {
        remoteVersion = cache.latestVersion;
        checkedAt = cache.checkedAt || null;
        source = 'stale-cache';
      }
    }
  }

  const latestKnown = [PACKAGE_VERSION, globalVersion, remoteVersion]
    .filter(Boolean)
    .sort((a, b) => compareSemver(b, a))[0] || PACKAGE_VERSION;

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
