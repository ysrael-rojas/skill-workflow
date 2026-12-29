import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_REPO, PACKAGE_NAME } from '../constants.mjs';
import { hasGitTag, isProtectedBranch, parseGitHubRepoSlug } from '../git.mjs';
import { readJsonIfExists } from '../json-store.mjs';
import { encodeBranchForCompareUrl, quoteArg } from './shell-quote.mjs';

const MAX_FILES_IN_PR_BODY = 12;
const SEMVER_TAG_REGEX = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const VERIFICATION_LABELS = ['Lint', 'Typecheck', 'Tests', 'Build'];

/**
 * Determines the default PR base branch according to the skill-workflow branch contract.
 */
export function resolvePrBaseBranch(currentBranch, gitStatus, baseOverride) {
  if (baseOverride && typeof baseOverride === 'string' && baseOverride.trim()) {
    return baseOverride.trim();
  }
  if (!currentBranch || currentBranch === 'dev' || /^hotfix\//i.test(currentBranch)) {
    return 'main';
  }
  return gitStatus?.hasDev ? 'dev' : 'main';
}

function buildHotfixBackMergeCommands(baseBranch) {
  return [
    'git switch dev',
    'git pull --ff-only origin dev',
    `git merge --no-ff ${baseBranch}`,
    'git push origin dev'
  ];
}

function formatChangedFilesSummary(changedFiles, fallbackText) {
  if (changedFiles.length === 0) return fallbackText;
  const listed = changedFiles.slice(0, MAX_FILES_IN_PR_BODY).map((file) => `\`${file}\``).join(', ');
  const overflow = changedFiles.length > MAX_FILES_IN_PR_BODY
    ? ` (+${changedFiles.length - MAX_FILES_IN_PR_BODY} más)`
    : '';
  return `${listed}${overflow}`;
}

function resolvePrTitle({ head, baseBranch, commits, isHotfix }) {
  if (head === 'dev' && isProtectedBranch(baseBranch)) {
    return commits.length === 1
      ? `release: ${commits[0]}`
      : `release: promover cambios de dev a ${baseBranch}`;
  }
  if (commits.length === 1) return commits[0];
  if (isHotfix) {
    return `hotfix: ${head.replace(/^hotfix\//i, '').replace(/[-_]+/g, ' ')}`;
  }
  const detail = commits.length > 0
    ? `${commits.length} cambios hacia ${baseBranch}`
    : `integrar cambios en ${baseBranch}`;
  return `${head}: ${detail}`;
}

function readVerificationCommands(cwd) {
  const agentsPath = path.join(cwd, 'AGENTS.md');
  if (!fs.existsSync(agentsPath)) return [];
  try {
    const content = fs.readFileSync(agentsPath, 'utf8');
    const found = [];
    for (const label of VERIFICATION_LABELS) {
      const match = content.match(new RegExp(`^-\\s*${label}:\\s*\`([^\`]+)\``, 'mi'));
      if (match && match[1] && !/^N\/A\b/i.test(match[1].trim())) {
        found.push(`${label}: \`${match[1].trim()}\``);
      }
    }
    return found;
  } catch {
    return [];
  }
}

function formatPrBody({ head, base, commits, changedFiles, verificationCmds, isHotfix }) {
  if (isProtectedBranch(base)) {
    const commitLines = commits.length > 0
      ? commits.map((commit) => `- ${commit}`).join('\n')
      : '- *(Pendiente de commits nuevos hacia main)*';
    const filesSummary = formatChangedFilesSummary(changedFiles, '*(Sin diff todavía contra main)*');
    const checksLine = verificationCmds.length > 0
      ? verificationCmds.join(' | ')
      : 'Pruebas, lint, typecheck y build aplicables';
    const hotfixLine = isHotfix
      ? ['- [ ] *(Hotfix)* Back-merge planificado hacia `dev` inmediatamente después del merge.']
      : [];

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
      ...hotfixLine,
      '',
      '### Resumen de cambios',
      commitLines,
      '',
      `- **Archivos afectados (${changedFiles.length}):** ${filesSummary}`,
      '- **Riesgos / Migraciones:** Ninguno / Detallar si aplica'
    ].join('\n');
  }

  const commitLines = commits.length > 0
    ? commits.map((commit) => `- ${commit}`).join('\n')
    : `- Cambios en rama \`${head}\``;
  const filesSummary = formatChangedFilesSummary(changedFiles, '*(Pendiente de commit en la rama)*');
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
  if (!lines.includes(base)) return base;
  let idx = 1;
  while (lines.includes(`${base}_${idx}`)) {
    idx += 1;
  }
  return `${base}_${idx}`;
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
  const safeBody = body.replace(/^'@/gm, " '@");
  return [
    "$prBody = @'",
    safeBody,
    "'@",
    `$prBody | gh pr create --base ${quoteArg(base, 'ps')} --head ${quoteArg(head, 'ps')} --title ${quoteArg(title, 'ps')} --body-file -`
  ].join('\n');
}

function buildHotfixPostMerge({ baseBranch, head, suggestedTag, tagAlreadyExists, manifest }) {
  const commands = [
    `git switch ${baseBranch}`,
    `git pull --ff-only origin ${baseBranch}`
  ];
  if (suggestedTag && !tagAlreadyExists) {
    commands.push(`git tag -a ${suggestedTag} -m "Release ${suggestedTag}"`);
    commands.push(`git push origin ${suggestedTag}`);
  }
  commands.push(...buildHotfixBackMergeCommands(baseBranch), `git branch -d ${head}`);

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

  return { mode: 'hotfix', suggestedTag, tagAlreadyExists, commands, notes };
}

function buildReleasePostMerge({
  git,
  head,
  baseBranch,
  suggestedTag,
  tagAlreadyExists,
  ghAvailable,
  manifest,
  pkg,
  repoSlug
}) {
  const commands = [
    `git switch ${baseBranch}`,
    `git pull --ff-only origin ${baseBranch}`
  ];
  if (suggestedTag && !tagAlreadyExists) {
    commands.push(`git tag -a ${suggestedTag} -m "Release ${suggestedTag}"`);
    commands.push(`git push origin ${suggestedTag}`);
  }
  if (git.hasDev || head === 'dev') {
    commands.push('git switch dev', `git merge ${baseBranch}`, 'git push origin dev');
  }

  const isSelfRepo = pkg?.name === PACKAGE_NAME;
  if (isSelfRepo) {
    commands.push(`npm install -g github:${repoSlug}#${baseBranch}`, 'swf install-global');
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
  if (isSelfRepo) {
    notes.push(
      'Por tratarse del repo skill-workflow, al finalizar actualiza tu CLI y configuración global.'
    );
  }

  return { mode: 'release', suggestedTag, tagAlreadyExists, commands, notes };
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
    return { mode: 'none', suggestedTag: null, tagAlreadyExists: false, commands: [], notes: [] };
  }

  const pkg = readJsonIfExists(path.join(cwd, 'package.json'));
  const rawVersion = typeof pkg?.version === 'string' && SEMVER_TAG_REGEX.test(pkg.version.trim())
    ? pkg.version.trim()
    : null;
  const suggestedTag = rawVersion ? `v${rawVersion}` : null;
  const tagAlreadyExists = suggestedTag ? hasGitTag(cwd, suggestedTag) : false;
  const repoSlug = parseGitHubRepoSlug(git.originUrl) || manifest?.repo || DEFAULT_REPO;

  if (isHotfix) {
    return buildHotfixPostMerge({ baseBranch, head, suggestedTag, tagAlreadyExists, manifest });
  }
  if (isProtectedBranch(baseBranch)) {
    return buildReleasePostMerge({
      git,
      head,
      baseBranch,
      suggestedTag,
      tagAlreadyExists,
      ghAvailable,
      manifest,
      pkg,
      repoSlug
    });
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
export function buildPrSection({
  cwd,
  git,
  workingTree,
  range,
  baseBranch,
  shell,
  ghAvailable,
  manifest = null
}) {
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
      postMerge: { mode: 'none', suggestedTag: null, tagAlreadyExists: false, commands: [], notes: [] },
      notes: ['No es un repositorio Git; no aplica guía de Pull Request.']
    };
  }

  const head = git.currentBranch || 'dev';
  const isHotfix = /^hotfix\//i.test(head);
  const commits = range.commits || [];
  const changedFiles = range.changedFiles.length > 0 ? range.changedFiles : workingTree.safeFiles;

  const title = resolvePrTitle({ head, baseBranch, commits, isHotfix });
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

  const consoleCommand = buildGhCommand({ base: baseBranch, head, title, body, shell });
  const webSteps = [
    webUrl
      ? `Abre la URL directa en tu navegador: ${webUrl}`
      : 'Abre tu repositorio en GitHub -> pestaña "Pull requests" -> "New pull request".',
    `Verifica las ramas: base "${baseBranch}" <- compare "${head}".`,
    'Pega el título sugerido y el contenido Markdown en la descripción.',
    'Confirma que los checks/CI pasen en verde antes de hacer Merge.'
  ];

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
    backMergeCommands: isHotfix ? buildHotfixBackMergeCommands(baseBranch) : [],
    postMerge: buildPostMergeSection({ cwd, git, head, baseBranch, isHotfix, ghAvailable, manifest }),
    notes
  };
}
