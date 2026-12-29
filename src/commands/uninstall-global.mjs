import fs from 'node:fs';
import path from 'node:path';
import { getGlobalPaths } from '../constants.mjs';
import { removeMarkedBlock } from '../templates.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';
import {
  removeClaudeSessionStartHook,
  removeGeminiSessionStartHook
} from './_shared/global-hooks.mjs';
import { uninstallAntigravityUiPlugin } from './ui.mjs';

function cleanMarkedFile(filePath, { dryRun, removed, skipped }) {
  if (!fs.existsSync(filePath)) {
    skipped.push(`${filePath} (no existe)`);
    return;
  }

  const result = removeMarkedBlock(fs.readFileSync(filePath, 'utf8'));
  if (!result.found) {
    skipped.push(`${filePath} (sin bloque skill-workflow)`);
    return;
  }

  if (!dryRun) {
    if (result.isEmpty) {
      fs.unlinkSync(filePath);
    } else {
      fs.writeFileSync(filePath, result.content, 'utf8');
    }
  }

  const detail = result.isEmpty
    ? 'archivo eliminado: solo contenía el bloque skill-workflow'
    : 'bloque skill-workflow eliminado; reglas previas preservadas';
  removed.push(`${filePath} (${detail})`);
}

function cleanMarkedContractFiles(paths, state) {
  cleanMarkedFile(paths.geminiAgentsMd, state);
  cleanMarkedFile(paths.claudeMd, state);
}

function removeGlobalSkillDirs(paths, { dryRun, removed, skipped }) {
  const dirs = [
    paths.geminiSkillDir,
    paths.globalSkillDir,
    paths.geminiWikiSkillDir,
    paths.globalWikiSkillDir,
    paths.claudeSkillDir,
    paths.claudeWikiSkillDir
  ];

  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      skipped.push(`${dir} (no existe)`);
      continue;
    }
    if (!dryRun) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    removed.push(dir);
  }
}

function removeRuntimeStateFiles(paths, { dryRun, removed, skipped, preserved }) {
  // Never delete ~/.skill-workflow/wikis/ — it contains user-authored project wikis.
  const runtimeFiles = [paths.metaJson, paths.updateCacheJson, paths.sessionStartHook];
  const runtimeNames = new Set(runtimeFiles.map((filePath) => path.basename(filePath)));

  for (const filePath of runtimeFiles) {
    if (!fs.existsSync(filePath)) {
      skipped.push(`${filePath} (no existe)`);
      continue;
    }
    if (!dryRun) {
      fs.unlinkSync(filePath);
    }
    removed.push(filePath);
  }

  if (fs.existsSync(paths.wikisDir)) {
    preserved.push(paths.wikisDir);
  }

  if (!fs.existsSync(paths.stateDir)) return;
  const remaining = dryRun
    ? fs.readdirSync(paths.stateDir).filter((name) => !runtimeNames.has(name))
    : fs.readdirSync(paths.stateDir);
  if (remaining.length === 0) {
    if (!dryRun) {
      fs.rmdirSync(paths.stateDir);
    }
    removed.push(paths.stateDir);
  }
}

function appendHookRemovalResult(result, { removed, skipped, warnings }, missingLabel) {
  if (result.status === 'missing') {
    skipped.push(`${missingLabel} (no existe)`);
    return;
  }
  removed.push(...result.removed);
  skipped.push(...result.skipped);
  warnings.push(...result.warnings);
}

function renderUninstallGlobalSummary({ flags, dryRun, removed, skipped, preserved, warnings }) {
  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(
    renderHeader(
      theme,
      dryRun
        ? '[dry-run] Desinstalación global simulada de skill-workflow:'
        : 'Desinstalación global de skill-workflow completada:'
    )
  );
  for (const item of removed) {
    console.log(`  ${renderStatusLine(theme, 'OK', `Eliminado: ${item}`)}`);
  }
  for (const item of preserved) {
    console.log(`  ${renderStatusLine(theme, 'SAFE', `Preservado: ${item}`)}`);
  }
  for (const item of skipped) {
    console.log(`  ${renderStatusLine(theme, 'SKIP', item)}`);
  }
  for (const warn of warnings) {
    console.log(`  ${renderStatusLine(theme, 'WARN', warn)}`);
  }
  console.log('');
  console.log(
    renderNextStep(
      theme,
      dryRun
        ? 'Revisa la simulación y ejecuta sin --dry-run para aplicar.'
        : 'Si deseas reinstalar más adelante, ejecuta install-global.',
      [dryRun ? 'swf uninstall-global' : 'swf install-global']
    )
  );
}

export async function runUninstallGlobal(flags = {}) {
  const dryRun = Boolean(flags['dry-run']);
  const paths = getGlobalPaths(flags.home);
  const state = { dryRun, removed: [], skipped: [], preserved: [], warnings: [] };

  cleanMarkedContractFiles(paths, state);

  const geminiHookRes = removeGeminiSessionStartHook(paths.geminiHooksJson, { dryRun });
  appendHookRemovalResult(geminiHookRes, state, paths.geminiHooksJson);

  const claudeHookRes = removeClaudeSessionStartHook(paths.claudeSettingsJson, { dryRun });
  appendHookRemovalResult(claudeHookRes, state, paths.claudeSettingsJson);

  removeGlobalSkillDirs(paths, state);

  const uiRes = uninstallAntigravityUiPlugin({ ...flags, updateMeta: false });
  if (uiRes.removed) {
    state.removed.push(uiRes.pluginDir);
  } else {
    state.skipped.push(`${uiRes.pluginDir} (no existe)`);
  }

  removeRuntimeStateFiles(paths, state);

  if (flags.json) {
    console.log(
      JSON.stringify(
        { ok: true, dryRun, removed: state.removed, skipped: state.skipped, preserved: state.preserved, warnings: state.warnings },
        null,
        2
      )
    );
    return 0;
  }

  renderUninstallGlobalSummary({ flags, dryRun, ...state });
  return 0;
}
