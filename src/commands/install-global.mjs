import fs from 'node:fs';
import path from 'node:path';
import {
  PACKAGE_ROOT,
  PACKAGE_VERSION,
  getGlobalPaths,
  resolveRepoSlug
} from '../constants.mjs';
import {
  copyDirRecursive,
  readContractContent,
  upsertMarkedBlock
} from '../templates.mjs';

function writeTextSafe(filePath, content, dryRun) {
  if (dryRun) return;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

export async function runInstallGlobal(flags = {}) {
  const dryRun = Boolean(flags['dry-run']);
  const withClaude = Boolean(flags['with-claude']);
  const noHook = Boolean(flags['no-hook']);
  const paths = getGlobalPaths(flags.home);
  const repo = resolveRepoSlug(flags.repo);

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
  if (withClaude || fs.existsSync(paths.claudeDir)) {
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
  }
  actions.push(`Skill global Antigravity instalada: ${paths.geminiSkillDir}`);
  actions.push(`Skill global multi-agente instalada: ${paths.globalSkillDir}`);

  // 4. Hook autocontenido y meta.json en ~/.skill-workflow/
  const srcHookPath = path.join(PACKAGE_ROOT, 'src', 'hooks', 'session-start-hook.mjs');
  const hookCode = fs.readFileSync(srcHookPath, 'utf8');
  writeTextSafe(paths.sessionStartHook, hookCode, dryRun);
  actions.push(`Script SessionStart instalado: ${paths.sessionStartHook}`);

  const meta = {
    version: PACKAGE_VERSION,
    repo,
    installedAt: new Date().toISOString(),
    autoUpdate: false
  };
  writeTextSafe(paths.metaJson, JSON.stringify(meta, null, 2) + '\n', dryRun);
  actions.push(`Estado global guardado: ${paths.metaJson}`);

  // 5. Registrar SessionStart en ~/.gemini/config/hooks.json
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
      writeTextSafe(
        paths.geminiHooksJson,
        JSON.stringify(hooksConfig, null, 2) + '\n',
        dryRun
      );
      actions.push(`Hook SessionStart registrado en: ${paths.geminiHooksJson}`);
    }
  }

  console.log(
    dryRun
      ? `[dry-run] Instalación global simulada de skill-workflow v${PACKAGE_VERSION}`
      : `skill-workflow v${PACKAGE_VERSION} instalado globalmente.`
  );
  for (const item of actions) {
    console.log(`  [OK] ${item}`);
  }
  for (const warn of warnings) {
    console.log(`  [WARN] ${warn}`);
  }
  console.log('');
  console.log('Comportamiento activo desde ahora:');
  console.log('  - Tus agentes aplican la Capa A automáticamente en cualquier proyecto.');
  console.log('  - Al continuar un proyecto se verificará si hay nueva versión (avisa y pregunta antes de actualizar).');
  if (repo.includes('<tu-usuario>')) {
    console.log('  - Nota: reemplaza <tu-usuario> con --repo <owner/skill-workflow> cuando publiques tu repo en GitHub.');
  }

  return 0;
}
