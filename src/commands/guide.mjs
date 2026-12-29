import path from 'node:path';
import { suggestClosest } from '../cli-spec.mjs';
import { PACKAGE_VERSION, resolveRepoSlug } from '../constants.mjs';
import { assertSafeBranchForWrite } from '../git.mjs';
import { buildGitGuideData } from '../git-guide.mjs';
import { writeJsonAtomic } from '../json-store.mjs';
import {
  createGuideTheme,
  renderBoxBanner,
  renderSectionDivider,
  shouldUseColor
} from '../ui.mjs';
import { emitCommandError } from './_shared/cli-io.mjs';
import { readProjectManifest } from './_shared/project-files.mjs';

const VALID_SUBCOMMANDS = ['on', 'off', 'status', 'commit', 'push', 'pr'];
const VALID_SUBCOMMAND_SET = new Set(VALID_SUBCOMMANDS);

export function updateGuideManifest(cwd, enabled, flags = {}) {
  const manifestState = readProjectManifest(cwd);
  if (manifestState.status === 'corrupted') {
    return {
      ok: false,
      error: `El manifiesto ${manifestState.path} contiene JSON inválido (${manifestState.error}). Repáralo antes de cambiar gitGuide.`
    };
  }
  const existing = manifestState.status === 'ok' ? manifestState.data : null;
  const dryRun = Boolean(flags['dry-run']);

  const nextManifest = {
    version: existing?.version || PACKAGE_VERSION,
    repo: resolveRepoSlug(flags.repo || existing?.repo),
    ...(existing || {}),
    gitGuide: Boolean(enabled),
    updatedAt: new Date().toISOString()
  };

  if (!dryRun) {
    writeJsonAtomic(manifestState.path, nextManifest);
  }

  return {
    ok: true,
    manifestPath: manifestState.path,
    created: !existing,
    dryRun,
    manifest: nextManifest
  };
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
  if (!res.ok) return res;
  return {
    ok: true,
    gitGuide: Boolean(enabled),
    dryRun: res.dryRun,
    manifestPath: res.manifestPath,
    created: res.created
  };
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

function renderGuideHeader(data, theme) {
  const branchLabel = data.git.currentBranch || 'sin-git';
  const modeLabel = data.gitGuideEnabled ? 'ON (automático)' : 'OFF (solo bajo demanda)';
  const shellLabel = data.shell === 'ps' ? 'PowerShell' : 'Bash';
  return renderBoxBanner(theme, [
    `${theme.header('GUÍA GIT & PR · skill-workflow')} ${theme.dim(`v${PACKAGE_VERSION}`)}`,
    theme.dim(`Rama: ${branchLabel} | Base PR: ${data.pr.baseBranch} | Shell: ${shellLabel} | Modo auto: ${modeLabel}`)
  ]);
}

function renderCommitSection(commit, theme) {
  const lines = ['', renderSectionDivider(theme, 'COMMIT')];
  for (const warning of commit.warnings) {
    lines.push(theme.danger(`! ${warning}`));
  }
  for (const note of commit.notes) {
    lines.push(theme.dim(`  ${note}`));
  }
  if (commit.recommendedMessage) {
    lines.push(`  Mensaje sugerido: ${theme.suggestBold(commit.recommendedMessage)}`);
  }
  if (commit.commands.length > 0) {
    lines.push(theme.dim('  Comandos listos para copiar:'));
    lines.push(...renderCommandsBlock(theme, commit.commands));
  }
  return lines;
}

function renderPushSection(push, theme) {
  const lines = ['', renderSectionDivider(theme, 'PUSH')];
  for (const warning of push.warnings) {
    lines.push(theme.danger(`! ${warning}`));
  }
  for (const note of push.notes) {
    lines.push(theme.dim(`  ${note}`));
  }
  if (push.commands.length > 0) {
    lines.push(theme.dim('  Comandos listos para copiar:'));
    lines.push(...renderCommandsBlock(theme, push.commands));
  }
  return lines;
}

function renderPostMergeSection(pr, theme) {
  if (pr.postMerge && pr.postMerge.commands.length > 0) {
    const isHotfix = pr.postMerge.mode === 'hotfix';
    let title = 'POST-MERGE (ACTUALIZAR Y LIMPIAR RAMA)';
    if (isHotfix) {
      title = 'POST-MERGE / BACK-MERGE OBLIGATORIO (hotfix -> main -> dev)';
    } else if (pr.postMerge.mode === 'release') {
      title = `POST-MERGE (TAG Y ALINEACIÓN ${pr.baseBranch} -> dev)`;
    }
    const lines = ['', renderSectionDivider(theme, title)];
    for (const note of pr.postMerge.notes) {
      lines.push(isHotfix ? theme.danger(`! ${note}`) : theme.dim(`  ${note}`));
    }
    lines.push(theme.dim('  Ejecuta después de hacer Merge en GitHub:'));
    lines.push(...renderCommandsBlock(theme, pr.postMerge.commands));
    return lines;
  }

  if (pr.backMergeCommands.length > 0) {
    return [
      '',
      renderSectionDivider(theme, 'BACK-MERGE OBLIGATORIO (hotfix -> dev)'),
      theme.danger('! Después de fusionar el hotfix en main, sincroniza dev inmediatamente:'),
      ...renderCommandsBlock(theme, pr.backMergeCommands)
    ];
  }

  return [];
}

function renderPrSection(pr, theme) {
  const lines = ['', renderSectionDivider(theme, `PR (${pr.headBranch || '?'} -> ${pr.baseBranch})`)];
  for (const note of pr.notes) {
    lines.push(theme.dim(`  ${note}`));
  }
  if (pr.title) {
    lines.push(`  Título sugerido: ${theme.suggestBold(pr.title)}`);
  }
  if (pr.body) {
    lines.push(theme.dim('  Contenido sugerido (Markdown):'));
    for (const bodyLine of pr.body.split('\n')) {
      lines.push(theme.suggest(`  ${bodyLine}`));
    }
  }
  if (pr.consoleCommands.length > 0) {
    lines.push('', renderSectionDivider(theme, 'PR CONSOLA (gh)'), theme.dim('  Ejecuta en terminal:'));
    lines.push(...renderCommandsBlock(theme, pr.consoleCommands));
  }
  if (pr.webSteps.length > 0) {
    lines.push('', renderSectionDivider(theme, 'PR WEB (GitHub)'));
    if (pr.webUrl) {
      lines.push(`  URL directa: ${theme.suggestBold(pr.webUrl)}`);
    }
    pr.webSteps.forEach((step, idx) => {
      lines.push(theme.dim(`  ${idx + 1}. ${step}`));
    });
  }
  lines.push(...renderPostMergeSection(pr, theme));
  return lines;
}

function renderGuideText(data, sectionFilter, theme) {
  const lines = [renderGuideHeader(data, theme)];
  if (!sectionFilter || sectionFilter === 'commit') {
    lines.push(...renderCommitSection(data.commit, theme));
  }
  if (!sectionFilter || sectionFilter === 'push') {
    lines.push(...renderPushSection(data.push, theme));
  }
  if (!sectionFilter || sectionFilter === 'pr') {
    lines.push(...renderPrSection(data.pr, theme));
  }

  const toggleHint = data.gitGuideEnabled
    ? 'Tip: el modo automático para el agente está ACTIVO. Para apagarlo: swf guide off'
    : 'Tip: el modo automático está APAGADO por defecto. Para activarlo en este proyecto: swf guide on';
  lines.push('', theme.dim(toggleHint));
  return lines.join('\n');
}

function runGuideToggle({ cwd, enabled, flags, theme }) {
  const jsonOutput = Boolean(flags.json);
  const res = setGitGuideEnabled(cwd, enabled, flags);
  if (!res.ok) {
    const extra = res.branch ? { branch: res.branch } : null;
    return emitCommandError(res.error, { json: jsonOutput, extra });
  }

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        { ok: true, gitGuide: enabled, dryRun: res.dryRun, manifestPath: res.manifestPath },
        null,
        2
      )
    );
    return 0;
  }

  const prefix = res.dryRun ? '[dry-run] ' : '';
  console.log(renderSectionDivider(theme, 'GUÍA GIT'));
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

function runGuideStatus({ cwd, flags, theme }) {
  const jsonOutput = Boolean(flags.json);
  const manifestState = readProjectManifest(cwd);
  if (manifestState.status === 'corrupted') {
    return emitCommandError(
      `El manifiesto ${manifestState.path} contiene JSON inválido (${manifestState.error}).`,
      { json: jsonOutput }
    );
  }

  const manifest = manifestState.status === 'ok' ? manifestState.data : null;
  const enabled = Boolean(manifest && manifest.gitGuide === true);
  if (jsonOutput) {
    console.log(
      JSON.stringify(
        { gitGuide: enabled, hasManifest: Boolean(manifest), manifestPath: manifestState.path },
        null,
        2
      )
    );
    return 0;
  }

  console.log(renderSectionDivider(theme, 'ESTADO GUÍA GIT'));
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

function runGuideDisplay({ cwd, section, flags, theme }) {
  const data = buildGitGuideData(cwd, flags);
  if (flags.json) {
    console.log(JSON.stringify(data, null, 2));
    return 0;
  }
  console.log(renderGuideText(data, section, theme));
  return 0;
}

export async function runGuide(subcommand = null, flags = {}, cwd = process.cwd()) {
  const normalized = typeof subcommand === 'string' ? subcommand.trim().toLowerCase() : null;
  if (normalized && !VALID_SUBCOMMAND_SET.has(normalized)) {
    const suggestion = suggestClosest(normalized, VALID_SUBCOMMANDS);
    const hint = suggestion ? ` ¿Quisiste decir "${suggestion}"?` : '';
    return emitCommandError(
      `Subcomando desconocido para guide: "${subcommand}".${hint} Usa: on, off, status, commit, push o pr.`,
      { json: Boolean(flags.json) }
    );
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  if (normalized === 'on' || normalized === 'off') {
    return runGuideToggle({ cwd, enabled: normalized === 'on', flags, theme });
  }
  if (normalized === 'status') {
    return runGuideStatus({ cwd, flags, theme });
  }
  return runGuideDisplay({ cwd, section: normalized, flags, theme });
}
