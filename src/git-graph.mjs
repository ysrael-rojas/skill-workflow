import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  inspectBranchDivergence,
  inspectGitStatus,
  inspectWorkingTree
} from './git.mjs';
import { readJsonIfExists } from './update-check.mjs';

function runGitReadOnly(cwd, args) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
  } catch {
    return null;
  }
}

function readUpstreamCounts(cwd) {
  const out = runGitReadOnly(cwd, ['rev-list', '--left-right', '--count', '@{u}...HEAD']);
  if (!out) return null;
  const parts = out.split(/\s+/);
  if (parts.length < 2) return null;
  const behind = Number.parseInt(parts[0], 10);
  const ahead = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(behind) || !Number.isFinite(ahead)) return null;
  return { ahead, behind };
}

function readLatestTag(cwd) {
  const out = runGitReadOnly(cwd, ['describe', '--tags', '--abbrev=0']);
  return out ? out.split(/\r?\n/)[0].trim() : null;
}

function readRecentCommits(cwd, limit = 12) {
  const out = runGitReadOnly(cwd, [
    'log',
    '--all',
    `-n`,
    String(limit),
    '--format=%h%x1f%p%x1f%D%x1f%s%x1f%ct'
  ]);
  if (!out) return [];
  const commits = [];
  for (const rawLine of out.split(/\r?\n/)) {
    if (!rawLine) continue;
    const [hash = '', parentsRaw = '', refsRaw = '', subject = '', ctRaw = ''] = rawLine.split('\x1f');
    if (!hash) continue;
    const parents = parentsRaw ? parentsRaw.split(/\s+/).filter(Boolean) : [];
    const refs = refsRaw
      ? refsRaw.split(',').map((r) => r.trim()).filter(Boolean)
      : [];
    const ct = Number.parseInt(ctRaw, 10);
    commits.push({
      hash: hash.slice(0, 12),
      parents: parents.map((p) => p.slice(0, 12)),
      refs,
      subject: subject.slice(0, 140),
      ts: Number.isFinite(ct) ? ct * 1000 : null
    });
  }
  return commits;
}

function inferBaseBranch(branch) {
  if (!branch || branch === 'dev' || branch === 'main' || branch === 'master' || branch.startsWith('hotfix/')) {
    return 'main';
  }
  return 'dev';
}

export function buildGitFlowGraph(cwd) {
  const git = inspectGitStatus(cwd);
  const pkg = readJsonIfExists(path.join(cwd, 'package.json'));
  const packageVersion = typeof pkg?.version === 'string' ? pkg.version.trim() : null;

  if (!git.isRepo) {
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

  const workingTree = inspectWorkingTree(cwd);
  const branch = git.currentBranch || 'DETACHED HEAD';
  const isProtected = branch === 'main' || branch === 'master';
  const baseBranch = inferBaseBranch(branch);
  const upstream = git.hasCommits ? readUpstreamCounts(cwd) : null;
  const divergence =
    git.hasCommits && git.hasDev && git.hasMain
      ? inspectBranchDivergence(cwd, 'dev', 'main')
      : { comparable: false, leftRef: 'dev', rightRef: 'main', leftAhead: 0, rightAhead: 0 };
  const latestTag = git.hasCommits ? readLatestTag(cwd) : null;
  const commits = git.hasCommits ? readRecentCommits(cwd, 12) : [];

  const fileCount = workingTree.files.length;
  const sensitiveCount = workingTree.sensitiveFiles.length;
  const wtState = sensitiveCount > 0 ? 'danger' : fileCount > 0 ? 'warn' : 'ok';
  const wtMeta = sensitiveCount > 0
    ? `${sensitiveCount} sensible(s)`
    : fileCount > 0
      ? `${fileCount} cambio${fileCount === 1 ? '' : 's'}`
      : 'limpio';

  const branchState = isProtected || !git.currentBranch
    ? 'danger'
    : !git.hasCommits
      ? 'warn'
      : fileCount > 0
        ? 'active'
        : 'ok';
  const branchMeta = !git.hasCommits
    ? '0 commits'
    : isProtected
      ? 'protegida'
      : git.currentBranch
        ? 'activa'
        : 'detached';

  let originState = 'ok';
  let originMeta = 'sincronizado';
  let originEdgeLabel = '';
  if (!git.originUrl) {
    originState = 'warn';
    originMeta = 'sin remoto';
    originEdgeLabel = 'sin origin';
  } else if (!upstream) {
    originState = 'warn';
    originMeta = 'sin upstream';
    originEdgeLabel = 'push -u';
  } else if (upstream.ahead > 0 || upstream.behind > 0) {
    originState = 'warn';
    const parts = [];
    if (upstream.ahead > 0) parts.push(`+${upstream.ahead}`);
    if (upstream.behind > 0) parts.push(`-${upstream.behind}`);
    originMeta = parts.join(' / ');
    originEdgeLabel = originMeta;
  }

  let prState = 'idle';
  let prMeta = 'sin cambios';
  let prEdgeLabel = '';
  if (divergence.comparable && baseBranch === 'main') {
    if (divergence.leftAhead > 0) {
      prState = 'active';
      prMeta = `+${divergence.leftAhead} commit${divergence.leftAhead === 1 ? '' : 's'}`;
      prEdgeLabel = `+${divergence.leftAhead}`;
    } else {
      prMeta = 'al día';
    }
  } else if (baseBranch === 'dev') {
    const branchAheadDev = runGitReadOnly(cwd, ['rev-list', '--count', 'dev..HEAD']);
    const count = Number.parseInt(branchAheadDev || '0', 10) || 0;
    if (count > 0) {
      prState = 'active';
      prMeta = `+${count} commit${count === 1 ? '' : 's'}`;
      prEdgeLabel = `+${count}`;
    }
  }

  const mainBehindDev = divergence.comparable && divergence.rightAhead > 0;
  const mainState = mainBehindDev ? 'warn' : 'ok';
  const mainMeta = mainBehindDev
    ? `+${divergence.rightAhead} sin merge`
    : divergence.comparable
      ? 'alineada'
      : git.hasMain
        ? 'presente'
        : 'sin main';

  const normalizedTag = latestTag ? latestTag.replace(/^v/i, '') : null;
  let releaseState = 'ok';
  let releaseMeta = packageVersion ? `pkg v${packageVersion}` : '';
  if (!latestTag) {
    releaseState = packageVersion ? 'warn' : 'idle';
    if (!releaseMeta) releaseMeta = 'sin versión';
  } else if (packageVersion && normalizedTag !== packageVersion) {
    releaseState = 'warn';
    releaseMeta = `pkg v${packageVersion}`;
  }

  let activeNodeId = 'branch';
  if (isProtected || !git.hasCommits) {
    activeNodeId = 'branch';
  } else if (sensitiveCount > 0 || fileCount > 0) {
    activeNodeId = 'working-tree';
  } else if (!git.originUrl || !upstream || upstream.ahead > 0 || upstream.behind > 0) {
    activeNodeId = 'origin-branch';
  } else if (mainBehindDev) {
    activeNodeId = 'main';
  } else if (prState === 'active') {
    activeNodeId = 'pr';
  } else if (releaseState === 'warn') {
    activeNodeId = 'release';
  }

  const nodes = [
    {
      id: 'working-tree',
      label: 'Working Tree',
      meta: wtMeta,
      state: wtState,
      detail: sensitiveCount > 0
        ? `Atención: ${sensitiveCount} archivo(s) sensible(s) detectado(s). Exclúyelos antes de hacer commit.`
        : fileCount > 0
          ? `${fileCount} archivo(s) pendiente(s) de stage/commit.`
          : 'No hay cambios locales sin commitear.',
      command: fileCount > 0 ? 'swf guide commit' : null,
      action: { label: 'Abrir Commit', tab: 'guide', step: 'commit' }
    },
    {
      id: 'branch',
      label: branch,
      meta: branchMeta,
      state: branchState,
      detail: isProtected
        ? `Estás en la rama protegida "${branch}". Cambia a "dev" antes de editar.`
        : !git.hasCommits
          ? 'Crea el commit inicial antes de ramificar "dev".'
          : `Rama de trabajo actual: "${branch}".`,
      command: isProtected ? (git.hasDev ? 'git switch dev' : 'git switch -c dev') : null,
      action: { label: 'Ver Auditoría', tab: 'doctor', mode: 'doctor' }
    },
    {
      id: 'origin-branch',
      label: git.originUrl ? `origin/${branch}` : 'origin',
      meta: originMeta,
      state: originState,
      detail: !git.originUrl
        ? 'No hay remoto "origin" configurado.'
        : !upstream
          ? `La rama "${branch}" aún no tiene upstream remoto.`
          : upstream.ahead > 0 || upstream.behind > 0
            ? `Diferencia con remoto: +${upstream.ahead} por subir, -${upstream.behind} por bajar.`
            : 'Rama sincronizada con el remoto.',
      command: upstream && upstream.ahead > 0 ? `git push origin ${branch}` : (!upstream && git.originUrl ? `git push -u origin ${branch}` : null),
      action: { label: 'Abrir Push', tab: 'guide', step: 'push' }
    },
    {
      id: 'pr',
      label: `PR → ${baseBranch}`,
      meta: prMeta,
      state: prState,
      detail: prState === 'active'
        ? `Hay commits listos para Pull Request hacia "${baseBranch}".`
        : `No hay commits nuevos pendientes para "${baseBranch}".`,
      command: prState === 'active' ? `swf guide pr --base ${baseBranch}` : null,
      action: { label: 'Abrir PR', tab: 'guide', step: 'pr' }
    },
    {
      id: 'main',
      label: 'main (prod)',
      meta: mainMeta,
      state: mainState,
      detail: mainBehindDev
        ? `"main" tiene ${divergence.rightAhead} commit(s) que no están en "dev". Ejecuta back-merge.`
        : 'Rama de producción alineada con desarrollo.',
      command: mainBehindDev ? 'git merge main' : null,
      action: { label: 'Pre-Release', tab: 'doctor', mode: 'release' }
    },
    {
      id: 'release',
      label: latestTag || 'sin tag',
      meta: releaseMeta,
      state: releaseState,
      detail: !latestTag
        ? 'Aún no hay tags de versión en el repositorio.'
        : packageVersion && normalizedTag !== packageVersion
          ? `Último tag ${latestTag} difiere de package.json v${packageVersion}.`
          : `Versión alineada con el tag ${latestTag}.`,
      command: 'swf release --check',
      action: { label: 'Checklist Release', tab: 'doctor', mode: 'release' }
    }
  ];

  const edges = [
    {
      from: 'working-tree',
      to: 'branch',
      label: fileCount > 0 ? `${fileCount}` : '',
      state: wtState === 'danger' ? 'danger' : fileCount > 0 ? 'active' : 'ok'
    },
    {
      from: 'branch',
      to: 'origin-branch',
      label: originEdgeLabel,
      state: originState === 'warn' ? 'warn' : 'ok'
    },
    {
      from: 'origin-branch',
      to: 'pr',
      label: prEdgeLabel,
      state: prState === 'active' ? 'active' : 'idle'
    },
    {
      from: 'pr',
      to: 'main',
      label: mainBehindDev ? `-${divergence.rightAhead}` : '',
      state: mainBehindDev ? 'warn' : prState === 'active' ? 'active' : 'ok'
    },
    {
      from: 'main',
      to: 'release',
      label: latestTag || '',
      state: releaseState
    }
  ];

  return {
    isRepo: true,
    activeNodeId,
    nodes,
    edges,
    commits,
    latestTag,
    packageVersion,
    upstream
  };
}
