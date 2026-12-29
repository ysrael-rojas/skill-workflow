import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { getGlobalPaths, WIKI_BLOCK_END, WIKI_BLOCK_START } from '../src/constants.mjs';
import { inspectWorkingTree, isSensitiveFile } from '../src/git.mjs';
import { compareSemver } from '../src/semver.mjs';
import { WIKI_AGENTS_BLOCK } from '../src/templates.mjs';
import {
  addWikiGotcha,
  canonicalizeProjectPath,
  extractCompactIndex,
  extractMarkdownLinks,
  formatWikiContextBlock,
  initProjectWiki,
  lintProjectWiki,
  parseGotchas,
  pruneWikiRegistry,
  readWikiRegistry,
  resolveProjectWiki,
  reviewProjectWiki,
  writeWikiRegistry
} from '../src/wiki.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(REPO_ROOT, 'bin', 'cli.mjs');
const HOOK_PATH = path.join(REPO_ROOT, 'src', 'hooks', 'session-start-hook.mjs');

function makeTmpDir(prefix = 'swf-v170-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function stripAnsi(text) {
  return String(text ?? '').replace(/\x1b\[[0-9;]*m/g, '');
}

function runCli(args, cwd, extraEnv = {}) {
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

function runHook(payload, { homeDir, cwd, args = [] } = {}) {
  const res = spawnSync(process.execPath, [HOOK_PATH, ...args], {
    cwd: cwd || payload?.cwd || REPO_ROOT,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: {
      ...process.env,
      SKILL_WORKFLOW_SKIP_NETWORK: '1',
      ...(homeDir ? { SKILL_WORKFLOW_HOME: homeDir } : {})
    }
  });
  return res;
}

function extractHookMessage(stdout) {
  const trimmed = String(stdout ?? '').trim();
  if (!trimmed || trimmed === '{}') return '';
  const parsed = JSON.parse(trimmed);
  if (parsed?.injectSteps?.[0]?.systemMessage?.systemMessage) {
    return parsed.injectSteps[0].systemMessage.systemMessage;
  }
  if (parsed?.hookSpecificOutput?.additionalContext) {
    return parsed.hookSpecificOutput.additionalContext;
  }
  return '';
}

function setupRepo(dir, { branch = 'dev', withOrigin = true, withCommit = true } = {}) {
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
  if (withOrigin) {
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/octocat/demo-repo.git'], {
      cwd: dir
    });
  }
  if (withCommit) {
    fs.writeFileSync(path.join(dir, 'README.md'), '# Demo\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: dir });
    execFileSync('git', ['commit', '-m', 'chore: initial commit'], { cwd: dir, stdio: 'ignore' });
    if (branch && branch !== 'main') {
      execFileSync('git', ['switch', '-c', branch], { cwd: dir, stdio: 'ignore' });
    }
  }
}

function seedCleanWiki(wikiDir, extraIndexLinks = '') {
  fs.writeFileSync(
    path.join(wikiDir, 'index.md'),
    [
      '---',
      'status: active',
      'updated: 2026-12-28',
      '---',
      '# Demo Wiki',
      '- [Arquitectura](architecture.md)',
      '- [Gotchas](gotchas.md)',
      '- [ADRs](decisions/README.md)',
      ...(extraIndexLinks ? [extraIndexLinks] : [])
    ].join('\n') + '\n',
    'utf8'
  );
}

// ---------------------------------------------------------------------------
// (A) Sin Engram en archivos activos, preservando registro histórico
// ---------------------------------------------------------------------------
test('(A) sin menciones activas a Engram y registro histórico intacto', () => {
  const activeFiles = [
    'CONTRACT.md',
    path.join('.agents', 'rules', 'contract.md'),
    path.join('skills', 'skill-workflow', 'references', 'contract.md'),
    path.join('templates', 'AGENTS.md.tmpl'),
    path.join('skills', 'llm-wiki', 'SKILL.md'),
    path.join('skills', 'llm-wiki', 'references', 'schema.md')
  ];

  for (const rel of activeFiles) {
    const abs = path.join(REPO_ROOT, rel);
    const content = fs.readFileSync(abs, 'utf8');
    assert.equal(
      /engram/i.test(content),
      false,
      `No debe haber menciones activas a Engram en ${rel}`
    );
  }

  assert.equal(/engram/i.test(WIKI_AGENTS_BLOCK), false, 'WIKI_AGENTS_BLOCK no debe mencionar Engram');

  const changelog = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'registro-cambios.md'), 'utf8');
  assert.match(changelog, /engram/i, 'El registro histórico en docs/registro-cambios.md debe conservarse intacto');
});

// ---------------------------------------------------------------------------
// (B1) session-start-hook.mjs y src/wiki/ paridad y seguridad
// ---------------------------------------------------------------------------
test('(B1) trust padre→hijo cerrado en resolveProjectWiki y session-start-hook.mjs', (t) => {
  const parentDir = makeTmpDir('swf-v170-parent-');
  const childDir = path.join(parentDir, 'untrusted-child');
  const homeDir = makeTmpDir('swf-v170-home-');
  fs.mkdirSync(childDir, { recursive: true });
  t.after(() => {
    fs.rmSync(parentDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  // Padre confiable en registry.json
  writeWikiRegistry(homeDir, {
    version: 1,
    projects: {
      [canonicalizeProjectPath(parentDir)]: {
        mode: 'repo',
        enabled: true,
        slug: null,
        wikiDir: path.join(parentDir, 'docs', 'wiki'),
        trusted: true
      }
    }
  });

  // Hijo con wiki repo no aprobada localmente
  setupRepo(childDir, { branch: 'dev' });
  fs.mkdirSync(path.join(childDir, '.agents'), { recursive: true });
  fs.writeFileSync(
    path.join(childDir, '.agents', 'skill-workflow.json'),
    JSON.stringify({ version: '1.7.0', repo: 'ysrael-rojas/skill-workflow', wiki: { enabled: true, mode: 'repo' } }, null, 2),
    'utf8'
  );
  fs.mkdirSync(path.join(childDir, 'docs', 'wiki'), { recursive: true });
  seedCleanWiki(path.join(childDir, 'docs', 'wiki'));
  fs.writeFileSync(path.join(childDir, 'docs', 'wiki', 'architecture.md'), '# Secreto padre\n', 'utf8');
  fs.writeFileSync(path.join(childDir, 'docs', 'wiki', 'gotchas.md'), '# Gotchas\n', 'utf8');
  fs.mkdirSync(path.join(childDir, 'docs', 'wiki', 'decisions'), { recursive: true });
  fs.writeFileSync(path.join(childDir, 'docs', 'wiki', 'decisions', 'README.md'), '# ADR\n', 'utf8');

  const resolved = resolveProjectWiki(childDir, homeDir);
  assert.equal(resolved.mode, 'repo');
  assert.equal(resolved.trusted, false, 'Un repo hijo NO debe heredar trusted del padre');

  const hookRes = runHook({ cwd: childDir }, { homeDir, cwd: childDir });
  assert.equal(hookRes.status, 0, hookRes.stderr);
  const msg = extractHookMessage(hookRes.stdout);
  assert.match(msg, /no está aprobado localmente/i);
  assert.equal(msg.includes('<wiki_index'), false, 'Hook no debe inyectar index.md de repo hijo no aprobado');
});

test('(B1) hook avisa rama main incluso cuando falta remoto origin', (t) => {
  const dir = makeTmpDir('swf-v170-main-noorigin-');
  const homeDir = makeTmpDir('swf-v170-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepo(dir, { branch: 'main', withOrigin: false, withCommit: true });
  fs.mkdirSync(path.join(dir, '.agents'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.agents', 'skill-workflow.json'),
    JSON.stringify({ version: '1.7.0', repo: 'ysrael-rojas/skill-workflow' }, null, 2),
    'utf8'
  );

  const hookRes = runHook({ cwd: dir }, { homeDir, cwd: dir });
  assert.equal(hookRes.status, 0, hookRes.stderr);
  const msg = extractHookMessage(hookRes.stdout);
  assert.match(msg, /origin/);
  assert.match(msg, /rama actual es "main"/);
});

test('(B1) manifest.wiki.path relativo se respeta y ../escape / absolutas se bloquean', (t) => {
  const dir = makeTmpDir('swf-v170-wikipath-');
  const homeDir = makeTmpDir('swf-v170-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  const manifestPath = path.join(dir, '.agents', 'skill-workflow.json');
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });

  // Custom relative path
  const customWikiDir = path.join(dir, 'knowledge', 'wiki');
  fs.mkdirSync(customWikiDir, { recursive: true });
  seedCleanWiki(customWikiDir);
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ version: '1.7.0', wiki: { enabled: true, mode: 'repo', path: 'knowledge/wiki' } }, null, 2),
    'utf8'
  );
  writeWikiRegistry(homeDir, {
    version: 1,
    projects: {
      [canonicalizeProjectPath(dir)]: {
        mode: 'repo',
        enabled: true,
        slug: null,
        wikiDir: customWikiDir,
        trusted: true
      }
    }
  });

  const customResolved = resolveProjectWiki(dir, homeDir);
  assert.equal(customResolved.active, true);
  assert.equal(customResolved.relPath, 'knowledge/wiki');
  assert.equal(customResolved.wikiDir, customWikiDir);

  const hookCustom = extractHookMessage(runHook({ cwd: dir }, { homeDir, cwd: dir }).stdout);
  assert.match(hookCustom, /path="knowledge\/wiki"/);

  // Escape via ../
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ version: '1.7.0', wiki: { enabled: true, mode: 'repo', path: '../escape' } }, null, 2),
    'utf8'
  );
  const escResolved = resolveProjectWiki(dir, homeDir);
  assert.equal(escResolved.active, false);
  assert.equal(escResolved.invalidPath, true);
  const blockedHookMsg = extractHookMessage(runHook({ cwd: dir }, { homeDir, cwd: dir }).stdout);
  assert.equal(blockedHookMsg.includes('<wiki_index'), false);
  assert.equal(blockedHookMsg.includes('[skill-workflow:wiki]'), false);

  // Absolute path
  const absTarget = makeTmpDir('swf-v170-abs-');
  t.after(() => fs.rmSync(absTarget, { recursive: true, force: true }));
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ version: '1.7.0', wiki: { enabled: true, mode: 'repo', path: absTarget } }, null, 2),
    'utf8'
  );
  const absResolved = resolveProjectWiki(dir, homeDir);
  assert.equal(absResolved.active, false);
  assert.equal(absResolved.invalidPath, true);
  const absHookMsg = extractHookMessage(runHook({ cwd: dir }, { homeDir, cwd: dir }).stdout);
  assert.equal(absHookMsg.includes('<wiki_index'), false);
  assert.equal(absHookMsg.includes('[skill-workflow:wiki]'), false);
});

test('(B1) compareSemver con prereleases en src/semver.mjs y session-start-hook.mjs', (t) => {
  // Unit checks on src/semver.mjs
  assert.equal(compareSemver('1.7.0-rc.1', '1.7.0'), -1);
  assert.equal(compareSemver('1.7.0', '1.7.0-rc.1'), 1);
  assert.equal(compareSemver('1.7.0-alpha.1', '1.7.0-beta.1'), -1);
  assert.equal(compareSemver('1.7.0-beta.1', '1.7.0-rc.1'), -1);
  assert.equal(compareSemver('2.0.0-alpha.1', '1.6.0'), 1);
  assert.equal(compareSemver('1.7.0-rc.1', '1.7.0-rc.1'), 0);

  // Parity checks via session-start-hook.mjs using cached latestVersion
  const dir = makeTmpDir('swf-v170-semver-proj-');
  const homeDir = makeTmpDir('swf-v170-semver-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  const paths = getGlobalPaths(homeDir);
  fs.mkdirSync(paths.stateDir, { recursive: true });

  const cases = [
    { globalVer: '1.7.0-rc.1', remoteVer: '1.7.0', expectUpdate: true },
    { globalVer: '1.7.0', remoteVer: '1.7.0-rc.1', expectUpdate: false },
    { globalVer: '1.7.0-alpha.1', remoteVer: '1.7.0-beta.1', expectUpdate: true },
    { globalVer: '1.7.0-beta.1', remoteVer: '1.7.0-rc.1', expectUpdate: true },
    { globalVer: '1.6.0', remoteVer: '2.0.0-alpha.1', expectUpdate: true }
  ];

  for (const c of cases) {
    fs.writeFileSync(
      paths.metaJson,
      JSON.stringify({ version: c.globalVer, repo: 'ysrael-rojas/skill-workflow' }, null, 2),
      'utf8'
    );
    fs.writeFileSync(
      paths.updateCacheJson,
      JSON.stringify({ repo: 'ysrael-rojas/skill-workflow', latestVersion: c.remoteVer, checkedAt: Date.now() }, null, 2),
      'utf8'
    );
    const res = runHook({ cwd: dir }, { homeDir, cwd: dir });
    assert.equal(res.status, 0, res.stderr);
    const msg = extractHookMessage(res.stdout);
    assert.equal(
      /nueva versión global/i.test(msg),
      c.expectUpdate,
      `Hook semver ${c.globalVer} vs ${c.remoteVer} -> esperaba expectUpdate=${c.expectUpdate}, obtuvo: ${msg}`
    );
  }
});

test('(B1) formatWikiContextBlock escapa atributos XML y retorna vacío si index solo tiene frontmatter/comentarios', (t) => {
  const dir = makeTmpDir('swf-v170-xml-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const trickyPath = 'docs/a&b"c<d>e';
  const block = formatWikiContextBlock(
    { active: true, mode: 'repo', trusted: true, relPath: trickyPath },
    { exists: true, unseeded: false, content: '# Hola' }
  );
  assert.match(block, /path="docs\/a&amp;b&quot;c&lt;d&gt;e"/);

  const emptyIndexPath = path.join(dir, 'index.md');
  fs.writeFileSync(
    emptyIndexPath,
    '---\nstatus: active\nupdated: 2026-12-28\n---\n<!-- solo comentario -->\n',
    'utf8'
  );
  const compact = extractCompactIndex(emptyIndexPath);
  assert.equal(compact.unseeded, false);
  assert.equal(compact.content, '');
  const emptyBlock = formatWikiContextBlock(
    { active: true, mode: 'repo', trusted: true, relPath: 'docs/wiki' },
    compact
  );
  assert.equal(emptyBlock, '');
});

// ---------------------------------------------------------------------------
// (B2) Symlinks/junctions y JSON corrupto
// ---------------------------------------------------------------------------
test('(B2) canonicalizeProjectPath resuelve junction/symlink incluso cuando el destino aún no existe', (t) => {
  const base = makeTmpDir('swf-v170-sym-');
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));

  const realDir = path.join(base, 'real-project');
  const linkDir = path.join(base, 'link-project');
  fs.mkdirSync(realDir, { recursive: true });

  try {
    fs.symlinkSync(realDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (err) {
    t.skip(`No se pudo crear symlink/junction en este entorno: ${err.message}`);
    return;
  }

  const missingReal = path.join(realDir, 'docs', 'wiki');
  const missingLink = path.join(linkDir, 'docs', 'wiki');
  assert.equal(
    canonicalizeProjectPath(missingLink),
    canonicalizeProjectPath(missingReal),
    'Debe resolver el ancestro symlink/junction aunque docs/wiki aún no exista'
  );
});

test('(B2) registry.json corrupto no se sobrescribe silenciosamente', (t) => {
  const dir = makeTmpDir('swf-v170-regcorrupt-proj-');
  const homeDir = makeTmpDir('swf-v170-regcorrupt-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  const paths = getGlobalPaths(homeDir);
  const brokenJson = '{ "version": 1, "projects": { invalid json';
  fs.mkdirSync(path.dirname(paths.wikisRegistryJson), { recursive: true });
  fs.writeFileSync(paths.wikisRegistryJson, brokenJson, 'utf8');

  const reg = readWikiRegistry(homeDir);
  assert.equal(reg.corrupted, true);

  assert.throws(() => initProjectWiki({ cwd: dir, homeDir, mode: 'external' }));
  assert.throws(() => pruneWikiRegistry({ homeDir }));

  fs.mkdirSync(path.join(dir, 'docs', 'wiki'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'docs', 'wiki', 'gotchas.md'),
    '# Gotchas\n\n## Activas\n\n## Resueltas / Promovidas\n',
    'utf8'
  );
  // Ensure addWikiGotcha fails without touching registry.json when wiki is not resolvable via corrupted registry
  const addRes = addWikiGotcha({ cwd: dir, homeDir, title: 'T', detail: 'D' });
  assert.equal(addRes.ok, false);

  assert.equal(fs.readFileSync(paths.wikisRegistryJson, 'utf8'), brokenJson);
});

test('(B2) .agents/skill-workflow.json corrupto: init, update y guide on fallan limpio sin borrarlo', (t) => {
  const dir = makeTmpDir('swf-v170-manifest-corrupt-');
  const homeDir = makeTmpDir('swf-v170-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepo(dir, { branch: 'dev' });
  const manifestPath = path.join(dir, '.agents', 'skill-workflow.json');
  const broken = '{ "version": "1.7.0", broken';
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, broken, 'utf8');

  for (const args of [
    ['init', '--yes', '--home', homeDir],
    ['update', '--home', homeDir],
    ['guide', 'on']
  ]) {
    const res = runCli(args, dir);
    assert.equal(res.status, 1, `swf ${args.join(' ')} debía fallar con exit 1`);
    assert.equal(fs.readFileSync(manifestPath, 'utf8'), broken, `swf ${args.join(' ')} no debe borrar/sobrescribir el manifiesto corrupto`);
  }
});

// ---------------------------------------------------------------------------
// (B3) UTF-8 quotepath, bin/cli.mjs y ramas protegidas
// ---------------------------------------------------------------------------
test('(B3) ruta UTF-8 no-ASCII diseño/.env detectada y pre-commit usa core.quotepath=false', (t) => {
  const dir = makeTmpDir('swf-v170-utf8-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  setupRepo(dir, { branch: 'dev' });
  const utf8Dir = path.join(dir, 'diseño');
  fs.mkdirSync(utf8Dir, { recursive: true });
  fs.writeFileSync(path.join(utf8Dir, '.env'), 'SECRET=123\n', 'utf8');

  assert.equal(isSensitiveFile('diseño/.env'), true);
  const wt = inspectWorkingTree(dir);
  assert.ok(
    wt.sensitiveFiles.includes('diseño/.env'),
    `Se esperaba diseño/.env en sensitiveFiles, se obtuvo: ${JSON.stringify(wt.sensitiveFiles)}`
  );

  const preCommit = fs.readFileSync(path.join(REPO_ROOT, 'templates', 'githooks', 'pre-commit'), 'utf8');
  assert.match(preCommit, /-c core\.quotepath=false/);
});

test('(B3) bin/cli.mjs validaciones de flags, posicionales, help y sugerencias', (t) => {
  const dir = makeTmpDir('swf-v170-cli-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  setupRepo(dir, { branch: 'dev' });

  // --dry-run=false no activa dry-run
  const logRes = runCli(['log', '--asked', 'Test flag', '--done', 'OK', '--dry-run=false'], dir);
  assert.equal(logRes.status, 0, logRes.stderr);
  assert.equal(fs.existsSync(path.join(dir, 'docs', 'registro-cambios.md')), true);

  // --asked "- Fix bug" funciona sin confundir valor con flag
  const dashRes = runCli(['log', '--asked', '- Fix bug', '--done', 'OK'], dir);
  assert.equal(dashRes.status, 0, dashRes.stderr);
  assert.match(fs.readFileSync(path.join(dir, 'docs', 'registro-cambios.md'), 'utf8'), /- Fix bug/);

  // --mode= vacío falla
  const emptyMode = runCli(['wiki', 'init', '--mode='], dir);
  assert.equal(emptyMode.status, 1);

  // posicional sobrante falla
  const extraPos = runCli(['init', 'extra'], dir);
  assert.equal(extraPos.status, 1);

  // swf init --version falla
  const initVer = runCli(['init', '--version'], dir);
  assert.equal(initVer.status, 1);

  // swf wiki review --help muestra descripción correcta de --type
  const reviewHelp = runCli(['wiki', 'review', '--help'], dir);
  assert.equal(reviewHelp.status, 0, reviewHelp.stderr);
  assert.match(reviewHelp.stdout, /gotcha\|contradiction\|friction/);

  // swf wiki status --force falla
  const statusForce = runCli(['wiki', 'status', '--force'], dir);
  assert.equal(statusForce.status, 1);

  // sugerencias de subcomando más cercano
  const wikiStat = runCli(['wiki', 'stat'], dir);
  assert.equal(wikiStat.status, 1);
  assert.match(wikiStat.stderr, /status/);

  const guideComit = runCli(['guide', 'comit'], dir);
  assert.equal(guideComit.status, 1);
  assert.match(guideComit.stderr, /commit/);
});

test('(B3) protección de rama main bloquea wiki on/off (repo), guide on/off y update', (t) => {
  const dir = makeTmpDir('swf-v170-mainblock-');
  const homeDir = makeTmpDir('swf-v170-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepo(dir, { branch: 'dev' });
  runCli(['install-global', '--home', homeDir, '--with-wiki'], dir);
  runCli(['init', '--home', homeDir, '--with-wiki', '--no-hooks'], dir);
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: init on dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['switch', 'main'], { cwd: dir, stdio: 'ignore' });

  // Copy manifest/wiki onto main so wiki mode is repo there too
  execFileSync('git', ['merge', '--ff-only', 'dev'], { cwd: dir, stdio: 'ignore' });

  for (const args of [
    ['wiki', 'on', '--home', homeDir],
    ['wiki', 'off', '--home', homeDir],
    ['guide', 'on'],
    ['guide', 'off'],
    ['update', '--home', homeDir]
  ]) {
    const res = runCli(args, dir);
    assert.equal(res.status, 1, `swf ${args.join(' ')} debía bloquear en main`);
    assert.match(res.stderr + res.stdout, /main/);
  }
});

// ---------------------------------------------------------------------------
// (B4) Bugs funcionales wiki y CLI
// ---------------------------------------------------------------------------
test('(B4) wiki init --mode external sobre repo limpia manifest.wiki y bloque AGENTS.md', (t) => {
  const dir = makeTmpDir('swf-v170-repo2ext-');
  const homeDir = makeTmpDir('swf-v170-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepo(dir, { branch: 'dev' });
  runCli(['init', '--home', homeDir, '--with-wiki', '--no-hooks'], dir);

  const manifestPath = path.join(dir, '.agents', 'skill-workflow.json');
  const agentsPath = path.join(dir, 'AGENTS.md');
  assert.equal(JSON.parse(fs.readFileSync(manifestPath, 'utf8')).wiki.mode, 'repo');
  assert.ok(fs.readFileSync(agentsPath, 'utf8').includes(WIKI_BLOCK_START));

  const res = runCli(['wiki', 'init', '--mode', 'external', '--home', homeDir, '--json'], dir);
  assert.equal(res.status, 0, res.stderr || res.stdout);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.cleanedRepoConfig, true);

  assert.equal('wiki' in JSON.parse(fs.readFileSync(manifestPath, 'utf8')), false);
  const agentsAfter = fs.readFileSync(agentsPath, 'utf8');
  assert.equal(agentsAfter.includes(WIKI_BLOCK_START), false);
  assert.equal(agentsAfter.includes(WIKI_BLOCK_END), false);
});

test('(B4) wiki lint desde subcarpeta con wiki external resuelve sources contra projectRoot', (t) => {
  const dir = makeTmpDir('swf-v170-extsrc-');
  const subDir = path.join(dir, 'packages', 'app');
  const homeDir = makeTmpDir('swf-v170-home-');
  fs.mkdirSync(subDir, { recursive: true });
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepo(dir, { branch: 'dev' });
  fs.writeFileSync(path.join(dir, 'src-file.txt'), 'ok\n', 'utf8');
  execFileSync('git', ['add', 'src-file.txt'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: add src-file'], { cwd: dir, stdio: 'ignore' });

  const initRes = runCli(['wiki', 'init', '--mode', 'external', '--home', homeDir, '--json'], dir);
  assert.equal(initRes.status, 0, initRes.stderr);
  const { wikiDir } = JSON.parse(initRes.stdout);
  seedCleanWiki(wikiDir);
  fs.writeFileSync(
    path.join(wikiDir, 'architecture.md'),
    '---\nupdated: 2026-12-28\nsources:\n  - src-file.txt\n---\n# Arch\n',
    'utf8'
  );

  const lintRes = runCli(['wiki', 'lint', '--home', homeDir, '--json'], subDir);
  assert.equal(lintRes.status, 0, lintRes.stdout);
  const parsed = JSON.parse(lintRes.stdout);
  assert.equal(parsed.checks.some((c) => c.id === 'missing-source'), false);
});

test('(B4) lint y review reportan disabled: true cuando enabled: false', (t) => {
  const dir = makeTmpDir('swf-v170-disabled-');
  const homeDir = makeTmpDir('swf-v170-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepo(dir, { branch: 'dev' });
  runCli(['init', '--home', homeDir, '--with-wiki', '--no-hooks'], dir);
  runCli(['wiki', 'off', '--home', homeDir], dir);

  const lintRes = lintProjectWiki(dir, homeDir);
  assert.equal(lintRes.disabled, true);
  assert.equal(lintRes.ok, true);

  const reviewRes = reviewProjectWiki(dir, homeDir);
  assert.equal(reviewRes.disabled, true);
  assert.equal(reviewRes.ok, true);
});

test('(B4) parseGotchas ignora bloques fenced con ### [G-999] y extractMarkdownLinks soporta %20', () => {
  const sampleGotchas = [
    '# Gotchas',
    '',
    '## Activas',
    '',
    '```markdown',
    '### [G-999] Ejemplo dentro de fence',
    '- **Tipo:** gotcha',
    '- **Estado:** open',
    '```',
    '',
    '### [G-001] Gotcha real',
    '- **Tipo:** gotcha',
    '- **Estado:** open',
    '- **Fecha:** 2026-12-28',
    '- **Detalle:** Detalle real.'
  ].join('\n');

  const items = parseGotchas(sampleGotchas);
  assert.deepEqual(items.map((i) => i.id), ['G-001']);

  const links = extractMarkdownLinks('Ver [nota](docs/mi%20nota.md#sec) y [otra](a%20b/c.md).');
  assert.deepEqual(links, ['docs/mi nota.md', 'a b/c.md']);
});

test('(B4) install-global y uninstall-global preservan hook de terceros en ~/.claude/settings.json', (t) => {
  const homeDir = makeTmpDir('swf-v170-claude-');
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));

  const paths = getGlobalPaths(homeDir);
  fs.mkdirSync(paths.claudeDir, { recursive: true });
  const thirdPartyHookCmd = 'node "/otro/path/session-start-hook.mjs"';
  fs.writeFileSync(
    paths.claudeSettingsJson,
    JSON.stringify(
      {
        hooks: {
          SessionStart: [
            {
              matcher: '',
              hooks: [{ type: 'command', command: thirdPartyHookCmd, timeout: 5 }]
            }
          ]
        }
      },
      null,
      2
    ),
    'utf8'
  );

  const inst = runCli(['install-global', '--home', homeDir, '--with-claude'], REPO_ROOT);
  assert.equal(inst.status, 0, inst.stderr);
  const afterInstall = JSON.parse(fs.readFileSync(paths.claudeSettingsJson, 'utf8'));
  const commandsAfterInstall = afterInstall.hooks.SessionStart.flatMap((e) => e.hooks.map((h) => h.command));
  assert.ok(commandsAfterInstall.includes(thirdPartyHookCmd));
  assert.ok(commandsAfterInstall.some((c) => c.includes('.skill-workflow/session-start-hook.mjs')));

  const uninst = runCli(['uninstall-global', '--home', homeDir], REPO_ROOT);
  assert.equal(uninst.status, 0, uninst.stderr);
  const afterUninstall = JSON.parse(fs.readFileSync(paths.claudeSettingsJson, 'utf8'));
  const commandsAfterUninstall = afterUninstall.hooks.SessionStart.flatMap((e) => e.hooks.map((h) => h.command));
  assert.deepEqual(commandsAfterUninstall, [thirdPartyHookCmd]);
});

// ---------------------------------------------------------------------------
// (C + D) UX y nuevos subcomandos
// ---------------------------------------------------------------------------
test('(C+D) wiki add (auto G-001 + bloqueo secretos), resolve, search (repo y external), migrate, path y prune', (t) => {
  const dir = makeTmpDir('swf-v170-wikicmds-');
  const homeDir = makeTmpDir('swf-v170-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepo(dir, { branch: 'dev' });
  runCli(['install-global', '--home', homeDir, '--with-wiki'], dir);
  runCli(['init', '--home', homeDir, '--with-wiki', '--no-hooks'], dir);

  // add G-001
  const addOk = runCli(
    ['wiki', 'add', '--title', 'Timeout CI', '--detail', 'Subir timeout en build lento', '--sources', 'README.md', '--home', homeDir, '--json'],
    dir
  );
  assert.equal(addOk.status, 0, addOk.stderr || addOk.stdout);
  assert.equal(JSON.parse(addOk.stdout).id, 'G-001');

  // add blocks secrets without leaking literal
  const fakeSecret = ['gh', 'p_', 'Z'.repeat(36)].join('');
  const addSecret = runCli(
    ['wiki', 'add', '--title', 'Bad', '--detail', `token=${fakeSecret}`, '--home', homeDir, '--json'],
    dir
  );
  assert.equal(addSecret.status, 1);
  assert.equal(addSecret.stdout.includes(fakeSecret), false);
  assert.equal(addSecret.stderr.includes(fakeSecret), false);

  // search repo
  const searchRepo = runCli(['wiki', 'search', 'Timeout CI', '--home', homeDir, '--json'], dir);
  assert.equal(searchRepo.status, 0, searchRepo.stderr);
  assert.ok(JSON.parse(searchRepo.stdout).total >= 1);

  // resolve g-1 -> promoted
  const resolveRes = runCli(
    ['wiki', 'resolve', 'g-1', '--status', 'promoted', '--note', 'movido a AGENTS.md', '--home', homeDir, '--json'],
    dir
  );
  assert.equal(resolveRes.status, 0, resolveRes.stderr || resolveRes.stdout);
  const resolvedData = JSON.parse(resolveRes.stdout);
  assert.equal(resolvedData.id, 'G-001');
  assert.equal(resolvedData.status, 'promoted');
  const gotchasAfter = fs.readFileSync(path.join(dir, 'docs', 'wiki', 'gotchas.md'), 'utf8');
  assert.match(gotchasAfter, /promoted, movido a AGENTS\.md/);

  // path (repo)
  const pathRepo = runCli(['wiki', 'path', '--home', homeDir, '--json'], dir);
  assert.equal(pathRepo.status, 0, pathRepo.stderr);
  assert.equal(JSON.parse(pathRepo.stdout).mode, 'repo');

  // migrate repo -> external
  const migExt = runCli(['wiki', 'migrate', '--to', 'external', '--home', homeDir, '--json'], dir);
  assert.equal(migExt.status, 0, migExt.stderr || migExt.stdout);
  const migExtData = JSON.parse(migExt.stdout);
  assert.equal(migExtData.toMode, 'external');
  assert.equal(fs.existsSync(path.join(migExtData.toDir, 'gotchas.md')), true);

  // search external
  const searchExt = runCli(['wiki', 'search', 'movido a AGENTS.md', '--home', homeDir, '--json'], dir);
  assert.equal(searchExt.status, 0, searchExt.stderr);
  assert.ok(JSON.parse(searchExt.stdout).total >= 1);

  // migrate external -> repo (--force because docs/wiki original preserved)
  const migRepo = runCli(['wiki', 'migrate', '--to', 'repo', '--force', '--home', homeDir, '--json'], dir);
  assert.equal(migRepo.status, 0, migRepo.stderr || migRepo.stdout);
  assert.equal(JSON.parse(migRepo.stdout).toMode, 'repo');

  // prune orphaned entry
  const paths = getGlobalPaths(homeDir);
  const reg = JSON.parse(fs.readFileSync(paths.wikisRegistryJson, 'utf8'));
  const ghostPath = path.join(homeDir, 'no-existe-jamás-xyz');
  reg.projects[canonicalizeProjectPath(ghostPath)] = {
    mode: 'external',
    enabled: true,
    slug: 'ghost-000000',
    wikiDir: path.join(paths.wikisDir, 'ghost-000000'),
    trusted: true
  };
  writeWikiRegistry(homeDir, reg);

  const pruneRes = runCli(['wiki', 'prune', '--home', homeDir, '--json'], dir);
  assert.equal(pruneRes.status, 0, pruneRes.stderr);
  const pruneData = JSON.parse(pruneRes.stdout);
  assert.equal(pruneData.removed.length, 1);
  assert.equal(pruneData.removed[0].slug, 'ghost-000000');
});

test('(C+D) swf init --yes sin prompts y swf log interactivo', (t) => {
  const dir = makeTmpDir('swf-v170-inityes-');
  const homeDir = makeTmpDir('swf-v170-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepo(dir, { branch: 'dev' });
  const initRes = runCli(['init', '--yes', '--home', homeDir, '--no-hooks'], dir);
  assert.equal(initRes.status, 0, initRes.stderr);
  assert.equal(fs.existsSync(path.join(dir, 'AGENTS.md')), true);

  // Interactive runLog driven reactively by emitted prompt text (avoids fixed timer flakiness).
  const logScript = [
    "import { PassThrough } from 'node:stream';",
    `import { runLog } from ${JSON.stringify(new URL('../src/commands/log.mjs', import.meta.url).href)};`,
    'const fakeIn = new PassThrough(); fakeIn.isTTY = true;',
    'const fakeOut = new PassThrough(); fakeOut.isTTY = true;',
    "Object.defineProperty(process, 'stdin', { value: fakeIn, configurable: true });",
    "Object.defineProperty(process, 'stdout', { value: fakeOut, configurable: true });",
    'const answers = ["Ajustar copy\\n", "Actualizado y verificado\\n", "README.md\\n"];',
    'let buffer = ""; let idx = 0;',
    'const maybeReply = () => {',
    '  if (idx >= answers.length) return;',
    '  if (buffer.includes(": ")) {',
    '    buffer = "";',
    '    const next = answers[idx++];',
    '    queueMicrotask(() => fakeIn.write(next));',
    '  }',
    '};',
    'fakeOut.on("data", (chunk) => { buffer += chunk.toString(); maybeReply(); });',
    `const code = await runLog({}, ${JSON.stringify(dir)});`,
    'if (code !== 0) process.exit(code);'
  ].join('\n');

  const logChild = spawnSync(process.execPath, ['--input-type=module', '-e', logScript], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, CI: '', SKILL_WORKFLOW_NON_INTERACTIVE: '' }
  });
  assert.equal(logChild.status, 0, logChild.stderr);
  const changelog = fs.readFileSync(path.join(dir, 'docs', 'registro-cambios.md'), 'utf8');
  assert.match(changelog, /Ajustar copy/);
  assert.match(changelog, /Actualizado y verificado/);
  assert.match(changelog, /`README\.md`/);
});

test('(C+D) swf status con 0 commits y con wiki unseeded en español', (t) => {
  const emptyDir = makeTmpDir('swf-v170-empty-');
  const wikiDir = makeTmpDir('swf-v170-unseeded-');
  const homeDir = makeTmpDir('swf-v170-home-');
  t.after(() => {
    fs.rmSync(emptyDir, { recursive: true, force: true });
    fs.rmSync(wikiDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  // 0 commits
  setupRepo(emptyDir, { withCommit: false });
  const emptyStatus = runCli(['status', '--home', homeDir, '--json'], emptyDir);
  assert.equal(emptyStatus.status, 0, emptyStatus.stderr);
  const emptyParsed = JSON.parse(emptyStatus.stdout);
  assert.equal(emptyParsed.hasCommits, false);
  assert.equal(emptyParsed.nextStep.command.includes('git switch -c dev'), false);

  // unseeded wiki
  setupRepo(wikiDir, { branch: 'dev' });
  runCli(['init', '--home', homeDir, '--with-wiki', '--no-hooks'], wikiDir);
  const wikiStatusText = stripAnsi(runCli(['status', '--home', homeDir, '--no-color'], wikiDir).stdout);
  assert.match(wikiStatusText, /sin poblar/);
});

test('(C+D) swf doctor en DETACHED HEAD marca WARN en active-branch', (t) => {
  const dir = makeTmpDir('swf-v170-detached-');
  const homeDir = makeTmpDir('swf-v170-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepo(dir, { branch: 'dev' });
  execFileSync('git', ['checkout', '--detach', 'HEAD'], { cwd: dir, stdio: 'ignore' });

  const docRes = runCli(['doctor', '--home', homeDir, '--json'], dir);
  const parsed = JSON.parse(docRes.stdout);
  const activeCheck = parsed.checks.find((c) => c.name === 'active-branch');
  assert.equal(activeCheck.status, 'WARN');
  assert.match(activeCheck.detail, /DETACHED HEAD/i);
});

test('(C+D) swf release --check --run-tests con stack no-npm no falla por tests', (t) => {
  const dir = makeTmpDir('swf-v170-nonnpm-');
  const homeDir = makeTmpDir('swf-v170-home-');
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  setupRepo(dir, { branch: 'dev' });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'no-scripts-app', version: '1.0.0' }, null, 2), 'utf8');
  runCli(['init', '--home', homeDir, '--no-hooks'], dir);
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'chore: init no-scripts'], { cwd: dir, stdio: 'ignore' });

  const relRes = runCli(['release', '--check', '--run-tests', '--home', homeDir, '--json'], dir);
  assert.equal(relRes.status, 0, relRes.stdout);
  const parsed = JSON.parse(relRes.stdout);
  const testsCheck = parsed.checks.find((c) => c.name === 'tests');
  assert.equal(testsCheck.status, 'WARN');
  assert.match(testsCheck.detail, /No se detectó un comando de tests automático/i);
});

test('(C+D) swf commands ya no referencia docs/guia-comandos.md', () => {
  const cmdText = stripAnsi(runCli(['commands', '--no-color'], REPO_ROOT).stdout);
  assert.equal(cmdText.includes('docs/guia-comandos.md'), false);
});

test('(C+D) docs/wiki del repo pasa swf wiki lint con 0 FAIL y 0 WARN', () => {
  const lintRes = runCli(['wiki', 'lint', '--json'], REPO_ROOT);
  assert.equal(lintRes.status, 0, lintRes.stdout);
  const parsed = JSON.parse(lintRes.stdout);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.checks, []);
});
