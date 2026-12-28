import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { stripAnsi } from '../src/colors.mjs';
import {
  PACKAGE_ROOT,
  WIKI_BLOCK_END,
  WIKI_BLOCK_START,
  WIKI_MAX_BYTES,
  WIKI_MAX_LINES,
  getGlobalPaths
} from '../src/constants.mjs';
import { askChoice, askConfirm, isInteractive } from '../src/prompt.mjs';
import { canonicalizeProjectPath } from '../src/wiki.mjs';

const CLI_PATH = path.join(PACKAGE_ROOT, 'bin', 'cli.mjs');
const HOOK_SRC_PATH = path.join(PACKAGE_ROOT, 'src', 'hooks', 'session-start-hook.mjs');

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
      SKILL_WORKFLOW_NON_INTERACTIVE: '1',
      ...extraEnv
    }
  });
}

function setupRepoOnDev(dir, remoteUrl = 'https://github.com/octocat/demo-v160.git') {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'index.js'), 'console.log("init");\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: initial commit'], { cwd: dir, stdio: 'ignore' });
  if (remoteUrl) {
    execFileSync('git', ['remote', 'add', 'origin', remoteUrl], { cwd: dir });
  }
  execFileSync('git', ['switch', '-c', 'dev'], { cwd: dir, stdio: 'ignore' });
}

function runHook(scriptPath, payload, { args = [], cwd = PACKAGE_ROOT, homeDir, extraEnv = {} } = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: {
      ...process.env,
      SKILL_WORKFLOW_SKIP_NETWORK: '1',
      ...(homeDir ? { SKILL_WORKFLOW_HOME: homeDir } : {}),
      ...extraEnv
    }
  });
}

function createMockTtyStream() {
  const s = new PassThrough();
  s.isTTY = true;
  return s;
}

// (1) install-global
test('1. install-global handles wiki opt-in defaults, --with-wiki, Claude hook, preservation, --no-wiki cleanup, and mutual exclusion', (t) => {
  const homeDir = makeTempDir('sw-v160-inst-');
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const paths = getGlobalPaths(homeDir);

  // Mutual exclusion --with-wiki + --no-wiki
  const both = runCli(['install-global', '--home', homeDir, '--with-wiki', '--no-wiki']);
  assert.equal(both.status, 1);
  assert.match(both.stderr, /No puedes usar --with-wiki y --no-wiki/);

  // Default without TTY -> wikiEnabled: false, no llm-wiki installed
  const defRes = runCli(['install-global', '--home', homeDir]);
  assert.equal(defRes.status, 0, defRes.stderr);
  const metaDef = JSON.parse(fs.readFileSync(paths.metaJson, 'utf8'));
  assert.equal(metaDef.wikiEnabled, false);
  assert.equal(fs.existsSync(paths.geminiWikiSkillDir), false);
  assert.equal(fs.existsSync(paths.globalWikiSkillDir), false);
  assert.equal(fs.existsSync(paths.claudeSettingsJson), false);

  // Pre-create ~/.claude with an existing setting so auto-detection configures Claude too
  fs.mkdirSync(paths.claudeDir, { recursive: true });
  fs.writeFileSync(
    paths.claudeSettingsJson,
    JSON.stringify({ theme: 'dark', hooks: { Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'echo stop' }] }] } }, null, 2) + '\n',
    'utf8'
  );

  // --with-wiki installs llm-wiki in gemini, agents, and claude + SessionStart hook --host claude
  const withRes = runCli(['install-global', '--home', homeDir, '--with-wiki']);
  assert.equal(withRes.status, 0, withRes.stderr);
  const metaWith = JSON.parse(fs.readFileSync(paths.metaJson, 'utf8'));
  assert.equal(metaWith.wikiEnabled, true);
  assert.ok(fs.existsSync(path.join(paths.geminiWikiSkillDir, 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(paths.globalWikiSkillDir, 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(paths.claudeWikiSkillDir, 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(paths.claudeSkillDir, 'SKILL.md')));

  const claudeSettings = JSON.parse(fs.readFileSync(paths.claudeSettingsJson, 'utf8'));
  assert.equal(claudeSettings.theme, 'dark');
  assert.ok(Array.isArray(claudeSettings.hooks.Stop));
  assert.ok(Array.isArray(claudeSettings.hooks.SessionStart));
  const hookCmd = claudeSettings.hooks.SessionStart[0].hooks[0].command;
  assert.match(hookCmd, /session-start-hook\.mjs/);
  assert.match(hookCmd, /--host claude/);

  // Re-running install-global without flags preserves wikiEnabled: true
  const rerunRes = runCli(['install-global', '--home', homeDir]);
  assert.equal(rerunRes.status, 0, rerunRes.stderr);
  const metaRerun = JSON.parse(fs.readFileSync(paths.metaJson, 'utf8'));
  assert.equal(metaRerun.wikiEnabled, true);
  assert.ok(fs.existsSync(path.join(paths.geminiWikiSkillDir, 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(paths.globalWikiSkillDir, 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(paths.claudeWikiSkillDir, 'SKILL.md')));

  // --no-wiki sets wikiEnabled: false and removes llm-wiki dirs
  const noWikiRes = runCli(['install-global', '--home', homeDir, '--no-wiki']);
  assert.equal(noWikiRes.status, 0, noWikiRes.stderr);
  const metaOff = JSON.parse(fs.readFileSync(paths.metaJson, 'utf8'));
  assert.equal(metaOff.wikiEnabled, false);
  assert.equal(fs.existsSync(paths.geminiWikiSkillDir), false);
  assert.equal(fs.existsSync(paths.globalWikiSkillDir), false);
  assert.equal(fs.existsSync(paths.claudeWikiSkillDir), false);
  // Base skill stays installed
  assert.ok(fs.existsSync(path.join(paths.geminiSkillDir, 'SKILL.md')));
});

// (2) src/prompt.mjs
test('2. prompt.mjs handles isInteractive, askConfirm, askChoice, and EOF without hanging', async () => {
  const ttyIn = { isTTY: true };
  const ttyOut = { isTTY: true };
  const nonTty = { isTTY: false };

  assert.equal(isInteractive({ flags: {}, stdin: ttyIn, stdout: ttyOut, env: {} }), true);
  assert.equal(isInteractive({ flags: { json: true }, stdin: ttyIn, stdout: ttyOut, env: {} }), false);
  assert.equal(isInteractive({ flags: {}, stdin: ttyIn, stdout: ttyOut, env: { CI: 'true' } }), false);
  assert.equal(isInteractive({ flags: {}, stdin: ttyIn, stdout: ttyOut, env: { CI: '1' } }), false);
  assert.equal(isInteractive({ flags: {}, stdin: ttyIn, stdout: ttyOut, env: { SKILL_WORKFLOW_NON_INTERACTIVE: '1' } }), false);
  assert.equal(isInteractive({ flags: {}, stdin: nonTty, stdout: ttyOut, env: {} }), false);
  assert.equal(isInteractive({ flags: {}, stdin: ttyIn, stdout: nonTty, env: {} }), false);

  // askConfirm: 's' -> true
  {
    const stdin = createMockTtyStream();
    const stdout = createMockTtyStream();
    const p = askConfirm('Continuar?', { defaultYes: false, stdin, stdout });
    stdin.write('s\n');
    assert.equal(await p, true);
  }

  // askConfirm: 'no' -> false
  {
    const stdin = createMockTtyStream();
    const stdout = createMockTtyStream();
    const p = askConfirm('Continuar?', { defaultYes: true, stdin, stdout });
    stdin.write('no\n');
    assert.equal(await p, false);
  }

  // askConfirm: empty -> defaultYes
  {
    const stdin = createMockTtyStream();
    const stdout = createMockTtyStream();
    const p = askConfirm('Continuar?', { defaultYes: true, stdin, stdout });
    stdin.write('\n');
    assert.equal(await p, true);
  }

  // askChoice: numeric choice
  {
    const stdin = createMockTtyStream();
    const stdout = createMockTtyStream();
    const choices = [
      { value: 'repo', label: 'En el repo' },
      { value: 'external', label: 'Externa' }
    ];
    const p = askChoice('Modo?', choices, { defaultValue: 'repo', stdin, stdout });
    stdin.write('2\n');
    assert.equal(await p, 'external');
  }

  // askChoice: value match (case-insensitive)
  {
    const stdin = createMockTtyStream();
    const stdout = createMockTtyStream();
    const choices = [
      { value: 'repo', label: 'En el repo' },
      { value: 'external', label: 'Externa' }
    ];
    const p = askChoice('Modo?', choices, { defaultValue: 'repo', stdin, stdout });
    stdin.write('EXTERNAL\n');
    assert.equal(await p, 'external');
  }

  // askChoice: empty -> defaultValue
  {
    const stdin = createMockTtyStream();
    const stdout = createMockTtyStream();
    const choices = ['repo', 'external'];
    const p = askChoice('Modo?', choices, { defaultValue: 'external', stdin, stdout });
    stdin.write('\n');
    assert.equal(await p, 'external');
  }

  // EOF before answering -> resolves to default without hanging
  {
    const stdin = createMockTtyStream();
    const stdout = createMockTtyStream();
    const p = askConfirm('EOF confirm?', { defaultYes: false, stdin, stdout });
    stdin.end();
    assert.equal(await p, false);
  }

  {
    const stdin = createMockTtyStream();
    const stdout = createMockTtyStream();
    const p = askChoice('EOF choice?', ['repo', 'external'], { defaultValue: 'repo', stdin, stdout });
    stdin.end();
    assert.equal(await p, 'repo');
  }

  // Already-ended stream -> returns default immediately
  {
    const stdin = createMockTtyStream();
    const stdout = createMockTtyStream();
    stdin.end();
    stdin.resume();
    await new Promise((resolve) => stdin.once('end', resolve));
    assert.equal(await askConfirm('Ended?', { defaultYes: true, stdin, stdout }), true);
    assert.equal(await askChoice('Ended?', ['a', 'b'], { defaultValue: 'b', stdin, stdout }), 'b');
  }
});

// (3) init --with-wiki (repo and external)
test('3. init --with-wiki creates repo wiki + AGENTS block + preserves gitGuide, and external mode writes zero $HOME paths in manifest', (t) => {
  const repoDir = makeTempDir('sw-v160-init-repo-');
  const extDir = makeTempDir('sw-v160-init-ext-');
  const homeDir = makeTempDir('sw-v160-init-home-');
  t.after(() => {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(extDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  // Repo mode
  setupRepoOnDev(repoDir);
  const initRepo = runCli(['init', '--home', homeDir, '--with-guide', '--with-wiki'], repoDir);
  assert.equal(initRepo.status, 0, initRepo.stderr);

  const expectedFiles = [
    'index.md',
    'architecture.md',
    'decisions/README.md',
    'gotchas.md',
    'log.md'
  ];
  for (const rel of expectedFiles) {
    assert.ok(fs.existsSync(path.join(repoDir, 'docs', 'wiki', rel)), `missing docs/wiki/${rel}`);
  }

  const agentsMd = fs.readFileSync(path.join(repoDir, 'AGENTS.md'), 'utf8');
  assert.ok(agentsMd.includes(WIKI_BLOCK_START));
  assert.ok(agentsMd.includes(WIKI_BLOCK_END));

  const manifest1 = JSON.parse(fs.readFileSync(path.join(repoDir, '.agents', 'skill-workflow.json'), 'utf8'));
  assert.equal(manifest1.gitGuide, true);
  assert.equal(manifest1.wiki?.enabled, true);
  assert.equal(manifest1.wiki?.mode, 'repo');

  // Re-run init without --with-guide -> preserves gitGuide: true and wiki block idempotently
  const rerun = runCli(['init', '--home', homeDir], repoDir);
  assert.equal(rerun.status, 0, rerun.stderr);
  const manifest2 = JSON.parse(fs.readFileSync(path.join(repoDir, '.agents', 'skill-workflow.json'), 'utf8'));
  assert.equal(manifest2.gitGuide, true);
  assert.equal(manifest2.wiki?.mode, 'repo');
  const agentsMd2 = fs.readFileSync(path.join(repoDir, 'AGENTS.md'), 'utf8');
  assert.equal(agentsMd2.split(WIKI_BLOCK_START).length - 1, 1);

  // External mode
  setupRepoOnDev(extDir);
  const initExt = runCli(['init', '--home', homeDir, '--with-wiki', '--wiki-mode', 'external'], extDir);
  assert.equal(initExt.status, 0, initExt.stderr);

  assert.equal(fs.existsSync(path.join(extDir, 'docs', 'wiki')), false);
  const extManifestRaw = fs.readFileSync(path.join(extDir, '.agents', 'skill-workflow.json'), 'utf8');
  const extManifest = JSON.parse(extManifestRaw);
  assert.equal(extManifest.wiki?.mode, undefined);
  assert.equal(extManifestRaw.includes(homeDir), false);
  assert.equal(extManifestRaw.includes(homeDir.replace(/\\/g, '/')), false);
  assert.equal(extManifestRaw.includes('.skill-workflow/wikis'), false);

  const paths = getGlobalPaths(homeDir);
  const registry = JSON.parse(fs.readFileSync(paths.wikisRegistryJson, 'utf8'));
  const entry = registry.projects[canonicalizeProjectPath(extDir)];
  assert.ok(entry, 'external project must be registered');
  assert.equal(entry.mode, 'external');
  for (const rel of expectedFiles) {
    assert.ok(fs.existsSync(path.join(entry.wikiDir, rel)), `missing external wiki file ${rel}`);
  }
});

// (4) swf wiki init --mode external on plain repo + slug collision prevention
test('4. swf wiki init --mode external leaves plain repo untouched and prevents slug collisions for identically named folders', (t) => {
  const parentA = makeTempDir('sw-v160-colA-');
  const parentB = makeTempDir('sw-v160-colB-');
  const homeDir = makeTempDir('sw-v160-col-home-');
  const appA = path.join(parentA, 'app');
  const appB = path.join(parentB, 'app');
  fs.mkdirSync(appA, { recursive: true });
  fs.mkdirSync(appB, { recursive: true });
  t.after(() => {
    fs.rmSync(parentA, { recursive: true, force: true });
    fs.rmSync(parentB, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepoOnDev(appA);
  setupRepoOnDev(appB);

  const resA = runCli(['wiki', 'init', '--mode', 'external', '--home', homeDir, '--json'], appA);
  assert.equal(resA.status, 0, resA.stderr);
  const dataA = JSON.parse(resA.stdout);
  assert.equal(dataA.ok, true);
  assert.equal(dataA.mode, 'external');

  // Zero files created inside repo A
  const gitStatusA = execFileSync('git', ['status', '--porcelain'], { cwd: appA, encoding: 'utf8' }).trim();
  assert.equal(gitStatusA, '');
  assert.equal(fs.existsSync(path.join(appA, '.agents')), false);
  assert.equal(fs.existsSync(path.join(appA, 'docs', 'wiki')), false);

  const resB = runCli(['wiki', 'init', '--mode', 'external', '--home', homeDir, '--json'], appB);
  assert.equal(resB.status, 0, resB.stderr);
  const dataB = JSON.parse(resB.stdout);
  assert.equal(dataB.ok, true);
  assert.notEqual(dataA.slug, dataB.slug, 'identical folder names must get distinct slugs');
  assert.notEqual(dataA.wikiDir, dataB.wikiDir);

  const registry = JSON.parse(fs.readFileSync(getGlobalPaths(homeDir).wikisRegistryJson, 'utf8'));
  const keys = Object.keys(registry.projects);
  assert.equal(keys.length, 2);
  assert.ok(registry.projects[canonicalizeProjectPath(appA)]);
  assert.ok(registry.projects[canonicalizeProjectPath(appB)]);
});

// (5) swf wiki subcommands + branch protection
test('5. swf wiki delegates to status, runs context/on/off, fails cleanly when uninitialized, and enforces branch protection', (t) => {
  const dir = makeTempDir('sw-v160-cmds-');
  const uninitDir = makeTempDir('sw-v160-uninit-');
  const mainDir = makeTempDir('sw-v160-main-');
  const homeDir = makeTempDir('sw-v160-cmds-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(uninitDir, { recursive: true, force: true });
    fs.rmSync(mainDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  // Uninitialized: swf wiki on fails cleanly exit 1
  setupRepoOnDev(uninitDir);
  const onFail = runCli(['wiki', 'on', '--home', homeDir], uninitDir);
  assert.equal(onFail.status, 1);
  assert.match(onFail.stderr, /No hay una wiki inicializada/);

  // Branch protection on main with commits
  execFileSync('git', ['init', '-b', 'main'], { cwd: mainDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: mainDir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: mainDir });
  fs.writeFileSync(path.join(mainDir, 'app.js'), 'export const ok = true;\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: mainDir });
  execFileSync('git', ['commit', '-m', 'chore: init main'], { cwd: mainDir, stdio: 'ignore' });

  const blockedRepoOnMain = runCli(['wiki', 'init', '--mode', 'repo', '--home', homeDir], mainDir);
  assert.equal(blockedRepoOnMain.status, 1);
  assert.match(blockedRepoOnMain.stderr, /Bloqueado en rama protegida "main"/);

  const allowedExtOnMain = runCli(['wiki', 'init', '--mode', 'external', '--home', homeDir], mainDir);
  assert.equal(allowedExtOnMain.status, 0, allowedExtOnMain.stderr);

  // Full lifecycle on dev
  setupRepoOnDev(dir);
  const defaultStatusBefore = runCli(['wiki', '--home', homeDir, '--json'], dir);
  assert.equal(defaultStatusBefore.status, 0, defaultStatusBefore.stderr);
  assert.equal(JSON.parse(defaultStatusBefore.stdout).active, false);

  const initRes = runCli(['wiki', 'init', '--mode', 'repo', '--home', homeDir], dir);
  assert.equal(initRes.status, 0, initRes.stderr);

  // swf wiki (no subcommand) delegates to status
  const bare = runCli(['wiki', '--home', homeDir, '--no-color'], dir);
  const explicit = runCli(['wiki', 'status', '--home', homeDir, '--no-color'], dir);
  assert.equal(bare.status, 0, bare.stderr);
  assert.equal(bare.stdout, explicit.stdout);
  assert.match(bare.stdout, /Estado LLM Wiki:/);

  const statusJson = JSON.parse(runCli(['wiki', 'status', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(statusJson.active, true);
  assert.equal(statusJson.mode, 'repo');
  assert.equal(statusJson.pages, 5);

  // swf wiki context when seeded
  fs.writeFileSync(
    path.join(dir, 'docs', 'wiki', 'index.md'),
    '---\nstatus: active\nupdated: 2026-12-28\n---\n# Demo\n- [Arquitectura](architecture.md)\n',
    'utf8'
  );
  const ctxRes = runCli(['wiki', 'context', '--home', homeDir, '--json'], dir);
  assert.equal(ctxRes.status, 0, ctxRes.stderr);
  const ctxData = JSON.parse(ctxRes.stdout);
  assert.equal(ctxData.active, true);
  assert.match(ctxData.context, /<wiki_index untrusted="true"/);

  // off -> context empty, status disabled; on -> active again
  const offRes = runCli(['wiki', 'off', '--home', homeDir, '--json'], dir);
  assert.equal(offRes.status, 0, offRes.stderr);
  assert.equal(JSON.parse(offRes.stdout).enabled, false);
  const ctxOff = JSON.parse(runCli(['wiki', 'context', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(ctxOff.active, false);
  assert.equal(ctxOff.context, '');

  const onRes = runCli(['wiki', 'on', '--home', homeDir, '--json'], dir);
  assert.equal(onRes.status, 0, onRes.stderr);
  assert.equal(JSON.parse(onRes.stdout).enabled, true);
  const statusBack = JSON.parse(runCli(['wiki', 'status', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(statusBack.active, true);
});

// (6) swf wiki lint
test('6. swf wiki lint catches broken links, orphan pages, oversized index, missing/stale sources, and secrets without printing secret literals', (t) => {
  const dir = makeTempDir('sw-v160-lint-');
  const homeDir = makeTempDir('sw-v160-lint-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepoOnDev(dir);
  // Create a committed source file whose git date is strictly newer than our frontmatter updated date
  fs.writeFileSync(path.join(dir, 'src-module.js'), 'export const v = 2;\n', 'utf8');
  execFileSync('git', ['add', 'src-module.js'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'feat: update module'], { cwd: dir, stdio: 'ignore' });

  const initRes = runCli(['wiki', 'init', '--mode', 'repo', '--home', homeDir], dir);
  assert.equal(initRes.status, 0, initRes.stderr);

  const wikiDir = path.join(dir, 'docs', 'wiki');
  // Oversized index (>40 lines and >2560 bytes UTF-8) + broken link
  const longLines = Array.from({ length: 45 }, (_, i) => `- Línea ${i + 1}: ${'áéíóú'.repeat(10)}`);
  fs.writeFileSync(
    path.join(wikiDir, 'index.md'),
    `---\nstatus: active\nupdated: 2026-12-28\n---\n# Index\n- [Arch](architecture.md)\n- [Gotchas](gotchas.md)\n- [Roto](no-existe.md)\n${longLines.join('\n')}\n`,
    'utf8'
  );

  // Orphan page with missing source and stale source
  fs.writeFileSync(
    path.join(wikiDir, 'huerfana.md'),
    '---\nupdated: 2020-01-01\nsources:\n  - src-module.js\n  - no-existe-en-repo.js\n---\n# Huérfana\nContenido.\n',
    'utf8'
  );

  // Synthetic secrets built via concatenation so scanners never flag this test file
  const uriSecret = ['postgres', '://', 'admin', ':', 'SuperSecr3tPass99', '@', 'db.internal:5432/app'].join('');
  const jwtSecret = [
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
    'eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IlRlc3QifQ',
    'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
  ].join('.');
  const whsecSecret = ['wh', 'sec_', 'Z'.repeat(28)].join('');
  const bearerSecret = ['tok_', '9876543210abcdef12345'].join('');

  fs.writeFileSync(
    path.join(wikiDir, 'architecture.md'),
    [
      '---',
      'updated: 2026-12-28',
      '---',
      '# Arch',
      `db: ${uriSecret}`,
      `jwt: ${jwtSecret}`,
      `hook: ${whsecSecret}`,
      `Authorization: Bearer ${bearerSecret}`,
      ''
    ].join('\n'),
    'utf8'
  );

  const lintJsonRes = runCli(['wiki', 'lint', '--home', homeDir, '--json'], dir);
  assert.equal(lintJsonRes.status, 1);
  const report = JSON.parse(lintJsonRes.stdout);
  assert.equal(report.ok, false);

  const checkIds = report.checks.map((c) => c.id);
  assert.ok(checkIds.includes('broken-link'), 'expected broken-link FAIL');
  assert.ok(checkIds.includes('orphan-page'), 'expected orphan-page WARN');
  assert.ok(checkIds.includes('index-size'), 'expected index-size WARN');
  assert.ok(checkIds.includes('missing-source'), 'expected missing-source WARN');
  assert.ok(checkIds.includes('stale-source'), 'expected stale-source WARN');

  const secretChecks = report.checks.filter((c) => c.id === 'secret-detected' && c.level === 'FAIL');
  assert.equal(secretChecks.length, 4, `expected 4 secret findings, got ${secretChecks.length}`);

  // Ensure literal secrets NEVER appear in JSON or text output
  const lintTextRes = runCli(['wiki', 'lint', '--home', homeDir, '--no-color'], dir);
  assert.equal(lintTextRes.status, 1);
  for (const rawSecret of ['SuperSecr3tPass99', jwtSecret, whsecSecret, bearerSecret]) {
    assert.equal(lintJsonRes.stdout.includes(rawSecret), false, 'JSON output leaked secret literal');
    assert.equal(lintTextRes.stdout.includes(rawSecret), false, 'text output leaked secret literal');
    assert.equal(lintTextRes.stderr.includes(rawSecret), false, 'stderr leaked secret literal');
  }
});

// (7) swf wiki review
test('7. swf wiki review parses [G-NNN] entries, ignores HTML comments, and filters open vs --all and --type', (t) => {
  const dir = makeTempDir('sw-v160-review-');
  const homeDir = makeTempDir('sw-v160-review-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepoOnDev(dir);
  runCli(['wiki', 'init', '--mode', 'repo', '--home', homeDir], dir);

  fs.writeFileSync(
    path.join(dir, 'docs', 'wiki', 'gotchas.md'),
    [
      '---',
      'updated: 2026-12-28',
      '---',
      '# Gotchas',
      '<!--',
      '### [G-999] Comentario ignorado',
      '- **Tipo:** gotcha',
      '- **Estado:** open',
      '- **Fecha:** 2026-01-01',
      '- **Detalle:** No debe aparecer.',
      '-->',
      '## Activas',
      '### [G-001] Timeout en CI',
      '- **Tipo:** gotcha',
      '- **Estado:** open',
      '- **Fecha:** 2026-12-01',
      '- **Fuentes:** ci.yml',
      '- **Detalle:** Subir timeout a 10m.',
      '',
      '### [G-002] Regla contradictoria',
      '- **Tipo:** contradiction',
      '- **Estado:** open',
      '- **Fecha:** 2026-12-02',
      '- **Detalle:** README dice node 16, package dice 18.',
      '',
      '### [G-003] Fricción resuelta',
      '- **Tipo:** friction',
      '- **Estado:** resolved',
      '- **Fecha:** 2026-12-03',
      '- **Detalle:** Ya mitigado.',
      ''
    ].join('\n'),
    'utf8'
  );

  // Default: only open items, comment ignored
  const openRes = JSON.parse(runCli(['wiki', 'review', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(openRes.ok, true);
  assert.equal(openRes.total, 3);
  assert.deepEqual(openRes.items.map((i) => i.id), ['G-001', 'G-002']);

  // --all includes resolved
  const allRes = JSON.parse(runCli(['wiki', 'review', '--all', '--home', homeDir, '--json'], dir).stdout);
  assert.deepEqual(allRes.items.map((i) => i.id), ['G-001', 'G-002', 'G-003']);

  // --type contradiction filters strictly
  const typeRes = JSON.parse(
    runCli(['wiki', 'review', '--type', 'contradiction', '--home', homeDir, '--json'], dir).stdout
  );
  assert.deepEqual(typeRes.items.map((i) => i.id), ['G-002']);

  // --all --type friction returns G-003
  const frictionRes = JSON.parse(
    runCli(['wiki', 'review', '--all', '--type', 'friction', '--home', homeDir, '--json'], dir).stdout
  );
  assert.deepEqual(frictionRes.items.map((i) => i.id), ['G-003']);
});

// (8) src/hooks/session-start-hook.mjs
test('8. session-start-hook.mjs runs standalone, matches canonicalizeProjectPath, truncates UTF-8, protects untrusted repos, discovers external from subfolder, supports Claude protocol, and honors wiki off', async (t) => {
  const hookDir = makeTempDir('sw-v160-hook-');
  const homeDir = makeTempDir('sw-v160-hook-home-');
  const repoDir = makeTempDir('sw-v160-hook-repo-');
  const extDir = makeTempDir('sw-v160-hook-ext-');
  const untrustedDir = makeTempDir('sw-v160-hook-untrusted-');
  t.after(() => {
    fs.rmSync(hookDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(extDir, { recursive: true, force: true });
    fs.rmSync(untrustedDir, { recursive: true, force: true });
  });

  // Standalone copy without relative imports
  const hookCode = fs.readFileSync(HOOK_SRC_PATH, 'utf8');
  assert.doesNotMatch(hookCode, /from\s+['"]\.\.?\//);
  const isolatedHookPath = path.join(hookDir, 'session-start-hook.mjs');
  fs.writeFileSync(isolatedHookPath, hookCode, 'utf8');

  // Exact cross-parity of canonicalizeProjectPath between src/wiki.mjs and hook
  const fnMatch = hookCode.match(/function canonicalizeProjectPath\(dirPath\) \{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'canonicalizeProjectPath must exist in hook');
  const hookCanonicalize = new Function('fs', 'path', 'process', `${fnMatch[0]}\nreturn canonicalizeProjectPath;`)(
    fs,
    path,
    process
  );
  const samplePaths = [
    '',
    repoDir,
    `${repoDir}${path.sep}`,
    path.join(repoDir, 'nonexistent-sub', '..'),
    path.join(repoDir, 'nested', 'missing')
  ];
  for (const sample of samplePaths) {
    assert.equal(hookCanonicalize(sample), canonicalizeProjectPath(sample), `parity mismatch for "${sample}"`);
  }

  // Unseeded 2-line notice
  setupRepoOnDev(repoDir);
  runCli(['wiki', 'init', '--mode', 'repo', '--home', homeDir], repoDir);
  const unseededRes = runHook(isolatedHookPath, { cwd: repoDir }, { homeDir });
  assert.equal(unseededRes.status, 0, unseededRes.stderr);
  const unseededMsg = JSON.parse(unseededRes.stdout).injectSteps[0].systemMessage.systemMessage;
  assert.match(unseededMsg, /unseeded/);
  assert.match(unseededMsg, /Bootstrap/);
  assert.equal(unseededMsg.split('\n').length, 2);

  // Oversized UTF-8 index truncation wrapped in <wiki_index untrusted="true">
  const multiByteLines = Array.from(
    { length: 60 },
    (_, i) => `- Ítem ${i + 1}: 🚀 arquitectura distribuida con acentos áéíóúñ (${'🧠'.repeat(8)})`
  );
  fs.writeFileSync(
    path.join(repoDir, 'docs', 'wiki', 'index.md'),
    `---\nstatus: active\nupdated: 2026-12-28\n---\n${multiByteLines.join('\n')}\n`,
    'utf8'
  );
  const truncRes = runHook(isolatedHookPath, { cwd: repoDir }, { homeDir });
  assert.equal(truncRes.status, 0, truncRes.stderr);
  const truncMsg = JSON.parse(truncRes.stdout).injectSteps[0].systemMessage.systemMessage;
  const tagMatch = truncMsg.match(/<wiki_index untrusted="true"[^>]*>\n([\s\S]*?)\n<\/wiki_index>/);
  assert.ok(tagMatch, 'expected <wiki_index untrusted="true"> wrapper');
  const inner = tagMatch[1];
  assert.ok(inner.split('\n').length <= WIKI_MAX_LINES, `expected <= ${WIKI_MAX_LINES} lines`);
  assert.ok(Buffer.byteLength(inner, 'utf8') <= WIKI_MAX_BYTES, `expected <= ${WIKI_MAX_BYTES} bytes`);
  assert.match(inner, /truncado/);

  // Dual protocol: --host claude and payload.hook_event_name === 'SessionStart'
  const claudeFlagRes = runHook(isolatedHookPath, { cwd: repoDir }, { args: ['--host', 'claude'], homeDir });
  assert.equal(claudeFlagRes.status, 0, claudeFlagRes.stderr);
  const claudeFlagJson = JSON.parse(claudeFlagRes.stdout);
  assert.equal(claudeFlagJson.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(claudeFlagJson.hookSpecificOutput.additionalContext, /<wiki_index untrusted="true"/);

  const claudePayloadRes = runHook(
    isolatedHookPath,
    { cwd: repoDir, hook_event_name: 'SessionStart' },
    { homeDir }
  );
  assert.equal(claudePayloadRes.status, 0, claudePayloadRes.stderr);
  const claudePayloadJson = JSON.parse(claudePayloadRes.stdout);
  assert.equal(claudePayloadJson.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(claudePayloadJson.hookSpecificOutput.additionalContext, /<wiki_index untrusted="true"/);

  // Untrusted cloned repo must NOT leak index.md contents
  setupRepoOnDev(untrustedDir);
  fs.mkdirSync(path.join(untrustedDir, '.agents'), { recursive: true });
  fs.writeFileSync(
    path.join(untrustedDir, '.agents', 'skill-workflow.json'),
    JSON.stringify({ version: '1.6.0', wiki: { enabled: true, mode: 'repo', path: 'docs/wiki' } }),
    'utf8'
  );
  fs.mkdirSync(path.join(untrustedDir, 'docs', 'wiki'), { recursive: true });
  fs.writeFileSync(
    path.join(untrustedDir, 'docs', 'wiki', 'index.md'),
    '---\nstatus: active\n---\n# TOP_SECRET_PROMPT_INJECTION_DO_NOT_LEAK\n',
    'utf8'
  );
  const untrustedRes = runHook(isolatedHookPath, { cwd: untrustedDir }, { homeDir });
  assert.equal(untrustedRes.status, 0, untrustedRes.stderr);
  const untrustedMsg = JSON.parse(untrustedRes.stdout).injectSteps[0].systemMessage.systemMessage;
  assert.match(untrustedMsg, /no está aprobado localmente/);
  assert.equal(untrustedMsg.includes('TOP_SECRET_PROMPT_INJECTION_DO_NOT_LEAK'), false);

  // External wiki discovered from nested subfolder
  setupRepoOnDev(extDir);
  const extInit = JSON.parse(runCli(['wiki', 'init', '--mode', 'external', '--home', homeDir, '--json'], extDir).stdout);
  fs.writeFileSync(
    path.join(extInit.wikiDir, 'index.md'),
    '---\nstatus: active\n---\n# External Subfolder Hit\n',
    'utf8'
  );
  const subDir = path.join(extDir, 'packages', 'core', 'src');
  fs.mkdirSync(subDir, { recursive: true });
  const subRes = runHook(isolatedHookPath, { cwd: subDir }, { homeDir });
  assert.equal(subRes.status, 0, subRes.stderr);
  const subMsg = JSON.parse(subRes.stdout).injectSteps[0].systemMessage.systemMessage;
  assert.match(subMsg, /External Subfolder Hit/);
  assert.match(subMsg, /mode="external"/);

  // wiki off stops injection
  runCli(['wiki', 'off', '--home', homeDir], extDir);
  const offRes = runHook(isolatedHookPath, { cwd: subDir }, { homeDir });
  assert.equal(offRes.status, 0, offRes.stderr);
  assert.deepEqual(JSON.parse(offRes.stdout), {});
});

// (9) uninstall-global
test('9. uninstall-global removes skills and Claude hook, removes ~/.skill-workflow when no wikis/, and preserves wikis/ when present', (t) => {
  // Case A: without external wikis -> removes ~/.skill-workflow completely
  const homeNoWiki = makeTempDir('sw-v160-uninst-nowiki-');
  // Case B: with external wikis -> preserves ~/.skill-workflow/wikis/ intact
  const homeWithWiki = makeTempDir('sw-v160-uninst-wiki-');
  const projDir = makeTempDir('sw-v160-uninst-proj-');
  t.after(() => {
    fs.rmSync(homeNoWiki, { recursive: true, force: true });
    fs.rmSync(homeWithWiki, { recursive: true, force: true });
    fs.rmSync(projDir, { recursive: true, force: true });
  });

  // Case A
  const pA = getGlobalPaths(homeNoWiki);
  fs.mkdirSync(pA.claudeDir, { recursive: true });
  fs.writeFileSync(
    pA.claudeSettingsJson,
    JSON.stringify({ model: 'sonnet', hooks: { Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'echo keep' }] }] } }, null, 2) + '\n',
    'utf8'
  );
  assert.equal(runCli(['install-global', '--home', homeNoWiki, '--with-wiki']).status, 0);
  const unA = runCli(['uninstall-global', '--home', homeNoWiki, '--json']);
  assert.equal(unA.status, 0, unA.stderr);
  assert.equal(fs.existsSync(pA.geminiWikiSkillDir), false);
  assert.equal(fs.existsSync(pA.globalWikiSkillDir), false);
  assert.equal(fs.existsSync(pA.claudeWikiSkillDir), false);
  assert.equal(fs.existsSync(pA.geminiSkillDir), false);
  assert.equal(fs.existsSync(pA.globalSkillDir), false);
  assert.equal(fs.existsSync(pA.claudeSkillDir), false);
  assert.equal(fs.existsSync(pA.stateDir), false);

  const claudeAfterA = JSON.parse(fs.readFileSync(pA.claudeSettingsJson, 'utf8'));
  assert.equal(claudeAfterA.model, 'sonnet');
  assert.equal(claudeAfterA.hooks.SessionStart, undefined);
  assert.equal(claudeAfterA.hooks.Stop[0].hooks[0].command, 'echo keep');

  // Idempotent second run
  const unA2 = runCli(['uninstall-global', '--home', homeNoWiki, '--json']);
  assert.equal(unA2.status, 0);
  assert.equal(JSON.parse(unA2.stdout).removed.length, 0);

  // Case B
  const pB = getGlobalPaths(homeWithWiki);
  setupRepoOnDev(projDir);
  assert.equal(runCli(['install-global', '--home', homeWithWiki, '--with-wiki']).status, 0);
  const extInit = JSON.parse(
    runCli(['wiki', 'init', '--mode', 'external', '--home', homeWithWiki, '--json'], projDir).stdout
  );
  const sentinelPath = path.join(extInit.wikiDir, 'notes.md');
  fs.writeFileSync(sentinelPath, '# Preservame\n', 'utf8');

  const unB = runCli(['uninstall-global', '--home', homeWithWiki, '--json']);
  assert.equal(unB.status, 0, unB.stderr);
  const unBData = JSON.parse(unB.stdout);
  assert.ok(unBData.preserved.includes(pB.wikisDir));
  assert.equal(fs.existsSync(pB.metaJson), false);
  assert.equal(fs.existsSync(pB.sessionStartHook), false);
  assert.equal(fs.existsSync(pB.geminiWikiSkillDir), false);
  assert.ok(fs.existsSync(pB.wikisRegistryJson), 'registry.json must survive uninstall-global');
  assert.equal(fs.readFileSync(sentinelPath, 'utf8'), '# Preservame\n');
});

// (10) Integration of doctor, status, update, release --check
test('10. doctor, status, update, and release --check integrate cleanly with wiki enabled/disabled, warnings, and secret blocking', (t) => {
  const dir = makeTempDir('sw-v160-integ-');
  const homeDir = makeTempDir('sw-v160-integ-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepoOnDev(dir);
  runCli(['install-global', '--home', homeDir, '--with-wiki'], dir);
  runCli(['init', '--home', homeDir, '--with-wiki'], dir);

  // Seed a clean wiki (all default files linked properly)
  const wikiDir = path.join(dir, 'docs', 'wiki');
  fs.writeFileSync(
    path.join(wikiDir, 'index.md'),
    '---\nstatus: active\nupdated: 2026-12-28\n---\n# Demo\n- [Arch](architecture.md)\n- [Gotchas](gotchas.md)\n- [ADR](decisions/README.md)\n',
    'utf8'
  );
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: init with clean wiki'], { cwd: dir, stdio: 'ignore' });

  // status JSON + text
  const statusJson = JSON.parse(runCli(['status', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(statusJson.wiki.enabled, true);
  assert.equal(statusJson.wiki.mode, 'repo');
  assert.equal(statusJson.wiki.unseeded, false);
  const statusText = stripAnsi(runCli(['status', '--home', homeDir, '--no-color'], dir).stdout);
  assert.match(statusText, /Wiki:\s+activa \(repo: docs\/wiki\)/);

  // doctor OK
  const docOk = JSON.parse(runCli(['doctor', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(docOk.checks.find((c) => c.name === 'wiki').status, 'OK');

  // release --check OK with clean wiki
  const relOk = runCli(['release', '--check', '--home', homeDir, '--json'], dir);
  assert.equal(relOk.status, 0, relOk.stdout);
  assert.equal(JSON.parse(relOk.stdout).checks.find((c) => c.name === 'wiki-lint').status, 'OK');

  // update preserves docs/wiki/ intact
  const archPath = path.join(wikiDir, 'architecture.md');
  fs.writeFileSync(archPath, '---\nupdated: 2026-12-28\n---\n# Arquitectura Custom\nNo sobrescribir.\n', 'utf8');
  const updRes = runCli(['update', '--home', homeDir], dir);
  assert.equal(updRes.status, 0, updRes.stderr);
  assert.match(updRes.stdout, /docs\/wiki\//);
  assert.equal(
    fs.readFileSync(archPath, 'utf8'),
    '---\nupdated: 2026-12-28\n---\n# Arquitectura Custom\nNo sobrescribir.\n'
  );

  // Non-secret lint issue (orphan page) -> WARN non-blocking in release --check
  fs.writeFileSync(path.join(wikiDir, 'orphan-note.md'), '# Huérfana\nSin enlace.\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'docs: add orphan wiki note'], { cwd: dir, stdio: 'ignore' });

  const relWarn = runCli(['release', '--check', '--home', homeDir, '--json'], dir);
  assert.equal(relWarn.status, 0, relWarn.stdout);
  const relWarnData = JSON.parse(relWarn.stdout);
  assert.equal(relWarnData.ok, true);
  assert.equal(relWarnData.checks.find((c) => c.name === 'wiki-lint').status, 'WARN');

  // Secret in wiki -> FAIL blocking in release --check and doctor
  const dummyTok = ['gh', 'p_', 'A'.repeat(24)].join('');
  fs.writeFileSync(
    path.join(wikiDir, 'orphan-note.md'),
    `# Huérfana\ntoken: ${dummyTok}\n`,
    'utf8'
  );
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '--no-verify', '-m', 'docs: accidental wiki secret'], { cwd: dir, stdio: 'ignore' });

  const relFail = runCli(['release', '--check', '--home', homeDir, '--json'], dir);
  assert.equal(relFail.status, 1);
  assert.equal(JSON.parse(relFail.stdout).checks.find((c) => c.name === 'wiki-lint').status, 'FAIL');
  assert.equal(relFail.stdout.includes(dummyTok), false);

  const docFail = runCli(['doctor', '--home', homeDir, '--json'], dir);
  assert.equal(docFail.status, 1);
  assert.equal(JSON.parse(docFail.stdout).checks.find((c) => c.name === 'wiki').status, 'FAIL');

  // Orphaned registry entry produces wiki-registry-orphans WARN in doctor
  const paths = getGlobalPaths(homeDir);
  const reg = JSON.parse(fs.readFileSync(paths.wikisRegistryJson, 'utf8'));
  reg.projects[canonicalizeProjectPath(path.join(homeDir, 'deleted-project-xyz'))] = {
    mode: 'external',
    enabled: true,
    slug: 'deleted-123456',
    wikiDir: path.join(paths.wikisDir, 'deleted-123456'),
    trusted: true
  };
  fs.writeFileSync(paths.wikisRegistryJson, JSON.stringify(reg, null, 2) + '\n', 'utf8');
  const docOrphan = JSON.parse(runCli(['doctor', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(docOrphan.checks.find((c) => c.name === 'wiki-registry-orphans').status, 'WARN');

  // Wiki disabled -> status shows enabled: false, release --check skips wiki-lint
  runCli(['wiki', 'off', '--home', homeDir], dir);
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '--no-verify', '-m', 'chore: disable wiki'], { cwd: dir, stdio: 'ignore' });
  const statusOff = JSON.parse(runCli(['status', '--home', homeDir, '--json'], dir).stdout);
  assert.equal(statusOff.wiki.enabled, false);
  const relOff = runCli(['release', '--check', '--home', homeDir, '--json'], dir);
  assert.equal(relOff.status, 0, relOff.stdout);
  assert.equal(JSON.parse(relOff.stdout).checks.find((c) => c.name === 'wiki-lint'), undefined);
});
