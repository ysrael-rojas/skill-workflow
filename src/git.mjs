import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function runGit(cwd, args) {
  try {
    const stdout = execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return { ok: true, stdout: stdout.trim(), stderr: '' };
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
