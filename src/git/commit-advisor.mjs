import path from 'node:path';
import { isProtectedBranch } from '../git.mjs';
import { quoteArg, quotePathArg } from './shell-quote.mjs';

const INDIVIDUAL_STAGE_LIMIT = 4;
const MAX_BRANCH_SCOPE_LENGTH = 24;
const MAX_FILE_SCOPE_LENGTH = 20;

const GENERIC_SCOPE_BASENAMES = new Set(['readme', 'contract', 'agents', 'package', 'index']);

const BRANCH_TYPE_PATTERNS = [
  { regex: /^(fix|hotfix)\//i, type: 'fix' },
  { regex: /^feat\//i, type: 'feat' },
  { regex: /^docs\//i, type: 'docs' },
  { regex: /^refactor\//i, type: 'refactor' },
  { regex: /^test\//i, type: 'test' }
];

const GOVERNANCE_FILES = new Set([
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  '.gitignore',
  '.gitattributes',
  '.env.prod.example'
]);

const normalizeRelPath = (filePath) => String(filePath || '').replace(/\\/g, '/').toLowerCase();

const FILE_CLASSIFIERS = [
  {
    type: 'docs',
    match: (filePath) => {
      const norm = normalizeRelPath(filePath);
      return norm.endsWith('.md') || norm.startsWith('docs/');
    }
  },
  {
    type: 'test',
    match: (filePath) => {
      const norm = normalizeRelPath(filePath);
      return (
        norm.startsWith('test/') ||
        norm.startsWith('tests/') ||
        /\.test\.[^/]+$/.test(norm) ||
        /\.spec\.[^/]+$/.test(norm)
      );
    }
  },
  {
    type: 'ci',
    match: (filePath) => {
      const norm = normalizeRelPath(filePath);
      return (
        norm.startsWith('.github/workflows/') ||
        norm === '.github/pull_request_template.md'
      );
    }
  },
  {
    type: 'chore',
    match: (filePath) => {
      const norm = normalizeRelPath(filePath);
      return (
        norm.startsWith('.agents/') ||
        norm.startsWith('.githooks/') ||
        GOVERNANCE_FILES.has(norm)
      );
    }
  }
];

const SUMMARY_TEMPLATES = {
  docs: {
    single: (name) => `actualizar ${name}`,
    multi: (list) => `actualizar documentación (${list})`
  },
  test: {
    single: (name) => `actualizar pruebas en ${name}`,
    multi: (list) => `actualizar pruebas (${list})`
  },
  ci: {
    single: (name) => `actualizar workflow ${name}`,
    multi: () => 'actualizar configuración de CI/GitHub'
  },
  fix: {
    single: (name) => `corregir ${name}`,
    multi: (list) => `corregir cambios en ${list}`
  },
  chore: {
    single: (name) => `actualizar ${name}`,
    multi: (list) => `actualizar configuración (${list})`
  },
  default: {
    single: (name) => `implementar cambios en ${name}`,
    multi: (list) => `implementar cambios en ${list}`
  }
};

function inferCommitType({ currentBranch, targetPaths, files }) {
  const branchMatch = BRANCH_TYPE_PATTERNS.find((rule) => rule.regex.test(currentBranch || ''));
  if (branchMatch) return branchMatch.type;

  if (targetPaths.length > 0) {
    const fileMatch = FILE_CLASSIFIERS.find((rule) => targetPaths.every(rule.match));
    if (fileMatch) return fileMatch.type;
  }

  const hasSourceOrAdded = files.some(
    (entry) =>
      typeof entry === 'object' &&
      (entry.untracked || entry.indexStatus === 'A' || normalizeRelPath(entry.path).startsWith('src/'))
  );
  return hasSourceOrAdded ? 'feat' : 'chore';
}

function inferScopeFromBranchAndFiles(currentBranch, filePaths) {
  if (currentBranch && currentBranch.includes('/')) {
    const slug = currentBranch.split('/').slice(1).join('-').replace(/[^a-zA-Z0-9_-]/g, '');
    if (slug) {
      return slug.slice(0, MAX_BRANCH_SCOPE_LENGTH).toLowerCase();
    }
  }
  if (filePaths.length === 1) {
    const normalized = filePaths[0].replace(/\\/g, '/');
    const base = path.posix.basename(normalized, path.posix.extname(normalized));
    if (base && !GENERIC_SCOPE_BASENAMES.has(base.toLowerCase())) {
      return base.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, MAX_FILE_SCOPE_LENGTH) || null;
    }
  }
  return null;
}

function buildCommitSummary(type, filePaths) {
  if (filePaths.length === 0) {
    return 'actualizar proyecto';
  }
  const normalized = filePaths.map((filePath) => filePath.replace(/\\/g, '/'));
  const names = normalized.slice(0, 2).map((filePath) => path.posix.basename(filePath));
  const extra = normalized.length > 2 ? ` y ${normalized.length - 2} más` : '';
  const template = SUMMARY_TEMPLATES[type] || SUMMARY_TEMPLATES.default;

  if (normalized.length === 1) {
    return template.single(names[0]);
  }
  return template.multi(`${names.join(', ')}${extra}`);
}

/**
 * Recommends a Conventional Commit message from branch name, changed files, and user overrides.
 */
export function recommendCommitMessage({
  files = [],
  safeFiles = null,
  currentBranch = null,
  overrides = {}
} = {}) {
  if (overrides.msg && typeof overrides.msg === 'string' && overrides.msg.trim()) {
    return overrides.msg.replace(/[\r\n]+/g, ' ').trim();
  }

  const targetPaths = Array.isArray(safeFiles) && safeFiles.length > 0
    ? safeFiles
    : files.map((entry) => (typeof entry === 'string' ? entry : entry.path)).filter(Boolean);

  const explicitType = overrides.type && typeof overrides.type === 'string'
    ? overrides.type.trim()
    : null;
  const type = explicitType || inferCommitType({ currentBranch, targetPaths, files });

  const explicitScope = overrides.scope && typeof overrides.scope === 'string'
    ? overrides.scope.trim()
    : null;
  const scope = explicitScope || inferScopeFromBranchAndFiles(currentBranch, targetPaths);
  const header = scope ? `${type}(${scope}):` : `${type}:`;
  return `${header} ${buildCommitSummary(type, targetPaths)}`;
}

function appendStageCommands({ workingTree, shell, warningPrefix, warnings, commands }) {
  if (workingTree.sensitiveFiles.length > 0) {
    warnings.push(`${warningPrefix}: ${workingTree.sensitiveFiles.join(', ')}`);
    if (workingTree.safeFiles.length > 0) {
      const safeArgs = workingTree.safeFiles.map((filePath) => quotePathArg(filePath, shell)).join(' ');
      commands.push(`git add -- ${safeArgs}`);
      return true;
    }
    return false;
  }

  if (workingTree.files.length > 0) {
    commands.push('git add .');
  }
  return true;
}

function buildInitialCommitGuidance({ branch, workingTree, shell, overrides }) {
  const warnings = [];
  const notes = ['El repositorio aún no tiene commits. Crea el commit inicial y luego abre la rama "dev".'];
  const commands = [];
  const msg = recommendCommitMessage({
    files: workingTree.files,
    safeFiles: workingTree.safeFiles,
    currentBranch: branch,
    overrides
  });

  appendStageCommands({
    workingTree,
    shell,
    warningPrefix: 'Archivos sensibles detectados (no incluidos en git add)',
    warnings,
    commands
  });
  commands.push(`git commit -m ${quoteArg(msg, shell)}`);
  commands.push('git switch -c dev');

  return { needed: true, blocked: false, recommendedMessage: msg, warnings, notes, commands };
}

function buildProtectedBranchCommitGuidance({ git, branch, workingTree, shell, overrides }) {
  const switchCmd = git.hasDev ? 'git switch dev' : 'git switch -c dev';
  const warnings = [
    `Estás en la rama protegida "${branch}". El contrato prohíbe hacer commits directos aquí.`
  ];
  const notes = [
    'Cambia a "dev" primero (tus cambios locales sin commitear se moverán contigo si no hay conflicto):'
  ];
  const commands = [switchCmd];

  if (workingTree.files.length === 0) {
    return { needed: true, blocked: true, recommendedMessage: null, warnings, notes, commands };
  }

  const msg = recommendCommitMessage({
    files: workingTree.files,
    safeFiles: workingTree.safeFiles,
    currentBranch: 'dev',
    overrides
  });
  appendStageCommands({
    workingTree,
    shell,
    warningPrefix: 'Archivos sensibles detectados (excluidos)',
    warnings,
    commands
  });
  commands.push(`git commit -m ${quoteArg(msg, shell)}`);

  return { needed: true, blocked: true, recommendedMessage: msg, warnings, notes, commands };
}

function buildWorkingBranchCommitGuidance({ branch, workingTree, shell, overrides }) {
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

  const warnings = [];
  const notes = [];
  const commands = [];
  const msg = recommendCommitMessage({
    files: workingTree.files,
    safeFiles: workingTree.safeFiles,
    currentBranch: branch,
    overrides
  });

  if (workingTree.sensitiveFiles.length > 0) {
    const stagedSafe = appendStageCommands({
      workingTree,
      shell,
      warningPrefix: 'Posibles secretos detectados (excluidos de git add)',
      warnings,
      commands
    });
    if (!stagedSafe) {
      notes.push('Solo hay archivos sensibles sin trackear; revísalos antes de añadir nada a Git.');
      return { needed: true, blocked: true, recommendedMessage: msg, warnings, notes, commands: [] };
    }
  } else {
    const allStaged = workingTree.unstaged.length === 0 && workingTree.untracked.length === 0;
    if (allStaged) {
      notes.push(`Todos los cambios (${workingTree.staged.length}) ya están en staging en la rama "${branch}".`);
    } else if (workingTree.files.length <= INDIVIDUAL_STAGE_LIMIT) {
      const fileArgs = workingTree.safeFiles.map((filePath) => quotePathArg(filePath, shell)).join(' ');
      commands.push(`git add -- ${fileArgs}`);
    } else {
      commands.push('git add .');
    }
  }

  commands.push(`git commit -m ${quoteArg(msg, shell)}`);
  return { needed: true, blocked: false, recommendedMessage: msg, warnings, notes, commands };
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
  if (!git.hasCommits) {
    return buildInitialCommitGuidance({ branch, workingTree, shell, overrides });
  }
  if (isProtectedBranch(branch)) {
    return buildProtectedBranchCommitGuidance({ git, branch, workingTree, shell, overrides });
  }
  return buildWorkingBranchCommitGuidance({ branch, workingTree, shell, overrides });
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

  if (isProtectedBranch(branch)) {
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
    notes.push(
      upstream.ahead > 0
        ? `Tienes ${upstream.ahead} commit(s) listo(s) para subir a ${upstream.upstream}.`
        : 'Después de hacer el commit, sube los cambios con:'
    );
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
