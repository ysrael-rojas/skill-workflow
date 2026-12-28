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

function setupRepoOnDev(dir) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'demo-app', version: '1.4.0' }, null, 2) + '\n',
    'utf8'
  );
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: initial commit'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/octocat/demo-postmerge.git'], { cwd: dir });
  execFileSync('git', ['switch', '-c', 'dev'], { cwd: dir, stdio: 'ignore' });
}

test('swf guide pr generates [POST-MERGE] section for release, existing tag, feature, and hotfix flows', (t) => {
  const dir = makeTempDir('sw-postmerge-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  setupRepoOnDev(dir);
  fs.writeFileSync(path.join(dir, 'feature.js'), 'export const a = 1;\n', 'utf8');
  execFileSync('git', ['add', 'feature.js'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'feat: add feature'], { cwd: dir, stdio: 'ignore' });

  // 1. Release PR (dev -> main) with untagged package.json version 1.4.0
  const releaseJson = runCli(['guide', 'pr', '--json'], dir);
  assert.equal(releaseJson.status, 0, releaseJson.stderr);
  const rel = JSON.parse(releaseJson.stdout).pr.postMerge;
  assert.equal(rel.mode, 'release');
  assert.equal(rel.suggestedTag, 'v1.4.0');
  assert.equal(rel.tagAlreadyExists, false);
  for (const expected of [
    'git switch main',
    'git pull --ff-only origin main',
    'git tag -a v1.4.0 -m "Release v1.4.0"',
    'git push origin v1.4.0',
    'git switch dev',
    'git merge main',
    'git push origin dev'
  ]) {
    assert.ok(rel.commands.includes(expected), `missing post-merge command: ${expected}`);
  }
  assert.ok(rel.notes.some((n) => n.includes('Create a merge commit')));

  const releaseText = runCli(['guide', 'pr', '--no-color'], dir);
  assert.equal(releaseText.status, 0, releaseText.stderr);
  assert.match(releaseText.stdout, /POST-MERGE \(TAG Y ALINEACIÓN main -> dev\)/);

  // 2. After tag v1.4.0 already exists -> omits tag creation and warns
  execFileSync('git', ['tag', '-a', 'v1.4.0', '-m', 'Release v1.4.0'], { cwd: dir, stdio: 'ignore' });
  const taggedJson = runCli(['guide', 'pr', '--json'], dir);
  const tagged = JSON.parse(taggedJson.stdout).pr.postMerge;
  assert.equal(tagged.tagAlreadyExists, true);
  assert.equal(tagged.commands.some((c) => c.startsWith('git tag ')), false);
  assert.ok(tagged.notes.some((n) => n.includes('ya existe localmente')));

  // 3. Feature branch PR (feat/demo -> dev) -> cleans up temp branch
  execFileSync('git', ['switch', '-c', 'feat/demo'], { cwd: dir, stdio: 'ignore' });
  const featJson = runCli(['guide', 'pr', '--json'], dir);
  const feat = JSON.parse(featJson.stdout).pr.postMerge;
  assert.equal(feat.mode, 'feature');
  assert.deepEqual(feat.commands, [
    'git switch dev',
    'git pull --ff-only origin dev',
    'git branch -d feat/demo'
  ]);

  // 4. Hotfix branch PR (hotfix/pago -> main) -> keeps backMergeCommands and deletes temp branch
  execFileSync('git', ['switch', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['switch', '-c', 'hotfix/pago'], { cwd: dir, stdio: 'ignore' });
  const hotfixJson = runCli(['guide', 'pr', '--json'], dir);
  const hotfixPr = JSON.parse(hotfixJson.stdout).pr;
  assert.equal(hotfixPr.postMerge.mode, 'hotfix');
  assert.ok(hotfixPr.postMerge.commands.includes('git branch -d hotfix/pago'));
  assert.ok(hotfixPr.backMergeCommands.includes('git merge --no-ff main'));

  const hotfixText = runCli(['guide', 'pr', '--no-color'], dir);
  assert.match(hotfixText.stdout, /POST-MERGE \/ BACK-MERGE OBLIGATORIO/);
});

test('branch-sync check reports OK when aligned and WARN when main is ahead of dev', (t) => {
  const dir = makeTempDir('sw-branch-sync-');
  const homeDir = makeTempDir('sw-branch-sync-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepoOnDev(dir);
  runCli(['init', '--home', homeDir, '--no-hooks'], dir);
  runCli(['install-global', '--home', homeDir], dir);
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: adopt skill-workflow'], { cwd: dir, stdio: 'ignore' });

  // Aligned: dev is ahead, main has 0 commits not in dev
  const okDoctor = JSON.parse(runCli(['doctor', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(okDoctor.checks.find((c) => c.name === 'branch-sync').status, 'OK');

  const okRelease = JSON.parse(runCli(['release', '--check', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(okRelease.checks.find((c) => c.name === 'branch-sync').status, 'OK');

  // Advance main directly (simulating a GitHub PR merge commit not yet pulled into dev)
  execFileSync('git', ['switch', 'main'], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'merge-marker.txt'), 'merged\n', 'utf8');
  execFileSync('git', ['add', 'merge-marker.txt'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'Merge pull request #1 from org/dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['switch', 'dev'], { cwd: dir, stdio: 'ignore' });

  const warnDoctor = JSON.parse(runCli(['doctor', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(warnDoctor.checks.find((c) => c.name === 'branch-sync').status, 'WARN');
  assert.ok(warnDoctor.recommendations.some((r) => /git switch dev(?:;| &&) git merge main/.test(r)));

  const warnRelease = JSON.parse(runCli(['release', '--check', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(warnRelease.checks.find((c) => c.name === 'branch-sync').status, 'WARN');
  assert.ok(warnRelease.recommendations.some((r) => /git switch dev(?:;| &&) git merge main/.test(r)));
});
