import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isSensitiveFile } from './security-rules.mjs';

export { isSensitiveFile };

function runGit(cwd, args, { trim = true } = {}) {
  try {
    const raw = execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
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
    return {
      gitAvailable: false,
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

  const inside = runGit(cwd, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout !== 'true') {
    return {
      gitAvailable: true,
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

  const headCheck = runGit(cwd, ['rev-parse', '--verify', 'HEAD']);
  const hasCommits = headCheck.ok;

  const branchRes = runGit(cwd, ['branch', '--show-current']);
  let currentBranch = branchRes.ok && branchRes.stdout ? branchRes.stdout : null;
  if (!currentBranch) {
    const symRef = runGit(cwd, ['symbolic-ref', '--short', 'HEAD']);
    if (symRef.ok && symRef.stdout) {
      currentBranch = symRef.stdout;
    }
  }

  const hasMain =
    runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/heads/main']).ok ||
    runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/heads/master']).ok;
  const hasDev = runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/heads/dev']).ok;

  const remotesRes = runGit(cwd, ['remote', '-v']);
  const remotes = remotesRes.ok ? parseRemotesOutput(remotesRes.stdout) : {};
  const originUrl = remotes.origin || null;
  const isGitHubOrigin = isGitHubRemoteUrl(originUrl);

  const hooksPathRes = runGit(cwd, ['config', '--local', '--get', 'core.hooksPath']);
  const hooksPath = hooksPathRes.ok && hooksPathRes.stdout ? hooksPathRes.stdout : null;

  const statusRes = runGit(cwd, ['status', '--porcelain']);
  const isDirty = statusRes.ok && statusRes.stdout.length > 0;

  return {
    gitAvailable: true,
    isRepo: true,
    hasCommits,
    currentBranch,
    hasMain,
    hasDev,
    remotes,
    originUrl,
    isGitHubOrigin,
    hooksPath,
    hasHusky,
    isDirty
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
  if (!status.isRepo) {
    return { action: 'skipped', reason: 'not-a-repo' };
  }
  if (!status.hasCommits) {
    return { action: 'pending-first-commit', reason: 'no-commits' };
  }

  let created = false;
  if (!status.hasDev) {
    const createRes = runGit(cwd, ['branch', 'dev']);
    if (!createRes.ok) {
      return { action: 'error', reason: createRes.stderr };
    }
    created = true;
  }

  let switched = false;
  if (status.currentBranch === 'main' || status.currentBranch === 'master') {
    let switchRes = runGit(cwd, ['switch', 'dev']);
    if (!switchRes.ok) {
      switchRes = runGit(cwd, ['checkout', 'dev']);
    }
    switched = switchRes.ok;
  }

  return {
    action: created ? 'created' : switched ? 'switched' : 'exists',
    created,
    switched
  };
}

export function configureHooksPath(cwd, hooksDir = '.githooks') {
  return runGit(cwd, ['config', 'core.hooksPath', hooksDir]);
}

/**
 * Extracts "owner/repo" from a GitHub HTTPS or SSH remote URL.
 */
export function parseGitHubRepoSlug(url) {
  if (!url || typeof url !== 'string') return null;
  const match = url.trim().match(/github\.com(?::\d+)?[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i);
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
  let clean = rawPath.trim();
  if (clean.startsWith('"') && clean.endsWith('"') && clean.length >= 2) {
    clean = clean.slice(1, -1);
    const bytes = [];
    for (let i = 0; i < clean.length; i += 1) {
      if (clean[i] === '\\' && i + 1 < clean.length) {
        const next = clean[i + 1];
        if (/^[0-7]{3}$/.test(clean.slice(i + 1, i + 4))) {
          bytes.push(Number.parseInt(clean.slice(i + 1, i + 4), 8));
          i += 3;
        } else if (next === '\\') {
          bytes.push(0x5c);
          i += 1;
        } else if (next === '"') {
          bytes.push(0x22);
          i += 1;
        } else if (next === 't') {
          bytes.push(0x09);
          i += 1;
        } else if (next === 'n') {
          bytes.push(0x0a);
          i += 1;
        } else if (next === 'r') {
          bytes.push(0x0d);
          i += 1;
        } else if (next === 'b') {
          bytes.push(0x08);
          i += 1;
        } else if (next === 'f') {
          bytes.push(0x0c);
          i += 1;
        } else if (next === 'a') {
          bytes.push(0x07);
          i += 1;
        } else if (next === 'v') {
          bytes.push(0x0b);
          i += 1;
        } else {
          bytes.push(...Buffer.from(next, 'utf8'));
          i += 1;
        }
      } else {
        bytes.push(...Buffer.from(clean[i], 'utf8'));
      }
    }
    return Buffer.from(bytes).toString('utf8');
  }
  return clean;
}

/**
 * Inspects staged, unstaged, untracked, and potentially sensitive files.
 */
export function inspectWorkingTree(cwd) {
  const empty = {
    files: [],
    staged: [],
    unstaged: [],
    untracked: [],
    sensitiveFiles: [],
    safeFiles: []
  };

  const res = runGit(cwd, ['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '-uall'], { trim: false });
  if (!res.ok || !res.stdout) {
    return empty;
  }

  const files = [];
  const staged = [];
  const unstaged = [];
  const untracked = [];
  const sensitiveFiles = [];
  const safeFiles = [];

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

    const entry = {
      path: filePath,
      indexStatus,
      workTreeStatus,
      staged: isStaged,
      unstaged: isUnstaged,
      untracked: isUntracked
    };

    files.push(entry);
    if (isStaged) staged.push(entry);
    if (isUnstaged) unstaged.push(entry);
    if (isUntracked) untracked.push(entry);

    if (isSensitiveFile(filePath)) {
      sensitiveFiles.push(filePath);
    } else {
      safeFiles.push(filePath);
    }
  }

  return {
    files,
    staged,
    unstaged,
    untracked,
    sensitiveFiles,
    safeFiles
  };
}

/**
 * Checks tracking upstream branch and ahead/behind counts.
 */
export function inspectUpstream(cwd) {
  const upRes = runGit(cwd, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  if (!upRes.ok || !upRes.stdout) {
    return {
      hasUpstream: false,
      upstream: null,
      behind: 0,
      ahead: 0
    };
  }

  const countsRes = runGit(cwd, ['rev-list', '--left-right', '--count', '@{u}...HEAD']);
  let behind = 0;
  let ahead = 0;
  if (countsRes.ok && countsRes.stdout) {
    const parts = countsRes.stdout.split(/\s+/);
    behind = Number.parseInt(parts[0], 10) || 0;
    ahead = Number.parseInt(parts[1], 10) || 0;
  }

  return {
    hasUpstream: true,
    upstream: upRes.stdout,
    behind,
    ahead
  };
}

/**
 * Inspects commits and changed files between a base branch and HEAD.
 */
export function inspectBranchRange(cwd, baseBranch) {
  if (!baseBranch) {
    return { baseExists: false, baseRef: null, commits: [], changedFiles: [] };
  }

  let baseRef = null;
  if (runGit(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${baseBranch}`]).ok) {
    baseRef = baseBranch;
  } else if (runGit(cwd, ['show-ref', '--verify', '--quiet', `refs/remotes/origin/${baseBranch}`]).ok) {
    baseRef = `origin/${baseBranch}`;
  }

  if (!baseRef) {
    return { baseExists: false, baseRef: null, commits: [], changedFiles: [] };
  }

  const logRes = runGit(cwd, ['log', `${baseRef}..HEAD`, '--format=%s']);
  const commits = logRes.ok && logRes.stdout
    ? logRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    : [];

  const diffRes = runGit(cwd, ['diff', '--name-only', `${baseRef}...HEAD`]);
  const changedFiles = diffRes.ok && diffRes.stdout
    ? diffRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    : [];

  return {
    baseExists: true,
    baseRef,
    commits,
    changedFiles
  };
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
  const empty = {
    comparable: false,
    leftRef: null,
    rightRef: null,
    leftAhead: 0,
    rightAhead: 0
  };

  if (!leftBranch || !rightBranch) return empty;
  if (!runGit(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${leftBranch}`]).ok) {
    return empty;
  }

  let rightRef = null;
  if (runGit(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${rightBranch}`]).ok) {
    rightRef = rightBranch;
  } else if (runGit(cwd, ['show-ref', '--verify', '--quiet', `refs/remotes/origin/${rightBranch}`]).ok) {
    rightRef = `origin/${rightBranch}`;
  } else if (rightBranch === 'main') {
    if (runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/heads/master']).ok) {
      rightRef = 'master';
    } else if (runGit(cwd, ['show-ref', '--verify', '--quiet', 'refs/remotes/origin/master']).ok) {
      rightRef = 'origin/master';
    }
  }

  if (!rightRef) return empty;

  const countsRes = runGit(cwd, ['rev-list', '--left-right', '--count', `${leftBranch}...${rightRef}`]);
  if (!countsRes.ok || !countsRes.stdout) return empty;

  const parts = countsRes.stdout.split(/\s+/);
  const leftAhead = Number.parseInt(parts[0], 10) || 0;
  const rightAhead = Number.parseInt(parts[1], 10) || 0;

  return {
    comparable: true,
    leftRef: leftBranch,
    rightRef,
    leftAhead,
    rightAhead
  };
}

/**
 * Guards write operations against executing directly on protected main/master branches.
 */
export function assertSafeBranchForWrite(cwd, actionLabel = 'modificar archivos del repositorio') {
  const git = inspectGitStatus(cwd);
  if (git.isRepo && git.hasCommits && (git.currentBranch === 'main' || git.currentBranch === 'master')) {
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
    if (!fs.existsSync(file)) continue;
    let content = '';
    try {
      content = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      if (line.startsWith('!')) {
        if (patternMatchesDotEnv(line.slice(1).trim())) {
          ignored = false;
        }
      } else if (patternMatchesDotEnv(line)) {
        ignored = true;
      }
    }
  }

  return ignored;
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
      timeout: 4000
    });
    return { checked: true, protected: true, source: 'branch-protection', reason: null };
  } catch (err) {
    const details = `${err?.stderr || ''} ${err?.stdout || ''} ${err?.message || ''}`;
    if (/404|not protected|Branch not protected/i.test(details)) {
      protectionNotFound = true;
    } else {
      return { checked: false, protected: null, source: null, reason: 'unavailable' };
    }
  }

  try {
    const out = execFileSync('gh', ['api', `repos/${repoSlug}/rules/branches/${branch}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 4000
    });
    const rules = JSON.parse(out || '[]');
    if (Array.isArray(rules) && rules.length > 0) {
      return { checked: true, protected: true, source: 'rulesets', reason: null };
    }
    if (protectionNotFound && Array.isArray(rules) && rules.length === 0) {
      return { checked: true, protected: false, source: null, reason: 'not-configured' };
    }
  } catch {
    if (protectionNotFound) {
      return { checked: true, protected: false, source: null, reason: 'not-configured' };
    }
    return { checked: false, protected: null, source: null, reason: 'unavailable' };
  }

  return { checked: false, protected: null, source: null, reason: 'unavailable' };
}
