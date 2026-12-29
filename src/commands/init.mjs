import fs from 'node:fs';
import path from 'node:path';
import {
  PACKAGE_VERSION,
  WIKI_REPO_DIR,
  getGlobalPaths,
  resolveRepoSlug
} from '../constants.mjs';
import { detectProjectProfile } from '../detect.mjs';
import {
  configureHooksPath,
  ensureDevBranch,
  initGitRepo,
  inspectGitStatus,
  isEnvProtectedInRepoGitignore
} from '../git.mjs';
import { writeJsonAtomic } from '../json-store.mjs';
import { renderCiWorkflow } from '../ci-template.mjs';
import { askChoice, askConfirm, isInteractive } from '../prompt.mjs';
import {
  normalizeLf,
  readContractContent,
  readTemplate,
  renderTemplate,
  upsertGitignoreSecretsBlock,
  upsertWikiAgentsBlock
} from '../templates.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';
import { readJsonIfExists } from '../update-check.mjs';
import { initProjectWiki } from '../wiki.mjs';
import { emitCommandError } from './_shared/cli-io.mjs';
import {
  getProjectPaths,
  readProjectManifest,
  syncGithubProtectionTemplates,
  syncProjectGitHooks,
  writeManagedFile
} from './_shared/project-files.mjs';

function parseInitOptions(flags) {
  const withWiki = Boolean(flags['with-wiki']);
  const noWiki = Boolean(flags['no-wiki']);
  const rawWikiMode = flags['wiki-mode'] !== undefined
    ? String(flags['wiki-mode']).trim().toLowerCase()
    : null;

  if (withWiki && noWiki) {
    return { ok: false, error: 'No puedes usar --with-wiki y --no-wiki al mismo tiempo.' };
  }
  if (rawWikiMode !== null && rawWikiMode !== 'repo' && rawWikiMode !== 'external') {
    return {
      ok: false,
      error: `Modo de wiki inválido "${flags['wiki-mode']}". Usa --wiki-mode repo o --wiki-mode external.`
    };
  }

  const options = {
    dryRun: Boolean(flags['dry-run']),
    force: Boolean(flags.force),
    yes: Boolean(flags.yes),
    jsonOutput: Boolean(flags.json),
    initGit: Boolean(flags['init-git']),
    withClaude: Boolean(flags['with-claude']),
    withGithub: Boolean(flags['with-github']),
    withEnv: Boolean(flags['with-env']),
    withGuide: Boolean(flags['with-guide']),
    noHooks: Boolean(flags['no-hooks']),
    wikiAction: withWiki || rawWikiMode !== null ? { mode: rawWikiMode || 'repo' } : null
  };

  const hasExplicitOptInFlags =
    options.withGithub ||
    options.withGuide ||
    options.withClaude ||
    withWiki ||
    noWiki ||
    rawWikiMode !== null;

  return { ok: true, options, hasExplicitOptInFlags };
}

async function runInteractiveInitWizard({ options, git, existingManifest, projectPaths }) {
  if (git.gitAvailable && !git.isRepo && !options.initGit) {
    options.initGit = await askConfirm('Esta carpeta no tiene Git. ¿Deseas inicializarlo con rama "main"?', {
      defaultYes: true
    });
  }
  if (!fs.existsSync(projectPaths.ciWorkflow)) {
    options.withGithub = await askConfirm('¿Agregar plantillas de GitHub (PR template, protect-main-source y CI)?', {
      defaultYes: true
    });
  }
  if (!existingManifest?.gitGuide) {
    options.withGuide = await askConfirm('¿Activar el modo guía Git/PR automático (gitGuide: true)?', {
      defaultYes: false
    });
  }
  if (!fs.existsSync(projectPaths.claudeMd)) {
    options.withClaude = await askConfirm('¿Generar también CLAUDE.md para Claude Code?', {
      defaultYes: false
    });
  }
  if (!existingManifest?.wiki) {
    const wantsWiki = await askConfirm('¿Deseas inicializar la memoria persistente (LLM Wiki) en este proyecto?', {
      defaultYes: false
    });
    if (wantsWiki) {
      const mode = await askChoice(
        '¿Dónde deseas almacenar la wiki del proyecto?',
        [
          { value: 'repo', label: `En el repositorio (${WIKI_REPO_DIR}/)` },
          { value: 'external', label: 'Externa en tu equipo (~/.skill-workflow/wikis/<slug>/)' }
        ],
        { defaultValue: 'repo' }
      );
      options.wikiAction = { mode };
    }
  }
}

function setupInitGitAndBranches({ cwd, git: initialGit, options, createdOrUpdated, warnings }) {
  let git = initialGit;
  if (!git.gitAvailable) {
    warnings.push('Git no está instalado o no está en PATH.');
    return git;
  }

  if (!git.isRepo) {
    if (!options.initGit) {
      warnings.push(
        'Esta carpeta aún no tiene Git iniciado. Ejecuta "git init -b main" o vuelve a correr con "--init-git".'
      );
      return git;
    }
    if (options.dryRun) {
      createdOrUpdated.push('[dry-run] Inicializaría Git con rama "main"');
      return git;
    }
    const res = initGitRepo(cwd);
    if (res.ok) {
      createdOrUpdated.push('Git inicializado con rama principal "main"');
      git = inspectGitStatus(cwd);
    } else {
      warnings.push(`No se pudo inicializar Git: ${res.stderr}`);
      return git;
    }
  }

  if (!options.dryRun) {
    const devResult = ensureDevBranch(cwd);
    if (devResult.action === 'created') {
      createdOrUpdated.push(devResult.switched ? 'Rama "dev" creada y activada' : 'Rama "dev" creada desde HEAD');
    } else if (devResult.action === 'switched') {
      createdOrUpdated.push('Rama cambiada de "main" a "dev"');
    } else if (devResult.action === 'pending-first-commit') {
      warnings.push('El repo Git aún no tiene ningún commit. Haz un primer commit y luego ejecuta "git switch -c dev".');
    } else if (devResult.action === 'error') {
      warnings.push(`No se pudo preparar la rama dev: ${devResult.reason}`);
    }
  } else if (git.hasCommits && !git.hasDev) {
    createdOrUpdated.push('[dry-run] Crearía rama "dev"');
  }

  if (!git.originUrl) {
    warnings.push(
      'No hay remoto "origin" configurado (GitHub). Sugerencia: "gh repo create <nombre> --private --source=. --remote=origin" o "git remote add origin <url>".'
    );
  } else if (!git.isGitHubOrigin) {
    warnings.push(`El remoto "origin" (${git.originUrl}) no apunta a github.com.`);
  }
  return git;
}

function recordManagedResult(label, status, { createdOrUpdated, skipped, skipSuffix = '' }) {
  if (status === 'skipped') {
    skipped.push(`${label} (ya existe${skipSuffix})`);
  } else {
    createdOrUpdated.push(`${label} (${status})`);
  }
}

function syncAgentsAndWiki({ cwd, flags, options, context }) {
  const { projectPaths, existingManifest, profile, git, createdOrUpdated, skipped, warnings } = context;
  const shouldHaveRepoWikiBlock =
    options.wikiAction?.mode === 'repo' ||
    (existingManifest?.wiki?.mode === 'repo' && existingManifest?.wiki?.enabled !== false);

  const baseAgentsRendered = normalizeLf(
    renderTemplate(readTemplate('AGENTS.md.tmpl'), {
      PROJECT_NAME: profile.projectName,
      CONTRACT_VERSION: PACKAGE_VERSION,
      LINT_CMD: profile.lintCmd,
      TYPECHECK_CMD: profile.typecheckCmd,
      TEST_CMD: profile.testCmd,
      BUILD_CMD: profile.buildCmd,
      DEV_DB: profile.devDb,
      PROD_DB: profile.prodDb,
      SEED_GUARD: profile.seedGuard
    })
  );
  const agentsRendered = shouldHaveRepoWikiBlock
    ? normalizeLf(upsertWikiAgentsBlock(baseAgentsRendered))
    : baseAgentsRendered;

  const agentsStatus = writeManagedFile(projectPaths.agentsMd, agentsRendered, {
    overwrite: options.force,
    dryRun: options.dryRun
  });
  if (agentsStatus === 'skipped' && options.wikiAction?.mode === 'repo') {
    const currentAgents = normalizeLf(fs.readFileSync(projectPaths.agentsMd, 'utf8'));
    const nextAgents = normalizeLf(upsertWikiAgentsBlock(currentAgents));
    if (nextAgents !== currentAgents) {
      if (!options.dryRun) fs.writeFileSync(projectPaths.agentsMd, nextAgents, 'utf8');
      createdOrUpdated.push('AGENTS.md (bloque LLM Wiki agregado)');
    } else {
      skipped.push('AGENTS.md (ya existe; bloque LLM Wiki ya presente)');
    }
  } else {
    recordManagedResult('AGENTS.md', agentsStatus, {
      createdOrUpdated,
      skipped,
      skipSuffix: '; usa --force para sobrescribir'
    });
  }

  if (!options.wikiAction) return { ok: true };

  let wikiResult;
  try {
    wikiResult = initProjectWiki({
      cwd,
      homeDir: flags.home,
      mode: options.wikiAction.mode,
      force: options.force,
      dryRun: options.dryRun,
      projectName: profile.projectName,
      remoteUrl: git.originUrl
    });
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }

  if (options.wikiAction.mode === 'repo') {
    createdOrUpdated.push(
      `${WIKI_REPO_DIR}/ (wiki repo: ${wikiResult.created.length} creado(s), ${wikiResult.updated.length} actualizado(s), ${wikiResult.skipped.length} omitido(s))`
    );
  } else {
    createdOrUpdated.push(`LLM Wiki externa inicializada (${wikiResult.wikiDir})`);
  }

  const globalMeta = readJsonIfExists(getGlobalPaths(flags.home).metaJson);
  if (globalMeta?.wikiEnabled !== true) {
    warnings.push(
      'El módulo global llm-wiki no está activado en meta.json. Sugerencia: swf install-global --with-wiki'
    );
  }
  return { ok: true };
}

function ensureGitignoreSecrets({ cwd, git, projectPaths, options, createdOrUpdated, skipped }) {
  const exists = fs.existsSync(projectPaths.gitignore);
  const existing = exists ? fs.readFileSync(projectPaths.gitignore, 'utf8') : '';
  const alreadyIgnored = git.isRepo
    ? isEnvProtectedInRepoGitignore(cwd)
    : /^\.env\s*$/m.test(existing);

  if (exists && alreadyIgnored) {
    skipped.push('.gitignore (.env ya protegido)');
    return;
  }

  const updated = upsertGitignoreSecretsBlock(existing);
  if (updated === normalizeLf(existing)) {
    skipped.push('.gitignore (bloque de secretos ya presente)');
    return;
  }
  if (!options.dryRun) {
    fs.writeFileSync(projectPaths.gitignore, updated, 'utf8');
  }
  createdOrUpdated.push(`.gitignore (secrets block ${exists ? 'updated' : 'created'})`);
}

function applyOptionalProjectTemplates({ cwd, projectPaths, profile, options, createdOrUpdated, skipped }) {
  const templateSpecs = [
    {
      enabled: true,
      label: 'docs/registro-cambios.md',
      dest: projectPaths.changelogMd,
      content: () => normalizeLf(readTemplate(path.join('docs', 'registro-cambios.md')))
    },
    {
      enabled: options.withEnv || profile.hasPersistence,
      label: '.env.prod.example',
      dest: projectPaths.envProdExample,
      content: () => normalizeLf(readTemplate('env.prod.example'))
    },
    {
      enabled: options.withClaude,
      label: 'CLAUDE.md',
      dest: projectPaths.claudeMd,
      content: () => normalizeLf(readTemplate('CLAUDE.md.tmpl'))
    }
  ];

  for (const spec of templateSpecs) {
    if (!spec.enabled) continue;
    const status = writeManagedFile(spec.dest, spec.content(), {
      overwrite: options.force,
      dryRun: options.dryRun
    });
    recordManagedResult(spec.label, status, { createdOrUpdated, skipped });
  }

  if (!options.withGithub) return;
  const ghResults = syncGithubProtectionTemplates(cwd, {
    overwrite: options.force,
    dryRun: options.dryRun
  });
  for (const item of ghResults) {
    recordManagedResult(item.label, item.status, { createdOrUpdated, skipped });
  }
  const ciStatus = writeManagedFile(projectPaths.ciWorkflow, normalizeLf(renderCiWorkflow(profile)), {
    overwrite: options.force,
    dryRun: options.dryRun
  });
  recordManagedResult('.github/workflows/ci.yml', ciStatus, { createdOrUpdated, skipped });
}

function setupProjectGitHooks({ cwd, git, options, createdOrUpdated, warnings }) {
  if (options.noHooks) return;
  for (const item of syncProjectGitHooks(cwd, { dryRun: options.dryRun })) {
    createdOrUpdated.push(`${item.name} (${item.status})`);
  }

  if (!git.isRepo) {
    if (options.initGit && options.dryRun) {
      createdOrUpdated.push('[dry-run] Configuraría git config core.hooksPath .githooks');
    }
    return;
  }
  if (git.hasHusky) {
    warnings.push(
      'Se detectó ".husky/" en el repo. No se modificó core.hooksPath para no romper tus hooks actuales; integra las reglas de .githooks/ manualmente si lo deseas.'
    );
    return;
  }
  if (git.hooksPath && git.hooksPath !== '.githooks') {
    warnings.push(
      `El repo ya tiene core.hooksPath="${git.hooksPath}". No se sobrescribió; activa ".githooks" manualmente si quieres usar los hooks de skill-workflow.`
    );
    return;
  }
  if (options.dryRun) {
    createdOrUpdated.push('[dry-run] Configuraría git config core.hooksPath .githooks');
    return;
  }
  const cfg = configureHooksPath(cwd, '.githooks');
  if (cfg.ok) {
    createdOrUpdated.push('Git config core.hooksPath = .githooks');
  } else {
    warnings.push(`No se pudo configurar core.hooksPath: ${cfg.stderr}`);
  }
}

function renderInitSummary({ flags, options, profile, git, createdOrUpdated, skipped, warnings }) {
  const theme = createGuideTheme(shouldUseColor(flags));
  const heading = options.dryRun
    ? `[dry-run] Inicialización simulada de "${profile.projectName}" (stack: ${profile.stack})`
    : `Proyecto "${profile.projectName}" inicializado con skill-workflow v${PACKAGE_VERSION} (stack: ${profile.stack}).`;
  console.log(renderHeader(theme, heading));
  for (const item of createdOrUpdated) {
    console.log(`  ${renderStatusLine(theme, 'OK', item)}`);
  }
  for (const item of skipped) {
    console.log(`  ${renderStatusLine(theme, 'SKIP', item)}`);
  }
  for (const warn of warnings) {
    console.log(`  ${renderStatusLine(theme, 'WARN', warn)}`);
  }
  if (!options.noHooks && git.isRepo && !git.hasHusky && (!git.hooksPath || git.hooksPath === '.githooks')) {
    console.log('');
    console.log(
      renderNextStep(
        theme,
        'Haz commit de estos archivos en "dev" y fusiónalos en "main" para que .githooks/ proteja ambas ramas.',
        ['swf status', 'swf guide commit']
      )
    );
  }
}

export async function runInit(flags = {}, cwd = process.cwd()) {
  const parsed = parseInitOptions(flags);
  if (!parsed.ok) {
    return emitCommandError(parsed.error, { json: Boolean(flags.json) });
  }
  const { options, hasExplicitOptInFlags } = parsed;

  const projectPaths = getProjectPaths(cwd);
  const manifestState = readProjectManifest(cwd);
  if (manifestState.status === 'corrupted') {
    return emitCommandError(
      `El manifiesto ${manifestState.path} contiene JSON inválido (${manifestState.error}). Repáralo antes de ejecutar init para no sobrescribir tu configuración.`,
      { json: options.jsonOutput }
    );
  }

  const existingManifest = manifestState.status === 'ok' ? manifestState.data : null;
  const repo = resolveRepoSlug(flags.repo || existingManifest?.repo);
  const createdOrUpdated = [];
  const skipped = [];
  const warnings = [];

  let git = inspectGitStatus(cwd);
  if (!options.yes && !hasExplicitOptInFlags && isInteractive({ flags })) {
    await runInteractiveInitWizard({ options, git, existingManifest, projectPaths });
  }
  git = setupInitGitAndBranches({ cwd, git, options, createdOrUpdated, warnings });

  const profile = detectProjectProfile(cwd);
  const contractStatus = writeManagedFile(projectPaths.contractMd, readContractContent(), {
    overwrite: true,
    dryRun: options.dryRun
  });
  createdOrUpdated.push(`.agents/rules/contract.md (${contractStatus})`);

  const manifest = {
    ...(existingManifest || {}),
    version: PACKAGE_VERSION,
    repo,
    stack: profile.stack,
    hasPersistence: profile.hasPersistence,
    gitGuide: options.withGuide ? true : Boolean(existingManifest?.gitGuide),
    updatedAt: new Date().toISOString()
  };
  if (options.wikiAction?.mode === 'repo') {
    manifest.wiki = { enabled: true, mode: 'repo', path: WIKI_REPO_DIR };
  } else if (existingManifest?.wiki?.mode === 'repo') {
    manifest.wiki = existingManifest.wiki;
  }

  const manifestExisted = fs.existsSync(projectPaths.manifestJson);
  if (!options.dryRun) {
    writeJsonAtomic(projectPaths.manifestJson, manifest);
  }
  createdOrUpdated.push(`.agents/skill-workflow.json (${manifestExisted ? 'updated' : 'created'})`);

  const wikiSync = syncAgentsAndWiki({
    cwd,
    flags,
    options,
    context: { projectPaths, existingManifest, profile, git, createdOrUpdated, skipped, warnings }
  });
  if (!wikiSync.ok) {
    return emitCommandError(wikiSync.error, { json: options.jsonOutput });
  }

  ensureGitignoreSecrets({ cwd, git, projectPaths, options, createdOrUpdated, skipped });
  applyOptionalProjectTemplates({ cwd, projectPaths, profile, options, createdOrUpdated, skipped });
  setupProjectGitHooks({ cwd, git, options, createdOrUpdated, warnings });

  if (options.jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun: options.dryRun,
          projectName: profile.projectName,
          stack: profile.stack,
          version: PACKAGE_VERSION,
          createdOrUpdated,
          skipped,
          warnings
        },
        null,
        2
      )
    );
    return 0;
  }

  renderInitSummary({ flags, options, profile, git, createdOrUpdated, skipped, warnings });
  return 0;
}
