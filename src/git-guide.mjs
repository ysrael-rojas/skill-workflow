import fs from 'node:fs';
import path from 'node:path';
import {
  hasGitTag,
  inspectBranchRange,
  inspectGitStatus,
  inspectUpstream,
  inspectWorkingTree,
  isGhAvailable,
  parseGitHubRepoSlug
} from './git.mjs';
import { readJsonIfExists } from './update-check.mjs';

/**
 * Resolves target shell syntax ('ps' for PowerShell or 'bash' for POSIX shells).
 */
export function resolveShell(flagShell, platform = process.platform) {
  if (typeof flagShell === 'string') {
    const normalized = flagShell.trim().toLowerCase();
    if (normalized === 'ps' || normalized === 'powershell' || normalized === 'pwsh') {
      return 'ps';
    }
    if (normalized === 'bash' || normalized === 'sh' || normalized === 'zsh') {
      return 'bash';
    }
  }
  return platform === 'win32' ? 'ps' : 'bash';
}

/**
 * Quotes a single command-line argument safely for PowerShell or Bash.
 */
export function quoteArg(value, shell = 'ps') {
  const text = String(value ?? '').replace(/[\r\n]+/g, ' ');
  if (shell === 'bash') {
    return `'${text.replace(/'/g, `'\\''`)}'`;
  }
  return `'${text.replace(/'/g, "''")}'`;
}

function quotePathArg(filePath, shell = 'ps') {
  if (/^[A-Za-z0-9_./\\:-]+$/.test(filePath)) {
    return filePath;
  }
  return quoteArg(filePath, shell);
}

/**
 * Determines the default PR base branch according to the skill-workflow branch contract.
 */
export function resolvePrBaseBranch(currentBranch, gitStatus, baseOverride) {
  if (baseOverride && typeof baseOverride === 'string' && baseOverride.trim()) {
    return baseOverride.trim();
  }
  if (!currentBranch || currentBranch === 'dev') {
    return 'main';
  }
  if (/^hotfix\//i.test(currentBranch)) {
    return 'main';
  }
  if (/^(feat|fix|chore|docs|refactor|test|ci|build)\//i.test(currentBranch)) {
    return gitStatus?.hasDev ? 'dev' : 'main';
  }
  return gitStatus?.hasDev ? 'dev' : 'main';
}

function isDocPath(filePath) {
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  return norm.endsWith('.md') || norm.startsWith('docs/');
}

function isTestPath(filePath) {
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  return (
    norm.startsWith('test/') ||
    norm.startsWith('tests/') ||
    /\.test\.[^/]+$/.test(norm) ||
    /\.spec\.[^/]+$/.test(norm)
  );
}

function isCiPath(filePath) {
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  return norm.startsWith('.github/workflows/') || norm === '.github/pull_request_template.md';
}

function isGovernanceOrConfigPath(filePath) {
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  return (
    norm.startsWith('.agents/') ||
    norm.startsWith('.githooks/') ||
    norm === 'package.json' ||
    norm === 'package-lock.json' ||
    norm === 'pnpm-lock.yaml' ||
    norm === 'yarn.lock' ||
    norm === '.gitignore' ||
    norm === '.gitattributes' ||
    norm === '.env.prod.example'
  );
}

function inferScopeFromBranchAndFiles(currentBranch, filePaths) {
  if (currentBranch && currentBranch.includes('/')) {
    const slug = currentBranch.split('/').slice(1).join('-').replace(/[^a-zA-Z0-9_-]/g, '');
    if (slug) {
      return slug.slice(0, 24).toLowerCase();
    }
  }
  if (filePaths.length === 1) {
    const base = path.posix.basename(filePaths[0].replace(/\\/g, '/'), path.posix.extname(filePaths[0]));
    if (base && !['readme', 'contract', 'agents', 'package', 'index'].includes(base.toLowerCase())) {
      return base.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 20) || null;
    }
  }
  return null;
}

function buildCommitSummary(type, filePaths) {
  if (filePaths.length === 0) {
    return 'actualizar proyecto';
  }
  const normalized = filePaths.map((p) => p.replace(/\\/g, '/'));
  const names = normalized.slice(0, 2).map((p) => path.posix.basename(p));
  const extra = normalized.length > 2 ? ` y ${normalized.length - 2} más` : '';

  if (type === 'docs') {
    return normalized.length === 1
      ? `actualizar ${names[0]}`
      : `actualizar documentación (${names.join(', ')}${extra})`;
  }
  if (type === 'test') {
    return normalized.length === 1
      ? `actualizar pruebas en ${names[0]}`
      : `actualizar pruebas (${names.join(', ')}${extra})`;
  }
  if (type === 'ci') {
    return normalized.length === 1
      ? `actualizar workflow ${names[0]}`
      : 'actualizar configuración de CI/GitHub';
  }
  if (type === 'fix') {
    return normalized.length === 1
      ? `corregir ${names[0]}`
      : `corregir cambios en ${names.join(', ')}${extra}`;
  }
  if (type === 'chore') {
    return normalized.length === 1
      ? `actualizar ${names[0]}`
      : `actualizar configuración (${names.join(', ')}${extra})`;
  }
  return normalized.length === 1
    ? `implementar cambios en ${names[0]}`
    : `implementar cambios en ${names.join(', ')}${extra}`;
}

/**
 * Recommends a Conventional Commit message from branch name, changed files, and user overrides.
 */
export function recommendCommitMessage({ files = [], safeFiles = null, currentBranch = null, overrides = {} } = {}) {
  if (overrides.msg && typeof overrides.msg === 'string' && overrides.msg.trim()) {
    return overrides.msg.replace(/[\r\n]+/g, ' ').trim();
  }

  const targetPaths = Array.isArray(safeFiles) && safeFiles.length > 0
    ? safeFiles
    : files.map((f) => (typeof f === 'string' ? f : f.path)).filter(Boolean);

  let type = overrides.type && typeof overrides.type === 'string' ? overrides.type.trim() : null;
  if (!type) {
    if (/^(fix|hotfix)\//i.test(currentBranch || '')) {
      type = 'fix';
    } else if (/^feat\//i.test(currentBranch || '')) {
      type = 'feat';
    } else if (/^docs\//i.test(currentBranch || '')) {
      type = 'docs';
    } else if (/^refactor\//i.test(currentBranch || '')) {
      type = 'refactor';
    } else if (/^test\//i.test(currentBranch || '')) {
      type = 'test';
    } else if (targetPaths.length > 0 && targetPaths.every(isDocPath)) {
      type = 'docs';
    } else if (targetPaths.length > 0 && targetPaths.every(isTestPath)) {
      type = 'test';
    } else if (targetPaths.length > 0 && targetPaths.every(isCiPath)) {
      type = 'ci';
    } else if (targetPaths.length > 0 && targetPaths.every(isGovernanceOrConfigPath)) {
      type = 'chore';
    } else {
      const hasSourceOrAdded = files.some(
        (f) =>
          typeof f === 'object' &&
          (f.untracked || f.indexStatus === 'A' || String(f.path || '').replace(/\\/g, '/').startsWith('src/'))
      );
      type = hasSourceOrAdded ? 'feat' : 'chore';
    }
  }

  const explicitScope = overrides.scope && typeof overrides.scope === 'string'
    ? overrides.scope.trim()
    : null;
  const scope = explicitScope || inferScopeFromBranchAndFiles(currentBranch, targetPaths);
  const header = scope ? `${type}(${scope}):` : `${type}:`;
  const summary = buildCommitSummary(type, targetPaths);
  return `${header} ${summary}`;
}

function readVerificationCommands(cwd) {
  const agentsPath = path.join(cwd, 'AGENTS.md');
  const found = [];
  if (!fs.existsSync(agentsPath)) {
    return found;
  }
  try {
    const content = fs.readFileSync(agentsPath, 'utf8');
    for (const label of ['Lint', 'Typecheck', 'Tests', 'Build']) {
      const match = content.match(new RegExp(`^-\\s*${label}:\\s*\`([^\`]+)\``, 'mi'));
      if (match && match[1] && !/^N\/A\b/i.test(match[1].trim())) {
        found.push(`${label}: \`${match[1].trim()}\``);
      }
    }
  } catch {
    return found;
  }
  return found;
}

/**
 * Builds commit guidance and copy-pasteable commands for the current repository state.
 */
export function buildCommitSection({ git, workingTree, shell, overrides = {} }) {
  if (!git.isRepo) {
    return {
      needed: false,
      blocked: true,
      recommendedMessage: null,
      warnings: ['Esta carpeta aún no es un repositorio Git.'],
      notes: ['Inicializa Git con rama main y dev antes de commitear:'],
      commands: ['git init -b main', 'swf init --init-git']
    };
  }

  const branch = git.currentBranch || 'HEAD';
  const warnings = [];
  const notes = [];
  const commands = [];

  if (!git.hasCommits) {
    const msg = recommendCommitMessage({
      files: workingTree.files,
      safeFiles: workingTree.safeFiles,
      currentBranch: branch,
      overrides
    });
    notes.push('El repositorio aún no tiene commits. Crea el commit inicial y luego abre la rama "dev".');
    if (workingTree.sensitiveFiles.length > 0) {
      warnings.push(
        `Archivos sensibles detectados (no incluidos en git add): ${workingTree.sensitiveFiles.join(', ')}`
      );
      if (workingTree.safeFiles.length > 0) {
        const safeArgs = workingTree.safeFiles.map((f) => quotePathArg(f, shell)).join(' ');
        commands.push(`git add -- ${safeArgs}`);
      }
    } else if (workingTree.files.length > 0) {
      commands.push('git add .');
    }
    commands.push(`git commit -m ${quoteArg(msg, shell)}`);
    commands.push('git switch -c dev');
    return {
      needed: true,
      blocked: false,
      recommendedMessage: msg,
      warnings,
      notes,
      commands
    };
  }

  if (branch === 'main' || branch === 'master') {
    const switchCmd = git.hasDev ? 'git switch dev' : 'git switch -c dev';
    warnings.push(
      `Estás en la rama protegida "${branch}". El contrato prohíbe hacer commits directos aquí.`
    );
    notes.push('Cambia a "dev" primero (tus cambios locales sin commitear se moverán contigo si no hay conflicto):');
    commands.push(switchCmd);
    const msg = recommendCommitMessage({
      files: workingTree.files,
      safeFiles: workingTree.safeFiles,
      currentBranch: 'dev',
      overrides
    });
    if (workingTree.files.length > 0) {
      if (workingTree.sensitiveFiles.length > 0) {
        warnings.push(
          `Archivos sensibles detectados (excluidos): ${workingTree.sensitiveFiles.join(', ')}`
        );
        if (workingTree.safeFiles.length > 0) {
          commands.push(`git add -- ${workingTree.safeFiles.map((f) => quotePathArg(f, shell)).join(' ')}`);
        }
      } else {
        commands.push('git add .');
      }
      commands.push(`git commit -m ${quoteArg(msg, shell)}`);
    }
    return {
      needed: true,
      blocked: true,
      recommendedMessage: workingTree.files.length > 0 ? msg : null,
      warnings,
      notes,
      commands
    };
  }

  if (workingTree.files.length === 0) {
    return {
      needed: false,
      blocked: false,
      recommendedMessage: null,
      warnings: [],
      notes: [`Árbol de trabajo limpio en "${branch}"; no hay cambios pendientes por commitear.`],
      commands: []
    };
  }

  const msg = recommendCommitMessage({
    files: workingTree.files,
    safeFiles: workingTree.safeFiles,
    currentBranch: branch,
    overrides
  });

  const allStaged = workingTree.unstaged.length === 0 && workingTree.untracked.length === 0;

  if (workingTree.sensitiveFiles.length > 0) {
    warnings.push(
      `Posibles secretos detectados (excluidos de git add): ${workingTree.sensitiveFiles.join(', ')}`
    );
    if (workingTree.safeFiles.length > 0) {
      const safeArgs = workingTree.safeFiles.map((f) => quotePathArg(f, shell)).join(' ');
      commands.push(`git add -- ${safeArgs}`);
    } else {
      notes.push('Solo hay archivos sensibles sin trackear; revísalos antes de añadir nada a Git.');
      return {
        needed: true,
        blocked: true,
        recommendedMessage: msg,
        warnings,
        notes,
        commands: []
      };
    }
  } else if (allStaged) {
    notes.push(`Todos los cambios (${workingTree.staged.length}) ya están en staging en la rama "${branch}".`);
  } else if (workingTree.files.length <= 4) {
    const fileArgs = workingTree.safeFiles.map((f) => quotePathArg(f, shell)).join(' ');
    commands.push(`git add -- ${fileArgs}`);
  } else {
    commands.push('git add .');
  }

  commands.push(`git commit -m ${quoteArg(msg, shell)}`);

  return {
    needed: true,
    blocked: false,
    recommendedMessage: msg,
    warnings,
    notes,
    commands
  };
}

/**
 * Builds push commands and remote sync warnings for the active branch.
 */
export function buildPushSection({ git, upstream, workingTree }) {
  if (!git.isRepo) {
    return {
      needed: false,
      warnings: [],
      notes: ['Inicializa Git primero para poder subir cambios.'],
      commands: []
    };
  }

  const branch = git.currentBranch || 'dev';
  const warnings = [];
  const notes = [];
  const commands = [];

  if (!git.originUrl) {
    warnings.push('No existe remoto "origin" conectado a GitHub.');
    notes.push('Conecta primero un repositorio remoto y luego sube tu rama:');
    commands.push('gh repo create <nombre-repo> --private --source=. --remote=origin --push');
    commands.push('git remote add origin https://github.com/<tu-usuario>/<nombre-repo>.git');
    commands.push(`git push -u origin ${branch}`);
    return { needed: true, warnings, notes, commands };
  }

  if (branch === 'main' || branch === 'master') {
    notes.push(
      'En "main" solo se permite push fast-forward tras un merge/PR controlado (nunca --force).'
    );
  }

  if (upstream.behind > 0) {
    warnings.push(
      `Tu rama "${branch}" está ${upstream.behind} commit(s) por detrás de ${upstream.upstream}. Actualiza antes de hacer push.`
    );
    commands.push(`git pull --ff-only origin ${branch}`);
  }

  const hasPendingCommit = workingTree.files.length > 0;
  if (!upstream.hasUpstream) {
    notes.push(`La rama "${branch}" aún no tiene seguimiento remoto en origin.`);
    commands.push(`git push -u origin ${branch}`);
    return { needed: true, warnings, notes, commands };
  }

  if (upstream.ahead > 0 || hasPendingCommit) {
    if (upstream.ahead > 0) {
      notes.push(`Tienes ${upstream.ahead} commit(s) listo(s) para subir a ${upstream.upstream}.`);
    } else {
      notes.push('Después de hacer el commit, sube los cambios con:');
    }
    commands.push(`git push origin ${branch}`);
    return { needed: true, warnings, notes, commands };
  }

  return {
    needed: upstream.behind > 0,
    warnings,
    notes: upstream.behind > 0 ? notes : [`Rama "${branch}" sincronizada con ${upstream.upstream}.`],
    commands
  };
}

function formatPrBody({ head, base, commits, changedFiles, verificationCmds, isHotfix }) {
  if (base === 'main' || base === 'master') {
    const commitLines = commits.length > 0
      ? commits.map((c) => `- ${c}`).join('\n')
      : '- *(Pendiente de commits nuevos hacia main)*';
    const filesSummary = changedFiles.length > 0
      ? changedFiles.slice(0, 12).map((f) => `\`${f}\``).join(', ') +
        (changedFiles.length > 12 ? ` (+${changedFiles.length - 12} más)` : '')
      : '*(Sin diff todavía contra main)*';
    const checksLine = verificationCmds.length > 0
      ? verificationCmds.join(' | ')
      : 'Pruebas, lint, typecheck y build aplicables';

    return [
      `## Promoción a Producción (\`${base}\`)`,
      '',
      `- **Rama origen:** \`${head}\``,
      '',
      '### Checklist obligatorio (`skill-workflow`)',
      `- [ ] Verificaciones en verde (${checksLine}).`,
      '- [ ] Si hay migraciones o cambios de esquema: backup verificado de BD en producción.',
      '- [ ] Confirmado que no hay scripts de seed de prueba ni credenciales reales.',
      '- [ ] Confirmación explícita del responsable para liberar a producción.',
      ...(isHotfix
        ? ['- [ ] *(Hotfix)* Back-merge planificado hacia `dev` inmediatamente después del merge.']
        : []),
      '',
      '### Resumen de cambios',
      commitLines,
      '',
      `- **Archivos afectados (${changedFiles.length}):** ${filesSummary}`,
      '- **Riesgos / Migraciones:** Ninguno / Detallar si aplica'
    ].join('\n');
  }

  const commitLines = commits.length > 0
    ? commits.map((c) => `- ${c}`).join('\n')
    : `- Cambios en rama \`${head}\``;
  const filesSummary = changedFiles.length > 0
    ? changedFiles.slice(0, 12).map((f) => `\`${f}\``).join(', ') +
      (changedFiles.length > 12 ? ` (+${changedFiles.length - 12} más)` : '')
    : '*(Pendiente de commit en la rama)*';
  const checksLine = verificationCmds.length > 0
    ? verificationCmds.join(' | ')
    : 'Pruebas y checks del proyecto';

  return [
    `## Resumen (${head} -> ${base})`,
    '',
    '### Cambios incluidos',
    commitLines,
    '',
    `### Archivos afectados (${changedFiles.length})`,
    filesSummary,
    '',
    '### Verificación',
    `- [ ] ${checksLine}`
  ].join('\n');
}

function pickHeredocDelimiter(body, base = 'EOF_SWF') {
  const lines = String(body ?? '').split(/\r?\n/);
  if (!lines.includes(base)) {
    return base;
  }
  let idx = 1;
  while (lines.includes(`${base}_${idx}`)) {
    idx += 1;
  }
  return `${base}_${idx}`;
}

function encodeBranchForCompareUrl(branch) {
  return String(branch ?? '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function buildGhCommand({ base, head, title, body, shell }) {
  if (shell === 'bash') {
    const delim = pickHeredocDelimiter(body);
    return [
      `gh pr create --base ${quoteArg(base, 'bash')} --head ${quoteArg(head, 'bash')} --title ${quoteArg(title, 'bash')} --body "$(cat <<'${delim}'`,
      body,
      delim,
      ')"'
    ].join('\n');
  }

  // PowerShell single-quoted here-string avoids interpolation of `$` and backticks.
  // If body itself ever contains "@'" at line start, replace safely.
  const safeBody = body.replace(/^'@/gm, " '@");
  return [
    "$prBody = @'",
    safeBody,
    "'@",
    `$prBody | gh pr create --base ${quoteArg(base, 'ps')} --head ${quoteArg(head, 'ps')} --title ${quoteArg(title, 'ps')} --body-file -`
  ].join('\n');
}

/**
 * Builds post-merge guidance (tag creation, main -> dev alignment, branch cleanup, and contextual notes).
 */
export function buildPostMergeSection({
  cwd,
  git,
  head,
  baseBranch,
  isHotfix,
  ghAvailable,
  manifest
}) {
  if (!git.isRepo || !head || head === baseBranch) {
    return {
      mode: 'none',
      suggestedTag: null,
      tagAlreadyExists: false,
      commands: [],
      notes: []
    };
  }

  const pkg = readJsonIfExists(path.join(cwd, 'package.json'));
  const rawVersion =
    typeof pkg?.version === 'string' && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version.trim())
      ? pkg.version.trim()
      : null;
  const suggestedTag = rawVersion ? `v${rawVersion}` : null;
  const tagAlreadyExists = suggestedTag ? hasGitTag(cwd, suggestedTag) : false;
  const repoSlug = parseGitHubRepoSlug(git.originUrl) || manifest?.repo || 'ysrael-rojas/skill-workflow';

  if (isHotfix) {
    const commands = [
      `git switch ${baseBranch}`,
      `git pull --ff-only origin ${baseBranch}`
    ];
    if (suggestedTag && !tagAlreadyExists) {
      commands.push(`git tag -a ${suggestedTag} -m "Release ${suggestedTag}"`);
      commands.push(`git push origin ${suggestedTag}`);
    }
    commands.push(
      'git switch dev',
      'git pull --ff-only origin dev',
      `git merge --no-ff ${baseBranch}`,
      'git push origin dev',
      `git branch -d ${head}`
    );

    const notes = [
      'Después de fusionar el hotfix en producción, sincroniza dev inmediatamente y elimina la rama temporal.'
    ];
    if (suggestedTag && tagAlreadyExists) {
      notes.push(
        `El tag ${suggestedTag} ya existe en este repo; incrementa la versión si corresponde a un nuevo release.`
      );
    }
    if (manifest?.hasPersistence) {
      notes.push(
        'Si el hotfix incluye migraciones de BD, aplica solo migraciones versionadas tras confirmar backup (nunca seeds).'
      );
    }

    return {
      mode: 'hotfix',
      suggestedTag,
      tagAlreadyExists,
      commands,
      notes
    };
  }

  if (baseBranch === 'main' || baseBranch === 'master') {
    const commands = [
      `git switch ${baseBranch}`,
      `git pull --ff-only origin ${baseBranch}`
    ];
    if (suggestedTag && !tagAlreadyExists) {
      commands.push(`git tag -a ${suggestedTag} -m "Release ${suggestedTag}"`);
      commands.push(`git push origin ${suggestedTag}`);
    }
    if (git.hasDev || head === 'dev') {
      commands.push('git switch dev');
      commands.push(`git merge ${baseBranch}`);
      commands.push('git push origin dev');
    }
    if (pkg?.name === 'skill-workflow') {
      commands.push(`npm install -g github:${repoSlug}#${baseBranch}`);
      commands.push('swf install-global');
    }

    const notes = [
      'En GitHub usa "Create a merge commit" (no Squash and merge) entre dev y main para mantener ambas ramas alineadas sin conflictos.'
    ];
    if (suggestedTag && !tagAlreadyExists && ghAvailable) {
      notes.push(`Opcional (GitHub Release): gh release create ${suggestedTag} --generate-notes`);
    }
    if (suggestedTag && tagAlreadyExists) {
      notes.push(
        `El tag ${suggestedTag} ya existe localmente; incrementa package.json si vas a publicar una nueva versión.`
      );
    }
    if (manifest?.hasPersistence) {
      notes.push(
        'Post-release con BD: aplica únicamente migraciones versionadas en producción tras backup verificado (nunca seeds).'
      );
    }
    if (pkg?.name === 'skill-workflow') {
      notes.push(
        'Por tratarse del repo skill-workflow, al finalizar actualiza tu CLI y configuración global.'
      );
    }

    return {
      mode: 'release',
      suggestedTag,
      tagAlreadyExists,
      commands,
      notes
    };
  }

  return {
    mode: 'feature',
    suggestedTag: null,
    tagAlreadyExists: false,
    commands: [
      `git switch ${baseBranch}`,
      `git pull --ff-only origin ${baseBranch}`,
      `git branch -d ${head}`
    ],
    notes: [
      'Tras aprobar y mergear el PR en GitHub, actualiza la rama base y limpia la rama temporal.'
    ]
  };
}

/**
 * Builds Pull Request guidance (title, Markdown body, gh CLI command, GitHub Web URL/steps, and post-merge steps).
 */
export function buildPrSection({ cwd, git, workingTree, range, baseBranch, shell, ghAvailable, manifest = null }) {
  if (!git.isRepo) {
    return {
      needed: false,
      baseBranch,
      headBranch: null,
      title: null,
      body: null,
      ghAvailable,
      consoleCommands: [],
      webUrl: null,
      webSteps: [],
      backMergeCommands: [],
      postMerge: {
        mode: 'none',
        suggestedTag: null,
        tagAlreadyExists: false,
        commands: [],
        notes: []
      },
      notes: ['No es un repositorio Git; no aplica guía de Pull Request.']
    };
  }

  const head = git.currentBranch || 'dev';
  const isHotfix = /^hotfix\//i.test(head);
  const commits = range.commits || [];
  const changedFiles = range.changedFiles.length > 0
    ? range.changedFiles
    : workingTree.safeFiles;

  let title;
  if (head === 'dev' && (baseBranch === 'main' || baseBranch === 'master')) {
    title = commits.length === 1
      ? `release: ${commits[0]}`
      : `release: promover cambios de dev a ${baseBranch}`;
  } else if (commits.length === 1) {
    title = commits[0];
  } else if (isHotfix) {
    title = `hotfix: ${head.replace(/^hotfix\//i, '').replace(/[-_]+/g, ' ')}`;
  } else {
    title = `${head}: ${commits.length > 0 ? `${commits.length} cambios hacia ${baseBranch}` : `integrar cambios en ${baseBranch}`}`;
  }

  const verificationCmds = readVerificationCommands(cwd);
  const body = formatPrBody({
    head,
    base: baseBranch,
    commits,
    changedFiles,
    verificationCmds,
    isHotfix
  });

  const slug = parseGitHubRepoSlug(git.originUrl);
  const webUrl = slug
    ? `https://github.com/${slug}/compare/${encodeBranchForCompareUrl(baseBranch)}...${encodeBranchForCompareUrl(head)}?expand=1`
    : null;

  const consoleCommand = buildGhCommand({
    base: baseBranch,
    head,
    title,
    body,
    shell
  });

  const webSteps = [
    webUrl
      ? `Abre la URL directa en tu navegador: ${webUrl}`
      : 'Abre tu repositorio en GitHub -> pestaña "Pull requests" -> "New pull request".',
    `Verifica las ramas: base "${baseBranch}" <- compare "${head}".`,
    'Pega el título sugerido y el contenido Markdown en la descripción.',
    'Confirma que los checks/CI pasen en verde antes de hacer Merge.'
  ];

  const backMergeCommands = isHotfix
    ? [
        'git switch dev',
        'git pull --ff-only origin dev',
        `git merge --no-ff ${baseBranch}`,
        'git push origin dev'
      ]
    : [];

  const notes = [];
  if (head === baseBranch) {
    notes.push(`Estás en "${head}", que coincide con la rama destino "${baseBranch}". Usa "--base <rama>" si deseas apuntar a otra rama.`);
  } else if (commits.length === 0) {
    notes.push(
      workingTree.files.length > 0
        ? `Aún no hay commits entre "${baseBranch}" y "${head}". Haz primero el commit y el push antes de abrir el PR.`
        : `No se detectaron commits nuevos entre "${baseBranch}" y "${head}".`
    );
  }
  if (!ghAvailable) {
    notes.push('GitHub CLI ("gh") no se detectó en PATH; puedes instalarlo o usar la Opción B (GitHub Web).');
  }

  const postMerge = buildPostMergeSection({
    cwd,
    git,
    head,
    baseBranch,
    isHotfix,
    ghAvailable,
    manifest
  });

  return {
    needed: head !== baseBranch && (commits.length > 0 || workingTree.files.length > 0),
    baseBranch,
    headBranch: head,
    commitsCount: commits.length,
    changedFilesCount: changedFiles.length,
    title,
    body,
    ghAvailable,
    consoleCommands: [consoleCommand],
    webUrl,
    webSteps,
    backMergeCommands,
    postMerge,
    notes
  };
}

/**
 * Collects full read-only context and builds commit, push, and PR guidance for a project.
 */
export function buildGitGuideData(cwd, flags = {}) {
  const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
  const manifest = readJsonIfExists(manifestPath);
  const gitGuideEnabled = Boolean(manifest && manifest.gitGuide === true);

  const shell = resolveShell(flags.shell);
  const git = inspectGitStatus(cwd);
  const workingTree = git.isRepo
    ? inspectWorkingTree(cwd)
    : { files: [], staged: [], unstaged: [], untracked: [], sensitiveFiles: [], safeFiles: [] };
  const upstream = git.isRepo && git.hasCommits
    ? inspectUpstream(cwd)
    : { hasUpstream: false, upstream: null, behind: 0, ahead: 0 };

  let baseBranch = resolvePrBaseBranch(git.currentBranch, git, flags.base);
  let range = git.isRepo && git.hasCommits
    ? inspectBranchRange(cwd, baseBranch)
    : { baseExists: false, baseRef: null, commits: [], changedFiles: [] };

  if (!flags.base && baseBranch === 'main' && !range.baseExists && git.isRepo && git.hasCommits) {
    const masterRange = inspectBranchRange(cwd, 'master');
    if (masterRange.baseExists) {
      baseBranch = 'master';
      range = masterRange;
    }
  }

  const ghAvailable = isGhAvailable();
  const overrides = {
    type: flags.type,
    scope: flags.scope,
    msg: flags.msg
  };

  const commit = buildCommitSection({ git, workingTree, shell, overrides });
  const push = buildPushSection({ git, upstream, workingTree });
  const pr = buildPrSection({
    cwd,
    git,
    workingTree,
    range,
    baseBranch,
    shell,
    ghAvailable,
    manifest
  });

  return {
    cwd,
    gitGuideEnabled,
    hasManifest: Boolean(manifest),
    shell,
    git: {
      isRepo: git.isRepo,
      hasCommits: git.hasCommits,
      currentBranch: git.currentBranch,
      hasDev: git.hasDev,
      hasMain: git.hasMain,
      originUrl: git.originUrl,
      isGitHubOrigin: git.isGitHubOrigin,
      upstream
    },
    workingTree: {
      total: workingTree.files.length,
      staged: workingTree.staged.length,
      unstaged: workingTree.unstaged.length,
      untracked: workingTree.untracked.length,
      sensitiveFiles: workingTree.sensitiveFiles,
      safeFiles: workingTree.safeFiles
    },
    commit,
    push,
    pr
  };
}
