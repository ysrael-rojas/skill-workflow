import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { stripAnsi } from '../src/colors.mjs';
import { PACKAGE_ROOT } from '../src/constants.mjs';
import { recommendCommitMessage } from '../src/git-guide.mjs';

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

function setupRepoOnDev(dir) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'index.js'), 'console.log("init");\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: initial commit'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/octocat/demo-repo.git'], { cwd: dir });
  execFileSync('git', ['switch', '-c', 'dev'], { cwd: dir, stdio: 'ignore' });
}

test('recommendCommitMessage infers Conventional Commit types and respects overrides', () => {
  assert.match(
    recommendCommitMessage({ files: [{ path: 'README.md' }], currentBranch: 'dev' }),
    /^docs: /
  );
  assert.match(
    recommendCommitMessage({ files: [{ path: 'test/app.test.mjs' }], currentBranch: 'dev' }),
    /^test(\(.*\))?: /
  );
  assert.match(
    recommendCommitMessage({ files: [{ path: '.github/workflows/ci.yml' }], currentBranch: 'dev' }),
    /^ci(\(.*\))?: /
  );
  assert.match(
    recommendCommitMessage({
      files: [{ path: 'src/auth.mjs', untracked: true }],
      currentBranch: 'fix/login-bug'
    }),
    /^fix\(login-bug\): /
  );
  assert.equal(
    recommendCommitMessage({
      files: [{ path: 'src/a.mjs' }],
      currentBranch: 'dev',
      overrides: { msg: 'feat(core): custom message' }
    }),
    'feat(core): custom message'
  );
  assert.match(
    recommendCommitMessage({
      files: [{ path: 'src/a.mjs' }],
      currentBranch: 'dev',
      overrides: { type: 'refactor', scope: 'cli' }
    }),
    /^refactor\(cli\): /
  );
});

test('guide status defaults to off and guide on/off toggles gitGuide in manifest', (t) => {
  const dir = makeTempDir('sw-guide-toggle-');
  const homeDir = makeTempDir('sw-guide-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepoOnDev(dir);
  const initRes = runCli(['init', '--home', homeDir, '--no-hooks'], dir);
  assert.equal(initRes.status, 0, initRes.stderr);

  const statusOff = runCli(['guide', 'status', '--json'], dir);
  assert.equal(statusOff.status, 0);
  assert.equal(JSON.parse(statusOff.stdout).gitGuide, false);

  const turnOn = runCli(['guide', 'on'], dir);
  assert.equal(turnOn.status, 0, turnOn.stderr);
  assert.match(turnOn.stdout, /ACTIVADA/);

  const statusOn = runCli(['guide', 'status', '--json'], dir);
  assert.equal(JSON.parse(statusOn.stdout).gitGuide, true);

  // Also works on demand even after turning off (Option B)
  const turnOff = runCli(['guide', 'off'], dir);
  assert.equal(turnOff.status, 0);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(dir, '.agents', 'skill-workflow.json'), 'utf8')).gitGuide,
    false
  );

  fs.writeFileSync(path.join(dir, 'README.md'), '# Demo\n', 'utf8');
  const onDemand = runCli(['guide', '--no-color'], dir);
  assert.equal(onDemand.status, 0);
  assert.match(onDemand.stdout, /\[COMMIT\]/);
  assert.match(onDemand.stdout, /git commit -m/);
});

test('guide warns on sensitive files and main branch, and generates PR console + web instructions', (t) => {
  const dir = makeTempDir('sw-guide-pr-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  setupRepoOnDev(dir);

  // 1. Sensitive file (.env) must be excluded from git add (never "git add .")
  fs.writeFileSync(path.join(dir, 'notes.md'), '# Nota\n', 'utf8');
  fs.writeFileSync(path.join(dir, '.env'), 'API_KEY=secret123\n', 'utf8');

  const secretJson = runCli(['guide', 'commit', '--json'], dir);
  assert.equal(secretJson.status, 0, secretJson.stderr);
  const parsedSecret = JSON.parse(secretJson.stdout);
  assert.deepEqual(parsedSecret.workingTree.sensitiveFiles, ['.env']);
  assert.ok(parsedSecret.commit.warnings.some((w) => w.includes('.env')));
  assert.equal(parsedSecret.commit.commands.some((c) => c === 'git add .'), false);
  assert.ok(parsedSecret.commit.commands.some((c) => c.includes('notes.md') && !c.includes('.env')));

  // Clean up .env and commit notes.md on dev
  fs.unlinkSync(path.join(dir, '.env'));
  execFileSync('git', ['add', 'notes.md'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'docs: agregar notes.md'], { cwd: dir, stdio: 'ignore' });

  // 2. PR from dev -> main (both PowerShell and Bash formats + GitHub Web URL)
  const prPs = runCli(['guide', 'pr', '--shell', 'ps', '--no-color'], dir);
  assert.equal(prPs.status, 0, prPs.stderr);
  assert.match(prPs.stdout, /PR \(dev -> main\)/);
  assert.match(prPs.stdout, /\$prBody = @'/);
  assert.match(prPs.stdout, /gh pr create --base 'main' --head 'dev'/);
  assert.match(prPs.stdout, /https:\/\/github\.com\/octocat\/demo-repo\/compare\/main\.\.\.dev\?expand=1/);

  const prBash = runCli(['guide', 'pr', '--shell', 'bash', '--no-color'], dir);
  assert.equal(prBash.status, 0, prBash.stderr);
  assert.match(prBash.stdout, /<<'EOF_SWF'/);
  assert.match(prBash.stdout, /gh pr create --base 'main' --head 'dev'/);

  // 3. Color flag emits ANSI codes and --no-color strips them cleanly
  const colored = runCli(['guide', '--color'], dir);
  assert.equal(colored.status, 0);
  assert.match(colored.stdout, /\x1b\[[0-9;]*m/);
  assert.match(stripAnsi(colored.stdout), /GUÍA GIT & PR/);

  // 4. Hotfix branch targets main and includes mandatory back-merge to dev
  execFileSync('git', ['switch', 'main'], { cwd: dir, stdio: 'ignore' });
  const mainWarn = runCli(['guide', 'commit', '--json'], dir);
  assert.equal(JSON.parse(mainWarn.stdout).commit.blocked, true);
  assert.ok(JSON.parse(mainWarn.stdout).commit.commands.includes('git switch dev'));

  execFileSync('git', ['switch', '-c', 'hotfix/pago'], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'patch.js'), 'export const ok = true;\n', 'utf8');
  execFileSync('git', ['add', 'patch.js'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'fix: corregir pago'], { cwd: dir, stdio: 'ignore' });

  const hotfixPr = runCli(['guide', 'pr', '--json'], dir);
  const parsedHotfix = JSON.parse(hotfixPr.stdout);
  assert.equal(parsedHotfix.pr.baseBranch, 'main');
  assert.ok(parsedHotfix.pr.backMergeCommands.includes('git switch dev'));
  assert.ok(parsedHotfix.pr.backMergeCommands.includes('git merge --no-ff main'));
});
