import fs from 'node:fs';
import path from 'node:path';
import { getGlobalPaths } from '../constants.mjs';
import { writeJsonAtomic } from '../json-store.mjs';
import { removeMarkedBlock } from '../templates.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';

const CLAUDE_HOOK_MARKER = '.skill-workflow/session-start-hook.mjs';

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isSkillWorkflowClaudeHook(command) {
  if (typeof command !== 'string') return false;
  return command.replace(/\\/g, '/').includes(CLAUDE_HOOK_MARKER);
}

function cleanClaudeSettingsHook(settingsPath, { dryRun, removed, skipped, warnings }) {
  if (!fs.existsSync(settingsPath)) {
    skipped.push(`${settingsPath} (no existe)`);
    return;
  }

  let settings = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    if (isPlainObject(parsed)) {
      settings = parsed;
    } else {
      warnings.push(
        `No se modificó ${settingsPath} porque su estructura raíz no es un objeto JSON.`
      );
      return;
    }
  } catch {
    warnings.push(
      `No se modificó ${settingsPath} porque contiene JSON inválido. Revisa el archivo manualmente.`
    );
    return;
  }

  if (!isPlainObject(settings.hooks) || !Array.isArray(settings.hooks.SessionStart)) {
    skipped.push(`${settingsPath} (sin entrada ${CLAUDE_HOOK_MARKER})`);
    return;
  }

  let changed = false;
  const nextSessionStart = [];
  for (const entry of settings.hooks.SessionStart) {
    if (!isPlainObject(entry)) {
      nextSessionStart.push(entry);
      continue;
    }
    if (Array.isArray(entry.hooks)) {
      const keptHooks = entry.hooks.filter((h) => {
        const match = isPlainObject(h) && isSkillWorkflowClaudeHook(h.command);
        if (match) changed = true;
        return !match;
      });
      if (keptHooks.length > 0) {
        nextSessionStart.push({ ...entry, hooks: keptHooks });
      }
      continue;
    }
    if (isSkillWorkflowClaudeHook(entry.command)) {
      changed = true;
      continue;
    }
    nextSessionStart.push(entry);
  }

  if (!changed) {
    skipped.push(`${settingsPath} (sin entrada ${CLAUDE_HOOK_MARKER})`);
    return;
  }

  if (nextSessionStart.length > 0) {
    settings.hooks.SessionStart = nextSessionStart;
  } else {
    delete settings.hooks.SessionStart;
    if (Object.keys(settings.hooks).length === 0) {
      delete settings.hooks;
    }
  }

  if (!dryRun) {
    writeJsonAtomic(settingsPath, settings);
  }
  removed.push(`${settingsPath} (entrada SessionStart de skill-workflow eliminada)`);
}

function cleanMarkedFile(filePath, label, { dryRun, removed, skipped }) {
  if (!fs.existsSync(filePath)) {
    skipped.push(`${label} (no existe)`);
    return;
  }

  const existing = fs.readFileSync(filePath, 'utf8');
  const result = removeMarkedBlock(existing);
  if (!result.found) {
    skipped.push(`${label} (sin bloque skill-workflow)`);
    return;
  }

  if (!dryRun) {
    if (result.isEmpty) {
      fs.unlinkSync(filePath);
    } else {
      fs.writeFileSync(filePath, result.content, 'utf8');
    }
  }

  removed.push(
    result.isEmpty
      ? `${label} (archivo eliminado: solo contenía el bloque skill-workflow)`
      : `${label} (bloque skill-workflow eliminado; reglas previas preservadas)`
  );
}

export async function runUninstallGlobal(flags = {}) {
  const dryRun = Boolean(flags['dry-run']);
  const jsonOutput = Boolean(flags.json);
  const paths = getGlobalPaths(flags.home);

  const removed = [];
  const skipped = [];
  const preserved = [];
  const warnings = [];

  // 1. Bloque Capa A en ~/.gemini/config/AGENTS.md
  cleanMarkedFile(paths.geminiAgentsMd, paths.geminiAgentsMd, {
    dryRun,
    removed,
    skipped
  });

  // 2. Bloque Capa A en ~/.claude/CLAUDE.md
  cleanMarkedFile(paths.claudeMd, paths.claudeMd, {
    dryRun,
    removed,
    skipped
  });

  // 3. Entrada skill-workflow-update-check en ~/.gemini/config/hooks.json
  if (!fs.existsSync(paths.geminiHooksJson)) {
    skipped.push(`${paths.geminiHooksJson} (no existe)`);
  } else {
    let hooksConfig = null;
    try {
      const parsed = JSON.parse(fs.readFileSync(paths.geminiHooksJson, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        hooksConfig = parsed;
      } else {
        warnings.push(
          `No se modificó ${paths.geminiHooksJson} porque su estructura raíz no es un objeto JSON.`
        );
      }
    } catch {
      warnings.push(
        `No se modificó ${paths.geminiHooksJson} porque contiene JSON inválido. Revisa el archivo manualmente.`
      );
    }

    if (hooksConfig) {
      if (Object.prototype.hasOwnProperty.call(hooksConfig, 'skill-workflow-update-check')) {
        delete hooksConfig['skill-workflow-update-check'];
        if (!dryRun) {
          writeJsonAtomic(paths.geminiHooksJson, hooksConfig);
        }
        removed.push(`${paths.geminiHooksJson} (entrada skill-workflow-update-check eliminada)`);
      } else {
        skipped.push(`${paths.geminiHooksJson} (sin entrada skill-workflow-update-check)`);
      }
    }
  }

  // 3b. Entrada SessionStart de skill-workflow en ~/.claude/settings.json
  cleanClaudeSettingsHook(paths.claudeSettingsJson, {
    dryRun,
    removed,
    skipped,
    warnings
  });

  // 4. Skills globales (skill-workflow y llm-wiki)
  const dirs = [
    paths.geminiSkillDir,
    paths.globalSkillDir,
    paths.geminiWikiSkillDir,
    paths.globalWikiSkillDir,
    paths.claudeSkillDir,
    paths.claudeWikiSkillDir
  ];

  for (const dir of dirs) {
    if (fs.existsSync(dir)) {
      if (!dryRun) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      removed.push(dir);
    } else {
      skipped.push(`${dir} (no existe)`);
    }
  }

  // 4b. Plugin UI exclusivo para Antigravity
  if (fs.existsSync(paths.geminiUiPluginDir)) {
    if (!dryRun) {
      fs.rmSync(paths.geminiUiPluginDir, { recursive: true, force: true });
    }
    removed.push(paths.geminiUiPluginDir);
  } else {
    skipped.push(`${paths.geminiUiPluginDir} (no existe)`);
  }

  // 5. Archivos runtime gestionados dentro de ~/.skill-workflow/
  //    JAMÁS borrar ~/.skill-workflow/wikis/
  const runtimeFiles = [
    paths.metaJson,
    paths.updateCacheJson,
    paths.sessionStartHook
  ];
  const runtimeNames = new Set(runtimeFiles.map((f) => path.basename(f)));

  for (const filePath of runtimeFiles) {
    if (fs.existsSync(filePath)) {
      if (!dryRun) {
        fs.unlinkSync(filePath);
      }
      removed.push(filePath);
    } else {
      skipped.push(`${filePath} (no existe)`);
    }
  }

  if (fs.existsSync(paths.wikisDir)) {
    preserved.push(paths.wikisDir);
  }

  if (fs.existsSync(paths.stateDir)) {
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

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun,
          removed,
          skipped,
          preserved,
          warnings
        },
        null,
        2
      )
    );
    return 0;
  }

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

  return 0;
}
