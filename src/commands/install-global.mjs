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
import { readJsonIfExists } from '../update-check.mjs';
import {
  installAntigravityUiPlugin,
  uninstallAntigravityUiPlugin
} from './ui.mjs';

const CLAUDE_HOOK_MARKER = '.skill-workflow/session-start-hook.mjs';

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isSkillWorkflowClaudeHook(command) {
  if (typeof command !== 'string') return false;
  return command.replace(/\\/g, '/').includes(CLAUDE_HOOK_MARKER);
}

function registerClaudeSessionStartHook(settingsPath, hookScriptPath, { dryRun, actions, warnings }) {
  let settings = {};
  if (fs.existsSync(settingsPath)) {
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
  }

  if (settings.hooks !== undefined && !isPlainObject(settings.hooks)) {
    warnings.push(
      `No se modificó ${settingsPath} porque "hooks" no es un objeto JSON.`
    );
    return;
  }
  const hooksObj = isPlainObject(settings.hooks) ? { ...settings.hooks } : {};

  if (hooksObj.SessionStart !== undefined && !Array.isArray(hooksObj.SessionStart)) {
    warnings.push(
      `No se modificó ${settingsPath} porque "hooks.SessionStart" no es un arreglo.`
    );
    return;
  }

  const normalizedHookScript = hookScriptPath.replace(/\\/g, '/');
  const expectedCommand = `node "${normalizedHookScript}" --host claude`;
  const entries = Array.isArray(hooksObj.SessionStart) ? hooksObj.SessionStart : [];

  let found = false;
  let updated = false;
  const nextEntries = entries.map((entry) => {
    if (!isPlainObject(entry)) return entry;
    if (Array.isArray(entry.hooks)) {
      const nextInner = entry.hooks.map((h) => {
        if (isPlainObject(h) && isSkillWorkflowClaudeHook(h.command)) {
          found = true;
          if (h.command !== expectedCommand) {
            updated = true;
            return { ...h, type: 'command', command: expectedCommand, timeout: 5 };
          }
        }
        return h;
      });
      return { ...entry, hooks: nextInner };
    }
    if (isSkillWorkflowClaudeHook(entry.command)) {
      found = true;
      if (entry.command !== expectedCommand) {
        updated = true;
        return { ...entry, type: 'command', command: expectedCommand, timeout: 5 };
      }
    }
    return entry;
  });

  if (!found) {
    nextEntries.push({
      matcher: '',
      hooks: [
        {
          type: 'command',
          command: expectedCommand,
          timeout: 5
        }
      ]
    });
    updated = true;
  }

  if (updated) {
    hooksObj.SessionStart = nextEntries;
    settings.hooks = hooksObj;
    if (!dryRun) {
      writeJsonAtomic(settingsPath, settings);
    }
    actions.push(`Hook SessionStart de Claude Code registrado en: ${settingsPath}`);
  } else {
    actions.push(`Hook SessionStart de Claude Code ya registrado en: ${settingsPath}`);
  }
}

function writeTextSafe(filePath, content, dryRun) {
  if (dryRun) return;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

export async function runInstallGlobal(flags = {}) {
  const dryRun = Boolean(flags['dry-run']);
  const jsonOutput = Boolean(flags.json);
  const withClaude = Boolean(flags['with-claude']);
  const noHook = Boolean(flags['no-hook'] || flags['no-hooks']);
  const withWikiFlag = Boolean(flags['with-wiki']);
  const noWikiFlag = Boolean(flags['no-wiki']);
  const withUiFlag = Boolean(flags['with-ui']);
  const noUiFlag = Boolean(flags['no-ui']);

  if (withWikiFlag && noWikiFlag) {
    const msg = 'No puedes usar --with-wiki y --no-wiki al mismo tiempo.';
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    } else {
      console.error(msg);
    }
    return 1;
  }

  if (withUiFlag && noUiFlag) {
    const msg = 'No puedes usar --with-ui y --no-ui al mismo tiempo.';
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    } else {
      console.error(msg);
    }
    return 1;
  }

  const paths = getGlobalPaths(flags.home);
  const repo = resolveRepoSlug(flags.repo);
  const existingMeta = readJsonIfExists(paths.metaJson);
  const configureClaude = withClaude || fs.existsSync(paths.claudeDir);

  let wikiEnabled = false;
  if (withWikiFlag) {
    wikiEnabled = true;
  } else if (noWikiFlag) {
    wikiEnabled = false;
  } else if (typeof existingMeta?.wikiEnabled === 'boolean') {
    wikiEnabled = existingMeta.wikiEnabled;
  } else if (isInteractive({ flags })) {
    wikiEnabled = await askConfirm(
      '¿Deseas instalar también el módulo opcional de memoria persistente (LLM Wiki)?',
      { defaultYes: false }
    );
  }

  let uiEnabled = false;
  if (withUiFlag) {
    uiEnabled = true;
  } else if (noUiFlag) {
    uiEnabled = false;
  } else if (typeof existingMeta?.uiEnabled === 'boolean') {
    uiEnabled = existingMeta.uiEnabled;
  } else if (isInteractive({ flags }) && fs.existsSync(paths.geminiConfigDir)) {
    uiEnabled = await askConfirm(
      '¿Deseas instalar también el panel UI interactivo exclusivo para Antigravity?',
      { defaultYes: true }
    );
  }

  const actions = [];
  const warnings = [];

  // 1. Capa A global en ~/.gemini/config/AGENTS.md
  const contractContent = readContractContent();
  const existingGeminiAgents = fs.existsSync(paths.geminiAgentsMd)
    ? fs.readFileSync(paths.geminiAgentsMd, 'utf8')
    : '';
  const updatedGeminiAgents = upsertMarkedBlock(
    existingGeminiAgents,
    contractContent,
    PACKAGE_VERSION
  );
  writeTextSafe(paths.geminiAgentsMd, updatedGeminiAgents, dryRun);
  actions.push(`Regla global always_on actualizada: ${paths.geminiAgentsMd}`);

  // 2. Claude Code global opcional (si --with-claude o ~/.claude ya existe)
  if (configureClaude) {
    const existingClaude = fs.existsSync(paths.claudeMd)
      ? fs.readFileSync(paths.claudeMd, 'utf8')
      : '';
    const updatedClaude = upsertMarkedBlock(
      existingClaude,
      contractContent,
      PACKAGE_VERSION
    );
    writeTextSafe(paths.claudeMd, updatedClaude, dryRun);
    actions.push(`Regla global Claude Code actualizada: ${paths.claudeMd}`);
  }

  // 3. Skill global en ~/.gemini/config/skills/skill-workflow/ (Antigravity App/IDE/CLI)
  //    y en ~/.agents/skills/skill-workflow/ (compatibilidad multi-agente)
  const srcSkillDir = path.join(PACKAGE_ROOT, 'skills', 'skill-workflow');
  if (!dryRun) {
    copyDirRecursive(srcSkillDir, paths.geminiSkillDir);
    copyDirRecursive(srcSkillDir, paths.globalSkillDir);
    if (configureClaude) {
      copyDirRecursive(srcSkillDir, paths.claudeSkillDir);
    }
  }
  actions.push(`Skill global Antigravity instalada: ${paths.geminiSkillDir}`);
  actions.push(`Skill global multi-agente instalada: ${paths.globalSkillDir}`);
  if (configureClaude) {
    actions.push(`Skill global Claude Code instalada: ${paths.claudeSkillDir}`);
  }

  // 3b. Skill opcional llm-wiki
  if (wikiEnabled) {
    const srcWikiSkillDir = path.join(PACKAGE_ROOT, 'skills', 'llm-wiki');
    if (!dryRun) {
      copyDirRecursive(srcWikiSkillDir, paths.geminiWikiSkillDir);
      copyDirRecursive(srcWikiSkillDir, paths.globalWikiSkillDir);
      if (configureClaude) {
        copyDirRecursive(srcWikiSkillDir, paths.claudeWikiSkillDir);
      }
    }
    actions.push(`Skill opcional llm-wiki instalada (Antigravity): ${paths.geminiWikiSkillDir}`);
    actions.push(`Skill opcional llm-wiki instalada (multi-agente): ${paths.globalWikiSkillDir}`);
    if (configureClaude) {
      actions.push(`Skill opcional llm-wiki instalada (Claude Code): ${paths.claudeWikiSkillDir}`);
    }
  } else if (noWikiFlag) {
    const wikiSkillDirs = [
      paths.geminiWikiSkillDir,
      paths.globalWikiSkillDir,
      paths.claudeWikiSkillDir
    ];
    for (const dir of wikiSkillDirs) {
      if (fs.existsSync(dir)) {
        if (!dryRun) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
        actions.push(`Skill opcional llm-wiki eliminada: ${dir}`);
      }
    }
  }

  // 3c. Plugin UI exclusivo para Antigravity (nunca se instala en Claude Code ni ~/.agents)
  if (uiEnabled) {
    const uiRes = installAntigravityUiPlugin({ ...flags, force: true });
    if (uiRes.ok) {
      actions.push(`Plugin UI exclusivo de Antigravity instalado: ${uiRes.pluginDir}`);
      warnings.push(...uiRes.warnings);
    } else {
      warnings.push(`No se pudo instalar el plugin UI de Antigravity: ${uiRes.error}`);
    }
  } else if (noUiFlag && fs.existsSync(paths.geminiUiPluginDir)) {
    const uiRes = uninstallAntigravityUiPlugin(flags);
    if (uiRes.removed) {
      actions.push(`Plugin UI de Antigravity eliminado: ${uiRes.pluginDir}`);
    }
  }

  // 4. Hook autocontenido y meta.json en ~/.skill-workflow/
  const srcHookPath = path.join(PACKAGE_ROOT, 'src', 'hooks', 'session-start-hook.mjs');
  const hookCode = fs.readFileSync(srcHookPath, 'utf8');
  writeTextSafe(paths.sessionStartHook, hookCode, dryRun);
  actions.push(`Script SessionStart instalado: ${paths.sessionStartHook}`);

  const meta = {
    version: PACKAGE_VERSION,
    repo,
    installedAt: new Date().toISOString(),
    autoUpdate: false,
    wikiEnabled,
    uiEnabled
  };
  if (!dryRun) {
    writeJsonAtomic(paths.metaJson, meta);
  }
  actions.push(`Estado global guardado: ${paths.metaJson} (wikiEnabled: ${wikiEnabled}, uiEnabled: ${uiEnabled})`);

  // 5. Registrar SessionStart en ~/.gemini/config/hooks.json y ~/.claude/settings.json
  if (!noHook) {
    let hooksConfig = {};
    let canWriteHooks = true;

    if (fs.existsSync(paths.geminiHooksJson)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(paths.geminiHooksJson, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          hooksConfig = parsed;
        } else {
          canWriteHooks = false;
          warnings.push(
            `No se modificó ${paths.geminiHooksJson} porque su estructura raíz no es un objeto JSON.`
          );
        }
      } catch {
        canWriteHooks = false;
        warnings.push(
          `No se modificó ${paths.geminiHooksJson} porque contiene JSON inválido. Revisa el archivo manualmente.`
        );
      }
    }

    if (canWriteHooks) {
      const normalizedHookScript = paths.sessionStartHook.replace(/\\/g, '/');
      hooksConfig['skill-workflow-update-check'] = {
        enabled: true,
        SessionStart: [
          {
            type: 'command',
            command: `node "${normalizedHookScript}"`,
            timeout: 5
          }
        ]
      };
      if (!dryRun) {
        writeJsonAtomic(paths.geminiHooksJson, hooksConfig);
      }
      actions.push(`Hook SessionStart registrado en: ${paths.geminiHooksJson}`);
    }

    if (configureClaude) {
      registerClaudeSessionStartHook(paths.claudeSettingsJson, paths.sessionStartHook, {
        dryRun,
        actions,
        warnings
      });
    }
  }

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          version: PACKAGE_VERSION,
          dryRun,
          repo,
          wikiEnabled,
          uiEnabled,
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
  if (repo.includes('<tu-usuario>')) {
    console.log(theme.dim('  - Nota: reemplaza <tu-usuario> con --repo <owner/skill-workflow> cuando publiques tu repo en GitHub.'));
  }
  console.log('');
  console.log(
    renderNextStep(theme, 'Inicializa un proyecto o diagnostica tu entorno actual.', [
      'swf doctor',
      'swf init'
    ])
  );

  return 0;
}
