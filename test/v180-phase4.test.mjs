import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { PACKAGE_ROOT, createTempDir, runCli } from './helpers/env.mjs';
import { initTempRepo } from './helpers/git-fixtures.mjs';

const SIDECAR_MAIN = path.join(PACKAGE_ROOT, 'plugins', 'antigravity', 'sidecars', 'swf_panel', 'main.mjs');

async function startStandaloneSidecar(home) {
  const proc = spawn(process.execPath, [SIDECAR_MAIN, '--port=0', `--home=${home}`], {
    env: { ...process.env, SKILL_WORKFLOW_SKIP_NETWORK: '1', SKILL_WORKFLOW_HOME: home },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  proc.stderr.on('data', (chunk) => { stderr += String(chunk); });
  const rl = readline.createInterface({ input: proc.stdout });
  const baseUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout esperando SWF_SIDECAR_URL. stderr=${stderr}`)), 10000);
    rl.on('line', (line) => {
      if (line.startsWith('SWF_SIDECAR_URL=')) {
        clearTimeout(timer);
        resolve(line.slice('SWF_SIDECAR_URL='.length).trim());
      }
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Sidecar salió prematuramente (code=${code}). stderr=${stderr}`));
    });
  });

  const stop = async () => {
    rl.close();
    proc.kill('SIGTERM');
    await new Promise((resolve) => {
      const killTimer = setTimeout(resolve, 1500);
      killTimer.unref();
      proc.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
    });
  };
  return { baseUrl, stop };
}

test('v1.8.0 P4: sidecar sirve /api/state con badges, /api/specs, /api/verify, /api/verify/run (con guarda), /api/wiki (escapes/openCount) y /app.js clásico', async (t) => {
  const home = createTempDir(t, 'swf-v180-p4-home-');
  const repo = initTempRepo(t, { prefix: 'swf-v180-p4-repo-' });

  runCli(['init', '--yes', '--with-wiki', '--no-hooks', '--home', home], { cwd: repo });
  fs.writeFileSync(
    path.join(repo, 'AGENTS.md'),
    '# AGENTS\n- Lint: `N/A`\n- Typecheck: `N/A`\n- Tests: `node -e "process.exit(0)"`\n- Build: `N/A`\n',
    'utf8'
  );

  // Spec aprobado con 2 slices (swarmReady: true)
  const specsDir = path.join(repo, 'docs', 'specs');
  fs.mkdirSync(specsDir, { recursive: true });
  fs.writeFileSync(
    path.join(specsDir, '2026-12-30-auth.md'),
    '---\ntitle: Auth Magic Link\nstatus: approved\ngates: 2\ntier: 2\n---\n## Plan de slices\n- [ ] S1\n- [ ] S2\n',
    'utf8'
  );

  // Gotcha abierto + git revert (escape)
  runCli([
    'wiki', 'add', '--home', home,
    '--type', 'gotcha',
    '--title', 'Fallo de prueba',
    '--detail', 'Detalle de prueba'
  ], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'tmp-feat.txt'), 'oops\n', 'utf8');
  execFileSync('git', ['add', 'tmp-feat.txt'], { cwd: repo });
  execFileSync('git', ['commit', '-m', 'feat: broken feature'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['revert', '--no-edit', 'HEAD'], { cwd: repo, stdio: 'ignore' });

  const srv = await startStandaloneSidecar(home);
  try {
    // 1. /api/state con activeSpec, verifyStatus y badges
    const stateData = await (await fetch(`${srv.baseUrl}/api/state?cwd=${encodeURIComponent(repo)}`)).json();
    assert.equal(stateData.activeSpec?.slug, 'auth');
    assert.equal(stateData.activeSpec?.swarmReady, true);
    assert.equal(stateData.verifyStatus?.status, 'NOT_RUN');
    assert.equal(stateData.badges?.activeSpecsCount, 1);
    assert.ok(stateData.badges?.wikiAlerts >= 2);

    // 2. /api/specs
    const specsData = await (await fetch(`${srv.baseUrl}/api/specs?cwd=${encodeURIComponent(repo)}`)).json();
    assert.equal(specsData.ok, true);
    assert.equal(specsData.specs.length, 1);
    assert.ok(specsData.specs[0].uri.startsWith('file://'));

    // 3. /api/verify (diff-only seguro)
    const verifyDiff = await (await fetch(`${srv.baseUrl}/api/verify?cwd=${encodeURIComponent(repo)}`)).json();
    assert.equal(verifyDiff.mode, 'diff-only');
    assert.equal(verifyDiff.commands.find((c) => c.name === 'test').status, 'NOT_RUN');

    // 4. POST /api/verify/run exige confirm: true
    const deniedRes = await fetch(`${srv.baseUrl}/api/verify/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cwd: repo })
    });
    assert.equal(deniedRes.status, 400);

    const runRes = await fetch(`${srv.baseUrl}/api/verify/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cwd: repo, confirm: true })
    });
    assert.equal(runRes.status, 200);
    const runData = await runRes.json();
    assert.equal(runData.ok, true);
    assert.equal(runData.commands.find((c) => c.name === 'test').status, 'OK');

    const afterState = await (await fetch(`${srv.baseUrl}/api/state?cwd=${encodeURIComponent(repo)}`)).json();
    assert.equal(afterState.verifyStatus?.status, 'OK');

    // 5. /api/wiki con openCount real, promotion y escapes
    const wikiData = await (await fetch(`${srv.baseUrl}/api/wiki?cwd=${encodeURIComponent(repo)}`)).json();
    assert.equal(wikiData.review?.openCount, 1);
    assert.equal(wikiData.review?.escapes?.length, 1);
    assert.ok(wikiData.review?.items[0]?.promotion?.level);

    // 6. /app.js bundle clásico válido sin import/export ni innerHTML
    const jsBundle = await (await fetch(`${srv.baseUrl}/app.js`)).text();
    assert.ok(jsBundle.includes('renderVerifyView'));
    assert.ok(jsBundle.includes('buildWikiEscapesCard'));
    assert.equal(/^\s*(?:import|export)\s/m.test(jsBundle), false);
    assert.equal(jsBundle.includes('innerHTML'), false);
    assert.doesNotThrow(() => new Function(jsBundle));
  } finally {
    await srv.stop();
  }
});
