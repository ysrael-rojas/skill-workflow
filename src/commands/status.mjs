import fs from 'node:fs';
import path from 'node:path';
import { PACKAGE_VERSION, WIKI_REPO_DIR } from '../constants.mjs';
import {
  inspectBranchDivergence,
  inspectGitStatus,
  inspectWorkingTree,
  isPathIgnoredByGit
} from '../git.mjs';
import {
  createGuideTheme,
  detectDefaultShell,
  formatShellCommands,
  shouldUseColor
} from '../ui.mjs';
import { readJsonIfExists } from '../update-check.mjs';
import { resolveProjectWiki } from '../wiki.mjs';

function resolveNextStep({ git, workingTree, divergence, wikiSummary }) {
  const shell = detectDefaultShell();
  if (!git.isRepo) {
    return {
      reason: 'La carpeta aún no es un repositorio Git.',
      command: 'swf init --init-git'
    };
  }
  if (!git.hasCommits) {
    return {
      reason: 'El repositorio aún no tiene commits; crea el primer commit antes de crear "dev".',
      command: formatShellCommands(['git add .', 'git commit -m "chore: initial commit"'], shell)
    };
  }
  if (git.currentBranch === 'main' || git.currentBranch === 'master') {
    return {
      reason: `Estás en la rama protegida "${git.currentBranch}".`,
      command: git.hasDev ? 'git switch dev' : 'git switch -c dev'
    };
  }
  if (workingTree.sensitiveFiles.length > 0) {
    return {
      reason: `Hay ${workingTree.sensitiveFiles.length} archivo(s) sensible(s) detectado(s) sin ignorar.`,
      command: 'swf guide commit'
    };
  }
  if (workingTree.files.length > 0) {
    return {
      reason: `Hay ${workingTree.files.length} cambio(s) pendiente(s) por commitear.`,
      command: 'swf guide commit'
    };
  }
  if (divergence.comparable && divergence.rightAhead > 0) {
    return {
      reason: `"${divergence.rightRef}" está ${divergence.rightAhead} commit(s) por delante de "dev".`,
      command: formatShellCommands(['git switch dev', `git merge ${divergence.rightRef}`], shell)
    };
  }
  if (divergence.comparable && divergence.leftAhead > 0) {
    return {
      reason: `"dev" tiene ${divergence.leftAhead} commit(s) listos para validar antes de liberar.`,
      command: 'swf release --check'
    };
  }
  if (wikiSummary.enabled && wikiSummary.mode === 'repo' && !wikiSummary.trusted) {
    return {
      reason: 'La wiki repo aún no está aprobada localmente en este equipo.',
      command: 'swf wiki on'
    };
  }
  if (wikiSummary.enabled && wikiSummary.unseeded) {
    return {
      reason: 'La LLM Wiki está sin poblar (Bootstrap pendiente con tu agente).',
      command: 'swf wiki status'
    };
  }
  return {
    reason: 'Árbol limpio y sincronizado; listo para iniciar una nueva tarea en dev.',
    command: null
  };
}

export async function runStatus(flags = {}, cwd = process.cwd()) {
  const jsonOutput = Boolean(flags.json);
  const git = inspectGitStatus(cwd);
  const workingTree = git.isRepo
    ? inspectWorkingTree(cwd)
    : { files: [], staged: [], unstaged: [], untracked: [], sensitiveFiles: [], safeFiles: [] };
  const divergence =
    git.isRepo && git.hasCommits && git.hasDev && git.hasMain
      ? inspectBranchDivergence(cwd, 'dev', 'main')
      : { comparable: false, leftRef: null, rightRef: null, leftAhead: 0, rightAhead: 0 };
  const gitignoreProtected = git.isRepo ? isPathIgnoredByGit(cwd, '.env') : false;
  const manifest = readJsonIfExists(path.join(cwd, '.agents', 'skill-workflow.json'));
  const resolvedWiki = resolveProjectWiki(cwd, flags.home);
  const wikiSummary = {
    enabled: Boolean(resolvedWiki.enabled),
    mode: resolvedWiki.mode,
    path: resolvedWiki.mode === 'repo'
      ? resolvedWiki.relPath || WIKI_REPO_DIR
      : resolvedWiki.wikiDir,
    trusted: Boolean(resolvedWiki.trusted),
    unseeded: Boolean(resolvedWiki.unseeded)
  };
  const hooksActive =
    git.isRepo &&
    git.hooksPath === '.githooks' &&
    fs.existsSync(path.join(cwd, '.githooks', 'pre-commit'));
  const nextStep = resolveNextStep({ git, workingTree, divergence, wikiSummary });

  const payload = {
    version: PACKAGE_VERSION,
    projectVersion: manifest?.version || null,
    isRepo: git.isRepo,
    hasCommits: git.hasCommits,
    branch: git.currentBranch,
    hooksActive,
    gitignoreProtected,
    branchSync: divergence,
    workingTree: {
      total: workingTree.files.length,
      staged: workingTree.staged.length,
      unstaged: workingTree.unstaged.length,
      untracked: workingTree.untracked.length,
      sensitiveFiles: workingTree.sensitiveFiles
    },
    wiki: wikiSummary,
    nextStep
  };

  if (jsonOutput) {
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  const branchText = !git.isRepo
    ? theme.danger('sin Git')
    : !git.hasCommits
      ? theme.cmdAlt(`${git.currentBranch || 'main'} (sin commits)`)
      : git.currentBranch === 'main' || git.currentBranch === 'master'
        ? theme.danger(`${git.currentBranch} (protegida)`)
        : theme.ok(git.currentBranch || 'DETACHED HEAD');

  let syncText = theme.dim('N/A');
  if (divergence.comparable) {
    if (divergence.rightAhead > 0) {
      syncText = theme.cmdAlt(
        `${divergence.rightRef} adelante +${divergence.rightAhead} | dev adelante +${divergence.leftAhead}`
      );
    } else {
      syncText = theme.ok(
        `alineado con ${divergence.rightRef} (dev +${divergence.leftAhead})`
      );
    }
  }

  const changesText =
    workingTree.files.length === 0
      ? theme.ok('limpio')
      : `${workingTree.files.length} archivo(s) (staged: ${workingTree.staged.length}, unstaged: ${workingTree.unstaged.length}, untracked: ${workingTree.untracked.length})`;

  const securityParts = [
    hooksActive ? theme.ok('hooks ON') : theme.cmdAlt('hooks OFF'),
    gitignoreProtected ? theme.ok('.env ignorado') : theme.cmdAlt('.env SIN ignorar')
  ];
  if (workingTree.sensitiveFiles.length > 0) {
    securityParts.push(theme.danger(`${workingTree.sensitiveFiles.length} sensible(s)`));
  }

  const contractText = manifest?.version
    ? `v${manifest.version} (CLI v${PACKAGE_VERSION})`
    : `sin manifiesto local (CLI v${PACKAGE_VERSION})`;

  const lines = [
    theme.border('╭──────────────────────────────────────────────────────────────────'),
    `${theme.border('│')} ${theme.header('ESTADO · skill-workflow (swf status)')} ${theme.dim(`v${PACKAGE_VERSION}`)}`,
    theme.border('╰──────────────────────────────────────────────────────────────────'),
    `  Rama activa:     ${branchText}`,
    `  Sync dev/main:   ${syncText}`,
    `  Cambios:         ${changesText}`,
    `  Seguridad:       ${securityParts.join(' | ')}`,
    `  Contrato:        ${contractText}`
  ];

  if (wikiSummary.enabled || wikiSummary.mode) {
    const wikiState = wikiSummary.enabled
      ? wikiSummary.mode === 'repo' && !wikiSummary.trusted
        ? theme.cmdAlt('activa (sin aprobar)')
        : wikiSummary.unseeded
          ? theme.cmdAlt('activa (sin poblar)')
          : theme.ok('activa')
      : theme.dim('desactivada');
    const wikiDetail = wikiSummary.mode
      ? ` (${wikiSummary.mode}: ${wikiSummary.path || 'N/A'})`
      : '';
    lines.push(`  Wiki:            ${wikiState}${wikiDetail}`);
  }

  lines.push(
    '',
    `${theme.border('├─')} ${theme.badge('[SIGUIENTE PASO]')}`,
    `  ${theme.dim(nextStep.reason)}`
  );

  if (nextStep.command) {
    lines.push(`  ${theme.cmd(nextStep.command)}`);
  }

  console.log(lines.join('\n'));
  return 0;
}
