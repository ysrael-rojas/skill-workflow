import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { GITHUB_REPO_SLUG_REGEX, PROTECTED_BRANCHES } from './constants.mjs';
import { isSensitiveFile } from './security-rules.mjs';

export { isSensitiveFile };

const GH_API_TIMEOUT_MS = 4000;
const GIT_LARGE_MAX_BUFFER = 10 * 1024 * 1024;
const DEFAULT_RECENT_COMMITS_LIMIT = 12;

const GIT_ESCAPE_BYTES = {
  '\\': 0x5c,
  '"': 0x22,
  t: 0x09,
  n: 0x0a,
  r: 0x0d,
  b: 0x08,
  f: 0x0c,
  a: 0x07,
  v: 0x0b
};

function runGit(cwd, args, { trim = true, maxBuffer } = {}) {
  try {
    const options = {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    };
    if (maxBuffer) options.maxBuffer = maxBuffer;
    const raw = execFileSync('git', args, options);
    return {
      ok: true,
      stdout: trim ? raw.trim() : raw.replace(/(?:\r?\n)+$/, ''),
      stderr: ''
    };
  } catch (err) {
    return {
      ok: false,
      stdout: err && err.stdout ? String(err.stdout).trim() : '',
      stderr: err && err.stderr ? String(err.stderr).trim() : String(err?.message || '')
    };
  }
}

export function runGitReadOnly(cwd, args, options = {}) {
  return runGit(cwd, args, options);
}

export function isProtectedBranch(branch) {
  return Boolean(branch && PROTECTED_BRANCHES.has(branch));
}

function createEmptyGitStatus({ gitAvailable, hasHusky }) {
  return {
    gitAvailable,
    isRepo: false,
    hasCommits: false,
    currentBranch: null,
    hasMain: false,
    hasDev: false,
    remotes: {},
    originUrl: null,
    isGitHubOrigin: false,
    hooksPath: null,
    hasHusky,
    isDirty: false
  };
}

function parseLeftRightCounts(stdout) {
  if (!stdout) return { left: 0, right: 0, valid: false };
  const parts = stdout.trim().split(/\s+/);
  return {
    left: Number.parseInt(parts[0], 10) || 0,
    right: Number.parseInt(parts[1], 10) || 0,
    valid: true
  };
}

function resolveBranchRef(cwd, branch, { fallbackToMaster = false } = {}) {
  const candidates = [
    { verify: `refs/heads/${branch}`, ref: branch },
    { verify: `refs/remotes/origin/${branch}`, ref: `origin/${branch}` }
  ];
  if (fallbackToMaster && branch === 'main') {
    candidates.push(
      { verify: 'refs/heads/master', ref: 'master' },
      { verify: 'refs/remotes/origin/master', ref: 'origin/master' }
    );
  }
  for (const candidate of candidates) {
    if (runGit(cwd, ['show-ref', '--verify', '--quiet', candidate.verify]).ok) {
      return candidate.ref;
    }
  }
  return null;
}

export function isGitAvailable() {
  try {
    execFileSync('git', ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return true;
  } catch {
    return false;
  }
}

export function parseRemotesOutput(raw) {
  const remotes = {};
  if (!raw) return remotes;
  for (const line of raw.split(/\r?\n/)) {
    const match = line.trim().match(/^(\S+)\s+(\S+)\s+\((fetch|push)\)$/);
    if (match && !remotes[match[1]]) {
      remotes[match[1]] = match[2];
    }
  }
  return remotes;
}

export function isGitHubRemoteUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /github\.com[:/]/i.test(url);
}

export function inspectGitStatus(cwd) {
  const gitAvailable = isGitAvailable();
  const hasHusky = fs.existsSync(path.join(cwd, '.husky'));
  if (!gitAvailable) {
    return createEmptyGitStatus({ gitAvailable: false, hasHusky });
  }

  const inside = runGit(cwd, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout !== 'true') {
    return createEmptyGitStatus({ gitAvailable: true, hasHusky });
  }

  const hasCommits = runGit(cwd, ['rev-parse', '--verify', 'HEAD']).ok;
  const branchRes = runGit(cwd, ['branch', '--show-current']);
  let currentBranch = branchRes.ok && branchRes.stdout ? branchRes.stdout : null;
  if (!currentBranch) {
    const symRef = runGit(cwd, ['symbolic-ref', '--short', 'HEAD']);
    if (symRef.ok && symRef.stdout) currentBranch = symRef.stdout;
  }

  const hasMain =
    runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/heads/main']).ok ||
    runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/heads/master']).ok;
  const hasDev = runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/heads/dev']).ok;

  const remotesRes = runGit(cwd, ['remote', '-v']);
  const remotes = remotesRes.ok ? parseRemotesOutput(remotesRes.stdout) : {};
  const originUrl = remotes.origin || null;
  const hooksPathRes = runGit(cwd, ['config', '--local', '--get', 'core.hooksPath']);
  const statusRes = runGit(cwd, ['status', '--porcelain']);

  return {
    gitAvailable: true,
    isRepo: true,
    hasCommits,
    currentBranch,
    hasMain,
    hasDev,
    remotes,
    originUrl,
    isGitHubOrigin: isGitHubRemoteUrl(originUrl),
    hooksPath: hooksPathRes.ok && hooksPathRes.stdout ? hooksPathRes.stdout : null,
    hasHusky,
    isDirty: statusRes.ok && statusRes.stdout.length > 0
  };
}

export function initGitRepo(cwd) {
  let res = runGit(cwd, ['init', '-b', 'main']);
  if (!res.ok) {
    res = runGit(cwd, ['init']);
    if (res.ok) {
      runGit(cwd, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    }
  }
  return res;
}

export function ensureDevBranch(cwd) {
  const status = inspectGitStatus(cwd);
  if (!status.isRepo) return { action: 'skipped', reason: 'not-a-repo' };
  if (!status.hasCommits) return { action: 'pending-first-commit', reason: 'no-commits' };

  let created = false;
  if (!status.hasDev) {
    const createRes = runGit(cwd, ['branch', 'dev']);
    if (!createRes.ok) return { action: 'error', reason: createRes.stderr };
    created = true;
  }

  let switched = false;
  if (isProtectedBranch(status.currentBranch)) {
    let switchRes = runGit(cwd, ['switch', 'dev']);
    if (!switchRes.ok) {
      switchRes = runGit(cwd, ['checkout', 'dev']);
    }
    if (!switchRes.ok) {
      return { action: 'error', reason: switchRes.stderr || 'No se pudo cambiar a la rama dev.' };
    }
    switched = true;
  }

  let action = 'exists';
  if (created) action = 'created';
  else if (switched) action = 'switched';

  return { action, created, switched };
}

export function configureHooksPath(cwd, hooksDir = '.githooks') {
  return runGit(cwd, ['config', 'core.hooksPath', hooksDir]);
}

/**
 * Extracts "owner/repo" from a GitHub HTTPS or SSH remote URL.
 */
export function parseGitHubRepoSlug(url) {
  if (!url || typeof url !== 'string') return null;
  const match = url.trim().match(GITHUB_REPO_SLUG_REGEX);
  return match ? match[1] : null;
}

/**
 * Checks whether GitHub CLI (`gh`) is available in PATH.
 */
export function isGhAvailable() {
  try {
    execFileSync('gh', ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return true;
  } catch {
    return false;
  }
}

function unquoteGitPath(rawPath) {
  const clean = rawPath.trim();
  if (!clean.startsWith('"') || !clean.endsWith('"') || clean.length < 2) {
    return clean;
  }

  const inner = clean.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < inner.length; i += 1) {
    if (inner[i] !== '\\' || i + 1 >= inner.length) {
      bytes.push(...Buffer.from(inner[i], 'utf8'));
      continue;
    }

    const octalCandidate = inner.slice(i + 1, i + 4);
    if (/^[0-7]{3}$/.test(octalCandidate)) {
      bytes.push(Number.parseInt(octalCandidate, 8));
      i += 3;
      continue;
    }

    const next = inner[i + 1];
    if (Object.hasOwn(GIT_ESCAPE_BYTES, next)) {
      bytes.push(GIT_ESCAPE_BYTES[next]);
    } else {
      bytes.push(...Buffer.from(next, 'utf8'));
    }
    i += 1;
  }
  return Buffer.from(bytes).toString('utf8');
}

/**
 * Inspects staged, unstaged, untracked, and potentially sensitive files.
 */
export function inspectWorkingTree(cwd) {
  const result = {
    files: [],
    staged: [],
    unstaged: [],
    untracked: [],
    sensitiveFiles: [],
    safeFiles: []
  };

  const res = runGit(cwd, ['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '-uall'], { trim: false });
  if (!res.ok || !res.stdout) return result;

  for (const line of res.stdout.split(/\r?\n/)) {
    if (!line || line.length < 4) continue;
    const indexStatus = line[0];
    const workTreeStatus = line[1];
    let rawPath = line.slice(3);

    if (rawPath.includes(' -> ')) {
      const parts = rawPath.split(' -> ');
      rawPath = parts[parts.length - 1];
    }

    const filePath = unquoteGitPath(rawPath);
    const isUntracked = indexStatus === '?' && workTreeStatus === '?';
    const isStaged = !isUntracked && indexStatus !== ' ' && indexStatus !== '!';
    const isUnstaged = !isUntracked && workTreeStatus !== ' ' && workTreeStatus !== '!';

    const entry = { path: filePath, indexStatus, workTreeStatus, staged: isStaged, unstaged: isUnstaged, untracked: isUntracked };
    result.files.push(entry);
    if (isStaged) result.staged.push(entry);
    if (isUnstaged) result.unstaged.push(entry);
    if (isUntracked) result.untracked.push(entry);
    if (isSensitiveFile(filePath)) result.sensitiveFiles.push(filePath);
    else result.safeFiles.push(filePath);
  }

  return result;
}

/**
 * Lists tracked files matching sensitive patterns without swallowing Git failures.
 */
export function listTrackedSensitiveFiles(cwd) {
  const res = runGit(cwd, ['-c', 'core.quotepath=false', 'ls-files'], {
    trim: false,
    maxBuffer: GIT_LARGE_MAX_BUFFER
  });
  if (!res.ok) {
    return { ok: false, files: [], error: res.stderr || 'git ls-files falló.' };
  }
  const files = res.stdout
    ? res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .filter((filePath) => isSensitiveFile(filePath))
    : [];
  return { ok: true, files, error: null };
}

/**
 * Returns the latest reachable Git tag or null.
 */
export function readLatestTag(cwd) {
  const res = runGit(cwd, ['describe', '--tags', '--abbrev=0']);
  return res.ok && res.stdout ? res.stdout : null;
}

/**
 * Returns recent commits formatted with short hash, subject, and Unix timestamp.
 */
export function readRecentCommits(cwd, limit = DEFAULT_RECENT_COMMITS_LIMIT) {
  const res = runGit(cwd, ['log', `-${limit}`, '--format=%h\t%s\t%ct']);
  if (!res.ok || !res.stdout) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((line) => {
      const [hash, subject, ts] = line.split('\t');
      return {
        hash: (hash || '').trim(),
        subject: (subject || '').trim(),
        ts: Number.parseInt(ts, 10) || 0
      };
    })
    .filter((entry) => entry.hash);
}

/**
 * Checks tracking upstream branch and ahead/behind counts.
 */
export function inspectUpstream(cwd) {
  const upRes = runGit(cwd, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  if (!upRes.ok || !upRes.stdout) {
    return { hasUpstream: false, upstream: null, behind: 0, ahead: 0 };
  }

  const countsRes = runGit(cwd, ['rev-list', '--left-right', '--count', '@{u}...HEAD']);
  const counts = countsRes.ok ? parseLeftRightCounts(countsRes.stdout) : { left: 0, right: 0 };

  return {
    hasUpstream: true,
    upstream: upRes.stdout,
    behind: counts.left,
    ahead: counts.right
  };
}

/**
 * Inspects commits and changed files between a base branch and HEAD.
 */
export function inspectBranchRange(cwd, baseBranch) {
  const empty = { baseExists: false, baseRef: null, commits: [], changedFiles: [] };
  if (!baseBranch) return empty;

  const baseRef = resolveBranchRef(cwd, baseBranch);
  if (!baseRef) return empty;

  const logRes = runGit(cwd, ['log', `${baseRef}..HEAD`, '--format=%s']);
  const commits = logRes.ok && logRes.stdout
    ? logRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    : [];

  const diffRes = runGit(cwd, ['diff', '--name-only', `${baseRef}...HEAD`]);
  const changedFiles = diffRes.ok && diffRes.stdout
    ? diffRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    : [];

  return { baseExists: true, baseRef, commits, changedFiles };
}

/**
 * Checks whether a Git tag exists locally in the repository.
 */
export function hasGitTag(cwd, tagName) {
  if (!tagName || typeof tagName !== 'string') return false;
  return runGit(cwd, ['show-ref', '--verify', '--quiet', `refs/tags/${tagName}`]).ok;
}

/**
 * Computes ahead/behind commit counts between two branches (defaults to dev vs main).
 */
export function inspectBranchDivergence(cwd, leftBranch = 'dev', rightBranch = 'main') {
  const empty = { comparable: false, leftRef: null, rightRef: null, leftAhead: 0, rightAhead: 0 };
  if (!leftBranch || !rightBranch) return empty;
  if (!runGit(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${leftBranch}`]).ok) {
    return empty;
  }

  const rightRef = resolveBranchRef(cwd, rightBranch, { fallbackToMaster: true });
  if (!rightRef) return empty;

  const countsRes = runGit(cwd, ['rev-list', '--left-right', '--count', `${leftBranch}...${rightRef}`]);
  const counts = countsRes.ok ? parseLeftRightCounts(countsRes.stdout) : { valid: false };
  if (!counts.valid) return empty;

  return {
    comparable: true,
    leftRef: leftBranch,
    rightRef,
    leftAhead: counts.left,
    rightAhead: counts.right
  };
}

/**
 * Guards write operations against executing directly on protected main/master branches.
 */
export function assertSafeBranchForWrite(cwd, actionLabel = 'modificar archivos del repositorio') {
  const git = inspectGitStatus(cwd);
  if (git.isRepo && git.hasCommits && isProtectedBranch(git.currentBranch)) {
    return {
      ok: false,
      branch: git.currentBranch,
      error: `Prohibido ${actionLabel} directamente en la rama protegida "${git.currentBranch}". Cambia a "dev" (git switch dev) o usa una sub-rama.`
    };
  }
  return { ok: true, git };
}

/**
 * Checks whether a path is ignored by .gitignore / Git exclude rules.
 */
export function isPathIgnoredByGit(cwd, targetPath = '.env') {
  if (!targetPath || typeof targetPath !== 'string') return false;
  return runGit(cwd, ['check-ignore', '-q', targetPath]).ok;
}

function patternMatchesDotEnv(pattern) {
  const norm = pattern.replace(/^\//, '').replace(/^\*\*\//, '');
  return norm === '.env' || norm === '.env*' || norm === '*.env';
}

function evaluateIgnoreLines(content, currentlyIgnored) {
  let ignored = currentlyIgnored;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('!')) {
      if (patternMatchesDotEnv(line.slice(1).trim())) ignored = false;
    } else if (patternMatchesDotEnv(line)) {
      ignored = true;
    }
  }
  return ignored;
}

/**
 * Checks whether `.env` is ignored by the repository's own `.gitignore` or `.git/info/exclude`,
 * without being fooled by a user's global `~/.gitignore_global`.
 */
export function isEnvProtectedInRepoGitignore(cwd) {
  const files = [path.join(cwd, '.gitignore')];
  const gitDirRes = runGit(cwd, ['rev-parse', '--git-dir']);
  if (gitDirRes.ok && gitDirRes.stdout) {
    const resolvedGitDir = path.isAbsolute(gitDirRes.stdout)
      ? gitDirRes.stdout
      : path.join(cwd, gitDirRes.stdout);
    files.push(path.join(resolvedGitDir, 'info', 'exclude'));
  } else {
    files.push(path.join(cwd, '.git', 'info', 'exclude'));
  }

  let ignored = false;
  for (const file of files) {
    let content = '';
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch (err) {
      if (err?.code === 'ENOENT') continue;
      continue;
    }
    ignored = evaluateIgnoreLines(content, ignored);
  }
  return ignored;
}

function isGitHubNotFoundError(err) {
  const details = `${err?.stderr || ''} ${err?.stdout || ''} ${err?.message || ''}`;
  return /404|not protected|Branch not protected/i.test(details);
}

/**
 * Queries GitHub API via `gh` to check whether a branch has Branch Protection or active Rulesets.
 */
export function checkGitHubBranchProtection(repoSlug, branch = 'main') {
  if (process.env.SKILL_WORKFLOW_SKIP_NETWORK === '1' || !repoSlug || !isGhAvailable()) {
    return { checked: false, protected: null, source: null, reason: 'skipped' };
  }

  let protectionNotFound = false;
  try {
    execFileSync('gh', ['api', `repos/${repoSlug}/branches/${branch}/protection`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: GH_API_TIMEOUT_MS
    });
    return { checked: true, protected: true, source: 'branch-protection', reason: null };
  } catch (err) {
    if (!isGitHubNotFoundError(err)) {
      return { checked: false, protected: null, source: null, reason: 'unavailable' };
    }
    protectionNotFound = true;
  }

  try {
    const out = execFileSync('gh', ['api', `repos/${repoSlug}/rules/branches/${branch}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: GH_API_TIMEOUT_MS
    });
    const rules = JSON.parse(out || '[]');
    if (Array.isArray(rules) && rules.length > 0) {
      return { checked: true, protected: true, source: 'rulesets', reason: null };
    }
    if (protectionNotFound && Array.isArray(rules) && rules.length === 0) {
      return { checked: true, protected: false, source: null, reason: 'not-configured' };
    }
  } catch (err) {
    // Only report confirmed unprotected when Rulesets API explicitly returned 404.
    if (protectionNotFound && isGitHubNotFoundError(err)) {
      return { checked: true, protected: false, source: null, reason: 'not-configured' };
    }
    return { checked: false, protected: null, source: null, reason: 'unavailable' };
  }

  return { checked: false, protected: null, source: null, reason: 'unavailable' };
}
