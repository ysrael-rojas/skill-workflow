import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PACKAGE_ROOT } from '../src/constants.mjs';

const CLI_PATH = path.join(PACKAGE_ROOT, 'bin', 'cli.mjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runCli(args, cwd, extraEnv = {}) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      SKILL_WORKFLOW_SKIP_NETWORK: '1',
      ...extraEnv
    }
  });
}

function initGitWithCommit(dir) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'index.js'), 'console.log("hi");\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: initial commit'], { cwd: dir, stdio: 'ignore' });
}

test('CONTRACT.md matches skills/skill-workflow/references/contract.md and SKILL.md frontmatter is valid', () => {
  const rootContract = fs.readFileSync(path.join(PACKAGE_ROOT, 'CONTRACT.md'), 'utf8');
  const skillContract = fs.readFileSync(
    path.join(PACKAGE_ROOT, 'skills', 'skill-workflow', 'references', 'contract.md'),
    'utf8'
  );
  assert.equal(rootContract, skillContract);

  const skillMd = fs.readFileSync(
    path.join(PACKAGE_ROOT, 'skills', 'skill-workflow', 'SKILL.md'),
    'utf8'
  );
  const descMatch = skillMd.match(/^description:\s*"(.+)"$/m);
  assert.ok(descMatch, 'SKILL.md description must be a single quoted physical line');
  assert.ok(descMatch[1].startsWith('Trigger:'));
  assert.ok(descMatch[1].length <= 250);

  for (const section of [
    '## Activation Contract',
    '## Hard Rules',
    '## Decision Gates',
    '## Execution Steps',
    '## Output Contract',
    '## References'
  ]) {
    assert.ok(skillMd.includes(section), `Missing section: ${section}`);
  }
});

test('install-global writes global config idempotently and merges hooks.json safely', (t) => {
  const homeDir = makeTempDir('sw-cli-home-');
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));

  const geminiDir = path.join(homeDir, '.gemini', 'config');
  fs.mkdirSync(geminiDir, { recursive: true });
  fs.writeFileSync(path.join(geminiDir, 'AGENTS.md'), '# Mis reglas previas\nNo borrar esto.\n', 'utf8');
  fs.writeFileSync(
    path.join(geminiDir, 'hooks.json'),
    JSON.stringify({ 'existing-hook': { enabled: true, Stop: [] } }, null, 2),
    'utf8'
  );

  const res1 = runCli(['install-global', '--home', homeDir, '--repo', 'octocat/skill-workflow', '--with-claude'], PACKAGE_ROOT);
  assert.equal(res1.status, 0, res1.stderr);

  const agentsContent = fs.readFileSync(path.join(geminiDir, 'AGENTS.md'), 'utf8');
  assert.match(agentsContent, /# Mis reglas previas/);
  assert.match(agentsContent, /No borrar esto\./);
  assert.match(agentsContent, /<!-- skill-workflow:start v1\.0\.0 -->/);

  const hooksJson = JSON.parse(fs.readFileSync(path.join(geminiDir, 'hooks.json'), 'utf8'));
  assert.ok(hooksJson['existing-hook'], 'Existing hook must be preserved');
  assert.ok(hooksJson['skill-workflow-update-check'], 'New hook must be added');
  assert.ok(!hooksJson['skill-workflow-update-check'].SessionStart[0].command.includes('\\'));

  assert.ok(fs.existsSync(path.join(homeDir, '.claude', 'CLAUDE.md')));
  assert.ok(fs.existsSync(path.join(homeDir, '.agents', 'skills', 'skill-workflow', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(homeDir, '.skill-workflow', 'session-start-hook.mjs')));

  // Re-run is idempotent (only one start marker)
  const res2 = runCli(['install-global', '--home', homeDir, '--repo', 'octocat/skill-workflow'], PACKAGE_ROOT);
  assert.equal(res2.status, 0);
  const agentsContent2 = fs.readFileSync(path.join(geminiDir, 'AGENTS.md'), 'utf8');
  assert.equal(agentsContent2.match(/<!-- skill-workflow:start/g).length, 1);
});

test('init handles non-git folder and --init-git, plus full git repo with dev branch and hooks', (t) => {
  const noGitDir = makeTempDir('sw-nogit-');
  const gitDir = makeTempDir('sw-git-');
  const homeDir = makeTempDir('sw-home-init-');
  t.after(() => {
    fs.rmSync(noGitDir, { recursive: true, force: true });
    fs.rmSync(gitDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  // 1. Folder without Git warns gracefully, then --init-git initializes Git
  const warnRes = runCli(['init', '--home', homeDir], noGitDir);
  assert.equal(warnRes.status, 0);
  assert.match(warnRes.stdout, /no tiene Git iniciado/i);

  const initGitRes = runCli(['init', '--init-git', '--home', homeDir], noGitDir);
  assert.equal(initGitRes.status, 0);
  assert.ok(fs.existsSync(path.join(noGitDir, '.git')));

  // 2. Repo with commit: creates dev, switches to dev, detects stack, sets LF hooks, enforces main lock
  initGitWithCommit(gitDir);
  fs.writeFileSync(
    path.join(gitDir, 'package.json'),
    JSON.stringify({ name: 'demo-app', scripts: { test: 'node --test', lint: 'eslint .' } }),
    'utf8'
  );

  const initRes = runCli(['init', '--home', homeDir, '--with-claude', '--with-github'], gitDir);
  assert.equal(initRes.status, 0, initRes.stderr);
  assert.match(initRes.stdout, /No hay remoto "origin"/);

  const currentBranch = execFileSync('git', ['branch', '--show-current'], {
    cwd: gitDir,
    encoding: 'utf8'
  }).trim();
  assert.equal(currentBranch, 'dev');

  const agentsMd = fs.readFileSync(path.join(gitDir, 'AGENTS.md'), 'utf8');
  assert.match(agentsMd, /demo-app/);
  assert.match(agentsMd, /npm run lint/);
  assert.match(agentsMd, /npm test/);

  // Non-persistence repo must not create .env.prod.example unless --with-env
  assert.equal(fs.existsSync(path.join(gitDir, '.env.prod.example')), false);
  assert.ok(fs.existsSync(path.join(gitDir, 'CLAUDE.md')));
  assert.ok(fs.existsSync(path.join(gitDir, '.github', 'PULL_REQUEST_TEMPLATE.md')));

  // Verify pre-commit and pre-push use LF and expected rules + core.hooksPath
  const preCommitRaw = fs.readFileSync(path.join(gitDir, '.githooks', 'pre-commit'), 'utf8');
  const prePushRaw = fs.readFileSync(path.join(gitDir, '.githooks', 'pre-push'), 'utf8');
  assert.equal(preCommitRaw.includes('\r\n'), false, 'pre-commit must use LF line endings');
  assert.equal(prePushRaw.includes('\r\n'), false, 'pre-push must use LF line endings');
  assert.match(preCommitRaw, /Prohibido hacer commits directos/);
  assert.match(preCommitRaw, /branch 'dev'/);
  assert.match(preCommitRaw, /branch 'hotfix\//);
  assert.match(prePushRaw, /force-push/);

  const hooksPath = execFileSync('git', ['config', '--local', '--get', 'core.hooksPath'], {
    cwd: gitDir,
    encoding: 'utf8'
  }).trim();
  assert.equal(hooksPath, '.githooks');

  // Doctor check on initialized repo
  const doctorRes = runCli(['doctor', '--home', homeDir], gitDir);
  assert.equal(doctorRes.status, 0, doctorRes.stdout);
  assert.match(doctorRes.stdout, /\[OK\] branch-dev/);
  assert.match(doctorRes.stdout, /\[OK\] git-hooks/);
  assert.match(doctorRes.stdout, /\[WARN\] github-remote/);
});

function canExecutePosixSh() {
  const candidates = process.platform === 'win32'
    ? ['C:\\Program Files\\Git\\bin\\sh.exe', 'sh']
    : ['sh'];
  for (const bin of candidates) {
    const res = spawnSync(bin, ['-c', 'exit 0'], { encoding: 'utf8' });
    if (res.status === 0) return true;
    const errText = `${res.stderr || ''} ${res.error?.message || ''}`;
    if (errText.includes('NtCreateDirectoryObject') || errText.includes('0xC0000022')) {
      return false;
    }
  }
  return false;
}

test('pre-commit hook blocks direct commits on main and allows dev + merge from dev', (t) => {
  if (!canExecutePosixSh()) {
    t.skip('Entorno sandbox bloquea MSYS2 sh.exe; ejecutar fuera del sandbox o en CI para prueba en vivo de Git hooks');
    return;
  }

  const gitDir = makeTempDir('sw-hook-live-');
  const homeDir = makeTempDir('sw-hook-live-home-');
  t.after(() => {
    fs.rmSync(gitDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  initGitWithCommit(gitDir);
  const initRes = runCli(['init', '--home', homeDir], gitDir);
  assert.equal(initRes.status, 0, initRes.stderr);

  // Commit in dev succeeds
  execFileSync('git', ['add', '.'], { cwd: gitDir });
  execFileSync('git', ['commit', '-m', 'chore: adopt skill-workflow'], { cwd: gitDir, stdio: 'ignore' });

  // Direct commit in main must be blocked by pre-commit hook
  execFileSync('git', ['switch', 'main'], { cwd: gitDir, stdio: 'ignore' });
  fs.writeFileSync(path.join(gitDir, 'forbidden.txt'), 'oops\n', 'utf8');
  execFileSync('git', ['add', 'forbidden.txt'], { cwd: gitDir });
  const commitOnMain = spawnSync('git', ['commit', '-m', 'direct on main'], {
    cwd: gitDir,
    encoding: 'utf8'
  });
  assert.notEqual(commitOnMain.status, 0, 'Direct commit on main must fail');
  assert.match(commitOnMain.stderr, /Prohibido hacer commits directos/);

  // Clean staged forbidden file and verify controlled merge from dev succeeds
  execFileSync('git', ['reset', '--hard', 'HEAD'], { cwd: gitDir, stdio: 'ignore' });
  const mergeFromDev = spawnSync('git', ['merge', '--no-ff', 'dev', '-m', "Merge branch 'dev'"], {
    cwd: gitDir,
    encoding: 'utf8'
  });
  assert.equal(mergeFromDev.status, 0, mergeFromDev.stderr);
});

test('init respects existing .husky and update preserves user AGENTS.md and changelog', (t) => {
  const dir = makeTempDir('sw-husky-update-');
  const homeDir = makeTempDir('sw-home-upd-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  initGitWithCommit(dir);
  fs.mkdirSync(path.join(dir, '.husky'), { recursive: true });

  const initRes = runCli(['init', '--home', homeDir], dir);
  assert.equal(initRes.status, 0);
  assert.match(initRes.stdout, /Se detectó "\.husky\/"/);

  const hooksPath = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], {
    cwd: dir,
    encoding: 'utf8'
  });
  assert.notEqual(hooksPath.stdout.trim(), '.githooks');

  // Customize AGENTS.md, registro-cambios.md, and stale contract version
  const customAgents = '# Mi perfil personalizado\nNo sobrescribir.\n';
  const customLog = '# Log propio\n| 2026-12-08 | dev | test | ok | a.txt |\n';
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), customAgents, 'utf8');
  fs.writeFileSync(path.join(dir, 'docs', 'registro-cambios.md'), customLog, 'utf8');
  fs.writeFileSync(
    path.join(dir, '.agents', 'skill-workflow.json'),
    JSON.stringify({ version: '0.5.0', repo: '<tu-usuario>/skill-workflow' }),
    'utf8'
  );
  fs.writeFileSync(path.join(dir, '.agents', 'rules', 'contract.md'), 'old contract', 'utf8');

  const updateRes = runCli(['update', '--home', homeDir], dir);
  assert.equal(updateRes.status, 0, updateRes.stderr);
  assert.match(updateRes.stdout, /v0\.5\.0 -> v1\.0\.0/);

  assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), customAgents);
  assert.equal(fs.readFileSync(path.join(dir, 'docs', 'registro-cambios.md'), 'utf8'), customLog);
  assert.match(fs.readFileSync(path.join(dir, '.agents', 'rules', 'contract.md'), 'utf8'), /Contrato Universal/);
});
