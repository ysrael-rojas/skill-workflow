import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createTempDir } from './env.mjs';

/**
 * Initializes a temporary Git repository with automatic teardown via `t.after()`.
 */
export function initTempRepo(
  t,
  { prefix = 'swf-repo-', branch = 'dev', withCommit = true, originUrl = null, gitignore = '.env\n' } = {}
) {
  const dir = createTempDir(t, prefix);
  const git = (args) =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });

  git(['init', '-b', 'main']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test User']);

  if (withCommit) {
    fs.writeFileSync(path.join(dir, 'README.md'), '# Temp repo\n', 'utf8');
    if (gitignore !== null) {
      fs.writeFileSync(path.join(dir, '.gitignore'), gitignore, 'utf8');
    }
    git(['add', '.']);
    git(['commit', '-m', 'chore: initial commit']);
    if (branch && branch !== 'main') {
      git(['switch', '-c', branch]);
    }
  }

  if (originUrl) {
    git(['remote', 'add', 'origin', originUrl]);
  }
  return dir;
}

/**
 * Checks whether a working POSIX `sh` is available for executing `.githooks/*` live.
 */
export function canExecutePosixSh() {
  const res = spawnSync('sh', ['-c', 'exit 0'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  return res.status === 0;
}

/**
 * Skips a test cleanly when the environment cannot execute POSIX hook scripts.
 */
export function requireLiveHooksOrSkip(t) {
  if (!canExecutePosixSh()) {
    t.skip('Entorno sin sh POSIX disponible para ejecutar hooks .githooks live.');
    return false;
  }
  return true;
}
