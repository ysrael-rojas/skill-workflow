import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildGitFlowGraph } from '../src/git-graph.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'bin', 'cli.mjs');
const HOOK = path.join(ROOT, 'src', 'hooks', 'session-start-hook.mjs');
const SIDECAR_DIR = path.join(ROOT, 'plugins', 'antigravity', 'sidecars', 'swf_panel');
const SIDECAR_MAIN = path.join(SIDECAR_DIR, 'main.mjs');

function collectRelativeJsFiles(rootDir, currentDir = rootDir) {
  const files = [];
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectRelativeJsFiles(rootDir, fullPath));
      continue;
    }
    if (!entry.name.endsWith('.js')) continue;
    files.push(path.relative(rootDir, fullPath).replace(/\\/g, '/'));
  }
  return files;
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runCli(args, { cwd = ROOT, env = {} } = {}) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, SKILL_WORKFLOW_SKIP_NETWORK: '1', ...env },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout || '',
      stderr: err.stderr || ''
    };
  }
}

function initTempGitRepo(branch = 'dev') {
  const dir = makeTempDir('swf-sidecar-repo-');
  const git = (args) =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
  git(['init', '-b', 'main']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test User']);
  fs.writeFileSync(path.join(dir, 'README.md'), '# Temp repo\n', 'utf8');
  fs.writeFileSync(path.join(dir, '.gitignore'), '.env\n', 'utf8');
  git(['add', '.']);
  git(['commit', '-m', 'chore: initial commit']);
  if (branch !== 'main') {
    git(['switch', '-c', branch]);
  }
  return dir;
}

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

test('swf ui install (con reinstalación in-place), status y uninstall gestionan el sidecar exclusivamente en Antigravity', () => {
  const home = makeTempDir('swf-sidecar-home-');
  try {
    const install1 = runCli(['ui', 'install', '--home', home, '--force', '--json']);
    assert.equal(install1.status, 0, install1.stderr || install1.stdout);
    const data1 = JSON.parse(install1.stdout);
    assert.equal(data1.ok, true);

    const pluginDir = path.join(home, '.gemini', 'config', 'plugins', 'skill-workflow');
    const sidecarDir = path.join(pluginDir, 'sidecars', 'swf_panel');
    for (const file of ['sidecar.json', 'package.json', 'main.mjs', 'server-core.mjs', 'index.html', 'styles.css', 'app.js', 'client/views/graph.js', 'server/payloads.mjs']) {
      assert.equal(fs.existsSync(path.join(sidecarDir, file)), true, `falta ${file}`);
    }
    assert.equal(fs.existsSync(path.join(pluginDir, 'runtime', 'src', 'git-graph.mjs')), true);
    assert.equal(fs.existsSync(path.join(home, '.claude')), false);
    assert.equal(fs.existsSync(path.join(home, '.agents')), false);

    // Simular resto antiguo de MCP App v1 + archivo sentinel en runtime para probar copia in-place sin rmSync
    const legacyFile = path.join(pluginDir, 'mcp_config.json');
    fs.writeFileSync(legacyFile, '{}', 'utf8');
    const sentinel = path.join(pluginDir, 'runtime', '.keep-test');
    fs.writeFileSync(sentinel, 'ok', 'utf8');

    const install2 = runCli(['ui', 'install', '--home', home, '--force', '--json']);
    assert.equal(install2.status, 0, install2.stderr || install2.stdout);
    assert.equal(fs.existsSync(legacyFile), false, 'debe limpiar mcp_config.json antiguo');
    assert.equal(fs.existsSync(sentinel), true, 'copia in-place no debe borrar runtime/ completo');

    const statusRes = runCli(['ui', 'status', '--home', home, '--json']);
    assert.equal(statusRes.status, 0);
    const statusData = JSON.parse(statusRes.stdout);
    assert.equal(statusData.complete, true);
    assert.equal(statusData.versionMatch, true);

    const doctorRes = runCli(['doctor', '--home', home, '--json']);
    const doctorData = JSON.parse(doctorRes.stdout);
    const uiCheck = doctorData.checks.find((c) => c.name === 'antigravity-ui-plugin');
    assert.ok(uiCheck);
    assert.equal(uiCheck.status, 'OK');

    const uninstallRes = runCli(['ui', 'uninstall', '--home', home, '--json']);
    assert.equal(uninstallRes.status, 0);
    assert.equal(fs.existsSync(pluginDir), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('install-global soporta --with-ui/--no-ui y uninstall-global limpia el sidecar UI', () => {
  const home = makeTempDir('swf-sidecar-global-');
  try {
    const conflict = runCli(['install-global', '--home', home, '--with-ui', '--no-ui', '--json']);
    assert.equal(conflict.status, 1);

    const defaultRes = runCli(['install-global', '--home', home, '--no-wiki', '--no-hook', '--json']);
    assert.equal(defaultRes.status, 0);
    assert.equal(JSON.parse(defaultRes.stdout).uiEnabled, false);

    const withUiRes = runCli(['install-global', '--home', home, '--with-claude', '--with-ui', '--no-wiki', '--no-hook', '--json']);
    assert.equal(withUiRes.status, 0);
    assert.equal(JSON.parse(withUiRes.stdout).uiEnabled, true);

    const pluginDir = path.join(home, '.gemini', 'config', 'plugins', 'skill-workflow');
    assert.equal(fs.existsSync(path.join(pluginDir, 'sidecars', 'swf_panel', 'sidecar.json')), true);
    assert.equal(fs.existsSync(path.join(home, '.claude', 'plugins')), false);

    const unRes = runCli(['uninstall-global', '--home', home, '--json']);
    assert.equal(unRes.status, 0);
    assert.equal(fs.existsSync(pluginDir), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('buildGitFlowGraph construye nodos, aristas, activeNodeId y commits en dev y main', () => {
  const devRepo = initTempGitRepo('dev');
  const mainRepo = initTempGitRepo('main');
  try {
    fs.writeFileSync(path.join(devRepo, 'change.txt'), 'hola\n', 'utf8');
    const devGraph = buildGitFlowGraph(devRepo);
    assert.equal(devGraph.isRepo, true);
    assert.equal(devGraph.nodes.length, 6);
    assert.equal(devGraph.edges.length, 5);
    assert.equal(devGraph.activeNodeId, 'working-tree');
    assert.ok(devGraph.commits.length >= 1);

    const mainGraph = buildGitFlowGraph(mainRepo);
    assert.equal(mainGraph.activeNodeId, 'branch');
    const branchNode = mainGraph.nodes.find((n) => n.id === 'branch');
    assert.equal(branchNode.state, 'danger');
  } finally {
    fs.rmSync(devRepo, { recursive: true, force: true });
    fs.rmSync(mainRepo, { recursive: true, force: true });
  }
});

test('sidecar HTTP standalone sirve assets, /api/state con etag, rutas de lectura/escritura y bloqueos en main', async () => {
  const home = makeTempDir('swf-sidecar-srv-home-');
  const devRepo = initTempGitRepo('dev');
  const mainRepo = initTempGitRepo('main');
  runCli(['init', '--yes', '--no-hooks', '--home', home], { cwd: devRepo });

  const srv = await startStandaloneSidecar(home);
  try {
    const htmlRes = await fetch(`${srv.baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('data-group="flow"'));
    assert.ok(html.includes('data-group="quality"'));
    assert.equal(html.includes('type="module"'), false, 'no debe usar <script type="module"> por SafeContentFrame');
    assert.ok(html.includes('<script src="/app.js"></script>'));

    const cssRes = await fetch(`${srv.baseUrl}/styles.css`);
    assert.equal(cssRes.status, 200);
    const jsRes = await fetch(`${srv.baseUrl}/app.js`);
    assert.equal(jsRes.status, 200);
    assert.match(jsRes.headers.get('content-type') || '', /javascript/);
    const jsBundle = await jsRes.text();
    assert.ok(jsBundle.includes('renderGraphTab'));
    assert.ok(jsBundle.includes('computeGraphLayout'));
    assert.equal(/^\s*(?:import|export)\s/m.test(jsBundle), false, 'el bundle clásico no debe contener import/export');
    assert.doesNotThrow(() => new Function(jsBundle));

    const traversalRes = await fetch(`${srv.baseUrl}/client/../../package.json`);
    assert.equal(traversalRes.status, 404);

    // Malformed and oversized JSON body handling [B-9]
    const badJsonRes = await fetch(`${srv.baseUrl}/api/git-guide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json'
    });
    assert.equal(badJsonRes.status, 400);

    const hugeBody = JSON.stringify({ data: 'x'.repeat(1024 * 1024 + 64) });
    const hugeRes = await fetch(`${srv.baseUrl}/api/git-guide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: hugeBody
    });
    assert.equal(hugeRes.status, 413);

    const stRes = await fetch(`${srv.baseUrl}/api/state?cwd=${encodeURIComponent(devRepo)}`);
    assert.equal(stRes.status, 200);
    const stData = await stRes.json();
    assert.equal(stData.status.branch, 'dev');
    assert.ok(stData.etag);
    assert.equal(stData.graph.nodes.length, 6);

    const unchangedRes = await fetch(`${srv.baseUrl}/api/state?cwd=${encodeURIComponent(devRepo)}&etag=${stData.etag}`);
    const unchangedData = await unchangedRes.json();
    assert.equal(unchangedData.unchanged, true);

    const guideData = await (await fetch(`${srv.baseUrl}/api/guide?cwd=${encodeURIComponent(devRepo)}&shell=bash`)).json();
    assert.equal(guideData.guide.shell, 'bash');

    const docData = await (await fetch(`${srv.baseUrl}/api/doctor?cwd=${encodeURIComponent(devRepo)}`)).json();
    assert.ok(Array.isArray(docData.checks));

    const relData = await (await fetch(`${srv.baseUrl}/api/release?cwd=${encodeURIComponent(devRepo)}`)).json();
    assert.equal(relData.mode, 'release-check');

    const cmdData = await (await fetch(`${srv.baseUrl}/api/commands`)).json();
    assert.ok(Array.isArray(cmdData.groups));

    const toggleOk = await fetch(`${srv.baseUrl}/api/git-guide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cwd: devRepo, enabled: true })
    });
    assert.equal(toggleOk.status, 200);
    assert.equal((await toggleOk.json()).gitGuide, true);

    const logOk = await fetch(`${srv.baseUrl}/api/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cwd: devRepo, asked: 'Probar sidecar', done: 'OK', files: 'README.md' })
    });
    assert.equal(logOk.status, 200);

    const clData = await (await fetch(`${srv.baseUrl}/api/changelog?cwd=${encodeURIComponent(devRepo)}`)).json();
    assert.equal(clData.total, 1);

    const wikiData = await (await fetch(`${srv.baseUrl}/api/wiki?cwd=${encodeURIComponent(devRepo)}`)).json();
    assert.equal(wikiData.status.mode, null);

    // Validación clipboard vacío sin tocar el portapapeles real
    const clipErr = await fetch(`${srv.baseUrl}/api/clipboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '' })
    });
    assert.equal(clipErr.status, 400);

    // Bloqueos en main
    const mainGuide = await fetch(`${srv.baseUrl}/api/git-guide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cwd: mainRepo, enabled: true })
    });
    assert.equal(mainGuide.status, 403);

    const mainLog = await fetch(`${srv.baseUrl}/api/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cwd: mainRepo, asked: 'x', done: 'y' })
    });
    assert.equal(mainLog.status, 403);
  } finally {
    await srv.stop();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(devRepo, { recursive: true, force: true });
    fs.rmSync(mainRepo, { recursive: true, force: true });
  }
});

test('session-start-hook registra active-workspaces.json y emite pill sidecar:// solo en Antigravity', () => {
  const home = makeTempDir('swf-hook-sidecar-home-');
  const repo = initTempGitRepo('dev');
  try {
    runCli(['init', '--yes', '--no-hooks', '--home', home], { cwd: repo });
    runCli(['ui', 'install', '--home', home, '--force'], { cwd: repo });

    const agyOut = execFileSync(process.execPath, [HOOK], {
      cwd: repo,
      input: JSON.stringify({ cwd: repo, conversationId: 'conv-123' }),
      encoding: 'utf8',
      env: { ...process.env, SKILL_WORKFLOW_HOME: home, SKILL_WORKFLOW_SKIP_NETWORK: '1' }
    });
    const agyMsg = JSON.parse(agyOut).injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.ok(agyMsg.includes('sidecar://skill-workflow/swf_panel/'), `Falta pill sidecar:// en: ${agyMsg}`);

    const activeFile = path.join(home, '.skill-workflow', 'active-workspaces.json');
    assert.equal(fs.existsSync(activeFile), true);
    const activeData = JSON.parse(fs.readFileSync(activeFile, 'utf8'));
    assert.equal(activeData.byConversation['conv-123'], fs.realpathSync(repo));

    const claudeOut = execFileSync(process.execPath, [HOOK, '--host', 'claude'], {
      cwd: repo,
      input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: repo }),
      encoding: 'utf8',
      env: { ...process.env, SKILL_WORKFLOW_HOME: home, SKILL_WORKFLOW_SKIP_NETWORK: '1' }
    });
    const claudeMsg = JSON.parse(claudeOut).hookSpecificOutput?.additionalContext || '';
    assert.equal(claudeMsg.includes('sidecar://'), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('CLIENT_BUNDLE_FILES en main.mjs cubre exactamente todos los módulos client/**/*.js y app.js', () => {
  const mainSource = fs.readFileSync(SIDECAR_MAIN, 'utf8');
  const blockMatch = mainSource.match(/const\s+CLIENT_BUNDLE_FILES\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(blockMatch, 'No se encontró CLIENT_BUNDLE_FILES en main.mjs');

  const listed = [...blockMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.ok(listed.length > 0, 'CLIENT_BUNDLE_FILES no debe estar vacío');
  assert.equal(new Set(listed).size, listed.length, 'CLIENT_BUNDLE_FILES no debe tener duplicados');

  for (const relPath of listed) {
    assert.equal(
      fs.existsSync(path.join(SIDECAR_DIR, relPath)),
      true,
      `Entrada huérfana en CLIENT_BUNDLE_FILES: ${relPath}`
    );
  }

  const clientJsFiles = collectRelativeJsFiles(SIDECAR_DIR, path.join(SIDECAR_DIR, 'client'));
  const expected = [...clientJsFiles, 'app.js'].sort();
  assert.deepEqual([...listed].sort(), expected);
  assert.equal(listed.at(-1), 'app.js', 'app.js debe cargarse al final del bundle IIFE');
});
