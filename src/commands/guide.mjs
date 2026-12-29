import path from 'node:path';
import { suggestClosest } from '../cli-spec.mjs';
import { createGuideTheme, shouldUseColor } from '../colors.mjs';
import { PACKAGE_VERSION, resolveRepoSlug } from '../constants.mjs';
import { assertSafeBranchForWrite } from '../git.mjs';
import { buildGitGuideData } from '../git-guide.mjs';
import { readJsonState, writeJsonAtomic } from '../json-store.mjs';
import { readJsonIfExists } from '../update-check.mjs';

const VALID_SUBCOMMANDS = ['on', 'off', 'status', 'commit', 'push', 'pr'];
const VALID_SUBCOMMAND_SET = new Set(VALID_SUBCOMMANDS);

export function updateGuideManifest(cwd, enabled, flags = {}) {
  const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
  const state = readJsonState(manifestPath);
  if (state.status === 'corrupted') {
    return {
      ok: false,
      error: `El manifiesto ${manifestPath} contiene JSON inválido (${state.error?.message || state.error}). Repáralo antes de cambiar gitGuide.`
    };
  }
  const existing =
    state.status === 'ok' && state.data && typeof state.data === 'object' && !Array.isArray(state.data)
      ? state.data
      : null;
  const dryRun = Boolean(flags['dry-run']);

  const nextManifest = {
    version: existing?.version || PACKAGE_VERSION,
    repo: resolveRepoSlug(flags.repo || existing?.repo),
    ...(existing || {}),
    gitGuide: Boolean(enabled),
    updatedAt: new Date().toISOString()
  };

  if (!dryRun) {
    writeJsonAtomic(manifestPath, nextManifest);
  }

  return {
    ok: true,
    manifestPath,
    created: !existing,
    dryRun,
    manifest: nextManifest
  };
}

function renderSectionHeader(theme, title) {
  return `${theme.border('├─')} ${theme.badge(`[${title}]`)}`;
}

function renderCommandsBlock(theme, commands) {
  const lines = [];
  for (const cmd of commands) {
    for (const rawLine of String(cmd).split('\n')) {
      lines.push(theme.cmd(rawLine));
    }
  }
  return lines;
}

function renderGuideText(data, sectionFilter, theme) {
  const lines = [];
  const branchLabel = data.git.currentBranch || 'sin-git';
  const modeLabel = data.gitGuideEnabled ? 'ON (automático)' : 'OFF (solo bajo demanda)';
  const shellLabel = data.shell === 'ps' ? 'PowerShell' : 'Bash';

  lines.push(theme.border('╭──────────────────────────────────────────────────────────────────'));
  lines.push(
    `${theme.border('│')} ${theme.header('GUÍA GIT & PR · skill-workflow')} ${theme.dim(`v${PACKAGE_VERSION}`)}`
  );
  lines.push(
    `${theme.border('│')} ${theme.dim(`Rama: ${branchLabel} | Base PR: ${data.pr.baseBranch} | Shell: ${shellLabel} | Modo auto: ${modeLabel}`)}`
  );
  lines.push(theme.border('╰──────────────────────────────────────────────────────────────────'));

  const showCommit = !sectionFilter || sectionFilter === 'commit';
  const showPush = !sectionFilter || sectionFilter === 'push';
  const showPr = !sectionFilter || sectionFilter === 'pr';

  if (showCommit) {
    lines.push('');
    lines.push(renderSectionHeader(theme, 'COMMIT'));
    for (const w of data.commit.warnings) {
      lines.push(theme.danger(`! ${w}`));
    }
    for (const n of data.commit.notes) {
      lines.push(theme.dim(`  ${n}`));
    }
    if (data.commit.recommendedMessage) {
      lines.push(`  Mensaje sugerido: ${theme.suggestBold(data.commit.recommendedMessage)}`);
    }
    if (data.commit.commands.length > 0) {
      lines.push(theme.dim('  Comandos listos para copiar:'));
      lines.push(...renderCommandsBlock(theme, data.commit.commands));
    }
  }

  if (showPush) {
    lines.push('');
    lines.push(renderSectionHeader(theme, 'PUSH'));
    for (const w of data.push.warnings) {
      lines.push(theme.danger(`! ${w}`));
    }
    for (const n of data.push.notes) {
      lines.push(theme.dim(`  ${n}`));
    }
    if (data.push.commands.length > 0) {
      lines.push(theme.dim('  Comandos listos para copiar:'));
      lines.push(...renderCommandsBlock(theme, data.push.commands));
    }
  }

  if (showPr) {
    lines.push('');
    lines.push(renderSectionHeader(theme, `PR (${data.pr.headBranch || '?'} -> ${data.pr.baseBranch})`));
    for (const n of data.pr.notes) {
      lines.push(theme.dim(`  ${n}`));
    }
    if (data.pr.title) {
      lines.push(`  Título sugerido: ${theme.suggestBold(data.pr.title)}`);
    }
    if (data.pr.body) {
      lines.push(theme.dim('  Contenido sugerido (Markdown):'));
      for (const bodyLine of data.pr.body.split('\n')) {
        lines.push(theme.suggest(`  ${bodyLine}`));
      }
    }

    if (data.pr.consoleCommands.length > 0) {
      lines.push('');
      lines.push(renderSectionHeader(theme, 'PR CONSOLA (gh)'));
      lines.push(theme.dim('  Ejecuta en terminal:'));
      lines.push(...renderCommandsBlock(theme, data.pr.consoleCommands));
    }

    if (data.pr.webSteps.length > 0) {
      lines.push('');
      lines.push(renderSectionHeader(theme, 'PR WEB (GitHub)'));
      if (data.pr.webUrl) {
        lines.push(`  URL directa: ${theme.suggestBold(data.pr.webUrl)}`);
      }
      data.pr.webSteps.forEach((step, idx) => {
        lines.push(theme.dim(`  ${idx + 1}. ${step}`));
      });
    }

    if (data.pr.postMerge && data.pr.postMerge.commands.length > 0) {
      lines.push('');
      if (data.pr.postMerge.mode === 'hotfix') {
        lines.push(renderSectionHeader(theme, 'POST-MERGE / BACK-MERGE OBLIGATORIO (hotfix -> main -> dev)'));
        for (const note of data.pr.postMerge.notes) {
          lines.push(theme.danger(`! ${note}`));
        }
        lines.push(theme.dim('  Ejecuta después de hacer Merge en GitHub:'));
        lines.push(...renderCommandsBlock(theme, data.pr.postMerge.commands));
      } else {
        const postTitle =
          data.pr.postMerge.mode === 'release'
            ? `POST-MERGE (TAG Y ALINEACIÓN ${data.pr.baseBranch} -> dev)`
            : 'POST-MERGE (ACTUALIZAR Y LIMPIAR RAMA)';
        lines.push(renderSectionHeader(theme, postTitle));
        for (const note of data.pr.postMerge.notes) {
          lines.push(theme.dim(`  ${note}`));
        }
        lines.push(theme.dim('  Ejecuta después de hacer Merge en GitHub:'));
        lines.push(...renderCommandsBlock(theme, data.pr.postMerge.commands));
      }
    } else if (data.pr.backMergeCommands.length > 0) {
      lines.push('');
      lines.push(renderSectionHeader(theme, 'BACK-MERGE OBLIGATORIO (hotfix -> dev)'));
      lines.push(theme.danger('! Después de fusionar el hotfix en main, sincroniza dev inmediatamente:'));
      lines.push(...renderCommandsBlock(theme, data.pr.backMergeCommands));
    }
  }

  lines.push('');
  const toggleHint = data.gitGuideEnabled
    ? 'Tip: el modo automático para el agente está ACTIVO. Para apagarlo: swf guide off'
    : 'Tip: el modo automático está APAGADO por defecto. Para activarlo en este proyecto: swf guide on';
  lines.push(theme.dim(toggleHint));

  return lines.join('\n');
}

export function setGitGuideEnabled(cwd, enabled, flags = {}) {
  const guard = assertSafeBranchForWrite(cwd, `${enabled ? 'activar' : 'desactivar'} gitGuide`);
  if (!guard.ok) {
    return {
      ok: false,
      error: guard.error,
      branch: guard.branch
    };
  }
  const res = updateGuideManifest(cwd, enabled, flags);
  if (!res.ok) {
    return res;
  }
  return {
    ok: true,
    gitGuide: Boolean(enabled),
    dryRun: res.dryRun,
    manifestPath: res.manifestPath,
    created: res.created
  };
}

export async function runGuide(subcommand = null, flags = {}, cwd = process.cwd()) {
  const normalized = typeof subcommand === 'string' ? subcommand.trim().toLowerCase() : null;
  if (normalized && !VALID_SUBCOMMAND_SET.has(normalized)) {
    const suggestion = suggestClosest(normalized, VALID_SUBCOMMANDS);
    const hint = suggestion ? ` ¿Quisiste decir "${suggestion}"?` : '';
    console.error(
      `Subcomando desconocido para guide: "${subcommand}".${hint} Usa: on, off, status, commit, push o pr.`
    );
    return 1;
  }

  const useColor = shouldUseColor(flags);
  const theme = createGuideTheme(useColor);
  const jsonOutput = Boolean(flags.json);

  if (normalized === 'on' || normalized === 'off') {
    const enabled = normalized === 'on';
    const res = setGitGuideEnabled(cwd, enabled, flags);
    if (!res.ok) {
      if (jsonOutput) {
        const errPayload = res.branch
          ? { ok: false, error: res.error, branch: res.branch }
          : { ok: false, error: res.error };
        console.log(JSON.stringify(errPayload, null, 2));
      } else {
        console.error(res.error);
      }
      return 1;
    }

    if (jsonOutput) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            gitGuide: enabled,
            dryRun: res.dryRun,
            manifestPath: res.manifestPath
          },
          null,
          2
        )
      );
      return 0;
    }

    const prefix = res.dryRun ? '[dry-run] ' : '';
    console.log(renderSectionHeader(theme, 'GUÍA GIT'));
    console.log(
      enabled
        ? theme.ok(`  ${prefix}Ayuda guiada de Git/PR ACTIVADA en este proyecto (gitGuide: true).`)
        : theme.dim(`  ${prefix}Ayuda guiada de Git/PR DESACTIVADA en este proyecto (gitGuide: false).`)
    );
    console.log(theme.dim(`  Guardado en: ${path.relative(cwd, res.manifestPath) || res.manifestPath}`));
    console.log(theme.dim('  Puedes consultar los comandos cuando quieras ejecutando:'));
    console.log(theme.cmd('swf guide'));
    return 0;
  }

  if (normalized === 'status') {
    const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
    const manifest = readJsonIfExists(manifestPath);
    const enabled = Boolean(manifest && manifest.gitGuide === true);
    if (jsonOutput) {
      console.log(
        JSON.stringify(
          {
            gitGuide: enabled,
            hasManifest: Boolean(manifest),
            manifestPath
          },
          null,
          2
        )
      );
      return 0;
    }

    console.log(renderSectionHeader(theme, 'ESTADO GUÍA GIT'));
    console.log(
      enabled
        ? `  Estado automático para el agente: ${theme.ok('ACTIVO (gitGuide: true)')}`
        : `  Estado automático para el agente: ${theme.dim('APAGADO por defecto (gitGuide: false)')}`
    );
    console.log(theme.dim(`  Para ${enabled ? 'desactivarlo' : 'activarlo'}:`));
    console.log(theme.cmd(enabled ? 'swf guide off' : 'swf guide on'));
    console.log(theme.dim('  Consulta bajo demanda disponible siempre con:'));
    console.log(theme.cmd('swf guide'));
    return 0;
  }

  const data = buildGitGuideData(cwd, flags);
  if (jsonOutput) {
    console.log(JSON.stringify(data, null, 2));
    return 0;
  }

  console.log(renderGuideText(data, normalized, theme));
  return 0;
}
