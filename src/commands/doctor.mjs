import fs from 'node:fs';
import path from 'node:path';
import { BLOCK_START_PREFIX, CORE_SKILLS, PACKAGE_VERSION, getGlobalPaths } from '../constants.mjs';
import { inspectGitStatus, isProtectedBranch } from '../git.mjs';
import {
  createGuideTheme,
  detectDefaultShell,
  formatShellCommands,
  shouldUseColor
} from '../ui.mjs';
import { checkForUpdates, readJsonIfExists } from '../update-check.mjs';
import { lintProjectWiki, listOrphanedRegistryEntries, resolveProjectWiki } from '../wiki.mjs';
import {
  addAgentsPlaceholderCheck,
  addBranchSyncCheck,
  addGitHubRemoteAndProtectionChecks,
  addGitignoreSecretsCheck,
  createCheckCollector,
  renderChecksAndRecommendations
} from './_shared/checks.mjs';
import { readProjectManifest } from './_shared/project-files.mjs';
import { runReleaseCheck } from './release.mjs';
import { getAntigravityUiStatus } from './ui.mjs';

function collectGitChecks(collector, git, { cwd, shell, online }) {
  if (!git.gitAvailable) {
    collector.add('FAIL', 'git', 'Git no está instalado o no está disponible en PATH.');
    return;
  }
  if (!git.isRepo) {
    collector.add(
      'FAIL',
      'git-repo',
      'La carpeta no es un repositorio Git. Ejecuta "git init -b main" o "skill-workflow init --init-git".',
      'swf init --init-git'
    );
    return;
  }

  collector.add('OK', 'git-repo', 'Repositorio Git detectado.');
  if (!git.hasCommits) {
    collector.add(
      'WARN',
      'git-commits',
      'El repo aún no tiene commits; crea el primer commit y luego la rama "dev".',
      formatShellCommands(['git add .', 'git commit -m "chore: initial commit"'], shell)
    );
  } else if (!git.hasDev) {
    collector.add('WARN', 'branch-dev', 'No existe la rama "dev". Créala con "git switch -c dev".', 'git switch -c dev');
  } else {
    collector.add('OK', 'branch-dev', 'Rama "dev" presente.');
  }

  if (isProtectedBranch(git.currentBranch)) {
    if (git.hasCommits) {
      collector.add('FAIL', 'active-branch', `Rama activa es "${git.currentBranch}". Cambia a "dev" antes de editar.`, 'git switch dev');
    } else {
      collector.add('WARN', 'active-branch', `Rama inicial es "${git.currentBranch}" (sin commits todavía).`);
    }
  } else if (git.currentBranch) {
    collector.add('OK', 'active-branch', `Rama activa: "${git.currentBranch}".`);
  } else if (git.hasCommits) {
    collector.add(
      'WARN',
      'active-branch',
      'El repositorio está en estado DETACHED HEAD (sin rama activa). Cambia a "dev" antes de editar.',
      'git switch dev'
    );
  }

  if (git.hasCommits && git.hasDev && git.hasMain) {
    addBranchSyncCheck(collector, cwd, shell);
  }
  addGitHubRemoteAndProtectionChecks(collector, git, { online });
  addGitignoreSecretsCheck(collector, cwd);
}

function collectLayerAndDocsChecks(collector, git, { cwd, paths }) {
  const hasLocalContract = fs.existsSync(path.join(cwd, '.agents', 'rules', 'contract.md'));
  const hasGlobalContract = fs.existsSync(paths.geminiAgentsMd) &&
    fs.readFileSync(paths.geminiAgentsMd, 'utf8').includes(BLOCK_START_PREFIX);
  if (hasLocalContract || hasGlobalContract) {
    const scope = [hasLocalContract ? 'local' : null, hasGlobalContract ? 'global' : null]
      .filter(Boolean)
      .join(' + ');
    collector.add('OK', 'layer-a', `Capa A activa (${scope}).`);
  } else {
    collector.add('WARN', 'layer-a', 'No se detectó Capa A ni global ni local. Ejecuta "install-global" o "init".', 'swf install-global');
  }

  addAgentsPlaceholderCheck(collector, cwd, {
    missingDetail: 'No existe AGENTS.md en la raíz del proyecto (opcional si usas solo regla global).',
    placeholderDetail: 'AGENTS.md existe, pero contiene placeholders <comando ...> sin completar.',
    placeholderRec: 'Revisa y completa los placeholders en AGENTS.md'
  });

  if (fs.existsSync(path.join(cwd, 'docs', 'registro-cambios.md'))) {
    collector.add('OK', 'changelog', 'docs/registro-cambios.md presente.');
  } else {
    collector.add('WARN', 'changelog', 'No existe docs/registro-cambios.md.', 'swf init');
  }

  if (git.isRepo) {
    const hasPreCommit = fs.existsSync(path.join(cwd, '.githooks', 'pre-commit'));
    if (git.hasHusky) {
      collector.add('WARN', 'git-hooks', 'Proyecto usa Husky (.husky/). Verifica manualmente que proteja commits en main.');
    } else if (git.hooksPath === '.githooks' && hasPreCommit) {
      collector.add('OK', 'git-hooks', 'Hooks .githooks/ activos (core.hooksPath = .githooks).');
    } else {
      collector.add(
        'WARN',
        'git-hooks',
        'Hooks .githooks/ no están activos en este repo (ejecuta "init" o "git config core.hooksPath .githooks").',
        hasPreCommit ? 'git config core.hooksPath .githooks' : 'swf init'
      );
    }
  }

  const manifestState = readProjectManifest(cwd);
  if (manifestState.status === 'corrupted') {
    collector.add(
      'FAIL',
      'manifest',
      `El manifiesto ${manifestState.path} contiene JSON inválido (${manifestState.error}). Repáralo antes de continuar.`,
      manifestState.path
    );
  }
  const manifest = manifestState.status === 'ok' ? manifestState.data : null;
  collector.add(
    'OK',
    'git-guide',
    manifest?.gitGuide === true
      ? 'Modo guía Git activo (gitGuide: true).'
      : 'Modo guía Git apagado por defecto (activa con "swf guide on" o usa "swf guide" bajo demanda).'
  );
}

function collectWikiChecks(collector, { cwd, flags, paths, globalMeta }) {
  const wiki = resolveProjectWiki(cwd, flags.home);
  if (!wiki.mode) {
    collector.add('OK', 'wiki', 'desactivada (opcional; activa con "swf wiki init").');
  } else if (!wiki.active) {
    collector.add('OK', 'wiki', `configurada en modo ${wiki.mode}, pero desactivada (activa con "swf wiki on").`);
  } else if (!wiki.indexPath || !fs.existsSync(wiki.indexPath)) {
    collector.add(
      'WARN',
      'wiki',
      `activa (${wiki.mode}), pero falta index.md. Ejecuta "swf wiki init --force" o "swf wiki lint".`,
      ['swf wiki lint', 'swf wiki init --force']
    );
  } else {
    const lintResult = lintProjectWiki(cwd, flags.home);
    if (!lintResult.ok) {
      const failCount = lintResult.checks.filter((check) => check.level === 'FAIL').length;
      collector.add('FAIL', 'wiki', `activa (${wiki.mode}), pero lint detectó fallos (${failCount} FAIL).`, 'swf wiki lint');
    } else if (lintResult.checks.length > 0) {
      collector.add('WARN', 'wiki', `activa (${wiki.mode}), con ${lintResult.checks.length} advertencia(s) en lint.`, 'swf wiki lint');
    } else {
      collector.add('OK', 'wiki', `activa (${wiki.mode}, ${lintResult.stats.pages} página(s), sana).`);
    }
  }

  if (wiki.active) {
    const hasGeminiWikiSkill = fs.existsSync(path.join(paths.geminiWikiSkillDir, 'SKILL.md'));
    const hasGlobalWikiSkill = fs.existsSync(path.join(paths.globalWikiSkillDir, 'SKILL.md'));
    if (globalMeta?.wikiEnabled !== true || !hasGeminiWikiSkill || !hasGlobalWikiSkill) {
      collector.add(
        'WARN',
        'wiki-skill',
        'Wiki activa localmente, pero la skill global llm-wiki no está completa o habilitada en meta.json.',
        'swf install-global --with-wiki'
      );
    }
  }

  const orphanedEntries = listOrphanedRegistryEntries(flags.home);
  if (orphanedEntries.length > 0) {
    collector.add(
      'WARN',
      'wiki-registry-orphans',
      `Hay ${orphanedEntries.length} entrada(s) huérfana(s) en registry.json cuyos directorios ya no existen.`,
      'swf wiki prune'
    );
  }
}

function collectGlobalSkillCoverage(paths) {
  const missingGemini = [];
  const missingAgents = [];
  for (const skillName of CORE_SKILLS) {
    if (!fs.existsSync(path.join(paths.geminiSkillsDir, skillName, 'SKILL.md'))) {
      missingGemini.push(skillName);
    }
    if (!fs.existsSync(path.join(paths.globalSkillsDir, skillName, 'SKILL.md'))) {
      missingAgents.push(skillName);
    }
  }
  return { missingGemini, missingAgents };
}

async function collectGlobalAndVersionChecks(collector, { cwd, flags, paths, online }) {
  const { missingGemini, missingAgents } = collectGlobalSkillCoverage(paths);
  if (missingGemini.length === 0 && missingAgents.length === 0) {
    collector.add(
      'OK',
      'global-skill',
      `Skills globales (${CORE_SKILLS.join(', ')}) instaladas en ~/.gemini/config/skills/ y ~/.agents/skills/.`
    );
  } else if (missingGemini.length === CORE_SKILLS.length && missingAgents.length === CORE_SKILLS.length) {
    collector.add('WARN', 'global-skill', 'Skills globales no instaladas (ejecuta "install-global").', 'swf install-global');
  } else {
    const details = [];
    if (missingGemini.length > 0) details.push(`~/.gemini/config/skills/ (${missingGemini.join(', ')})`);
    if (missingAgents.length > 0) details.push(`~/.agents/skills/ (${missingAgents.join(', ')})`);
    collector.add(
      'WARN',
      'global-skill',
      `Faltan skills globales en: ${details.join('; ')}. Ejecuta "install-global" para cobertura completa.`,
      'swf install-global'
    );
  }

  if (fs.existsSync(paths.sessionStartHook)) {
    collector.add('OK', 'auto-update-hook', 'Hook global SessionStart instalado.');
  } else {
    collector.add('WARN', 'auto-update-hook', 'Hook global SessionStart no instalado (ejecuta "install-global").', 'swf install-global');
  }

  const updateInfo = await checkForUpdates({
    cwd,
    homeDir: flags.home,
    repoOverride: flags.repo,
    forceRefresh: online
  });
  if (updateInfo.hasAnyUpdate) {
    const versionRecs = [];
    if (updateInfo.hasGlobalUpdate) versionRecs.push('swf install-global');
    if (updateInfo.hasProjectUpdate) versionRecs.push('swf update');
    collector.add('WARN', 'version', updateInfo.message, versionRecs);
  } else {
    const parts = [
      `CLI v${updateInfo.currentPackageVersion}`,
      updateInfo.globalVersion ? `global v${updateInfo.globalVersion}` : 'global no instalado',
      updateInfo.projectVersion ? `proyecto v${updateInfo.projectVersion}` : 'sin manifiesto local'
    ];
    if (updateInfo.remoteVersion) parts.push(`GitHub v${updateInfo.remoteVersion}`);
    collector.add('OK', 'version', parts.join(' | '));
  }
  return updateInfo;
}

function collectAntigravityUiCheck(collector, { flags, globalMeta }) {
  const uiStatus = getAntigravityUiStatus(flags);
  if (!uiStatus.installed && globalMeta?.uiEnabled !== true) {
    collector.add('OK', 'antigravity-ui-plugin', 'no instalado (opcional exclusivo de Antigravity; activa con "swf ui install").');
    return;
  }
  if (uiStatus.missingFiles.length > 0) {
    collector.add(
      'WARN',
      'antigravity-ui-plugin',
      `Plugin UI de Antigravity incompleto (faltan: ${uiStatus.missingFiles.join(', ')}).`,
      'swf ui install'
    );
    return;
  }
  if (!uiStatus.versionMatch) {
    collector.add(
      'WARN',
      'antigravity-ui-plugin',
      `Plugin UI de Antigravity desactualizado (v${uiStatus.version} != CLI v${PACKAGE_VERSION}).`,
      'swf ui install'
    );
    return;
  }
  collector.add(
    'OK',
    'antigravity-ui-plugin',
    `Plugin UI de Antigravity instalado y sincronizado (v${uiStatus.version || PACKAGE_VERSION}).`
  );
}

export async function collectDoctorData(flags = {}, cwd = process.cwd()) {
  const online = Boolean(flags.online);
  const shell = detectDefaultShell();
  const paths = getGlobalPaths(flags.home);
  const globalMeta = readJsonIfExists(paths.metaJson);
  const collector = createCheckCollector();
  const git = inspectGitStatus(cwd);

  collectGitChecks(collector, git, { cwd, shell, online });
  collectLayerAndDocsChecks(collector, git, { cwd, paths });
  collectWikiChecks(collector, { cwd, flags, paths, globalMeta });
  const updateInfo = await collectGlobalAndVersionChecks(collector, { cwd, flags, paths, online });
  collectAntigravityUiCheck(collector, { flags, globalMeta });

  return {
    ok: !collector.hasFail(),
    checks: collector.checks,
    recommendations: collector.getUniqueRecommendations(),
    updateInfo
  };
}

export async function runDoctor(flags = {}, cwd = process.cwd()) {
  if (flags.release) {
    return runReleaseCheck(flags, cwd);
  }

  const result = await collectDoctorData(flags, cwd);
  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(theme.header('Diagnóstico skill-workflow:'));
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
  return result.ok ? 0 : 1;
}
