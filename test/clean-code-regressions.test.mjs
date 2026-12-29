import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ALL_KNOWN_FLAGS, FLAG_DESCRIPTIONS } from '../src/cli-spec.mjs';
import { getAntigravityUiStatus } from '../src/commands/ui.mjs';
import { lintProjectWiki, resolveContainedRepoDir } from '../src/wiki.mjs';
import { listTrackedSensitiveFiles } from '../src/git.mjs';
import { PACKAGE_ROOT, createTempDir, runCli } from './helpers/env.mjs';
import { initTempRepo } from './helpers/git-fixtures.mjs';

test('[B-1] FLAG_DESCRIPTIONS has valid { value, desc } entries and excludes "ui"', () => {
  assert.equal(ALL_KNOWN_FLAGS.has('ui'), false);
  for (const [flagName, meta] of Object.entries(FLAG_DESCRIPTIONS)) {
    assert.equal(typeof meta, 'object', `flag "${flagName}" debe ser objeto`);
    assert.equal(meta !== null, true);
    assert.ok('value' in meta, `flag "${flagName}" debe tener clave "value"`);
    assert.equal(typeof meta.desc, 'string', `flag "${flagName}" debe tener "desc" string`);
  }
});

test('[B-2] swf VERSION and swf HELP work case-insensitively', () => {
  const verRes = runCli(['VERSION']);
  assert.equal(verRes.status, 0, verRes.stderr);
  assert.match(verRes.stdout.trim(), /^\d+\.\d+\.\d+/);

  const helpRes = runCli(['HELP']);
  assert.equal(helpRes.status, 0, helpRes.stderr);
  assert.ok(helpRes.stdout.includes('skill-workflow'));

  const helpCmdRes = runCli(['HELP', 'guide']);
  assert.equal(helpCmdRes.status, 0, helpCmdRes.stderr);
  assert.ok(helpCmdRes.stdout.includes('guide'));
});

test('[B-4] listTrackedSensitiveFiles returns structured { ok, files, error } and surfaces errors', (t) => {
  const nonRepo = createTempDir(t, 'swf-reg-nonrepo-');
  const failRes = listTrackedSensitiveFiles(nonRepo);
  assert.equal(failRes.ok, false);
  assert.ok(typeof failRes.error === 'string' && failRes.error.length > 0);
  assert.deepEqual(failRes.files, []);

  const repo = initTempRepo(t, { prefix: 'swf-reg-sens-' });
  const okRes = listTrackedSensitiveFiles(repo);
  assert.equal(okRes.ok, true);
  assert.deepEqual(okRes.files, []);
});

test('[B-5] swf doctor antigravity-ui-plugin check matches getAntigravityUiStatus SSOT', (t) => {
  const home = createTempDir(t, 'swf-reg-ui-ssot-');
  const repo = initTempRepo(t, { prefix: 'swf-reg-ui-repo-' });

  const inst = runCli(['ui', 'install', '--home', home, '--force', '--json'], { cwd: repo });
  assert.equal(inst.status, 0, inst.stderr);

  const logoPath = path.join(home, '.gemini', 'config', 'plugins', 'skill-workflow', 'assets', 'logo.svg');
  fs.unlinkSync(logoPath);

  const status = getAntigravityUiStatus({ home });
  assert.ok(status.missingFiles.includes('assets/logo.svg') || status.missingFiles.includes('assets\\logo.svg'));

  const doctorRes = runCli(['doctor', '--home', home, '--json'], { cwd: repo });
  const doctorData = JSON.parse(doctorRes.stdout);
  const uiCheck = doctorData.checks.find((c) => c.name === 'antigravity-ui-plugin');
  assert.equal(uiCheck.status, 'WARN');
  assert.match(uiCheck.detail, /logo\.svg/);
});

test('[B-7] resolveContainedRepoDir parity rejects traversal segments in registry and session-start-hook', (t) => {
  const repo = initTempRepo(t, { prefix: 'swf-reg-parity-' });
  assert.equal(resolveContainedRepoDir(repo, 'docs/../docs/wiki').ok, false);
  assert.equal(resolveContainedRepoDir(repo, 'docs//wiki').ok, false);

  const hookSource = fs.readFileSync(path.join(PACKAGE_ROOT, 'src', 'hooks', 'session-start-hook.mjs'), 'utf8');
  assert.match(hookSource, /function isContainedInside\(childCanonical, parentCanonical\)/);
  assert.match(hookSource, /segments\.some\(\(s\) => s === '\.\.' \|\| s === ''\)/);
});

test('[Contract] swf guide unknown subcommand honors --json', () => {
  const res = runCli(['guide', 'invalido', '--json']);
  assert.equal(res.status, 1);
  const payload = JSON.parse(res.stdout);
  assert.equal(payload.ok, false);
  assert.match(payload.error, /Subcomando desconocido/);
});

test('[Contract] swf init preserves existingManifest.repo when --repo is omitted', (t) => {
  const home = createTempDir(t, 'swf-reg-repo-home-');
  const repo = initTempRepo(t, { prefix: 'swf-reg-repo-' });

  const first = runCli(['init', '--yes', '--no-hooks', '--home', home, '--repo', 'custom-org/custom-repo'], { cwd: repo });
  assert.equal(first.status, 0, first.stderr);

  const second = runCli(['init', '--yes', '--no-hooks', '--home', home], { cwd: repo });
  assert.equal(second.status, 0, second.stderr);

  const manifest = JSON.parse(fs.readFileSync(path.join(repo, '.agents', 'skill-workflow.json'), 'utf8'));
  assert.equal(manifest.repo, 'custom-org/custom-repo');
});

test('[Decision #3] wiki lint --json uses unified check schema when disabled', (t) => {
  const home = createTempDir(t, 'swf-reg-lint-home-');
  const repo = initTempRepo(t, { prefix: 'swf-reg-lint-' });

  runCli(['init', '--yes', '--with-wiki', '--no-hooks', '--home', home], { cwd: repo });
  runCli(['wiki', 'off', '--home', home], { cwd: repo });

  const lintRes = lintProjectWiki(repo, home);
  assert.equal(lintRes.disabled, true);
  assert.equal(lintRes.ok, true);
  assert.equal(lintRes.checks.length, 1);
  assert.equal(lintRes.checks[0].id, 'wiki-disabled');
  assert.equal(lintRes.checks[0].level, 'WARN');
  assert.equal(lintRes.checks[0].file, null);
  assert.equal(lintRes.checks[0].line, null);
  assert.equal(typeof lintRes.checks[0].message, 'string');
});
