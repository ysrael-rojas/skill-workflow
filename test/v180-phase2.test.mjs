import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { CACHE_FILENAME, readVerifyCache } from '../src/verify.mjs';
import { createTempDir, runCli } from './helpers/env.mjs';
import { initTempRepo } from './helpers/git-fixtures.mjs';

function writeAgentsMd(dir, { lint = 'N/A', typecheck = 'N/A', testCmd = 'node -e "process.exit(0)"', build = 'N/A' } = {}) {
  const content = [
    '# AGENTS',
    '## Comandos de verificación obligatorios',
    `- Lint: \`${lint}\``,
    `- Typecheck: \`${typecheck}\``,
    `- Tests: \`${testCmd}\``,
    `- Build: \`${build}\``
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), content, 'utf8');
}

function commitAll(dir, message) {
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', message], { cwd: dir, stdio: 'ignore' });
}

test('v1.8.0 P2: swf verify --diff-only reporta NOT_RUN y clasifica Tier 0 vs Tier 1', (t) => {
  const repo = initTempRepo(t, { prefix: 'swf-v180-p2-diffonly-' });
  writeAgentsMd(repo);
  commitAll(repo, 'chore: add AGENTS.md');

  // Cambio solo de docs -> Tier 0
  fs.writeFileSync(path.join(repo, 'docs-note.md'), '# Nota\n', 'utf8');
  const docsRes = runCli(['verify', '--diff-only', '--json'], { cwd: repo });
  assert.equal(docsRes.status, 0, docsRes.stderr || docsRes.stdout);
  const docsData = JSON.parse(docsRes.stdout);
  assert.equal(docsData.mode, 'diff-only');
  assert.equal(docsData.tier, 0);
  assert.equal(docsData.commands.find((c) => c.name === 'test').status, 'NOT_RUN');
  assert.equal(docsData.commands.find((c) => c.name === 'lint').status, 'SKIP');

  // Cambio de código -> Tier 1
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'app.mjs'), 'export const value = 1;\n', 'utf8');
  const codeRes = runCli(['verify', '--diff-only', '--json'], { cwd: repo });
  assert.equal(codeRes.status, 0, codeRes.stderr || codeRes.stdout);
  const codeData = JSON.parse(codeRes.stdout);
  assert.equal(codeData.tier, 1);
});

test('v1.8.0 P2: swf verify ejecuta AGENTS.md, prioriza manifest.verify, detecta FAIL y timeout', (t) => {
  const repo = initTempRepo(t, { prefix: 'swf-v180-p2-exec-' });
  writeAgentsMd(repo, { testCmd: 'node -e "process.exit(0)"' });

  const okRes = runCli(['verify', '--json'], { cwd: repo });
  assert.equal(okRes.status, 0, okRes.stderr || okRes.stdout);
  const okData = JSON.parse(okRes.stdout);
  assert.equal(okData.commandSource, 'agents-md');
  assert.equal(okData.commands.find((c) => c.name === 'test').status, 'OK');
  assert.equal(okData.commands.find((c) => c.name === 'lint').status, 'SKIP');

  // Prioridad de manifest.verify.commands y comando que falla
  fs.mkdirSync(path.join(repo, '.agents'), { recursive: true });
  fs.writeFileSync(
    path.join(repo, '.agents', 'skill-workflow.json'),
    JSON.stringify({ verify: { commands: { test: 'node -e "console.error(\'boom\'); process.exit(2)"' } } }, null, 2),
    'utf8'
  );
  const failRes = runCli(['verify', '--json'], { cwd: repo });
  assert.equal(failRes.status, 1);
  const failData = JSON.parse(failRes.stdout);
  assert.equal(failData.commandSource, 'manifest');
  assert.equal(failData.commands.find((c) => c.name === 'test').status, 'FAIL');

  // Regresión Windows cmd.exe: comillas y metacaracter ">" deben preservarse con shell: true
  fs.writeFileSync(
    path.join(repo, '.agents', 'skill-workflow.json'),
    JSON.stringify({ verify: { commands: { test: 'node -e "const ok = 2 > 1; process.exit(ok ? 0 : 1)"' } } }, null, 2),
    'utf8'
  );
  const metaCharRes = runCli(['verify', '--json'], { cwd: repo });
  assert.equal(metaCharRes.status, 0, metaCharRes.stderr || metaCharRes.stdout);
  assert.equal(JSON.parse(metaCharRes.stdout).commands.find((c) => c.name === 'test').status, 'OK');

  // Timeout expirado (guarda PID para limpiar proceso hijo huérfano en Windows cmd.exe)
  const pidFile = path.join(repo, 'timeout.pid');
  fs.writeFileSync(
    path.join(repo, '.agents', 'skill-workflow.json'),
    JSON.stringify({
      verify: {
        commands: {
          test: 'node -e "require(\'node:fs\').writeFileSync(\'timeout.pid\', String(process.pid)); process.chdir(require(\'node:os\').tmpdir()); setTimeout(() => {}, 2000)"'
        }
      }
    }, null, 2),
    'utf8'
  );
  try {
    const timeoutRes = runCli(['verify', '--timeout', '400', '--json'], { cwd: repo });
    assert.equal(timeoutRes.status, 1);
    const timeoutData = JSON.parse(timeoutRes.stdout);
    const timedOutCheck = timeoutData.commands.find((c) => c.name === 'test');
    assert.equal(timedOutCheck.timedOut, true);
    assert.match(timedOutCheck.summary, /Timeout/i);
  } finally {
    if (fs.existsSync(pidFile)) {
      const pid = Number.parseInt(fs.readFileSync(pidFile, 'utf8'), 10);
      if (Number.isInteger(pid) && pid > 0) {
        try {
          process.kill(pid);
        } catch {
          // Process already exited.
        }
      }
    }
  }
});

test('v1.8.0 P2: diff-scanner evita falsos positivos y bloquea secretos y archivos sensibles', (t) => {
  const repo = initTempRepo(t, { prefix: 'swf-v180-p2-scan-' });
  writeAgentsMd(repo);
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'test'), { recursive: true });

  // .skip en docs y src NO debe generar test-cheat; catch vacío en src sí genera empty-catch
  fs.writeFileSync(path.join(repo, 'notes.md'), 'No usar test.skip en pruebas.\n', 'utf8');
  fs.writeFileSync(path.join(repo, 'src', 'app.mjs'), 'try { run(); } catch {}\nconst x = ".skip";\n', 'utf8');
  fs.writeFileSync(path.join(repo, 'test', 'sample.test.mjs'), 'test.skip("wip", () => {});\n', 'utf8');
  // Diff > 400 líneas
  const bigLines = Array.from({ length: 410 }, (_, idx) => `export const line${idx} = ${idx};`).join('\n');
  fs.writeFileSync(path.join(repo, 'src', 'big.mjs'), `${bigLines}\n`, 'utf8');

  const warnRes = runCli(['verify', '--diff-only', '--json'], { cwd: repo });
  assert.equal(warnRes.status, 0, warnRes.stderr || warnRes.stdout);
  const warnData = JSON.parse(warnRes.stdout);

  const testCheats = warnData.findings.filter((f) => f.id === 'test-cheat');
  assert.equal(testCheats.length, 1);
  assert.equal(testCheats[0].file, 'test/sample.test.mjs');
  assert.equal(warnData.findings.some((f) => f.id === 'empty-catch' && f.file === 'src/app.mjs'), true);
  assert.equal(warnData.findings.some((f) => f.id === 'diff-budget'), true);

  // Secreto ensamblado dinámicamente + archivo sensible mobile -> FAIL bloqueante
  const fakeToken = ['gh', 'p_', 'B'.repeat(36)].join('');
  fs.writeFileSync(path.join(repo, 'src', 'leak.mjs'), `export const t = '${fakeToken}';\n`, 'utf8');
  fs.writeFileSync(path.join(repo, 'release.keystore'), 'dummy\n', 'utf8');

  const failRes = runCli(['verify', '--diff-only', '--json'], { cwd: repo });
  assert.equal(failRes.status, 1);
  assert.equal(failRes.stdout.includes(fakeToken), false, 'nunca debe exponer el literal del secreto');
  const failData = JSON.parse(failRes.stdout);
  assert.equal(failData.tier, 2);
  assert.equal(failData.findings.some((f) => f.id === 'secret-detected'), true);
  assert.equal(failData.findings.some((f) => f.id === 'sensitive-file' && f.file === 'release.keystore'), true);
});

test('v1.8.0 P2: riesgo lee verify.riskRules exclusivamente desde la rama base (sin auto-relajación)', (t) => {
  const repo = initTempRepo(t, { prefix: 'swf-v180-p2-risk-' });
  fs.mkdirSync(path.join(repo, '.agents'), { recursive: true });
  fs.writeFileSync(
    path.join(repo, '.agents', 'skill-workflow.json'),
    JSON.stringify({
      verify: {
        riskRules: [{ path: '^custom-critical/', tier: 2, reason: 'Módulo crítico definido en dev' }]
      }
    }, null, 2),
    'utf8'
  );
  commitAll(repo, 'chore: add trusted risk policy on dev');

  execFileSync('git', ['switch', '-c', 'feat/try-downgrade'], { cwd: repo, stdio: 'ignore' });
  fs.writeFileSync(
    path.join(repo, '.agents', 'skill-workflow.json'),
    JSON.stringify({
      verify: {
        riskRules: [{ path: '^custom-critical/', tier: 0, reason: 'intento de rebajar' }]
      }
    }, null, 2),
    'utf8'
  );
  fs.mkdirSync(path.join(repo, 'custom-critical'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'custom-critical', 'core.txt'), 'change\n', 'utf8');

  const res = runCli(['verify', '--diff-only', '--base', 'dev', '--json'], { cwd: repo });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  const data = JSON.parse(res.stdout);
  assert.equal(data.tier, 2);
  assert.equal(data.risk.policySource, 'base-ref:dev');
});

test('v1.8.0 P2: cache .git/swf-verify-last.json se invalida al editar y se integra con release --check', (t) => {
  const home = createTempDir(t, 'swf-v180-p2-relhome-');
  const repo = initTempRepo(t, {
    prefix: 'swf-v180-p2-cache-',
    originUrl: 'https://github.com/octocat/demo-p2.git'
  });
  writeAgentsMd(repo, { testCmd: 'node -e "process.exit(0)"' });
  commitAll(repo, 'chore: add AGENTS');

  // Sin cache todavía -> release --check reporta tests WARN (NOT RUN)
  const beforeData = JSON.parse(runCli(['release', '--check', '--home', home, '--json'], { cwd: repo }).stdout);
  assert.equal(beforeData.checks.find((c) => c.name === 'tests').status, 'WARN');

  // Correr swf verify en verde -> guarda .git/swf-verify-last.json
  const verifyRes = runCli(['verify', '--json'], { cwd: repo });
  assert.equal(verifyRes.status, 0, verifyRes.stderr || verifyRes.stdout);
  assert.equal(fs.existsSync(path.join(repo, '.git', CACHE_FILENAME)), true);
  assert.equal(readVerifyCache(repo).fresh, true);

  // Con cache fresco en verde -> release --check reporta tests OK sin --run-tests
  const afterData = JSON.parse(runCli(['release', '--check', '--home', home, '--json'], { cwd: repo }).stdout);
  assert.equal(afterData.checks.find((c) => c.name === 'tests').status, 'OK');

  // Editar 1 línea invalida automáticamente el cache -> NOT_RUN
  fs.appendFileSync(path.join(repo, 'README.md'), 'extra line\n', 'utf8');
  const staleCache = readVerifyCache(repo);
  assert.equal(staleCache.fresh, false);
  assert.equal(staleCache.status, 'NOT_RUN');

  const afterEdit = JSON.parse(runCli(['release', '--check', '--home', home, '--json'], { cwd: repo }).stdout);
  assert.equal(afterEdit.checks.find((c) => c.name === 'tests').status, 'WARN');
});
