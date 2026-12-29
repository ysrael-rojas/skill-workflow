import fs from 'node:fs';
import path from 'node:path';
import { PACKAGE_VERSION, WIKI_REPO_DIR } from '../constants.mjs';
import {
  inspectBranchDivergence,
  inspectGitStatus,
  inspectWorkingTree,
  isPathIgnoredByGit,
  isProtectedBranch
} from '../git.mjs';
import {
  createGuideTheme,
  detectDefaultShell,
  formatShellCommands,
  renderBoxBanner,
  renderSectionDivider,
  shouldUseColor
} from '../ui.mjs';
import { readJsonIfExists } from '../update-check.mjs';
import { resolveProjectWiki } from '../wiki.mjs';

const MICRO_CHANGE_MAX_FILES = 2;
const TRIAGE_SAMPLE_LIMIT = 3;

const EMPTY_WORKING_TREE = {
  files: [],
  staged: [],
  unstaged: [],
  untracked: [],
  sensitiveFiles: [],
  safeFiles: []
};

const EMPTY_DIVERGENCE = {
  comparable: false,
  leftRef: null,
  rightRef: null,
  leftAhead: 0,
  rightAhead: 0
};

const SIGNIFICANT_PATH_RE = /(?:^|\/)(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|Dockerfile|docker-compose[^/]*|\.github\/|\.githooks\/|prisma\/|migrations?\/|schema\.|CONTRACT\.md$|skill-workflow\.json$|\.env|.*\.sql$|src\/|bin\/|plugins\/|api\/|lib\/|server\/)/i;
const DOC_OR_TEST_RE = /(?:^|\/)(?:README\.md|CHANGELOG\.md|docs\/|.*\.md$|test\/|tests\/|.*\.test\.|.*\.spec\.)/i;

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
  if (isProtectedBranch(git.currentBranch)) {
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
  if (isProtectedBranch(git.currentBranch)) {
    reasons.push(`Rama protegida "${git.currentBranch}" (cambia a dev antes de editar).`);
  }
  if (sensitiveFiles.length > 0) {
    reasons.push(`Archivos sensibles detectados (${sensitiveFiles.length}).`);
  }
  if (files.length > MICRO_CHANGE_MAX_FILES) {
    reasons.push(`Alcance de ${files.length} archivos (> ${MICRO_CHANGE_MAX_FILES} archivos).`);
  }

  const significantHits = files
    .map((file) => String(file.path || '').replace(/\\/g, '/'))
    .filter((filePath) => filePath && SIGNIFICANT_PATH_RE.test(filePath) && !DOC_OR_TEST_RE.test(filePath));

  if (significantHits.length > 0) {
    const sample = significantHits.slice(0, TRIAGE_SAMPLE_LIMIT).join(', ');
    const suffix = significantHits.length > TRIAGE_SAMPLE_LIMIT ? ', ...' : '';
    reasons.push(`Impacto en código/config/infraestructura (${sample}${suffix}).`);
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
  const workingTree = git.isRepo ? inspectWorkingTree(cwd) : EMPTY_WORKING_TREE;
  const divergence =
    git.isRepo && git.hasCommits && git.hasDev && git.hasMain
      ? inspectBranchDivergence(cwd, 'dev', 'main')
      : EMPTY_DIVERGENCE;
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

function formatBranchLabel(git, theme) {
  if (!git.isRepo) return theme.danger('sin Git');
  if (!git.hasCommits) return theme.cmdAlt(`${git.currentBranch || 'main'} (sin commits)`);
  if (isProtectedBranch(git.currentBranch)) return theme.danger(`${git.currentBranch} (protegida)`);
  return theme.ok(git.currentBranch || 'DETACHED HEAD');
}

function formatSyncLabel(divergence, theme) {
  if (!divergence.comparable) return theme.dim('N/A');
  if (divergence.rightAhead > 0) {
    return theme.cmdAlt(
      `${divergence.rightRef} adelante +${divergence.rightAhead} | dev adelante +${divergence.leftAhead}`
    );
  }
  return theme.ok(`alineado con ${divergence.rightRef} (dev +${divergence.leftAhead})`);
}

function formatWikiState(wikiSummary, theme) {
  if (!wikiSummary.enabled) return theme.dim('desactivada');
  if (wikiSummary.mode === 'repo' && !wikiSummary.trusted) return theme.cmdAlt('activa (sin aprobar)');
  if (wikiSummary.unseeded) return theme.cmdAlt('activa (sin poblar)');
  return theme.ok('activa');
}

function formatWikiLine(wikiSummary, theme) {
  const detail = wikiSummary.mode ? ` (${wikiSummary.mode}: ${wikiSummary.path || 'N/A'})` : '';
  return `  Wiki:            ${formatWikiState(wikiSummary, theme)}${detail}`;
}

export async function runStatus(flags = {}, cwd = process.cwd()) {
  const { git, workingTree, divergence, wikiSummary, manifest, payload } = collectStatusData(flags, cwd);
  if (flags.json) {
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  const { hooksActive, gitignoreProtected, nextStep } = payload;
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
    renderBoxBanner(theme, [
      `${theme.header('ESTADO · skill-workflow (swf status)')} ${theme.dim(`v${PACKAGE_VERSION}`)}`
    ]),
    `  Rama activa:     ${formatBranchLabel(git, theme)}`,
    `  Sync dev/main:   ${formatSyncLabel(divergence, theme)}`,
    `  Cambios:         ${changesText}`,
    `  Seguridad:       ${securityParts.join(' | ')}`,
    `  Contrato:        ${contractText}`
  ];

  if (wikiSummary.enabled || wikiSummary.mode) {
    lines.push(formatWikiLine(wikiSummary, theme));
  }

  lines.push('', renderSectionDivider(theme, 'SIGUIENTE PASO'), `  ${theme.dim(nextStep.reason)}`);
  if (nextStep.command) {
    lines.push(`  ${theme.cmd(nextStep.command)}`);
  }

  console.log(lines.join('\n'));
  return 0;
}
