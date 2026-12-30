import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_SKILLS } from '../src/constants.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const SIDECAR_REL_DIR = 'plugins/antigravity/sidecars/swf_panel';
const SKILL_PATHS = ALL_SKILLS.map((name) => `skills/${name}/SKILL.md`);
const MAX_SKILL_DESCRIPTION_LEN = 250;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const REQUIRED_AGENTS_PLACEHOLDERS = [
  '{{PROJECT_NAME}}',
  '{{CONTRACT_VERSION}}',
  '{{LINT_CMD}}',
  '{{TYPECHECK_CMD}}',
  '{{TEST_CMD}}',
  '{{BUILD_CMD}}',
  '{{DEV_DB}}',
  '{{PROD_DB}}',
  '{{SEED_GUARD}}'
];

const REQUIRED_WIKI_TEMPLATES = [
  'index.md.tmpl',
  'architecture.md.tmpl',
  'decisions/README.md.tmpl',
  'gotchas.md.tmpl',
  'log.md.tmpl'
];

const REQUIRED_SIDECAR_ASSETS = [
  'package.json',
  'main.mjs',
  'server-core.mjs',
  'index.html',
  'styles.css',
  'app.js'
];

const ENGRAM_CHECK_FILES = [
  'CONTRACT.md',
  '.agents/rules/contract.md',
  'skills/skill-workflow/references/contract.md',
  'templates/AGENTS.md.tmpl',
  'skills/llm-wiki/SKILL.md',
  'skills/llm-wiki/references/schema.md'
];

const HOOK_PARITY_NAMES = ['pre-commit', 'pre-push'];
const REQUIRED_PRECOMMIT_TOKENS = ['-c core.quotepath=false', 'whsec_', 'npm_', '://', '*.keystore', 'authkey_*.p8'];

function createReporter() {
  const passed = [];
  const errors = [];
  return {
    passed,
    errors,
    pass: (message) => passed.push(message),
    fail: (message) => errors.push(message)
  };
}

function rel(filePath) {
  return path.relative(ROOT, filePath).replace(/\\/g, '/');
}

function normalizeLf(text) {
  return String(text ?? '').replace(/\r\n/g, '\n');
}

function collectFiles(dir, predicate, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(fullPath, predicate, results);
    } else if (predicate(fullPath, entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

function readTextSafe(absPath) {
  try {
    if (!fs.existsSync(absPath)) {
      return { ok: false, error: `Archivo faltante: ${rel(absPath)}` };
    }
    return { ok: true, content: fs.readFileSync(absPath, 'utf8') };
  } catch (err) {
    return { ok: false, error: `No se pudo leer ${rel(absPath)}: ${err?.message || err}` };
  }
}

function readJsonSafe(absPath) {
  const text = readTextSafe(absPath);
  if (!text.ok) return text;
  try {
    return { ok: true, data: JSON.parse(text.content) };
  } catch (err) {
    return { ok: false, error: `JSON inválido en ${rel(absPath)}: ${err?.message || err}` };
  }
}

function parseSkillVersion(markdown) {
  const match = markdown.match(/^\s*version:\s*"?([^"\r\n]+)"?\s*$/m);
  return match ? match[1].trim() : null;
}

// 1. Sintaxis JS/ESM (.mjs y .js en sidecar)
function checkJsSyntax(reporter) {
  const targets = [];
  for (const subdir of ['bin', 'src', 'test', 'scripts']) {
    collectFiles(path.join(ROOT, subdir), (full) => full.endsWith('.mjs'), targets);
  }
  collectFiles(
    path.join(ROOT, SIDECAR_REL_DIR),
    (full) => full.endsWith('.mjs') || full.endsWith('.js'),
    targets
  );

  let failures = 0;
  for (const file of targets) {
    const res = spawnSync(process.execPath, ['--check', file], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    if (res.status !== 0) {
      failures += 1;
      reporter.fail(`Error de sintaxis en ${rel(file)}: ${(res.stderr || res.stdout).trim()}`);
    }
  }
  if (failures === 0) {
    reporter.pass(`Sintaxis verificada en ${targets.length} archivo(s) .mjs/.js.`);
  }
}

// 2. Finales de línea LF en hooks
function checkHookLineEndings(reporter) {
  const hookDirs = [path.join(ROOT, '.githooks'), path.join(ROOT, 'templates', 'githooks')];
  let checked = 0;
  let failures = 0;

  for (const dir of hookDirs) {
    for (const file of collectFiles(dir, () => true)) {
      checked += 1;
      const fileRes = readTextSafe(file);
      if (!fileRes.ok) {
        failures += 1;
        reporter.fail(fileRes.error);
        continue;
      }
      if (fileRes.content.includes('\r\n')) {
        failures += 1;
        reporter.fail(`Final de línea CRLF detectado en hook: ${rel(file)}`);
      }
    }
  }
  if (failures === 0) {
    reporter.pass(`Finales de línea LF verificados en ${checked} archivo(s) de hooks.`);
  }
}

// 3. Paridad entre .githooks/ y templates/githooks/
function checkHookParity(reporter) {
  let failures = 0;
  for (const name of HOOK_PARITY_NAMES) {
    const activeRes = readTextSafe(path.join(ROOT, '.githooks', name));
    const templateRes = readTextSafe(path.join(ROOT, 'templates', 'githooks', name));
    if (!activeRes.ok || !templateRes.ok) {
      failures += 1;
      if (!activeRes.ok) reporter.fail(activeRes.error);
      if (!templateRes.ok) reporter.fail(templateRes.error);
      continue;
    }
    if (normalizeLf(activeRes.content) !== normalizeLf(templateRes.content)) {
      failures += 1;
      reporter.fail(`.githooks/${name} difiere de templates/githooks/${name}`);
    }
  }
  if (failures === 0) {
    reporter.pass(`Paridad de hooks verificada (${HOOK_PARITY_NAMES.join(', ')}).`);
  }
}

// 4. Paridad de contratos (raíz, skill y .agents/rules/)
function checkContractParity(reporter) {
  const rootRes = readTextSafe(path.join(ROOT, 'CONTRACT.md'));
  const skillRes = readTextSafe(path.join(ROOT, 'skills', 'skill-workflow', 'references', 'contract.md'));
  const localRes = readTextSafe(path.join(ROOT, '.agents', 'rules', 'contract.md'));

  if (!rootRes.ok || !skillRes.ok || !localRes.ok) {
    for (const res of [rootRes, skillRes, localRes]) {
      if (!res.ok) reporter.fail(res.error);
    }
    return;
  }

  const rootText = normalizeLf(rootRes.content);
  const skillText = normalizeLf(skillRes.content);
  const localText = normalizeLf(localRes.content);
  if (rootText === skillText && rootText === localText) {
    reporter.pass('Copias de CONTRACT.md sincronizadas (raíz, skill y .agents/rules/).');
    return;
  }
  if (rootText !== skillText) {
    reporter.fail('CONTRACT.md difiere de skills/skill-workflow/references/contract.md');
  }
  if (rootText !== localText) {
    reporter.fail('CONTRACT.md difiere de .agents/rules/contract.md');
  }
}

// 5. Sincronización de versiones (package.json, SKILL.md, manifiesto y CHANGELOG.md)
function checkVersionSync(pkg, reporter) {
  if (!SEMVER_PATTERN.test(pkg.version || '')) {
    reporter.fail(`package.json version inválida: "${pkg.version}"`);
  }

  const skillRes = readTextSafe(path.join(ROOT, 'skills', 'skill-workflow', 'SKILL.md'));
  const manifestRes = readJsonSafe(path.join(ROOT, '.agents', 'skill-workflow.json'));
  const changelogRes = readTextSafe(path.join(ROOT, 'CHANGELOG.md'));

  if (!skillRes.ok) reporter.fail(skillRes.error);
  if (!manifestRes.ok) reporter.fail(manifestRes.error);
  if (!changelogRes.ok) reporter.fail(changelogRes.error);
  if (!skillRes.ok || !manifestRes.ok || !changelogRes.ok) return;

  const skillVersion = parseSkillVersion(skillRes.content);
  const manifestVersion = manifestRes.data?.version;
  const changelogHasVersion = changelogRes.content.includes(`## [${pkg.version}]`);

  if (skillVersion === pkg.version && manifestVersion === pkg.version && changelogHasVersion) {
    reporter.pass(`Versión v${pkg.version} sincronizada en package.json, SKILL.md, manifiesto y CHANGELOG.md.`);
    return;
  }
  if (skillVersion !== pkg.version) {
    reporter.fail(`SKILL.md metadata.version (${skillVersion}) != package.json (${pkg.version})`);
  }
  if (manifestVersion !== pkg.version) {
    reporter.fail(`.agents/skill-workflow.json version (${manifestVersion}) != package.json (${pkg.version})`);
  }
  if (!changelogHasVersion) {
    reporter.fail(`CHANGELOG.md no contiene entrada "## [${pkg.version}]".`);
  }
}

// 6. Entradas de package.json "files" existentes
function checkPackageFilesExist(pkg, reporter) {
  const entries = pkg.files || [];
  const missing = entries.filter((entry) => !fs.existsSync(path.join(ROOT, entry)));
  if (missing.length === 0) {
    reporter.pass(`Todas las entradas de package.json "files" existen (${entries.length}).`);
    return;
  }
  reporter.fail(`Entradas inexistentes en package.json "files": ${missing.join(', ')}`);
}

// 7. Placeholders en templates/AGENTS.md.tmpl
function checkAgentsTemplatePlaceholders(reporter) {
  const templateRes = readTextSafe(path.join(ROOT, 'templates', 'AGENTS.md.tmpl'));
  if (!templateRes.ok) {
    reporter.fail(templateRes.error);
    return;
  }
  const missing = REQUIRED_AGENTS_PLACEHOLDERS.filter(
    (placeholder) => !templateRes.content.includes(placeholder)
  );
  if (missing.length === 0) {
    reporter.pass(`Plantilla templates/AGENTS.md.tmpl contiene los ${REQUIRED_AGENTS_PLACEHOLDERS.length} placeholders requeridos.`);
    return;
  }
  reporter.fail(`Faltan placeholders en templates/AGENTS.md.tmpl: ${missing.join(', ')}`);
}

// 8. Frontmatter válido y sincronizado en ambas skills
function validateSkillFrontmatter(relPath, expectedVersion, reporter) {
  const fileRes = readTextSafe(path.join(ROOT, relPath));
  if (!fileRes.ok) {
    reporter.fail(fileRes.error);
    return false;
  }

  const version = parseSkillVersion(fileRes.content);
  const descMatch = fileRes.content.match(/^description:\s*"(.+)"$/m);
  const descOk = Boolean(descMatch) &&
    descMatch[1].startsWith('Trigger:') &&
    descMatch[1].length <= MAX_SKILL_DESCRIPTION_LEN;

  if (version === expectedVersion && descOk) return true;

  if (version !== expectedVersion) {
    reporter.fail(`${relPath} metadata.version (${version}) != package.json (${expectedVersion})`);
  }
  if (!descMatch) {
    reporter.fail(`${relPath} description debe ser una sola línea entre comillas.`);
  } else if (!descMatch[1].startsWith('Trigger:')) {
    reporter.fail(`${relPath} description debe comenzar con "Trigger:".`);
  } else if (descMatch[1].length > MAX_SKILL_DESCRIPTION_LEN) {
    reporter.fail(`${relPath} description excede ${MAX_SKILL_DESCRIPTION_LEN} caracteres (${descMatch[1].length}).`);
  }
  return false;
}

function checkAllSkillsFrontmatter(expectedVersion, reporter) {
  const allValid = SKILL_PATHS.every((relPath) =>
    validateSkillFrontmatter(relPath, expectedVersion, reporter)
  );
  if (allValid) {
    reporter.pass(`Frontmatter válido y sincronizado (v${expectedVersion}) en ${SKILL_PATHS.join(', ')}.`);
  }
}

// 9. Plantillas requeridas en templates/wiki/
function checkWikiTemplatesExist(reporter) {
  const missing = REQUIRED_WIKI_TEMPLATES.filter(
    (relTmpl) => !fs.existsSync(path.join(ROOT, 'templates', 'wiki', relTmpl))
  );
  if (missing.length === 0) {
    reporter.pass(`Las ${REQUIRED_WIKI_TEMPLATES.length} plantillas de templates/wiki/ existen.`);
    return;
  }
  reporter.fail(`Faltan plantillas en templates/wiki/: ${missing.join(', ')}`);
}

// 10. Hook autocontenido sin imports relativos
function checkSessionHookSelfContained(reporter) {
  const hookRes = readTextSafe(path.join(ROOT, 'src', 'hooks', 'session-start-hook.mjs'));
  if (!hookRes.ok) {
    reporter.fail(hookRes.error);
    return;
  }
  const source = normalizeLf(hookRes.content);
  const hasRelativeStatic = /^\s*(?:import|export)\b[^'"\n]*['"]\.\.?\//m.test(source);
  const hasRelativeDynamic = /\bimport\s*\(\s*['"]\.\.?\//.test(source);
  if (!hasRelativeStatic && !hasRelativeDynamic) {
    reporter.pass('Hook src/hooks/session-start-hook.mjs sin imports relativos.');
    return;
  }
  reporter.fail('src/hooks/session-start-hook.mjs no debe contener imports relativos (./ o ../).');
}

// 11. Paridad de constantes entre src/constants.mjs y src/hooks/session-start-hook.mjs
function extractHookLiteral(hookSource, name) {
  const constMatch = hookSource.match(new RegExp(`const\\s+${name}\\s*=\\s*([^;\\r\\n]+);`));
  if (constMatch) return constMatch[1].trim().replace(/^['"]|['"]$/g, '');
  if (name === 'DEFAULT_REPO') {
    const fallbackMatch = hookSource.match(/meta\?\.repo\s*\|\|\s*['"]([^'"]+)['"]/);
    if (fallbackMatch) return fallbackMatch[1].trim();
  }
  return null;
}

async function checkHookConstantParity(reporter) {
  const hookRes = readTextSafe(path.join(ROOT, 'src', 'hooks', 'session-start-hook.mjs'));
  if (!hookRes.ok) {
    reporter.fail(hookRes.error);
    return;
  }

  let constants;
  try {
    constants = await import('../src/constants.mjs');
  } catch (err) {
    reporter.fail(`No se pudo importar src/constants.mjs: ${err?.message || err}`);
    return;
  }

  const expected = {
    WIKI_MAX_LINES: String(constants.WIKI_MAX_LINES),
    WIKI_MAX_BYTES: String(constants.WIKI_MAX_BYTES),
    WIKI_REPO_DIR: String(constants.WIKI_REPO_DIR),
    SPECS_REPO_DIR: String(constants.SPECS_REPO_DIR),
    DEFAULT_REPO: String(constants.DEFAULT_REPO)
  };

  const mismatches = [];
  for (const [name, expectedVal] of Object.entries(expected)) {
    const hookVal = extractHookLiteral(hookRes.content, name);
    if (hookVal !== expectedVal) {
      mismatches.push(`${name} (constants=${expectedVal}, hook=${hookVal ?? 'ausente'})`);
    }
  }

  if (mismatches.length === 0) {
    reporter.pass(`Paridad de constantes verificada entre constants.mjs y session-start-hook.mjs (${Object.keys(expected).join(', ')}).`);
    return;
  }
  reporter.fail(`Divergencia de constantes en session-start-hook.mjs: ${mismatches.join(', ')}`);
}

// 12. Cero menciones activas a "engram"
async function checkNoActiveEngramMentions(reporter) {
  const hits = [];
  for (const relPath of ENGRAM_CHECK_FILES) {
    const fileRes = readTextSafe(path.join(ROOT, relPath));
    if (!fileRes.ok) {
      hits.push(`${relPath} (archivo faltante)`);
      continue;
    }
    if (/engram/i.test(normalizeLf(fileRes.content))) {
      hits.push(relPath);
    }
  }

  try {
    const { WIKI_AGENTS_BLOCK } = await import('../src/templates.mjs');
    if (typeof WIKI_AGENTS_BLOCK !== 'string' || /engram/i.test(WIKI_AGENTS_BLOCK)) {
      hits.push('src/templates.mjs (WIKI_AGENTS_BLOCK)');
    }
  } catch (err) {
    hits.push(`src/templates.mjs (error al importar: ${err?.message || err})`);
  }

  if (hits.length === 0) {
    reporter.pass('Cero menciones activas a Engram en contratos, plantillas, skill llm-wiki y WIKI_AGENTS_BLOCK.');
    return;
  }
  reporter.fail(`Menciones activas a Engram detectadas en: ${hits.join(', ')}`);
}

// 13. Tokens anti-secretos y quotepath en templates/githooks/pre-commit
function checkPreCommitSecurityTokens(reporter) {
  const fileRes = readTextSafe(path.join(ROOT, 'templates', 'githooks', 'pre-commit'));
  if (!fileRes.ok) {
    reporter.fail(fileRes.error);
    return;
  }
  const content = normalizeLf(fileRes.content);
  const missing = REQUIRED_PRECOMMIT_TOKENS.filter((token) => !content.includes(token));
  if (missing.length === 0) {
    reporter.pass('templates/githooks/pre-commit incluye core.quotepath=false y tokens clave de security-rules.');
    return;
  }
  reporter.fail(`templates/githooks/pre-commit omite tokens requeridos: ${missing.join(', ')}`);
}

// 14. Integridad del plugin sidecar UI exclusivo de Antigravity y 0 dependencias
function checkAntigravityPluginIntegrity(pkg, reporter) {
  const agyPluginDir = path.join(ROOT, 'plugins', 'antigravity');
  const agySidecarDir = path.join(ROOT, SIDECAR_REL_DIR);
  const issues = [];

  if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
    issues.push('package.json debe mantener 0 dependencies.');
  }
  if (pkg.devDependencies && Object.keys(pkg.devDependencies).length > 0) {
    issues.push('package.json debe mantener 0 devDependencies tras migrar a sidecar nativo.');
  }

  const pluginJsonRes = readJsonSafe(path.join(agyPluginDir, 'plugin.json'));
  if (!pluginJsonRes.ok) {
    issues.push(pluginJsonRes.error);
  } else if (pluginJsonRes.data?.version !== pkg.version) {
    issues.push(
      `plugins/antigravity/plugin.json version (${pluginJsonRes.data?.version}) != package.json (${pkg.version})`
    );
  }

  if (!fs.existsSync(path.join(agyPluginDir, 'assets', 'logo.svg'))) {
    issues.push('Falta plugins/antigravity/assets/logo.svg');
  }

  const sidecarJsonRes = readJsonSafe(path.join(agySidecarDir, 'sidecar.json'));
  if (!sidecarJsonRes.ok) {
    issues.push(sidecarJsonRes.error);
  } else {
    const sidecarCfg = sidecarJsonRes.data;
    const hasAuxPane = Array.isArray(sidecarCfg?.ui_config?.views) &&
      sidecarCfg.ui_config.views.some((view) => view?.entrypoint === 'SIDECAR_UI_ENTRYPOINT_AUX_PANE');
    if (sidecarCfg?.has_web_ui !== true || !hasAuxPane) {
      issues.push('sidecar.json debe declarar has_web_ui: true y un view SIDECAR_UI_ENTRYPOINT_AUX_PANE.');
    }
  }

  for (const asset of REQUIRED_SIDECAR_ASSETS) {
    if (!fs.existsSync(path.join(agySidecarDir, asset))) {
      issues.push(`Falta ${SIDECAR_REL_DIR}/${asset}`);
    }
  }

  if (issues.length === 0) {
    reporter.pass('Plugin sidecar UI exclusivo de Antigravity válido y 0 dependencias en package.json.');
    return;
  }
  for (const issue of issues) reporter.fail(issue);
}

async function main() {
  const reporter = createReporter();
  const pkgRes = readJsonSafe(path.join(ROOT, 'package.json'));
  if (!pkgRes.ok) {
    reporter.fail(pkgRes.error);
  }
  const pkg = pkgRes.ok ? pkgRes.data : { version: '', files: [] };

  checkJsSyntax(reporter);
  checkHookLineEndings(reporter);
  checkHookParity(reporter);
  checkContractParity(reporter);
  checkVersionSync(pkg, reporter);
  checkPackageFilesExist(pkg, reporter);
  checkAgentsTemplatePlaceholders(reporter);
  checkAllSkillsFrontmatter(pkg.version, reporter);
  checkWikiTemplatesExist(reporter);
  checkSessionHookSelfContained(reporter);
  await checkHookConstantParity(reporter);
  await checkNoActiveEngramMentions(reporter);
  checkPreCommitSecurityTokens(reporter);
  checkAntigravityPluginIntegrity(pkg, reporter);

  console.log('Verificación estática skill-workflow (npm run check):');
  for (const msg of reporter.passed) console.log(`  [OK] ${msg}`);
  for (const msg of reporter.errors) console.error(`  [FAIL] ${msg}`);

  process.exit(reporter.errors.length > 0 ? 1 : 0);
}

await main();
