import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { renderCiWorkflow } from '../src/ci-template.mjs';
import { stripAnsi } from '../src/colors.mjs';
import { PACKAGE_ROOT, PACKAGE_VERSION } from '../src/constants.mjs';
import { detectProjectProfile } from '../src/detect.mjs';

const CLI_PATH = path.join(PACKAGE_ROOT, 'bin', 'cli.mjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runCli(args, cwd = PACKAGE_ROOT, extraEnv = {}) {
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

function initRepoOnDev(dir) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'index.js'), 'console.log("init");\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: initial commit'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/octocat/demo-v150.git'], { cwd: dir });
  execFileSync('git', ['switch', '-c', 'dev'], { cwd: dir, stdio: 'ignore' });
}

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
      'POSIX sh no disponible para ejecutar los tests en vivo de hooks anti-secretos'
    );
  }
  t.skip('Entorno sandbox bloquea MSYS2 sh.exe; ejecutar fuera del sandbox o en CI');
  return false;
}

test('pre-commit hook blocks .env, *.key, and secret patterns on dev while allowing safe files and explicit escape', (t) => {
  if (!requireLiveHooksOrSkip(t)) return;

  const dir = makeTempDir('sw-sec-hook-');
  const homeDir = makeTempDir('sw-sec-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  initRepoOnDev(dir);
  const initRes = runCli(['init', '--home', homeDir], dir);
  assert.equal(initRes.status, 0, initRes.stderr);
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: adopt skill-workflow'], { cwd: dir, stdio: 'ignore' });

  // 1. Force-adding .env on dev must be blocked by pre-commit hook
  fs.writeFileSync(path.join(dir, '.env'), 'DB_PASSWORD=localpass\n', 'utf8');
  execFileSync('git', ['add', '-f', '.env'], { cwd: dir });
  const envCommit = spawnSync('git', ['commit', '-m', 'chore: accidental env'], {
    cwd: dir,
    encoding: 'utf8'
  });
  assert.notEqual(envCommit.status, 0, '.env commit on dev must fail');
  assert.match(envCommit.stderr, /Archivo sensible detectado/);
  execFileSync('git', ['reset', 'HEAD', '--', '.env'], { cwd: dir, stdio: 'ignore' });
  fs.unlinkSync(path.join(dir, '.env'));

  // 2. Force-adding server.key on dev must be blocked
  fs.writeFileSync(path.join(dir, 'server.key'), 'not-a-real-key\n', 'utf8');
  execFileSync('git', ['add', '-f', 'server.key'], { cwd: dir });
  const keyCommit = spawnSync('git', ['commit', '-m', 'chore: accidental key'], {
    cwd: dir,
    encoding: 'utf8'
  });
  assert.notEqual(keyCommit.status, 0, 'server.key commit on dev must fail');
  assert.match(keyCommit.stderr, /Archivo sensible detectado/);
  execFileSync('git', ['reset', 'HEAD', '--', 'server.key'], { cwd: dir, stdio: 'ignore' });
  fs.unlinkSync(path.join(dir, 'server.key'));

  // 3. Adding a dummy token pattern inside normal JS code must be blocked
  //    Constructed by concatenation so this test file itself never triggers scanners or Push Protection.
  const dummyGoogleKey = ['AI', 'za', 'X'.repeat(35)].join('');
  fs.writeFileSync(path.join(dir, 'config.js'), `export const KEY = "${dummyGoogleKey}";\n`, 'utf8');
  execFileSync('git', ['add', 'config.js'], { cwd: dir });
  const secretCommit = spawnSync('git', ['commit', '-m', 'feat: accidental hardcoded key'], {
    cwd: dir,
    encoding: 'utf8'
  });
  assert.notEqual(secretCommit.status, 0, 'secret pattern commit on dev must fail');
  assert.match(secretCommit.stderr, /Posible secreto o API key/);

  // 4. Explicit escape hatch SKILL_WORKFLOW_ALLOW_SECRETS=1 permits committing when justified
  const bypassCommit = spawnSync('git', ['commit', '-m', 'test: justified fixture'], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      SKILL_WORKFLOW_ALLOW_SECRETS: '1'
    }
  });
  assert.equal(bypassCommit.status, 0, bypassCommit.stderr);

  // 5. Safe templates (.env.example, .env.prod.example) remain allowed
  fs.writeFileSync(path.join(dir, '.env.example'), 'API_KEY=replace-me\n', 'utf8');
  fs.writeFileSync(path.join(dir, '.env.prod.example'), 'API_KEY=replace-me-prod\n', 'utf8');
  execFileSync('git', ['add', '.env.example', '.env.prod.example'], { cwd: dir });
  const exampleCommit = spawnSync('git', ['commit', '-m', 'docs: add env examples'], {
    cwd: dir,
    encoding: 'utf8'
  });
  assert.equal(exampleCommit.status, 0, exampleCommit.stderr);
});

test('init adds smart .gitignore secrets block idempotently and preserves user entries', (t) => {
  const dir = makeTempDir('sw-gitignore-');
  const homeDir = makeTempDir('sw-gitignore-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  initRepoOnDev(dir);

  // Before init: doctor and release --check warn about gitignore-secrets
  const preDoc = JSON.parse(runCli(['doctor', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(preDoc.checks.find((c) => c.name === 'gitignore-secrets').status, 'WARN');

  // Pre-populate .gitignore with user rule
  fs.writeFileSync(path.join(dir, '.gitignore'), 'dist/\n*.tmp\n', 'utf8');
  const res1 = runCli(['init', '--home', homeDir], dir);
  assert.equal(res1.status, 0, res1.stderr);

  const gi1 = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
  assert.match(gi1, /^dist\/$/m);
  assert.match(gi1, /^\*\.tmp$/m);
  assert.match(gi1, /# skill-workflow:secrets:start/);
  assert.match(gi1, /^\.env$/m);
  assert.match(gi1, /^!\.env\.example$/m);

  // Re-run is idempotent (only one start marker)
  const res2 = runCli(['init', '--home', homeDir], dir);
  assert.equal(res2.status, 0, res2.stderr);
  const gi2 = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
  assert.equal(gi2.match(/# skill-workflow:secrets:start/g).length, 1);

  // After init: doctor and release --check report OK gitignore-secrets
  const postDoc = JSON.parse(runCli(['doctor', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(postDoc.checks.find((c) => c.name === 'gitignore-secrets').status, 'OK');

  const postRel = JSON.parse(runCli(['release', '--check', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(postRel.checks.find((c) => c.name === 'gitignore-secrets').status, 'OK');
});

test('renderCiWorkflow includes Layer 3 secret scan step', (t) => {
  const dir = makeTempDir('sw-ci-sec-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'sec-app', scripts: { test: 'node --test' } }), 'utf8');
  const ci = renderCiWorkflow(detectProjectProfile(dir));
  assert.match(ci, /Secret scan \(tracked files & patterns\)/);
  assert.match(ci, /git ls-files/);
  assert.match(ci, /git grep -n -I -E/);
  assert.equal(ci.includes('\r\n'), false);
});

test('swf status outputs executive summary in text/color/JSON and recommends right next step', (t) => {
  const dir = makeTempDir('sw-status-');
  const homeDir = makeTempDir('sw-status-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  initRepoOnDev(dir);
  runCli(['init', '--home', homeDir], dir);

  // Dirty working tree -> suggests swf guide commit
  const dirtyJson = JSON.parse(runCli(['status', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(dirtyJson.version, PACKAGE_VERSION);
  assert.equal(dirtyJson.branch, 'dev');
  assert.equal(dirtyJson.hooksActive, true);
  assert.equal(dirtyJson.gitignoreProtected, true);
  assert.equal(dirtyJson.nextStep.command, 'swf guide commit');

  const colored = runCli(['status', '--home', homeDir, '--color'], dir);
  assert.equal(colored.status, 0, colored.stderr);
  assert.ok(colored.stdout.includes('\x1b['));
  assert.match(stripAnsi(colored.stdout), /ESTADO · skill-workflow/);
  assert.match(stripAnsi(colored.stdout), /\[SIGUIENTE PASO\]/);

  // Clean dev ahead of main -> suggests swf release --check
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: init'], { cwd: dir, stdio: 'ignore' });
  const aheadJson = JSON.parse(runCli(['status', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(aheadJson.workingTree.total, 0);
  assert.equal(aheadJson.nextStep.command, 'swf release --check');

  // On main -> suggests git switch dev
  execFileSync('git', ['switch', 'main'], { cwd: dir, stdio: 'ignore' });
  const mainJson = JSON.parse(runCli(['status', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(mainJson.nextStep.command, 'git switch dev');
});

test('swf guide pr --shell ps uses --body-file - pipe to avoid PowerShell quoting bugs', (t) => {
  const dir = makeTempDir('sw-ps-body-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  initRepoOnDev(dir);
  fs.writeFileSync(path.join(dir, 'README.md'), '# Demo\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'docs: add readme'], { cwd: dir, stdio: 'ignore' });

  const res = runCli(['guide', 'pr', '--shell', 'ps', '--no-color'], dir);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /\$prBody \| gh pr create --base 'main' --head 'dev' .* --body-file -/);
});
