import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { renderCiWorkflow } from '../src/ci-template.mjs';
import { ALL_SKILLS, CORE_SKILLS, OPTIONAL_SKILLS, SPECS_REPO_DIR, getGlobalPaths } from '../src/constants.mjs';
import { detectProjectProfile } from '../src/detect.mjs';
import { isSensitiveFile } from '../src/security-rules.mjs';
import { SECRETS_GITIGNORE_BLOCK } from '../src/templates.mjs';
import { PACKAGE_ROOT, createTempDir, runCli } from './helpers/env.mjs';
import { initTempRepo, requireLiveHooksOrSkip } from './helpers/git-fixtures.mjs';

test('v1.8.0 P1: install-global y uninstall-global gestionan SSOT de CORE_SKILLS y OPTIONAL_SKILLS', (t) => {
  const home = createTempDir(t, 'swf-v180-p1-home-');
  const paths = getGlobalPaths(home);

  const installRes = runCli(['install-global', '--home', home, '--with-claude', '--with-wiki', '--no-hook', '--json']);
  assert.equal(installRes.status, 0, installRes.stderr || installRes.stdout);

  for (const skillName of ALL_SKILLS) {
    assert.equal(fs.existsSync(path.join(paths.geminiSkillsDir, skillName, 'SKILL.md')), true, `gemini falta ${skillName}`);
    assert.equal(fs.existsSync(path.join(paths.globalSkillsDir, skillName, 'SKILL.md')), true, `agents falta ${skillName}`);
    assert.equal(fs.existsSync(path.join(paths.claudeSkillsDir, skillName, 'SKILL.md')), true, `claude falta ${skillName}`);
  }

  // Preservar ~/.skill-workflow/wikis/ al desinstalar
  const wikiSentinel = path.join(paths.wikisDir, 'sentinel.txt');
  fs.mkdirSync(paths.wikisDir, { recursive: true });
  fs.writeFileSync(wikiSentinel, 'keep', 'utf8');

  const uninstallRes = runCli(['uninstall-global', '--home', home, '--json']);
  assert.equal(uninstallRes.status, 0, uninstallRes.stderr || uninstallRes.stdout);

  for (const skillName of ALL_SKILLS) {
    assert.equal(fs.existsSync(path.join(paths.geminiSkillsDir, skillName)), false, `gemini no limpio ${skillName}`);
    assert.equal(fs.existsSync(path.join(paths.globalSkillsDir, skillName)), false, `agents no limpio ${skillName}`);
    assert.equal(fs.existsSync(path.join(paths.claudeSkillsDir, skillName)), false, `claude no limpio ${skillName}`);
  }
  assert.equal(fs.existsSync(wikiSentinel), true, 'uninstall-global debe preservar wikis/');
});

test('v1.8.0 P1: swf doctor valida cobertura completa de CORE_SKILLS', (t) => {
  const home = createTempDir(t, 'swf-v180-p1-doc-home-');
  const repo = initTempRepo(t, { prefix: 'swf-v180-p1-doc-repo-' });
  const paths = getGlobalPaths(home);

  const installRes = runCli(['install-global', '--home', home, '--no-wiki', '--no-hook', '--json'], { cwd: repo });
  assert.equal(installRes.status, 0, installRes.stderr);

  const okData = JSON.parse(runCli(['doctor', '--home', home, '--json'], { cwd: repo }).stdout);
  const okCheck = okData.checks.find((c) => c.name === 'global-skill');
  assert.equal(okCheck.status, 'OK');
  for (const skillName of CORE_SKILLS) {
    assert.equal(okCheck.detail.includes(skillName), true);
  }

  // Eliminar una skill core debe disparar WARN indicando la faltante
  fs.rmSync(path.join(paths.geminiSkillsDir, 'debug'), { recursive: true, force: true });
  const warnData = JSON.parse(runCli(['doctor', '--home', home, '--json'], { cwd: repo }).stdout);
  const warnCheck = warnData.checks.find((c) => c.name === 'global-skill');
  assert.equal(warnCheck.status, 'WARN');
  assert.match(warnCheck.detail, /debug/);
});

test('v1.8.0 P1: security-rules, .gitignore, CI y pre-commit bloquean firmas móviles', (t) => {
  const mobileSecrets = [
    'android/release.keystore',
    'android/app.jks',
    'ios/cert.p12',
    'ios/AppStore.mobileprovision',
    'ios/AuthKey_1234ABCD.p8'
  ];

  for (const filePath of mobileSecrets) {
    assert.equal(isSensitiveFile(filePath), true, `${filePath} debe ser sensible`);
  }
  assert.equal(isSensitiveFile('android/build.gradle.kts'), false);

  for (const entry of ['*.keystore', '*.jks', '*.p12', '*.mobileprovision', 'AuthKey_*.p8']) {
    assert.equal(SECRETS_GITIGNORE_BLOCK.includes(entry), true, `falta ${entry} en SECRETS_GITIGNORE_BLOCK`);
  }

  const ci = renderCiWorkflow({ stack: 'flutter', ciCommands: [] });
  assert.match(ci, /keystore/);
  assert.match(ci, /mobileprovision/);
  assert.match(ci, /authkey_/i);

  if (!requireLiveHooksOrSkip(t)) return;
  const repo = initTempRepo(t, { prefix: 'swf-v180-p1-mobhook-' });
  const initRes = runCli(['init', '--yes', '--no-wiki', '--home', createTempDir(t, 'swf-v180-p1-mh-')], { cwd: repo });
  assert.equal(initRes.status, 0, initRes.stderr);

  for (const filePath of ['release.keystore', 'app.jks', 'cert.p12', 'AppStore.mobileprovision', 'AuthKey_1234ABCD.p8']) {
    fs.writeFileSync(path.join(repo, filePath), 'dummy-binary\n', 'utf8');
    execFileSync('git', ['add', '-f', '--', filePath], { cwd: repo });
    const commitRes = spawnSync('git', ['commit', '-m', `chore: add ${filePath}`], {
      cwd: repo,
      encoding: 'utf8'
    });
    assert.notEqual(commitRes.status, 0, `pre-commit debe bloquear ${filePath}`);
    assert.match(commitRes.stderr, /Archivo sensible detectado/i);
    execFileSync('git', ['reset', 'HEAD', '--', filePath], { cwd: repo });
    fs.unlinkSync(path.join(repo, filePath));
  }
});

test('v1.8.0 P1: detectProjectProfile y renderCiWorkflow soportan Flutter y Android/Gradle', (t) => {
  const flutterDir = createTempDir(t, 'swf-v180-p1-flutter-');
  fs.writeFileSync(path.join(flutterDir, 'pubspec.yaml'), 'name: demo_app\n', 'utf8');
  const flutterProfile = detectProjectProfile(flutterDir);
  assert.equal(flutterProfile.stack, 'flutter');
  assert.equal(flutterProfile.lintCmd, 'flutter analyze');
  assert.equal(flutterProfile.testCmd, 'flutter test');
  const flutterCi = renderCiWorkflow(flutterProfile);
  assert.match(flutterCi, /subosito\/flutter-action@v2/);
  assert.match(flutterCi, /flutter test/);

  const androidDir = createTempDir(t, 'swf-v180-p1-android-');
  fs.writeFileSync(path.join(androidDir, 'build.gradle.kts'), 'plugins {}\n', 'utf8');
  fs.writeFileSync(path.join(androidDir, 'gradlew'), '#!/bin/sh\n', 'utf8');
  const androidProfile = detectProjectProfile(androidDir);
  assert.equal(androidProfile.stack, 'android');
  assert.equal(androidProfile.lintCmd, './gradlew lint');
  assert.equal(androidProfile.testCmd, './gradlew test');
  const androidCi = renderCiWorkflow(androidProfile);
  assert.match(androidCi, /actions\/setup-java@v4/);
  assert.match(androidCi, /gradle\/actions\/setup-gradle@v4/);
});

test('v1.8.0 P1: catálogo de 5 skills y CONTRACT.md reflejan triage 1P/2P, docs/specs/ y autoría humana', () => {
  assert.deepEqual(CORE_SKILLS, ['skill-workflow', 'spec-and-slice', 'debug', 'security-audit']);
  assert.deepEqual(OPTIONAL_SKILLS, ['llm-wiki']);
  assert.equal(SPECS_REPO_DIR, 'docs/specs');

  for (const skillName of ALL_SKILLS) {
    const skillPath = path.join(PACKAGE_ROOT, 'skills', skillName, 'SKILL.md');
    assert.equal(fs.existsSync(skillPath), true, `falta ${skillPath}`);
    const content = fs.readFileSync(skillPath, 'utf8');
    const descMatch = content.match(/^description:\s*"(.+)"$/m);
    assert.ok(descMatch, `${skillName} description debe ser una línea entre comillas`);
    assert.ok(descMatch[1].startsWith('Trigger:'), `${skillName} debe iniciar con Trigger:`);
    assert.ok(descMatch[1].length <= 250, `${skillName} excede 250 chars`);
  }

  const contract = fs.readFileSync(path.join(PACKAGE_ROOT, 'CONTRACT.md'), 'utf8');
  assert.match(contract, /Autoría Git siempre humana/);
  assert.match(contract, /docs\/specs\//);
  assert.match(contract, /1 puerta/);
  assert.match(contract, /2 puertas/);
  assert.equal(/Co-Authored-By.*IA/i.test(contract), true);
});
