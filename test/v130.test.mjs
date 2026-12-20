import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { stripAnsi } from '../src/colors.mjs';
import { PACKAGE_ROOT, PACKAGE_VERSION } from '../src/constants.mjs';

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

function setupRepoOnDev(dir) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'index.js'), 'console.log("init");\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: initial commit'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/octocat/demo-v130.git'], { cwd: dir });
  execFileSync('git', ['switch', '-c', 'dev'], { cwd: dir, stdio: 'ignore' });
}

test('swf commands (and aliases list/cheat) outputs grouped cheat sheet with color and JSON support', () => {
  const plain = runCli(['commands', '--no-color']);
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stdout, /COMANDOS RÁPIDOS/);
  assert.match(plain.stdout, /INSTALACIÓN Y DESINSTALACIÓN/);
  assert.match(plain.stdout, /uninstall-global/);
  assert.match(plain.stdout, /release/);
  assert.match(plain.stdout, /swf log/);
  assert.equal(plain.stdout, stripAnsi(plain.stdout));

  const colored = runCli(['list', '--color']);
  assert.equal(colored.status, 0, colored.stderr);
  assert.ok(colored.stdout.includes('\x1b['), 'expected ANSI color codes with --color');

  const jsonRes = runCli(['cheat', '--json']);
  assert.equal(jsonRes.status, 0, jsonRes.stderr);
  const data = JSON.parse(jsonRes.stdout);
  assert.equal(data.version, PACKAGE_VERSION);
  assert.ok(Array.isArray(data.groups));
  assert.ok(data.groups.length >= 4);
  const names = data.groups.flatMap((g) => g.commands.map((c) => c.name));
  for (const expected of ['install-global', 'uninstall-global', 'init', 'update', 'guide', 'log', 'commands', 'doctor', 'release', 'check-update']) {
    assert.ok(names.includes(expected), `missing command ${expected} in commands --json`);
  }
});

test('per-command help (swf <cmd> --help and swf help <cmd>) stays focused and rejects unknown commands', () => {
  const globalHelp = runCli(['--help']);
  assert.equal(globalHelp.status, 0, globalHelp.stderr);
  assert.match(globalHelp.stdout, /swf <comando> --help/);
  assert.match(globalHelp.stdout, /uninstall-global/);
  assert.doesNotMatch(globalHelp.stdout, /--with-github/);

  const initHelp = runCli(['init', '--help']);
  assert.equal(initHelp.status, 0, initHelp.stderr);
  assert.match(initHelp.stdout, /--with-github/);
  assert.match(initHelp.stdout, /--init-git/);
  assert.doesNotMatch(initHelp.stdout, /--asked/);

  const guideHelp = runCli(['help', 'guide']);
  assert.equal(guideHelp.status, 0, guideHelp.stderr);
  assert.match(guideHelp.stdout, /Subcomandos:/);
  assert.match(guideHelp.stdout, /--shell/);
  assert.match(guideHelp.stdout, /commit/);

  const unknownHelp = runCli(['help', 'inexistente']);
  assert.equal(unknownHelp.status, 1);
  assert.match(unknownHelp.stderr, /Comando desconocido/);
});

test('CLI validates unknown flags, suggests typos, rejects bad short flags and missing flag values', () => {
  const typo = runCli(['init', '--with-githb']);
  assert.equal(typo.status, 1);
  assert.match(typo.stderr, /Flag desconocido "--with-githb"/);
  assert.match(typo.stderr, /--with-github/);

  const unknownDoctorFlag = runCli(['doctor', '--foo']);
  assert.equal(unknownDoctorFlag.status, 1);
  assert.match(unknownDoctorFlag.stderr, /Flag desconocido "--foo"/);

  const badShort = runCli(['init', '-z']);
  assert.equal(badShort.status, 1);
  assert.match(badShort.stderr, /Flag corto desconocido "-z"/);

  const missingVal = runCli(['log', '--asked']);
  assert.equal(missingVal.status, 1);
  assert.match(missingVal.stderr, /requiere un valor/);

  const badGlobalFlag = runCli(['--unknown-global']);
  assert.equal(badGlobalFlag.status, 1);
  assert.match(badGlobalFlag.stderr, /Flag desconocido "--unknown-global"/);

  const cmdTypo = runCli(['doctr']);
  assert.equal(cmdTypo.status, 1);
  assert.match(cmdTypo.stderr, /doctor/);
});

test('swf log appends safe Markdown rows, autodetects branch/files, supports dry-run/json, and blocks main', (t) => {
  const dir = makeTempDir('sw-log-');
  const homeDir = makeTempDir('sw-log-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepoOnDev(dir);

  // Missing required flags fails cleanly
  const missing = runCli(['log', '--asked', 'solo pedido'], dir);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Uso: swf log/);

  // Create a modified file and run dry-run
  fs.writeFileSync(path.join(dir, 'README.md'), '# Demo\n', 'utf8');
  const dryRes = runCli(
    ['log', '--asked', 'Actualizar | titulo', '--done', 'Editado README | ok', '--date', '2026-12-19 13:00', '--dry-run', '--json'],
    dir
  );
  assert.equal(dryRes.status, 0, dryRes.stderr);
  const dryPayload = JSON.parse(dryRes.stdout);
  assert.equal(dryPayload.dryRun, true);
  assert.equal(dryPayload.created, true);
  assert.equal(dryPayload.entry.ref, 'dev');
  assert.deepEqual(dryPayload.entry.files, ['README.md']);
  assert.match(dryPayload.row, /Actualizar \\\| titulo/);
  assert.equal(fs.existsSync(path.join(dir, 'docs', 'registro-cambios.md')), false);

  // Real write creates docs/registro-cambios.md with the escaped row
  const realRes = runCli(
    ['log', '--asked', 'Actualizar | titulo', '--done', 'Editado README | ok', '--date', '2026-12-19 13:00'],
    dir
  );
  assert.equal(realRes.status, 0, realRes.stderr);
  const logContent = fs.readFileSync(path.join(dir, 'docs', 'registro-cambios.md'), 'utf8');
  assert.match(logContent, /\| 2026-12-19 13:00 \| `dev` \| Actualizar \\\| titulo \| Editado README \\\| ok \| `README\.md` \|/);

  // Second run excludes docs/registro-cambios.md itself when autodetecting
  const secondRes = runCli(['log', '--asked', 'Otro cambio', '--done', 'Verificado', '--dry-run', '--json'], dir);
  assert.equal(secondRes.status, 0, secondRes.stderr);
  const secondPayload = JSON.parse(secondRes.stdout);
  assert.equal(secondPayload.entry.files.includes('docs/registro-cambios.md'), false);

  // Commit on dev then switch to main -> log without --ref must be blocked
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'docs: add readme and log'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['switch', 'main'], { cwd: dir, stdio: 'ignore' });

  const onMain = runCli(['log', '--asked', 'Intento en main', '--done', 'No debe pasar'], dir);
  assert.equal(onMain.status, 1);
  assert.match(onMain.stderr, /Prohibido registrar micro-cambios directamente en "main"/);
});

test('swf release --check and swf doctor --release validate branch, clean tree, secrets, and --run-tests', (t) => {
  const dir = makeTempDir('sw-release-');
  const homeDir = makeTempDir('sw-release-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepoOnDev(dir);
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ name: 'demo-app', version: '1.0.0', scripts: { test: 'node -e "process.exit(0)"' } }),
    'utf8'
  );
  runCli(['init', '--home', homeDir, '--no-hooks'], dir);
  runCli(['install-global', '--home', homeDir], dir);
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: init demo'], { cwd: dir, stdio: 'ignore' });

  // Clean dev repo passes release --check and doctor --release with --run-tests
  const okRes = runCli(['release', '--check', '--run-tests', '--home', homeDir, '--json'], dir);
  assert.equal(okRes.status, 0, okRes.stdout);
  const okData = JSON.parse(okRes.stdout);
  assert.equal(okData.ok, true);
  assert.equal(okData.mode, 'release-check');
  assert.equal(okData.checks.find((c) => c.name === 'tests').status, 'OK');

  const doctorShortcut = runCli(['doctor', '--release', '--home', homeDir, '--no-color'], dir);
  assert.equal(doctorShortcut.status, 0, doctorShortcut.stdout);
  assert.match(doctorShortcut.stdout, /Listo para preparar Pull Request hacia main/);

  // Dirty working tree fails release --check
  fs.writeFileSync(path.join(dir, 'dirty.txt'), 'uncommitted\n', 'utf8');
  const dirtyRes = runCli(['release', '--check', '--home', homeDir, '--json'], dir);
  assert.equal(dirtyRes.status, 1);
  const dirtyData = JSON.parse(dirtyRes.stdout);
  assert.equal(dirtyData.checks.find((c) => c.name === 'working-tree').status, 'FAIL');
  assert.ok(dirtyData.recommendations.includes('swf guide commit'));
  fs.rmSync(path.join(dir, 'dirty.txt'));

  // Tracked .env fails sensitive-files check (use -f since init protects .env in .gitignore)
  fs.writeFileSync(path.join(dir, '.env'), 'SECRET=123\n', 'utf8');
  execFileSync('git', ['add', '-f', '.env'], { cwd: dir });
  execFileSync('git', ['commit', '--no-verify', '-m', 'chore: accidental env'], { cwd: dir, stdio: 'ignore' });
  const envRes = runCli(['release', '--check', '--home', homeDir, '--json'], dir);
  assert.equal(envRes.status, 1);
  const envData = JSON.parse(envRes.stdout);
  assert.equal(envData.checks.find((c) => c.name === 'sensitive-files').status, 'FAIL');

  // On main branch fails release-branch check
  execFileSync('git', ['switch', 'main'], { cwd: dir, stdio: 'ignore' });
  const mainRes = runCli(['release', '--check', '--home', homeDir, '--json'], dir);
  assert.equal(mainRes.status, 1);
  const mainData = JSON.parse(mainRes.stdout);
  assert.equal(mainData.checks.find((c) => c.name === 'release-branch').status, 'FAIL');
});

test('swf uninstall-global cleanly reverses install-global while preserving user rules and hooks', (t) => {
  const homeDir = makeTempDir('sw-uninstall-');
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));

  const geminiDir = path.join(homeDir, '.gemini', 'config');
  fs.mkdirSync(geminiDir, { recursive: true });
  fs.writeFileSync(path.join(geminiDir, 'AGENTS.md'), '# Mis reglas personales\nNo borrar esto.\n', 'utf8');
  fs.writeFileSync(
    path.join(geminiDir, 'hooks.json'),
    JSON.stringify({ 'user-custom-hook': { enabled: true, Stop: [] } }, null, 2) + '\n',
    'utf8'
  );

  const installRes = runCli(['install-global', '--home', homeDir, '--with-claude'], PACKAGE_ROOT);
  assert.equal(installRes.status, 0, installRes.stderr);

  // Dry-run removes nothing
  const dryRes = runCli(['uninstall-global', '--home', homeDir, '--dry-run', '--json'], PACKAGE_ROOT);
  assert.equal(dryRes.status, 0, dryRes.stderr);
  assert.equal(JSON.parse(dryRes.stdout).dryRun, true);
  assert.ok(fs.existsSync(path.join(homeDir, '.skill-workflow')));

  // Real uninstall removes only skill-workflow pieces
  const uninstallRes = runCli(['uninstall-global', '--home', homeDir, '--json'], PACKAGE_ROOT);
  assert.equal(uninstallRes.status, 0, uninstallRes.stderr);
  const data = JSON.parse(uninstallRes.stdout);
  assert.equal(data.ok, true);
  assert.ok(data.removed.length >= 4);

  // User rules & custom hook preserved
  const agentsAfter = fs.readFileSync(path.join(geminiDir, 'AGENTS.md'), 'utf8');
  assert.match(agentsAfter, /# Mis reglas personales/);
  assert.doesNotMatch(agentsAfter, /skill-workflow:start/);

  // CLAUDE.md had only the skill-workflow block, so it is removed cleanly
  assert.equal(fs.existsSync(path.join(homeDir, '.claude', 'CLAUDE.md')), false);

  const hooksAfter = JSON.parse(fs.readFileSync(path.join(geminiDir, 'hooks.json'), 'utf8'));
  assert.ok(hooksAfter['user-custom-hook'], 'custom hook must be preserved');
  assert.equal(hooksAfter['skill-workflow-update-check'], undefined);

  assert.equal(fs.existsSync(path.join(homeDir, '.gemini', 'config', 'skills', 'skill-workflow')), false);
  assert.equal(fs.existsSync(path.join(homeDir, '.agents', 'skills', 'skill-workflow')), false);
  assert.equal(fs.existsSync(path.join(homeDir, '.skill-workflow')), false);

  // Second run is idempotent
  const secondRun = runCli(['uninstall-global', '--home', homeDir, '--json'], PACKAGE_ROOT);
  assert.equal(secondRun.status, 0);
  assert.equal(JSON.parse(secondRun.stdout).removed.length, 0);
});

test('swf doctor prints actionable recommendations block and populates JSON recommendations', (t) => {
  const emptyDir = makeTempDir('sw-doc-rec-');
  const homeDir = makeTempDir('sw-doc-rec-home-');
  t.after(() => {
    fs.rmSync(emptyDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  const textRes = runCli(['doctor', '--home', homeDir, '--no-color'], emptyDir);
  assert.equal(textRes.status, 1); // non-git folder is FAIL
  assert.match(textRes.stdout, /Comandos recomendados para corregir avisos:/);
  assert.match(textRes.stdout, /swf init --init-git/);
  assert.match(textRes.stdout, /swf install-global/);

  const jsonRes = runCli(['doctor', '--home', homeDir, '--json'], emptyDir);
  assert.equal(jsonRes.status, 1);
  const data = JSON.parse(jsonRes.stdout);
  assert.equal(data.ok, false);
  assert.ok(Array.isArray(data.recommendations));
  assert.ok(data.recommendations.includes('swf init --init-git'));
  assert.ok(data.recommendations.includes('swf install-global'));
});

test('scripts/check.mjs (npm run check) passes with exit code 0', () => {
  const res = spawnSync(process.execPath, [path.join(PACKAGE_ROOT, 'scripts', 'check.mjs')], {
    cwd: PACKAGE_ROOT,
    encoding: 'utf8'
  });
  assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
  assert.match(res.stdout, /\[OK\] Sintaxis verificada/);
});
