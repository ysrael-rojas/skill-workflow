import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ALL_SKILLS, PACKAGE_NAME, WIKI_TEMPLATE_FILES } from '../constants.mjs';
import { detectProjectProfile } from '../detect.mjs';
import {
  inspectGitStatus,
  inspectWorkingTree,
  listTrackedSensitiveFiles
} from '../git.mjs';
import { normalizeLf } from '../templates.mjs';
import {
  createGuideTheme,
  detectDefaultShell,
  formatShellCommands,
  shouldUseColor
} from '../ui.mjs';
import { checkForUpdates, readJsonIfExists } from '../update-check.mjs';
import { readVerifyCache } from '../verify.mjs';
import { lintProjectWiki, resolveProjectWiki } from '../wiki.mjs';
import {
  addAgentsPlaceholderCheck,
  addBranchSyncCheck,
  addGitHubRemoteAndProtectionChecks,
  addGitignoreSecretsCheck,
  createCheckCollector,
  renderChecksAndRecommendations
} from './_shared/checks.mjs';
import { readProjectManifest } from './_shared/project-files.mjs';

const TEST_MAX_BUFFER_BYTES = 10 * 1024 * 1024;
const SKILL_VERSION_REGEX = /^\s*version:\s*"?([^"\r\n]+)"?\s*$/m;

function checkSkillVersionParity(skillMdPath, displayName, expectedVersion) {
  if (!fs.existsSync(skillMdPath)) {
    return `Falta ${displayName}`;
  }
  const content = fs.readFileSync(skillMdPath, 'utf8');
  const match = content.match(SKILL_VERSION_REGEX);
  const found = match ? match[1].trim() : null;
  if (found !== expectedVersion) {
    return `${displayName} metadata.version (${found || 'ausente'}) != package.json (${expectedVersion})`;
  }
  return null;
}

function checkContractParity(cwd) {
  const issues = [];
  const rootContractPath = path.join(cwd, 'CONTRACT.md');
  if (!fs.existsSync(rootContractPath)) return issues;

  const rootNorm = normalizeLf(fs.readFileSync(rootContractPath, 'utf8'));
  const skillContractPath = path.join(cwd, 'skills', 'skill-workflow', 'references', 'contract.md');
  if (!fs.existsSync(skillContractPath)) {
    issues.push('Falta skills/skill-workflow/references/contract.md');
  } else if (rootNorm !== normalizeLf(fs.readFileSync(skillContractPath, 'utf8'))) {
    issues.push('CONTRACT.md difiere de skills/skill-workflow/references/contract.md');
  }

  const localContractPath = path.join(cwd, '.agents', 'rules', 'contract.md');
  if (fs.existsSync(localContractPath) && rootNorm !== normalizeLf(fs.readFileSync(localContractPath, 'utf8'))) {
    issues.push('CONTRACT.md difiere de .agents/rules/contract.md');
  }
  return issues;
}

function checkSkillWorkflowRepoParity(cwd, pkg) {
  const issues = [];
  for (const skillName of ALL_SKILLS) {
    const relPath = path.join('skills', skillName, 'SKILL.md');
    const issue = checkSkillVersionParity(path.join(cwd, relPath), relPath.replace(/\\/g, '/'), pkg.version);
    if (issue) issues.push(issue);
  }

  issues.push(...checkContractParity(cwd));

  const changelogPath = path.join(cwd, 'CHANGELOG.md');
  if (!fs.existsSync(changelogPath)) {
    issues.push('Falta CHANGELOG.md');
  } else if (!fs.readFileSync(changelogPath, 'utf8').includes(`## [${pkg.version}]`)) {
    issues.push(`CHANGELOG.md no contiene entrada para ## [${pkg.version}]`);
  }

  for (const tmplName of WIKI_TEMPLATE_FILES) {
    if (!fs.existsSync(path.join(cwd, 'templates', 'wiki', tmplName))) {
      issues.push(`Falta plantilla templates/wiki/${tmplName}`);
    }
  }
  return issues;
}

function runProjectTests(cwd) {
  const testCmd = String(detectProjectProfile(cwd)?.testCmd || '').trim();
  const isPlaceholder =
    !testCmd ||
    testCmd.toUpperCase() === 'N/A' ||
    /^<comando\b/i.test(testCmd) ||
    /\(o\s+configurar\b/i.test(testCmd);

  if (isPlaceholder) {
    return {
      status: 'WARN',
      detail: `No se detectó un comando de tests automático para este proyecto (${testCmd || 'N/A'}).`,
      recommendation: null
    };
  }

  const spawnOptions = {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: TEST_MAX_BUFFER_BYTES
  };
  const res = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', testCmd], spawnOptions)
    : spawnSync('sh', ['-c', testCmd], spawnOptions);

  if (res.error) {
    return {
      status: 'FAIL',
      detail: `No se pudo ejecutar "${testCmd}" (${res.error.message}).`,
      recommendation: testCmd
    };
  }
  if (res.status === 0) {
    return {
      status: 'OK',
      detail: `Suite de tests (${testCmd}) pasó en verde.`,
      recommendation: null
    };
  }
  return {
    status: 'FAIL',
    detail: `${testCmd} falló (exit code ${res.status ?? 'desconocido'}). Ejecuta "${testCmd}" para ver el detalle.`,
    recommendation: testCmd
  };
}

function collectReleaseGitChecks(collector, git, { cwd, shell, online }) {
  if (!git.gitAvailable) {
    collector.add('FAIL', 'git-repo', 'Git no está instalado o no está disponible en PATH.');
    return;
  }
  if (!git.isRepo) {
    collector.add('FAIL', 'git-repo', 'La carpeta no es un repositorio Git.', 'swf init --init-git');
    return;
  }
  if (!git.hasCommits) {
    collector.add(
      'FAIL',
      'git-repo',
      'El repositorio Git aún no tiene commits.',
      formatShellCommands(['git add .', 'git commit -m "chore: initial commit"'], shell)
    );
    return;
  }

  collector.add('OK', 'git-repo', 'Repositorio Git válido con commits.');

  const branch = git.currentBranch;
  const isReleaseSource = branch === 'dev' || Boolean(branch && branch.startsWith('hotfix/'));
  if (isReleaseSource) {
    collector.add('OK', 'release-branch', `Rama de origen válida: "${branch}".`);
  } else {
    collector.add(
      'FAIL',
      'release-branch',
      `Rama activa "${branch || 'DETACHED HEAD'}" no es válida para liberar a main (usa "dev" o "hotfix/*").`,
      'git switch dev'
    );
  }

  if (git.hasDev && git.hasMain) {
    addBranchSyncCheck(collector, cwd, shell);
  }

  const wt = inspectWorkingTree(cwd);
  if (wt.files.length === 0) {
    collector.add('OK', 'working-tree', 'Árbol de trabajo limpio (sin cambios sin commitear).');
  } else {
    collector.add('FAIL', 'working-tree', `Hay ${wt.files.length} archivo(s) con cambios sin commitear.`, 'swf guide commit');
  }

  addGitHubRemoteAndProtectionChecks(collector, git, { online });
  addGitignoreSecretsCheck(collector, cwd);

  const trackedResult = listTrackedSensitiveFiles(cwd);
  if (!trackedResult.ok) {
    collector.add(
      'FAIL',
      'sensitive-files',
      `No se pudo verificar archivos sensibles trackeados (${trackedResult.error}).`,
      'git status'
    );
  } else if (trackedResult.files.length > 0) {
    collector.add(
      'FAIL',
      'sensitive-files',
      `Se detectaron archivos sensibles trackeados en Git: ${trackedResult.files.join(', ')}.`,
      `git rm --cached "${trackedResult.files[0]}"`
    );
  } else {
    collector.add('OK', 'sensitive-files', 'Sin archivos sensibles (.env, *.key, *.pem) trackeados.');
  }
}

async function collectReleaseVersionAndWikiChecks(collector, { cwd, flags, online }) {
  const pkg = readJsonIfExists(path.join(cwd, 'package.json'));
  const manifestState = readProjectManifest(cwd);
  if (manifestState.status === 'corrupted') {
    collector.add(
      'FAIL',
      'manifest',
      `El manifiesto ${manifestState.path} contiene JSON inválido (${manifestState.error}). Repáralo antes de liberar.`,
      manifestState.path
    );
  }

  const manifest = manifestState.status === 'ok' ? manifestState.data : null;
  const versionIssues = [];
  if (pkg?.name === PACKAGE_NAME && pkg?.version) {
    if (manifest?.version && pkg.version !== manifest.version) {
      versionIssues.push(`.agents/skill-workflow.json (${manifest.version}) != package.json (${pkg.version})`);
    }
    versionIssues.push(...checkSkillWorkflowRepoParity(cwd, pkg));
  }

  if (versionIssues.length > 0) {
    collector.add('FAIL', 'version-sync', `Desfase detectado: ${versionIssues.join(' | ')}`, 'npm run check');
  } else {
    const updateInfo = await checkForUpdates({
      cwd,
      homeDir: flags.home,
      repoOverride: flags.repo,
      forceRefresh: online
    });
    if (updateInfo.hasAnyUpdate) {
      const rec = updateInfo.hasProjectUpdate ? 'swf update' : 'swf install-global';
      collector.add('WARN', 'version-sync', updateInfo.message, rec);
    } else {
      collector.add('OK', 'version-sync', 'Versiones del proyecto y contrato sincronizadas.');
    }
  }

  const resolvedWiki = resolveProjectWiki(cwd, flags.home);
  if (!resolvedWiki.active) return;

  const lintResult = lintProjectWiki(cwd, flags.home);
  const hasSecrets = lintResult.stats.secrets > 0 || lintResult.checks.some((check) => check.id === 'secret-detected');
  if (hasSecrets) {
    collector.add('FAIL', 'wiki-lint', `Se detectaron ${lintResult.stats.secrets} posible(s) secreto(s) en la wiki.`, 'swf wiki lint');
  } else if (lintResult.checks.length > 0) {
    collector.add(
      'WARN',
      'wiki-lint',
      `LLM Wiki con ${lintResult.checks.length} incidencia(s) no bloqueante(s) (revisa links, páginas huérfanas o obsolescencia).`,
      'swf wiki lint'
    );
  } else {
    collector.add('OK', 'wiki-lint', `LLM Wiki (${resolvedWiki.mode}) auditada sin incidencias.`);
  }
}

export async function collectReleaseData(flags = {}, cwd = process.cwd()) {
  const online = Boolean(flags.online);
  const shouldRunTests = Boolean(flags['run-tests']);
  const shell = detectDefaultShell();
  const collector = createCheckCollector();
  const git = inspectGitStatus(cwd);

  collectReleaseGitChecks(collector, git, { cwd, shell, online });
  addAgentsPlaceholderCheck(collector, cwd, {
    missingDetail: 'No se encontró AGENTS.md en la raíz del proyecto.',
    placeholderDetail: 'AGENTS.md aún contiene placeholders <comando ...> sin completar.',
    placeholderRec: 'Revisa y completa AGENTS.md antes de liberar'
  });
  await collectReleaseVersionAndWikiChecks(collector, { cwd, flags, online });

  if (shouldRunTests) {
    const testResult = runProjectTests(cwd);
    collector.add(testResult.status, 'tests', testResult.detail, testResult.recommendation);
  } else {
    const cache = readVerifyCache(cwd);
    if (cache.fresh && cache.status === 'OK') {
      collector.add('OK', 'tests', `Último swf verify pasó en verde para el estado actual (${cache.record.timestamp}).`);
    } else if (cache.fresh && cache.status === 'FAIL') {
      collector.add(
        'FAIL',
        'tests',
        'Último swf verify falló para el estado actual. Corrige los errores y vuelve a ejecutar "swf verify".',
        'swf verify'
      );
    } else {
      collector.add(
        'WARN',
        'tests',
        'Sin evidencia fresca de pruebas para el estado actual (NOT RUN). Ejecuta "swf verify" o usa "--run-tests".',
        'swf verify'
      );
    }
  }

  return {
    ok: !collector.hasFail(),
    mode: 'release-check',
    checks: collector.checks,
    recommendations: collector.getUniqueRecommendations()
  };
}

export async function runReleaseCheck(flags = {}, cwd = process.cwd()) {
  const result = await collectReleaseData(flags, cwd);
  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(theme.header('Verificación pre-release (dev → main):'));
  for (const line of renderChecksAndRecommendations(result.checks, [], theme)) {
    console.log(line);
  }
  if (result.recommendations.length > 0) {
    console.log('');
    console.log(theme.header('Comandos recomendados para corregir avisos:'));
    for (const cmd of result.recommendations) {
      console.log(`  ${theme.cmd(cmd)}`);
    }
  }

  console.log('');
  if (!result.ok) {
    console.log(theme.danger('Release bloqueado: corrige los ítems [FAIL] antes de abrir PR hacia main.'));
    return 1;
  }
  console.log(theme.ok('Listo para preparar Pull Request hacia main:'));
  console.log(`  ${theme.cmd('swf guide pr --base main')}`);
  console.log(
    theme.dim('  Incluye también el bloque [POST-MERGE] (tag y alineación main -> dev) para ejecutar tras el Merge en GitHub.')
  );
  return 0;
}

export async function runRelease(flags = {}, cwd = process.cwd()) {
  return runReleaseCheck(flags, cwd);
}
