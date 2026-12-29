import fs from 'node:fs';
import path from 'node:path';
import {
  PACKAGE_ROOT,
  PACKAGE_VERSION,
  getGlobalPaths,
  resolveRepoSlug
} from '../constants.mjs';
import { writeJsonAtomic } from '../json-store.mjs';
import { askConfirm, isInteractive } from '../prompt.mjs';
import {
  copyDirRecursive,
  readContractContent,
  upsertMarkedBlock
} from '../templates.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';
import { isPlaceholderRepo, readJsonIfExists } from '../update-check.mjs';
import { emitCommandError } from './_shared/cli-io.mjs';
import {
  getGlobalSkillTargets,
  upsertClaudeSessionStartHook,
  upsertGeminiSessionStartHook
} from './_shared/global-hooks.mjs';
import { writeManagedFile } from './_shared/project-files.mjs';
import {
  installAntigravityUiPlugin,
  uninstallAntigravityUiPlugin
} from './ui.mjs';

async function resolveOptionalFeatureToggles(flags, paths, existingMeta) {
  const withWikiFlag = Boolean(flags['with-wiki']);
  const noWikiFlag = Boolean(flags['no-wiki']);
  const withUiFlag = Boolean(flags['with-ui']);
  const noUiFlag = Boolean(flags['no-ui']);
  const interactive = isInteractive({ flags });

  let wikiEnabled = false;
  if (withWikiFlag) {
    wikiEnabled = true;
  } else if (!noWikiFlag && typeof existingMeta?.wikiEnabled === 'boolean') {
    wikiEnabled = existingMeta.wikiEnabled;
  } else if (!noWikiFlag && interactive) {
    wikiEnabled = await askConfirm(
      '¿Deseas instalar también el módulo opcional de memoria persistente (LLM Wiki)?',
      { defaultYes: false }
    );
  }

  let uiEnabled = false;
  if (withUiFlag) {
    uiEnabled = true;
  } else if (!noUiFlag && typeof existingMeta?.uiEnabled === 'boolean') {
    uiEnabled = existingMeta.uiEnabled;
  } else if (!noUiFlag && interactive && fs.existsSync(paths.geminiConfigDir)) {
    uiEnabled = await askConfirm(
      '¿Deseas instalar también el panel UI interactivo exclusivo para Antigravity?',
      { defaultYes: true }
    );
  }

  return { wikiEnabled, uiEnabled, noWikiFlag, noUiFlag };
}

function installGlobalContracts({ paths, configureClaude, dryRun, actions }) {
  const contractContent = readContractContent();
  const existingGemini = fs.existsSync(paths.geminiAgentsMd)
    ? fs.readFileSync(paths.geminiAgentsMd, 'utf8')
    : '';
  writeManagedFile(
    paths.geminiAgentsMd,
    upsertMarkedBlock(existingGemini, contractContent, PACKAGE_VERSION),
    { overwrite: true, dryRun }
  );
  actions.push(`Regla global always_on actualizada: ${paths.geminiAgentsMd}`);

  if (!configureClaude) return;
  const existingClaude = fs.existsSync(paths.claudeMd)
    ? fs.readFileSync(paths.claudeMd, 'utf8')
    : '';
  writeManagedFile(
    paths.claudeMd,
    upsertMarkedBlock(existingClaude, contractContent, PACKAGE_VERSION),
    { overwrite: true, dryRun }
  );
  actions.push(`Regla global Claude Code actualizada: ${paths.claudeMd}`);
}

function installGlobalSkills({ paths, configureClaude, toggles, dryRun, actions }) {
  const targets = getGlobalSkillTargets(paths, {
    includeClaude: configureClaude,
    includeWiki: toggles.wikiEnabled
  });

  for (const target of targets) {
    if (!dryRun) {
      copyDirRecursive(path.join(PACKAGE_ROOT, 'skills', target.source), target.dest);
    }
    const label = target.source === 'llm-wiki' ? 'Skill opcional llm-wiki instalada' : 'Skill global instalada';
    actions.push(`${label}: ${target.dest}`);
  }

  if (toggles.wikiEnabled || !toggles.noWikiFlag) return;
  const wikiDirs = [paths.geminiWikiSkillDir, paths.globalWikiSkillDir, paths.claudeWikiSkillDir];
  for (const dir of wikiDirs) {
    if (!fs.existsSync(dir)) continue;
    if (!dryRun) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    actions.push(`Skill opcional llm-wiki eliminada: ${dir}`);
  }
}

function installAntigravityUiModule({ flags, paths, toggles, actions, warnings }) {
  // Exclusive to Antigravity: never copied to ~/.claude or ~/.agents.
  if (toggles.uiEnabled) {
    const uiRes = installAntigravityUiPlugin({ ...flags, force: true });
    if (uiRes.ok) {
      actions.push(`Plugin UI exclusivo de Antigravity instalado: ${uiRes.pluginDir}`);
      warnings.push(...uiRes.warnings);
    } else {
      warnings.push(`No se pudo instalar el plugin UI de Antigravity: ${uiRes.error}`);
    }
    return;
  }

  if (toggles.noUiFlag && fs.existsSync(paths.geminiUiPluginDir)) {
    const uiRes = uninstallAntigravityUiPlugin(flags);
    if (uiRes.removed) {
      actions.push(`Plugin UI de Antigravity eliminado: ${uiRes.pluginDir}`);
    }
  }
}

function installSessionStartHooks({ paths, configureClaude, noHook, dryRun, actions, warnings }) {
  if (noHook) return;
  const geminiRes = upsertGeminiSessionStartHook(paths.geminiHooksJson, paths.sessionStartHook, { dryRun });
  actions.push(...geminiRes.actions);
  warnings.push(...geminiRes.warnings);
  if (!configureClaude) return;
  const posixHookPath = paths.sessionStartHook.replace(/\\/g, '/');
  const claudeRes = upsertClaudeSessionStartHook(paths.claudeSettingsJson, posixHookPath, { dryRun });
  actions.push(...claudeRes.actions);
  warnings.push(...claudeRes.warnings);
}

function renderInstallGlobalSummary({ flags, dryRun, repo, actions, warnings }) {
  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(
    renderHeader(
      theme,
      dryRun
        ? `[dry-run] Instalación global simulada de skill-workflow v${PACKAGE_VERSION}`
        : `skill-workflow v${PACKAGE_VERSION} instalado globalmente.`
    )
  );
  for (const item of actions) {
    console.log(`  ${renderStatusLine(theme, 'OK', item)}`);
  }
  for (const warn of warnings) {
    console.log(`  ${renderStatusLine(theme, 'WARN', warn)}`);
  }
  console.log('');
  console.log(theme.dim('Comportamiento activo desde ahora:'));
  console.log(theme.dim('  - Tus agentes aplican la Capa A automáticamente en cualquier proyecto.'));
  console.log(theme.dim('  - Al continuar un proyecto se verificará si hay nueva versión (avisa y pregunta antes de actualizar).'));
  if (isPlaceholderRepo(repo)) {
    console.log(theme.dim('  - Nota: reemplaza <tu-usuario> con --repo <owner/skill-workflow> cuando publiques tu repo en GitHub.'));
  }
  console.log('');
  console.log(
    renderNextStep(theme, 'Inicializa un proyecto o diagnostica tu entorno actual.', [
      'swf doctor',
      'swf init'
    ])
  );
}

export async function runInstallGlobal(flags = {}) {
  const dryRun = Boolean(flags['dry-run']);
  const jsonOutput = Boolean(flags.json);
  const noHook = Boolean(flags['no-hook'] || flags['no-hooks']);

  if (flags['with-wiki'] && flags['no-wiki']) {
    return emitCommandError('No puedes usar --with-wiki y --no-wiki al mismo tiempo.', { json: jsonOutput });
  }
  if (flags['with-ui'] && flags['no-ui']) {
    return emitCommandError('No puedes usar --with-ui y --no-ui al mismo tiempo.', { json: jsonOutput });
  }

  const paths = getGlobalPaths(flags.home);
  const repo = resolveRepoSlug(flags.repo);
  const existingMeta = readJsonIfExists(paths.metaJson);
  const configureClaude = Boolean(flags['with-claude']) || fs.existsSync(paths.claudeDir);
  const toggles = await resolveOptionalFeatureToggles(flags, paths, existingMeta);

  const actions = [];
  const warnings = [];

  installGlobalContracts({ paths, configureClaude, dryRun, actions });
  installGlobalSkills({ paths, configureClaude, toggles, dryRun, actions });
  installAntigravityUiModule({ flags, paths, toggles, actions, warnings });

  const srcHookPath = path.join(PACKAGE_ROOT, 'src', 'hooks', 'session-start-hook.mjs');
  writeManagedFile(paths.sessionStartHook, fs.readFileSync(srcHookPath, 'utf8'), {
    overwrite: true,
    dryRun
  });
  actions.push(`Script SessionStart instalado: ${paths.sessionStartHook}`);

  const meta = {
    version: PACKAGE_VERSION,
    repo,
    installedAt: new Date().toISOString(),
    autoUpdate: false,
    wikiEnabled: toggles.wikiEnabled,
    uiEnabled: toggles.uiEnabled
  };
  if (!dryRun) {
    writeJsonAtomic(paths.metaJson, meta);
  }
  actions.push(`Estado global guardado: ${paths.metaJson} (wikiEnabled: ${toggles.wikiEnabled}, uiEnabled: ${toggles.uiEnabled})`);

  installSessionStartHooks({ paths, configureClaude, noHook, dryRun, actions, warnings });

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          version: PACKAGE_VERSION,
          dryRun,
          repo,
          wikiEnabled: toggles.wikiEnabled,
          uiEnabled: toggles.uiEnabled,
          hooksRegistered: !noHook,
          actions,
          warnings
        },
        null,
        2
      )
    );
    return 0;
  }

  renderInstallGlobalSummary({ flags, dryRun, repo, actions, warnings });
  return 0;
}
