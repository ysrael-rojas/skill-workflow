import fs from 'node:fs';
import { getGlobalPaths } from '../constants.mjs';
import { removeMarkedBlock } from '../templates.mjs';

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
          fs.writeFileSync(
            paths.geminiHooksJson,
            JSON.stringify(hooksConfig, null, 2) + '\n',
            'utf8'
          );
        }
        removed.push(`${paths.geminiHooksJson} (entrada skill-workflow-update-check eliminada)`);
      } else {
        skipped.push(`${paths.geminiHooksJson} (sin entrada skill-workflow-update-check)`);
      }
    }
  }

  // 4. Skills globales y directorio de estado ~/.skill-workflow/
  const dirs = [
    paths.geminiSkillDir,
    paths.globalSkillDir,
    paths.stateDir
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

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun,
          removed,
          skipped,
          warnings
        },
        null,
        2
      )
    );
    return 0;
  }

  console.log(
    dryRun
      ? '[dry-run] Desinstalación global simulada de skill-workflow:'
      : 'Desinstalación global de skill-workflow completada:'
  );
  for (const item of removed) {
    console.log(`  [OK] Eliminado: ${item}`);
  }
  for (const item of skipped) {
    console.log(`  [SKIP] ${item}`);
  }
  for (const warn of warnings) {
    console.log(`  [WARN] ${warn}`);
  }

  return 0;
}
