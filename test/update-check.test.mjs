import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PACKAGE_ROOT } from '../src/constants.mjs';
import {
  checkForUpdates,
  compareSemver,
  isPlaceholderRepo
} from '../src/update-check.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('compareSemver compares versions accurately', () => {
  assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
  assert.equal(compareSemver('1.2.0', '1.1.9'), 1);
  assert.equal(compareSemver('v2.0.0', '1.9.9'), 1);
  assert.equal(compareSemver('1.0.0', '1.0.1'), -1);
  assert.equal(isPlaceholderRepo('<tu-usuario>/skill-workflow'), true);
  assert.equal(isPlaceholderRepo('octocat/skill-workflow'), false);
});

test('checkForUpdates fetches GitHub version, caches 24h, and fails open offline', async (t) => {
  const homeDir = makeTempDir('sw-home-');
  const projectDir = makeTempDir('sw-proj-');
  t.after(() => {
    fs.rmSync(homeDir, { recursive: true, force: true });
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  fs.mkdirSync(path.join(homeDir, '.skill-workflow'), { recursive: true });
  fs.writeFileSync(
    path.join(homeDir, '.skill-workflow', 'meta.json'),
    JSON.stringify({ version: '1.0.0', repo: 'octocat/skill-workflow' }),
    'utf8'
  );

  fs.mkdirSync(path.join(projectDir, '.agents'), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, '.agents', 'skill-workflow.json'),
    JSON.stringify({ version: '0.9.0', repo: 'octocat/skill-workflow' }),
    'utf8'
  );

  let fetchCalls = 0;
  const mockFetch = async () => {
    fetchCalls += 1;
    return {
      ok: true,
      json: async () => ({ version: '1.3.0' })
    };
  };

  const res1 = await checkForUpdates({
    cwd: projectDir,
    homeDir,
    fetchImpl: mockFetch
  });
  assert.equal(fetchCalls, 1);
  assert.equal(res1.source, 'github');
  assert.equal(res1.remoteVersion, '1.3.0');
  assert.equal(res1.hasGlobalUpdate, true);
  assert.equal(res1.hasProjectUpdate, true);
  assert.equal(res1.hasAnyUpdate, true);

  // Second call uses 24h cache without hitting fetch
  const res2 = await checkForUpdates({
    cwd: projectDir,
    homeDir,
    fetchImpl: mockFetch
  });
  assert.equal(fetchCalls, 1);
  assert.equal(res2.source, 'cache');

  // Offline forced refresh falls back cleanly to stale cache
  const failingFetch = async () => {
    throw new Error('offline');
  };
  const res3 = await checkForUpdates({
    cwd: projectDir,
    homeDir,
    forceRefresh: true,
    fetchImpl: failingFetch
  });
  assert.equal(res3.source, 'stale-cache');
  assert.equal(res3.remoteVersion, '1.3.0');
});

test('session-start-hook is self-contained and outputs strict Antigravity JSON', (t) => {
  const hookSrcPath = path.join(PACKAGE_ROOT, 'src', 'hooks', 'session-start-hook.mjs');
  const hookSource = fs.readFileSync(hookSrcPath, 'utf8');

  // Must not contain relative imports
  assert.doesNotMatch(hookSource, /from\s+['"]\.\.?\/[^'"]+['"]/);

  const isolatedDir = makeTempDir('sw-hook-isolated-');
  const homeDir = makeTempDir('sw-hook-home-');
  const projectDir = makeTempDir('sw-hook-proj-');
  t.after(() => {
    fs.rmSync(isolatedDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  // Copy hook into isolated folder to verify zero relative dependencies
  const copiedHook = path.join(isolatedDir, 'session-start-hook.mjs');
  fs.writeFileSync(copiedHook, hookSource, 'utf8');

  fs.mkdirSync(path.join(homeDir, '.skill-workflow'), { recursive: true });
  fs.writeFileSync(
    path.join(homeDir, '.skill-workflow', 'meta.json'),
    JSON.stringify({ version: '1.2.0', repo: '<tu-usuario>/skill-workflow' }),
    'utf8'
  );

  // Case 1: up-to-date project -> "{}"
  fs.mkdirSync(path.join(projectDir, '.agents'), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, '.agents', 'skill-workflow.json'),
    JSON.stringify({ version: '1.2.0', repo: '<tu-usuario>/skill-workflow' }),
    'utf8'
  );
  execFileSync('git', ['init', '-b', 'main'], { cwd: projectDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: projectDir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: projectDir });
  fs.writeFileSync(path.join(projectDir, 'README.md'), 'hi\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: projectDir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: projectDir, stdio: 'ignore' });
  execFileSync('git', ['switch', '-c', 'dev'], { cwd: projectDir, stdio: 'ignore' });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/octocat/demo.git'], {
    cwd: projectDir
  });

  const outOk = execFileSync(process.execPath, [copiedHook], {
    input: JSON.stringify({ cwd: projectDir }),
    encoding: 'utf8',
    env: {
      ...process.env,
      SKILL_WORKFLOW_HOME: homeDir,
      SKILL_WORKFLOW_SKIP_NETWORK: '1'
    }
  });
  assert.deepEqual(JSON.parse(outOk), {});

  // Case 2: outdated project -> injectSteps with prompt asking user before updating
  fs.writeFileSync(
    path.join(projectDir, '.agents', 'skill-workflow.json'),
    JSON.stringify({ version: '1.0.0', repo: 'octocat/skill-workflow' }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(homeDir, '.skill-workflow', 'update-check.json'),
    JSON.stringify({
      repo: 'octocat/skill-workflow',
      latestVersion: '1.4.0',
      checkedAt: Date.now()
    }),
    'utf8'
  );

  const outUpdate = execFileSync(process.execPath, [copiedHook], {
    input: JSON.stringify({ cwd: projectDir }),
    encoding: 'utf8',
    env: {
      ...process.env,
      SKILL_WORKFLOW_HOME: homeDir,
      SKILL_WORKFLOW_SKIP_NETWORK: '1'
    }
  });
  const parsed = JSON.parse(outUpdate);
  assert.ok(Array.isArray(parsed.injectSteps));
  assert.equal(parsed.injectSteps.length, 1);
  const msg = parsed.injectSteps[0].systemMessage.systemMessage;
  assert.match(msg, /v1\.2\.0 -> v1\.4\.0/);
  assert.match(msg, /v1\.0\.0.*v1\.4\.0/);
  assert.match(msg, /pregunta si desea actualizar/i);

  // Case 3: up-to-date project with gitGuide: true -> emits guide instruction without update prompt
  fs.writeFileSync(
    path.join(projectDir, '.agents', 'skill-workflow.json'),
    JSON.stringify({ version: '1.4.0', repo: 'octocat/skill-workflow', gitGuide: true }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(homeDir, '.skill-workflow', 'meta.json'),
    JSON.stringify({ version: '1.4.0', repo: 'octocat/skill-workflow' }),
    'utf8'
  );
  const outGuide = execFileSync(process.execPath, [copiedHook], {
    input: JSON.stringify({ cwd: projectDir }),
    encoding: 'utf8',
    env: {
      ...process.env,
      SKILL_WORKFLOW_HOME: homeDir,
      SKILL_WORKFLOW_SKIP_NETWORK: '1'
    }
  });
  const parsedGuide = JSON.parse(outGuide);
  assert.ok(Array.isArray(parsedGuide.injectSteps));
  const guideMsg = parsedGuide.injectSteps[0].systemMessage.systemMessage;
  assert.match(guideMsg, /gitGuide: true/);
  assert.match(guideMsg, /swf guide/);
  assert.doesNotMatch(guideMsg, /pregunta si desea actualizar/i);
});
