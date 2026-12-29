import path from 'node:path';
import {
  inspectBranchDivergence,
  inspectGitStatus,
  inspectUpstream,
  inspectWorkingTree,
  isProtectedBranch,
  readLatestTag,
  runGitReadOnly
} from './git.mjs';
import { resolvePrBaseBranch } from './git-guide.mjs';
import { readJsonIfExists } from './json-store.mjs';

const DEFAULT_GRAPH_COMMIT_LIMIT = 12;
const MAX_HASH_LENGTH = 12;
const MAX_SUBJECT_LENGTH = 140;

const EMPTY_DIVERGENCE = {
  comparable: false,
  leftRef: 'dev',
  rightRef: 'main',
  leftAhead: 0,
  rightAhead: 0
};

function pluralizeCommits(count) {
  return `${count} commit${count === 1 ? '' : 's'}`;
}

function readUpstreamPair(cwd) {
  const info = inspectUpstream(cwd);
  if (!info.hasUpstream) return null;
  return { ahead: info.ahead, behind: info.behind };
}

// Git-graph requires parents, refs, --all, and ms timestamps; git.mjs readRecentCommits only emits flat linear log.
function readGraphCommits(cwd, limit = DEFAULT_GRAPH_COMMIT_LIMIT) {
  const res = runGitReadOnly(cwd, [
    'log',
    '--all',
    '-n',
    String(limit),
    '--format=%h%x1f%p%x1f%D%x1f%s%x1f%ct'
  ]);
  if (!res.ok || !res.stdout) return [];

  const commits = [];
  for (const rawLine of res.stdout.split(/\r?\n/)) {
    if (!rawLine) continue;
    const [hash = '', parentsRaw = '', refsRaw = '', subject = '', ctRaw = ''] = rawLine.split('\x1f');
    if (!hash) continue;
    const ct = Number.parseInt(ctRaw, 10);
    commits.push({
      hash: hash.slice(0, MAX_HASH_LENGTH),
      parents: parentsRaw ? parentsRaw.split(/\s+/).filter(Boolean).map((p) => p.slice(0, MAX_HASH_LENGTH)) : [],
      refs: refsRaw ? refsRaw.split(',').map((r) => r.trim()).filter(Boolean) : [],
      subject: subject.slice(0, MAX_SUBJECT_LENGTH),
      ts: Number.isFinite(ct) ? ct * 1000 : null
    });
  }
  return commits;
}

function buildNonRepoGraph(packageVersion) {
  const nodes = [
    {
      id: 'working-tree',
      label: 'Working Tree',
      meta: 'sin Git',
      state: 'warn',
      detail: 'La carpeta todavía no es un repositorio Git.',
      action: { label: 'Ver estado', tab: 'graph' }
    },
    {
      id: 'branch',
      label: 'sin Git',
      meta: 'inicializar',
      state: 'danger',
      detail: 'Ejecuta "swf init --init-git" para iniciar main y dev.',
      command: 'swf init --init-git',
      action: { label: 'Ver Auditoría', tab: 'doctor' }
    },
    {
      id: 'origin-branch',
      label: 'origin',
      meta: 'sin remoto',
      state: 'idle',
      detail: 'Conecta un remoto en GitHub cuando el repo esté creado.',
      action: { label: 'Ver Guía Git', tab: 'guide', step: 'push' }
    },
    {
      id: 'pr',
      label: 'PR → main',
      meta: 'pendiente',
      state: 'idle',
      detail: 'Disponible una vez que el repositorio tenga ramas y remoto.',
      action: { label: 'Ver Guía PR', tab: 'guide', step: 'pr' }
    },
    {
      id: 'main',
      label: 'main (prod)',
      meta: 'N/A',
      state: 'idle',
      detail: 'Rama de producción protegida.',
      action: { label: 'Pre-Release', tab: 'doctor', mode: 'release' }
    },
    {
      id: 'release',
      label: 'sin tag',
      meta: packageVersion ? `pkg v${packageVersion}` : '',
      state: 'idle',
      detail: 'Sin tags publicados todavía.',
      action: { label: 'Pre-Release', tab: 'doctor', mode: 'release' }
    }
  ];

  return {
    isRepo: false,
    activeNodeId: 'branch',
    nodes,
    edges: [
      { from: 'working-tree', to: 'branch', label: '', state: 'idle' },
      { from: 'branch', to: 'origin-branch', label: '', state: 'idle' },
      { from: 'origin-branch', to: 'pr', label: '', state: 'idle' },
      { from: 'pr', to: 'main', label: '', state: 'idle' },
      { from: 'main', to: 'release', label: '', state: 'idle' }
    ],
    commits: [],
    latestTag: null,
    packageVersion,
    upstream: null
  };
}

function computeWorkingTreeStage(workingTree) {
  const fileCount = workingTree.files.length;
  const sensitiveCount = workingTree.sensitiveFiles.length;

  let state = 'ok';
  let meta = 'limpio';
  let detail = 'No hay cambios locales sin commitear.';

  if (sensitiveCount > 0) {
    state = 'danger';
    meta = `${sensitiveCount} sensible(s)`;
    detail = `Atención: ${sensitiveCount} archivo(s) sensible(s) detectado(s). Exclúyelos antes de hacer commit.`;
  } else if (fileCount > 0) {
    state = 'warn';
    meta = `${fileCount} cambio${fileCount === 1 ? '' : 's'}`;
    detail = `${fileCount} archivo(s) pendiente(s) de stage/commit.`;
  }

  return {
    fileCount,
    sensitiveCount,
    state,
    node: {
      id: 'working-tree',
      label: 'Working Tree',
      meta,
      state,
      detail,
      command: fileCount > 0 ? 'swf guide commit' : null,
      action: { label: 'Abrir Commit', tab: 'guide', step: 'commit' }
    }
  };
}

function computeBranchStage({ git, branch, isProtected, fileCount }) {
  let state = 'ok';
  let meta = 'activa';
  let detail = `Rama de trabajo actual: "${branch}".`;
  let command = null;

  if (isProtected) {
    state = 'danger';
    meta = 'protegida';
    detail = `Estás en la rama protegida "${branch}". Cambia a "dev" antes de editar.`;
    command = git.hasDev ? 'git switch dev' : 'git switch -c dev';
  } else if (!git.currentBranch) {
    state = 'danger';
    meta = 'detached';
  } else if (!git.hasCommits) {
    state = 'warn';
    meta = '0 commits';
    detail = 'Crea el commit inicial antes de ramificar "dev".';
  } else if (fileCount > 0) {
    state = 'active';
  }

  return {
    state,
    node: {
      id: 'branch',
      label: branch,
      meta,
      state,
      detail,
      command,
      action: { label: 'Ver Auditoría', tab: 'doctor', mode: 'doctor' }
    }
  };
}

function computeOriginStage({ git, branch, upstream }) {
  let state = 'ok';
  let meta = 'sincronizado';
  let edgeLabel = '';
  let detail = 'Rama sincronizada con el remoto.';
  let command = null;

  if (!git.originUrl) {
    state = 'warn';
    meta = 'sin remoto';
    edgeLabel = 'sin origin';
    detail = 'No hay remoto "origin" configurado.';
  } else if (!upstream) {
    state = 'warn';
    meta = 'sin upstream';
    edgeLabel = 'push -u';
    detail = `La rama "${branch}" aún no tiene upstream remoto.`;
    command = `git push -u origin ${branch}`;
  } else if (upstream.ahead > 0 || upstream.behind > 0) {
    state = 'warn';
    const parts = [];
    if (upstream.ahead > 0) parts.push(`+${upstream.ahead}`);
    if (upstream.behind > 0) parts.push(`-${upstream.behind}`);
    meta = parts.join(' / ');
    edgeLabel = meta;
    detail = `Diferencia con remoto: +${upstream.ahead} por subir, -${upstream.behind} por bajar.`;
    command = upstream.ahead > 0 ? `git push origin ${branch}` : null;
  }

  return {
    state,
    edgeLabel,
    node: {
      id: 'origin-branch',
      label: git.originUrl ? `origin/${branch}` : 'origin',
      meta,
      state,
      detail,
      command,
      action: { label: 'Abrir Push', tab: 'guide', step: 'push' }
    }
  };
}

function computePrStage({ cwd, baseBranch, divergence }) {
  let state = 'idle';
  let meta = 'sin cambios';
  let edgeLabel = '';

  if (divergence.comparable && baseBranch === 'main') {
    if (divergence.leftAhead > 0) {
      state = 'active';
      meta = `+${pluralizeCommits(divergence.leftAhead)}`;
      edgeLabel = `+${divergence.leftAhead}`;
    } else {
      meta = 'al día';
    }
  } else if (baseBranch === 'dev') {
    const aheadRes = runGitReadOnly(cwd, ['rev-list', '--count', 'dev..HEAD']);
    const count = aheadRes.ok ? (Number.parseInt(aheadRes.stdout || '0', 10) || 0) : 0;
    if (count > 0) {
      state = 'active';
      meta = `+${pluralizeCommits(count)}`;
      edgeLabel = `+${count}`;
    }
  }

  const isActive = state === 'active';
  return {
    state,
    edgeLabel,
    node: {
      id: 'pr',
      label: `PR → ${baseBranch}`,
      meta,
      state,
      detail: isActive
        ? `Hay commits listos para Pull Request hacia "${baseBranch}".`
        : `No hay commits nuevos pendientes para "${baseBranch}".`,
      command: isActive ? `swf guide pr --base ${baseBranch}` : null,
      action: { label: 'Abrir PR', tab: 'guide', step: 'pr' }
    }
  };
}

function computeMainStage({ git, divergence }) {
  const mainBehindDev = divergence.comparable && divergence.rightAhead > 0;
  let meta = git.hasMain ? 'presente' : 'sin main';
  if (mainBehindDev) {
    meta = `+${divergence.rightAhead} sin merge`;
  } else if (divergence.comparable) {
    meta = 'alineada';
  }

  return {
    mainBehindDev,
    node: {
      id: 'main',
      label: 'main (prod)',
      meta,
      state: mainBehindDev ? 'warn' : 'ok',
      detail: mainBehindDev
        ? `"main" tiene ${divergence.rightAhead} commit(s) que no están en "dev". Ejecuta back-merge.`
        : 'Rama de producción alineada con desarrollo.',
      command: mainBehindDev ? 'git merge main' : null,
      action: { label: 'Pre-Release', tab: 'doctor', mode: 'release' }
    }
  };
}

function computeReleaseStage({ latestTag, packageVersion }) {
  const normalizedTag = latestTag ? latestTag.replace(/^v/i, '') : null;
  let state = 'ok';
  let meta = packageVersion ? `pkg v${packageVersion}` : '';
  let detail = `Versión alineada con el tag ${latestTag}.`;

  if (!latestTag) {
    state = packageVersion ? 'warn' : 'idle';
    if (!meta) meta = 'sin versión';
    detail = 'Aún no hay tags de versión en el repositorio.';
  } else if (packageVersion && normalizedTag !== packageVersion) {
    state = 'warn';
    meta = `pkg v${packageVersion}`;
    detail = `Último tag ${latestTag} difiere de package.json v${packageVersion}.`;
  }

  return {
    state,
    node: {
      id: 'release',
      label: latestTag || 'sin tag',
      meta,
      state,
      detail,
      command: 'swf release --check',
      action: { label: 'Checklist Release', tab: 'doctor', mode: 'release' }
    }
  };
}

function selectActiveNodeId({ git, isProtected, upstream, wt, main, pr, release }) {
  if (isProtected || !git.hasCommits) return 'branch';
  if (wt.sensitiveCount > 0 || wt.fileCount > 0) return 'working-tree';
  if (!git.originUrl || !upstream || upstream.ahead > 0 || upstream.behind > 0) {
    return 'origin-branch';
  }
  if (main.mainBehindDev) return 'main';
  if (pr.state === 'active') return 'pr';
  if (release.state === 'warn') return 'release';
  return 'branch';
}

function buildFlowEdges({ wt, origin, pr, main, divergence, latestTag, release }) {
  let wtEdgeState = 'ok';
  if (wt.state === 'danger') wtEdgeState = 'danger';
  else if (wt.fileCount > 0) wtEdgeState = 'active';

  let mainEdgeState = 'ok';
  if (main.mainBehindDev) mainEdgeState = 'warn';
  else if (pr.state === 'active') mainEdgeState = 'active';

  return [
    {
      from: 'working-tree',
      to: 'branch',
      label: wt.fileCount > 0 ? `${wt.fileCount}` : '',
      state: wtEdgeState
    },
    {
      from: 'branch',
      to: 'origin-branch',
      label: origin.edgeLabel,
      state: origin.state === 'warn' ? 'warn' : 'ok'
    },
    {
      from: 'origin-branch',
      to: 'pr',
      label: pr.edgeLabel,
      state: pr.state === 'active' ? 'active' : 'idle'
    },
    {
      from: 'pr',
      to: 'main',
      label: main.mainBehindDev ? `-${divergence.rightAhead}` : '',
      state: mainEdgeState
    },
    {
      from: 'main',
      to: 'release',
      label: latestTag || '',
      state: release.state
    }
  ];
}

export function buildGitFlowGraph(cwd) {
  const git = inspectGitStatus(cwd);
  const pkg = readJsonIfExists(path.join(cwd, 'package.json'));
  const packageVersion = typeof pkg?.version === 'string' ? pkg.version.trim() : null;

  if (!git.isRepo) {
    return buildNonRepoGraph(packageVersion);
  }

  const workingTree = inspectWorkingTree(cwd);
  const branch = git.currentBranch || 'DETACHED HEAD';
  const isProtected = isProtectedBranch(branch);
  const baseBranch = isProtected ? 'main' : resolvePrBaseBranch(git.currentBranch, git);
  const upstream = git.hasCommits ? readUpstreamPair(cwd) : null;
  const divergence = git.hasCommits && git.hasDev && git.hasMain
    ? inspectBranchDivergence(cwd, 'dev', 'main')
    : EMPTY_DIVERGENCE;
  const latestTag = git.hasCommits ? readLatestTag(cwd) : null;
  const commits = git.hasCommits ? readGraphCommits(cwd, DEFAULT_GRAPH_COMMIT_LIMIT) : [];

  const wt = computeWorkingTreeStage(workingTree);
  const branchStage = computeBranchStage({ git, branch, isProtected, fileCount: wt.fileCount });
  const origin = computeOriginStage({ git, branch, upstream });
  const pr = computePrStage({ cwd, baseBranch, divergence });
  const main = computeMainStage({ git, divergence });
  const release = computeReleaseStage({ latestTag, packageVersion });

  return {
    isRepo: true,
    activeNodeId: selectActiveNodeId({ git, isProtected, upstream, wt, main, pr, release }),
    nodes: [wt.node, branchStage.node, origin.node, pr.node, main.node, release.node],
    edges: buildFlowEdges({ wt, origin, pr, main, divergence, latestTag, release }),
    commits,
    latestTag,
    packageVersion,
    upstream
  };
}
