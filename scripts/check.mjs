import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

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

const errors = [];
const ok = [];

function pass(message) {
  ok.push(message);
}

function fail(message) {
  errors.push(message);
}

function collectFiles(dir, predicate, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, predicate, results);
    } else if (predicate(full, entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function rel(filePath) {
  return path.relative(ROOT, filePath).replace(/\\/g, '/');
}

function normalizeLf(text) {
  return text.replace(/\r\n/g, '\n');
}

// 1. Sintaxis de todos los archivos .mjs (node --check)
const mjsFiles = [];
for (const subdir of ['bin', 'src', 'test', 'scripts', 'plugins/antigravity/sidecars/swf_panel']) {
  collectFiles(path.join(ROOT, subdir), (full) => full.endsWith('.mjs'), mjsFiles);
}
let syntaxFailures = 0;
for (const file of mjsFiles) {
  const res = spawnSync(process.execPath, ['--check', file], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  if (res.status !== 0) {
    syntaxFailures += 1;
    fail(`Error de sintaxis en ${rel(file)}: ${(res.stderr || res.stdout).trim()}`);
  }
}
if (syntaxFailures === 0) {
  pass(`Sintaxis verificada en ${mjsFiles.length} archivo(s) .mjs.`);
}

// 2. Finales de línea LF en hooks (.githooks/ y templates/githooks/)
const hookDirs = [path.join(ROOT, '.githooks'), path.join(ROOT, 'templates', 'githooks')];
let hookFilesChecked = 0;
let hookLfFailures = 0;
for (const dir of hookDirs) {
  const files = collectFiles(dir, () => true);
  for (const file of files) {
    hookFilesChecked += 1;
    const raw = fs.readFileSync(file, 'utf8');
    if (raw.includes('\r\n')) {
      hookLfFailures += 1;
      fail(`Final de línea CRLF detectado en hook: ${rel(file)}`);
    }
  }
}
if (hookLfFailures === 0) {
  pass(`Finales de línea LF verificados en ${hookFilesChecked} archivo(s) de hooks.`);
}

// 2b. Paridad entre .githooks/ y templates/githooks/
const hookParityNames = ['pre-commit', 'pre-push'];
let hookParityFailures = 0;
for (const name of hookParityNames) {
  const activePath = path.join(ROOT, '.githooks', name);
  const templatePath = path.join(ROOT, 'templates', 'githooks', name);
  const activeRaw = normalizeLf(fs.readFileSync(activePath, 'utf8'));
  const templateRaw = normalizeLf(fs.readFileSync(templatePath, 'utf8'));
  if (activeRaw !== templateRaw) {
    hookParityFailures += 1;
    fail(`.githooks/${name} difiere de templates/githooks/${name}`);
  }
}
if (hookParityFailures === 0) {
  pass(`Paridad de hooks verificada (${hookParityNames.join(', ')}).`);
}

// 3. Paridad de contratos (CONTRACT.md, references/contract.md, .agents/rules/contract.md)
const rootContractPath = path.join(ROOT, 'CONTRACT.md');
const skillContractPath = path.join(ROOT, 'skills', 'skill-workflow', 'references', 'contract.md');
const localContractPath = path.join(ROOT, '.agents', 'rules', 'contract.md');

const rootContract = normalizeLf(fs.readFileSync(rootContractPath, 'utf8'));
const skillContract = normalizeLf(fs.readFileSync(skillContractPath, 'utf8'));
const localContract = normalizeLf(fs.readFileSync(localContractPath, 'utf8'));

if (rootContract === skillContract && rootContract === localContract) {
  pass('Copias de CONTRACT.md sincronizadas (raíz, skill y .agents/rules/).');
} else {
  if (rootContract !== skillContract) {
    fail('CONTRACT.md difiere de skills/skill-workflow/references/contract.md');
  }
  if (rootContract !== localContract) {
    fail('CONTRACT.md difiere de .agents/rules/contract.md');
  }
}

// 4. Sincronización de versiones (package.json, SKILL.md, .agents/skill-workflow.json, CHANGELOG.md)
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version)) {
  fail(`package.json version inválida: "${pkg.version}"`);
}

const skillMd = fs.readFileSync(path.join(ROOT, 'skills', 'skill-workflow', 'SKILL.md'), 'utf8');
const skillVersionMatch = skillMd.match(/^\s*version:\s*"?([^"\r\n]+)"?\s*$/m);
const skillVersion = skillVersionMatch ? skillVersionMatch[1].trim() : null;

const manifest = JSON.parse(
  fs.readFileSync(path.join(ROOT, '.agents', 'skill-workflow.json'), 'utf8')
);

const changelogPath = path.join(ROOT, 'CHANGELOG.md');
const changelogExists = fs.existsSync(changelogPath);
const changelogHasVersion =
  changelogExists && fs.readFileSync(changelogPath, 'utf8').includes(`## [${pkg.version}]`);

if (skillVersion === pkg.version && manifest.version === pkg.version && changelogHasVersion) {
  pass(`Versión v${pkg.version} sincronizada en package.json, SKILL.md, manifiesto y CHANGELOG.md.`);
} else {
  if (skillVersion !== pkg.version) {
    fail(`SKILL.md metadata.version (${skillVersion}) != package.json (${pkg.version})`);
  }
  if (manifest.version !== pkg.version) {
    fail(`.agents/skill-workflow.json version (${manifest.version}) != package.json (${pkg.version})`);
  }
  if (!changelogExists) {
    fail('Falta CHANGELOG.md en la raíz del proyecto.');
  } else if (!changelogHasVersion) {
    fail(`CHANGELOG.md no contiene entrada "## [${pkg.version}]".`);
  }
}

// 5. Verificar que todas las entradas de package.json "files" existan
const missingFiles = [];
for (const entry of pkg.files || []) {
  if (!fs.existsSync(path.join(ROOT, entry))) {
    missingFiles.push(entry);
  }
}
if (missingFiles.length === 0) {
  pass(`Todas las entradas de package.json "files" existen (${(pkg.files || []).length}).`);
} else {
  fail(`Entradas inexistentes en package.json "files": ${missingFiles.join(', ')}`);
}

// 6. Consistencia de placeholders en templates/AGENTS.md.tmpl
const agentsTemplate = fs.readFileSync(path.join(ROOT, 'templates', 'AGENTS.md.tmpl'), 'utf8');
const missingPlaceholders = REQUIRED_AGENTS_PLACEHOLDERS.filter(
  (placeholder) => !agentsTemplate.includes(placeholder)
);
if (missingPlaceholders.length === 0) {
  pass(`Plantilla templates/AGENTS.md.tmpl contiene los ${REQUIRED_AGENTS_PLACEHOLDERS.length} placeholders requeridos.`);
} else {
  fail(`Faltan placeholders en templates/AGENTS.md.tmpl: ${missingPlaceholders.join(', ')}`);
}

// 7. Auditoría de skills/llm-wiki/SKILL.md
const wikiSkillPath = path.join(ROOT, 'skills', 'llm-wiki', 'SKILL.md');
if (!fs.existsSync(wikiSkillPath)) {
  fail('Falta skills/llm-wiki/SKILL.md.');
} else {
  const wikiSkillMd = fs.readFileSync(wikiSkillPath, 'utf8');
  const wikiVerMatch = wikiSkillMd.match(/^\s*version:\s*"?([^"\r\n]+)"?\s*$/m);
  const wikiVersion = wikiVerMatch ? wikiVerMatch[1].trim() : null;
  const wikiDescMatch = wikiSkillMd.match(/^description:\s*"(.+)"$/m);
  const wikiDescOk =
    Boolean(wikiDescMatch) &&
    wikiDescMatch[1].startsWith('Trigger:') &&
    wikiDescMatch[1].length <= 250;

  if (wikiVersion === pkg.version && wikiDescOk) {
    pass(`Skill skills/llm-wiki/SKILL.md válida y sincronizada (v${pkg.version}).`);
  } else {
    if (wikiVersion !== pkg.version) {
      fail(`skills/llm-wiki/SKILL.md metadata.version (${wikiVersion}) != package.json (${pkg.version})`);
    }
    if (!wikiDescMatch) {
      fail('skills/llm-wiki/SKILL.md description debe ser una sola línea entre comillas.');
    } else if (!wikiDescMatch[1].startsWith('Trigger:')) {
      fail('skills/llm-wiki/SKILL.md description debe comenzar con "Trigger:".');
    } else if (wikiDescMatch[1].length > 250) {
      fail(`skills/llm-wiki/SKILL.md description excede 250 caracteres (${wikiDescMatch[1].length}).`);
    }
  }
}

// 8. Plantillas requeridas en templates/wiki/
const missingWikiTemplates = REQUIRED_WIKI_TEMPLATES.filter(
  (relTmpl) => !fs.existsSync(path.join(ROOT, 'templates', 'wiki', relTmpl))
);
if (missingWikiTemplates.length === 0) {
  pass(`Las ${REQUIRED_WIKI_TEMPLATES.length} plantillas de templates/wiki/ existen.`);
} else {
  fail(`Faltan plantillas en templates/wiki/: ${missingWikiTemplates.join(', ')}`);
}

// 9. Hook autocontenido sin imports relativos (src/hooks/session-start-hook.mjs)
const sessionHookPath = path.join(ROOT, 'src', 'hooks', 'session-start-hook.mjs');
if (!fs.existsSync(sessionHookPath)) {
  fail('Falta src/hooks/session-start-hook.mjs.');
} else {
  const hookSource = normalizeLf(fs.readFileSync(sessionHookPath, 'utf8'));
  const hasRelativeStatic = /^\s*(?:import|export)\b[^'"\n]*['"]\.\.?\//m.test(hookSource);
  const hasRelativeDynamic = /\bimport\s*\(\s*['"]\.\.?\//.test(hookSource);
  if (!hasRelativeStatic && !hasRelativeDynamic) {
    pass('Hook src/hooks/session-start-hook.mjs sin imports relativos.');
  } else {
    fail('src/hooks/session-start-hook.mjs no debe contener imports relativos (./ o ../).');
  }
}

// 11. Cero menciones activas a "engram" en contratos, plantillas, skill llm-wiki y WIKI_AGENTS_BLOCK
const engramCheckFiles = [
  'CONTRACT.md',
  '.agents/rules/contract.md',
  'skills/skill-workflow/references/contract.md',
  'templates/AGENTS.md.tmpl',
  'skills/llm-wiki/SKILL.md',
  'skills/llm-wiki/references/schema.md'
];
const engramHits = [];
for (const relPath of engramCheckFiles) {
  const absPath = path.join(ROOT, relPath);
  if (!fs.existsSync(absPath)) {
    engramHits.push(`${relPath} (archivo faltante)`);
    continue;
  }
  const content = normalizeLf(fs.readFileSync(absPath, 'utf8'));
  if (/engram/i.test(content)) {
    engramHits.push(relPath);
  }
}
try {
  const { WIKI_AGENTS_BLOCK } = await import('../src/templates.mjs');
  if (typeof WIKI_AGENTS_BLOCK !== 'string' || /engram/i.test(WIKI_AGENTS_BLOCK)) {
    engramHits.push('src/templates.mjs (WIKI_AGENTS_BLOCK)');
  }
} catch (err) {
  engramHits.push(`src/templates.mjs (error al importar: ${err?.message || err})`);
}
if (engramHits.length === 0) {
  pass('Cero menciones activas a Engram en contratos, plantillas, skill llm-wiki y WIKI_AGENTS_BLOCK.');
} else {
  fail(`Menciones activas a Engram detectadas en: ${engramHits.join(', ')}`);
}

// 12. Paridad mínima anti-secretos y quotepath en templates/githooks/pre-commit
const preCommitTemplatePath = path.join(ROOT, 'templates', 'githooks', 'pre-commit');
if (!fs.existsSync(preCommitTemplatePath)) {
  fail('Falta templates/githooks/pre-commit.');
} else {
  const preCommitContent = normalizeLf(fs.readFileSync(preCommitTemplatePath, 'utf8'));
  const requiredTokens = ['-c core.quotepath=false', 'whsec_', 'npm_', '://'];
  const missingTokens = requiredTokens.filter((token) => !preCommitContent.includes(token));
  if (missingTokens.length === 0) {
    pass('templates/githooks/pre-commit incluye core.quotepath=false y tokens clave de security-rules.');
  } else {
    fail(`templates/githooks/pre-commit omite tokens requeridos: ${missingTokens.join(', ')}`);
  }
}

// 13. Validación estática del plugin sidecar UI exclusivo de Antigravity (y 0 dependencias)
const agyPluginDir = path.join(ROOT, 'plugins', 'antigravity');
const agySidecarDir = path.join(agyPluginDir, 'sidecars', 'swf_panel');
const agyPluginIssues = [];
const agyPluginJsonPath = path.join(agyPluginDir, 'plugin.json');
const agyLogoPath = path.join(agyPluginDir, 'assets', 'logo.svg');
const agySidecarJsonPath = path.join(agySidecarDir, 'sidecar.json');
const requiredSidecarAssets = ['package.json', 'main.mjs', 'server-core.mjs', 'index.html', 'styles.css', 'app.js'];

if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
  agyPluginIssues.push('package.json debe mantener 0 dependencies.');
}
if (pkg.devDependencies && Object.keys(pkg.devDependencies).length > 0) {
  agyPluginIssues.push('package.json debe mantener 0 devDependencies tras migrar a sidecar nativo.');
}

if (!fs.existsSync(agyPluginJsonPath)) {
  agyPluginIssues.push('Falta plugins/antigravity/plugin.json');
} else {
  try {
    const agyPluginMeta = JSON.parse(fs.readFileSync(agyPluginJsonPath, 'utf8'));
    if (agyPluginMeta.version !== pkg.version) {
      agyPluginIssues.push(
        `plugins/antigravity/plugin.json version (${agyPluginMeta.version}) != package.json (${pkg.version})`
      );
    }
  } catch (err) {
    agyPluginIssues.push(`plugins/antigravity/plugin.json inválido: ${err?.message || err}`);
  }
}

if (!fs.existsSync(agyLogoPath)) {
  agyPluginIssues.push('Falta plugins/antigravity/assets/logo.svg');
}

if (!fs.existsSync(agySidecarJsonPath)) {
  agyPluginIssues.push('Falta plugins/antigravity/sidecars/swf_panel/sidecar.json');
} else {
  try {
    const sidecarCfg = JSON.parse(fs.readFileSync(agySidecarJsonPath, 'utf8'));
    const hasAuxPane = Array.isArray(sidecarCfg?.ui_config?.views) &&
      sidecarCfg.ui_config.views.some((v) => v?.entrypoint === 'SIDECAR_UI_ENTRYPOINT_AUX_PANE');
    if (sidecarCfg.has_web_ui !== true || !hasAuxPane) {
      agyPluginIssues.push('sidecar.json debe declarar has_web_ui: true y un view SIDECAR_UI_ENTRYPOINT_AUX_PANE.');
    }
  } catch (err) {
    agyPluginIssues.push(`sidecar.json inválido: ${err?.message || err}`);
  }
}

for (const asset of requiredSidecarAssets) {
  if (!fs.existsSync(path.join(agySidecarDir, asset))) {
    agyPluginIssues.push(`Falta plugins/antigravity/sidecars/swf_panel/${asset}`);
  }
}

if (agyPluginIssues.length === 0) {
  pass('Plugin sidecar UI exclusivo de Antigravity válido y 0 dependencias en package.json.');
} else {
  for (const issue of agyPluginIssues) fail(issue);
}

console.log('Verificación estática skill-workflow (npm run check):');
for (const msg of ok) {
  console.log(`  [OK] ${msg}`);
}
for (const msg of errors) {
  console.error(`  [FAIL] ${msg}`);
}

process.exit(errors.length > 0 ? 1 : 0);
