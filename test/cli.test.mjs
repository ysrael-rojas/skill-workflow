import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PACKAGE_ROOT, PACKAGE_VERSION } from '../src/constants.mjs';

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

test('CONTRACT.md matches skill and local copies, SKILL.md frontmatter is valid, and versions are synced dynamically', () => {
  const rootContract = fs.readFileSync(path.join(PACKAGE_ROOT, 'CONTRACT.md'), 'utf8');
  const skillContract = fs.readFileSync(
    path.join(PACKAGE_ROOT, 'skills', 'skill-workflow', 'references', 'contract.md'),
    'utf8'
  );
  const localContract = fs.readFileSync(
    path.join(PACKAGE_ROOT, '.agents', 'rules', 'contract.md'),
    'utf8'
  );
  assert.equal(rootContract, skillContract);
  assert.equal(rootContract, localContract);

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

  const pkg = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  assert.equal(pkg.version, PACKAGE_VERSION);
  assert.equal(pkg.bin['skill-workflow'], './bin/cli.mjs');
  assert.equal(pkg.bin.swf, './bin/cli.mjs');

  const skillVerMatch = skillMd.match(/^\s*version:\s*"?([^"\r\n]+)"?\s*$/m);
  assert.ok(skillVerMatch, 'SKILL.md must declare metadata.version');
  assert.equal(skillVerMatch[1].trim(), pkg.version);

  const manifest = JSON.parse(
    fs.readFileSync(path.join(PACKAGE_ROOT, '.agents', 'skill-workflow.json'), 'utf8')
  );
  assert.equal(manifest.version, pkg.version);

  const changelog = fs.readFileSync(path.join(PACKAGE_ROOT, 'CHANGELOG.md'), 'utf8');
  assert.ok(changelog.includes(`## [${pkg.version}]`), `CHANGELOG.md must include ## [${pkg.version}]`);

  assert.ok(pkg.files.includes('docs/guia-comandos.md'), 'package.json files must include docs/guia-comandos.md');
  assert.ok(pkg.files.includes('CHANGELOG.md'), 'package.json files must include CHANGELOG.md');
  assert.ok(fs.existsSync(path.join(PACKAGE_ROOT, 'skills', 'skill-workflow', 'references', 'commands.md')));
  assert.ok(fs.existsSync(path.join(PACKAGE_ROOT, 'docs', 'guia-comandos.md')));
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
  assert.equal(
    agentsContent.includes(`<!-- skill-workflow:start v${PACKAGE_VERSION} -->`),
    true
  );

  const hooksJson = JSON.parse(fs.readFileSync(path.join(geminiDir, 'hooks.json'), 'utf8'));
  assert.ok(hooksJson['existing-hook'], 'Existing hook must be preserved');
  assert.ok(hooksJson['skill-workflow-update-check'], 'New hook must be added');
  assert.ok(!hooksJson['skill-workflow-update-check'].SessionStart[0].command.includes('\\'));

  assert.ok(fs.existsSync(path.join(homeDir, '.claude', 'CLAUDE.md')));
  assert.ok(fs.existsSync(path.join(homeDir, '.gemini', 'config', 'skills', 'skill-workflow', 'SKILL.md')));
  assert.ok(
    fs.existsSync(
      path.join(homeDir, '.gemini', 'config', 'skills', 'skill-workflow', 'references', 'commands.md')
    )
  );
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
  assert.match(agentsMd, /Comandos frecuentes/);
  assert.match(agentsMd, /swf commands/);

  // Non-persistence repo must not create .env.prod.example unless --with-env
  assert.equal(fs.existsSync(path.join(gitDir, '.env.prod.example')), false);
  assert.ok(fs.existsSync(path.join(gitDir, 'CLAUDE.md')));
  assert.ok(fs.existsSync(path.join(gitDir, '.github', 'PULL_REQUEST_TEMPLATE.md')));
  assert.ok(fs.existsSync(path.join(gitDir, '.github', 'workflows', 'protect-main-source.yml')));
  const ciPath = path.join(gitDir, '.github', 'workflows', 'ci.yml');
  assert.ok(fs.existsSync(ciPath));
  const ciRaw = fs.readFileSync(ciPath, 'utf8');
  assert.equal(ciRaw.includes('\r\n'), false, 'ci.yml must use LF line endings');
  assert.match(ciRaw, /run: npm install/);
  assert.match(ciRaw, /run: npm run lint/);
  assert.match(ciRaw, /run: npm test/);
  assert.doesNotMatch(ciRaw, /cache: 'npm'/);

  // Verify pre-commit, pre-push, and .gitattributes use LF and expected rules + core.hooksPath
  const preCommitRaw = fs.readFileSync(path.join(gitDir, '.githooks', 'pre-commit'), 'utf8');
  const prePushRaw = fs.readFileSync(path.join(gitDir, '.githooks', 'pre-push'), 'utf8');
  const hooksAttrRaw = fs.readFileSync(path.join(gitDir, '.githooks', '.gitattributes'), 'utf8');
  assert.equal(preCommitRaw.includes('\r\n'), false, 'pre-commit must use LF line endings');
  assert.equal(prePushRaw.includes('\r\n'), false, 'pre-push must use LF line endings');
  assert.match(hooksAttrRaw, /eol=lf/);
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
  assert.match(doctorRes.stdout, /\[OK\] git-guide/);
  assert.match(doctorRes.stdout, /\[(OK|WARN)\] global-skill/);
  assert.match(doctorRes.stdout, /\[WARN\] github-remote/);

  // After install-global in homeDir, doctor reports [OK] global-skill
  const globalRes = runCli(['install-global', '--home', homeDir], gitDir);
  assert.equal(globalRes.status, 0, globalRes.stderr);
  const doctorAfterGlobal = runCli(['doctor', '--home', homeDir], gitDir);
  assert.equal(doctorAfterGlobal.status, 0, doctorAfterGlobal.stdout);
  assert.match(doctorAfterGlobal.stdout, /\[OK\] global-skill/);

  const manifestAfterInit = JSON.parse(
    fs.readFileSync(path.join(gitDir, '.agents', 'skill-workflow.json'), 'utf8')
  );
  assert.equal(manifestAfterInit.gitGuide, false);

  // init --with-guide enables gitGuide
  const initGuideRes = runCli(['init', '--home', homeDir, '--with-guide'], gitDir);
  assert.equal(initGuideRes.status, 0, initGuideRes.stderr);
  const manifestWithGuide = JSON.parse(
    fs.readFileSync(path.join(gitDir, '.agents', 'skill-workflow.json'), 'utf8')
  );
  assert.equal(manifestWithGuide.gitGuide, true);
});

function canExecutePosixSh() {
  const candidates = process.platform === 'win32'
    ? ['C:\\Program Files\\Git\\bin\\sh.exe', 'C:\\Program Files\\Git\\usr\\bin\\sh.exe', 'sh']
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

function requireLiveHooksOrSkip(t) {
  if (canExecutePosixSh()) return true;
  const mustRun =
    Boolean(process.env.CI) ||
    process.env.SKILL_WORKFLOW_REQUIRE_LIVE_HOOKS === '1';
  if (mustRun) {
    assert.fail(
      'POSIX sh no disponible para ejecutar los tests en vivo de Git hooks con CI/SKILL_WORKFLOW_REQUIRE_LIVE_HOOKS activo'
    );
  }
  t.skip(
    'Entorno sandbox bloquea MSYS2 sh.exe; ejecutar fuera del sandbox o en CI para prueba en vivo de Git hooks'
  );
  return false;
}

test('pre-commit hook blocks direct commits on main and allows dev + merge from dev', (t) => {
  if (!requireLiveHooksOrSkip(t)) return;

  const gitDir = makeTempDir('sw-hook-live-');
  const homeDir = makeTempDir('sw-hook-live-home-');
  t.after(() => {
    fs.rmSync(gitDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  initGitWithCommit(gitDir);
  const initRes = runCli(['init', '--home', homeDir], gitDir);
  assert.equal(initRes.status, 0, initRes.stderr);

  // Step 1-2: Commit the adoption in dev so .githooks/ is tracked
  execFileSync('git', ['add', '.'], { cwd: gitDir });
  execFileSync('git', ['commit', '-m', 'chore: adopt skill-workflow'], { cwd: gitDir, stdio: 'ignore' });

  // Step 3: Merge dev into main so .githooks/ exists on main
  execFileSync('git', ['switch', 'main'], { cwd: gitDir, stdio: 'ignore' });
  const initialMerge = spawnSync('git', ['merge', '--no-ff', 'dev', '-m', "Merge branch 'dev'"], {
    cwd: gitDir,
    encoding: 'utf8'
  });
  assert.equal(initialMerge.status, 0, initialMerge.stderr);
  assert.ok(fs.existsSync(path.join(gitDir, '.githooks', 'pre-commit')));

  // Step 4: Direct commit in main must be blocked by pre-commit hook
  fs.writeFileSync(path.join(gitDir, 'forbidden.txt'), 'oops\n', 'utf8');
  execFileSync('git', ['add', 'forbidden.txt'], { cwd: gitDir });
  const commitOnMain = spawnSync('git', ['commit', '-m', 'direct on main'], {
    cwd: gitDir,
    encoding: 'utf8'
  });
  assert.notEqual(commitOnMain.status, 0, 'Direct commit on main must fail');
  assert.match(commitOnMain.stderr, /Prohibido hacer commits directos/);

  // Step 5: Clean staged forbidden file, create and commit a feature on dev
  execFileSync('git', ['reset', '--hard', 'HEAD'], { cwd: gitDir, stdio: 'ignore' });
  execFileSync('git', ['switch', 'dev'], { cwd: gitDir, stdio: 'ignore' });
  fs.writeFileSync(path.join(gitDir, 'feature.txt'), 'ok\n', 'utf8');
  execFileSync('git', ['add', 'feature.txt'], { cwd: gitDir });
  execFileSync('git', ['commit', '-m', 'feat: add feature on dev'], { cwd: gitDir, stdio: 'ignore' });

  // Step 6: Merge dev into main with --no-commit + commit --no-edit to exercise MERGE_HEAD + MERGE_MSG
  execFileSync('git', ['switch', 'main'], { cwd: gitDir, stdio: 'ignore' });
  execFileSync('git', ['merge', '--no-ff', '--no-commit', 'dev'], { cwd: gitDir, stdio: 'ignore' });
  const mergeCommit = spawnSync('git', ['commit', '--no-edit'], {
    cwd: gitDir,
    encoding: 'utf8'
  });
  assert.equal(mergeCommit.status, 0, mergeCommit.stderr);
});

test('pre-push hook blocks force-push and branch deletion on main while allowing fast-forward push', (t) => {
  if (!requireLiveHooksOrSkip(t)) return;

  const gitDir = makeTempDir('sw-push-live-');
  const remoteDir = makeTempDir('sw-push-remote-');
  const homeDir = makeTempDir('sw-push-home-');
  t.after(() => {
    fs.rmSync(gitDir, { recursive: true, force: true });
    fs.rmSync(remoteDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  execFileSync('git', ['init', '--bare', remoteDir], { stdio: 'ignore' });
  initGitWithCommit(gitDir);
  execFileSync('git', ['remote', 'add', 'origin', remoteDir], { cwd: gitDir });

  const initRes = runCli(['init', '--home', homeDir], gitDir);
  assert.equal(initRes.status, 0, initRes.stderr);

  execFileSync('git', ['add', '.'], { cwd: gitDir });
  execFileSync('git', ['commit', '-m', 'chore: adopt skill-workflow'], { cwd: gitDir, stdio: 'ignore' });

  execFileSync('git', ['switch', 'main'], { cwd: gitDir, stdio: 'ignore' });
  const initialMerge = spawnSync('git', ['merge', '--no-ff', 'dev', '-m', "Merge branch 'dev'"], {
    cwd: gitDir,
    encoding: 'utf8'
  });
  assert.equal(initialMerge.status, 0, initialMerge.stderr);
  assert.ok(fs.existsSync(path.join(gitDir, '.githooks', 'pre-push')));

  execFileSync('git', ['push', '-u', 'origin', 'main'], { cwd: gitDir, stdio: 'ignore' });
  execFileSync('git', ['push', '-u', 'origin', 'dev'], { cwd: gitDir, stdio: 'ignore' });

  // Fast-forward push to main succeeds
  execFileSync('git', ['switch', 'dev'], { cwd: gitDir, stdio: 'ignore' });
  fs.writeFileSync(path.join(gitDir, 'ff.txt'), 'ff\n', 'utf8');
  execFileSync('git', ['add', 'ff.txt'], { cwd: gitDir });
  execFileSync('git', ['commit', '-m', 'feat: fast-forward change'], { cwd: gitDir, stdio: 'ignore' });

  execFileSync('git', ['switch', 'main'], { cwd: gitDir, stdio: 'ignore' });
  execFileSync('git', ['merge', '--no-ff', 'dev', '-m', "Merge branch 'dev'"], { cwd: gitDir, stdio: 'ignore' });
  const ffPush = spawnSync('git', ['push', 'origin', 'main'], { cwd: gitDir, encoding: 'utf8' });
  assert.equal(ffPush.status, 0, ffPush.stderr);

  // Force-push (non-fast-forward) to main is blocked by pre-push
  execFileSync('git', ['reset', '--hard', 'HEAD~1'], { cwd: gitDir, stdio: 'ignore' });
  fs.writeFileSync(path.join(gitDir, 'divergent.txt'), 'div\n', 'utf8');
  execFileSync('git', ['add', 'divergent.txt'], { cwd: gitDir });
  execFileSync('git', ['commit', '--no-verify', '-m', 'divergent'], { cwd: gitDir, stdio: 'ignore' });

  const forcePush = spawnSync('git', ['push', '--force', 'origin', 'main'], {
    cwd: gitDir,
    encoding: 'utf8'
  });
  assert.notEqual(forcePush.status, 0, 'Force-push on main must fail');
  assert.match(forcePush.stderr, /Prohibido ejecutar force-push/);

  // Deleting main on remote is blocked by pre-push
  const deleteMain = spawnSync('git', ['push', 'origin', '--delete', 'main'], {
    cwd: gitDir,
    encoding: 'utf8'
  });
  assert.notEqual(deleteMain.status, 0, 'Deleting main must fail');
  assert.match(deleteMain.stderr, /Prohibido eliminar la rama protegida/);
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

  // Customize AGENTS.md, registro-cambios.md, ci.yml, and stale contract version
  const customAgents = '# Mi perfil personalizado\nNo sobrescribir.\n';
  const customLog = '# Log propio\n| 2026-12-08 | dev | test | ok | a.txt |\n';
  const customCi = 'name: Custom CI\non: [push]\njobs:\n  custom:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo keep\n';
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), customAgents, 'utf8');
  fs.writeFileSync(path.join(dir, 'docs', 'registro-cambios.md'), customLog, 'utf8');
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), customCi, 'utf8');
  fs.writeFileSync(
    path.join(dir, '.agents', 'skill-workflow.json'),
    JSON.stringify({ version: '0.5.0', repo: '<tu-usuario>/skill-workflow', gitGuide: true }),
    'utf8'
  );
  fs.writeFileSync(path.join(dir, '.agents', 'rules', 'contract.md'), 'old contract', 'utf8');

  const updateRes = runCli(['update', '--home', homeDir], dir);
  assert.equal(updateRes.status, 0, updateRes.stderr);
  assert.equal(updateRes.stdout.includes(`v0.5.0 -> v${PACKAGE_VERSION}`), true);

  assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), customAgents);
  assert.equal(fs.readFileSync(path.join(dir, 'docs', 'registro-cambios.md'), 'utf8'), customLog);
  assert.equal(fs.readFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'utf8'), customCi);
  assert.match(fs.readFileSync(path.join(dir, '.agents', 'rules', 'contract.md'), 'utf8'), /Contrato Universal/);
  const preservedManifest = JSON.parse(
    fs.readFileSync(path.join(dir, '.agents', 'skill-workflow.json'), 'utf8')
  );
  assert.equal(preservedManifest.gitGuide, true);
});
