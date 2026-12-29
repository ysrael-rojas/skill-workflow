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

const SIGNIFICANT_PATH_RE = /(?:^|\/)(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|Dockerfile|docker-compose[^/]*|\.github\/|\.githooks\/|prisma\/|migrations?\/|schema\.|CONTRACT\.md$|skill-workflow\.json$|\.env|.*\.sql$|src\/|bin\/|plugins\/|api\/|lib\/|server\/)/i;
const DOC_OR_TEST_RE = /(?:^|\/)(?:README\.md|CHANGELOG\.md|docs\/|.*\.md$|test\/|tests\/|.*\.test\.|.*\.spec\.)/i;

export function computeTriageEstimate(workingTree = { files: [], sensitiveFiles: [] }, git = {}) {
  const files = Array.isArray(workingTree.files) ? workingTree.files : [];
  const sensitiveFiles = Array.isArray(workingTree.sensitiveFiles) ? workingTree.sensitiveFiles : [];
  if (files.length === 0) {
    return {
      level: 'none',
      label: 'Sin cambios pendientes',
      fileCount: 0,
      reasons: []
    };
  }

  const reasons = [];
  if (git.currentBranch === 'main' || git.currentBranch === 'master') {
    reasons.push(`Rama protegida "${git.currentBranch}" (cambia a dev antes de editar).`);
  }
  if (sensitiveFiles.length > 0) {
    reasons.push(`Archivos sensibles detectados (${sensitiveFiles.length}).`);
  }
  if (files.length > 2) {
    reasons.push(`Alcance de ${files.length} archivos (> 2 archivos).`);
  }

  const significantHits = files
    .map((f) => String(f.path || '').replace(/\\/g, '/'))
    .filter((p) => p && SIGNIFICANT_PATH_RE.test(p) && !DOC_OR_TEST_RE.test(p));

  if (significantHits.length > 0) {
    const sample = significantHits.slice(0, 3).join(', ');
    reasons.push(`Impacto en código/config/infraestructura (${sample}${significantHits.length > 3 ? ', ...' : ''}).`);
  }

  if (reasons.length > 0) {
    return {
      level: 'significant',
      label: 'Cambio significativo',
      fileCount: files.length,
      reasons
    };
  }

  return {
    level: 'micro',
    label: 'Micro-cambio probable',
    fileCount: files.length,
    reasons: [`Solo ${files.length} archivo(s) de documentación, copy o test aislado sin impacto crítico.`]
  };
}

export function collectStatusData(flags = {}, cwd = process.cwd()) {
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
  const triage = computeTriageEstimate(workingTree, git);

  return {
    git,
    workingTree,
    divergence,
    wikiSummary,
    manifest,
    payload: {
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
      triage,
      nextStep
    }
  };
}

export async function runStatus(flags = {}, cwd = process.cwd()) {
  const jsonOutput = Boolean(flags.json);
  const { git, workingTree, divergence, wikiSummary, manifest, payload } = collectStatusData(flags, cwd);
  const { hooksActive, gitignoreProtected, nextStep } = payload;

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
