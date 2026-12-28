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
import { readJsonState, writeJsonAtomic } from '../json-store.mjs';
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

function writeFileManaged(filePath, content, { force = false, dryRun = false, alwaysOverwrite = false, executable = false } = {}) {
  const exists = fs.existsSync(filePath);
  if (exists && !force && !alwaysOverwrite) {
    return 'skipped';
  }
  if (!dryRun) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
    if (executable && process.platform !== 'win32') {
      fs.chmodSync(filePath, 0o755);
    }
  }
  return exists ? 'updated' : 'created';
}

export async function runInit(flags = {}, cwd = process.cwd()) {
  const dryRun = Boolean(flags['dry-run']);
  const force = Boolean(flags.force);
  const yes = Boolean(flags.yes);
  const jsonOutput = Boolean(flags.json);
  let initGit = Boolean(flags['init-git']);
  let withClaude = Boolean(flags['with-claude']);
  let withGithub = Boolean(flags['with-github']);
  const withEnv = Boolean(flags['with-env']);
  let withGuide = Boolean(flags['with-guide']);
  const withWikiFlag = Boolean(flags['with-wiki']);
  const noWikiFlag = Boolean(flags['no-wiki']);
  const rawWikiMode = flags['wiki-mode'] !== undefined ? String(flags['wiki-mode']).trim().toLowerCase() : null;
  const noHooks = Boolean(flags['no-hooks']);
  const repo = resolveRepoSlug(flags.repo);

  const fail = (message) => {
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    } else {
      console.error(message);
    }
    return 1;
  };

  if (withWikiFlag && noWikiFlag) {
    return fail('No puedes usar --with-wiki y --no-wiki al mismo tiempo.');
  }
  if (rawWikiMode !== null && rawWikiMode !== 'repo' && rawWikiMode !== 'external') {
    return fail(`Modo de wiki inválido "${flags['wiki-mode']}". Usa --wiki-mode repo o --wiki-mode external.`);
  }

  const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
  const manifestState = readJsonState(manifestPath);
  if (manifestState.status === 'corrupted') {
    return fail(
      `El manifiesto ${manifestPath} contiene JSON inválido (${manifestState.error?.message || manifestState.error}). Repáralo antes de ejecutar init para no sobrescribir tu configuración.`
    );
  }
  const existingManifest =
    manifestState.status === 'ok' &&
    manifestState.data &&
    typeof manifestState.data === 'object' &&
    !Array.isArray(manifestState.data)
      ? manifestState.data
      : null;

  const hasExplicitOptInFlags =
    withGithub ||
    withGuide ||
    withClaude ||
    withWikiFlag ||
    noWikiFlag ||
    rawWikiMode !== null;

  const createdOrUpdated = [];
  const skipped = [];
  const warnings = [];

  // 1. Verificar Git (y wizard breve opcional en TTY cuando no se pasó --yes ni flags explícitos)
  let git = inspectGitStatus(cwd);
  let wikiAction = null;
  const runWizard = !yes && !hasExplicitOptInFlags && isInteractive({ flags });

  if (runWizard) {
    if (git.gitAvailable && !git.isRepo && !initGit) {
      initGit = await askConfirm('Esta carpeta no tiene Git. ¿Deseas inicializarlo con rama "main"?', {
        defaultYes: true
      });
    }
    if (!fs.existsSync(path.join(cwd, '.github', 'workflows', 'ci.yml'))) {
      withGithub = await askConfirm('¿Agregar plantillas de GitHub (PR template, protect-main-source y CI)?', {
        defaultYes: true
      });
    }
    if (!existingManifest?.gitGuide) {
      withGuide = await askConfirm('¿Activar el modo guía Git/PR automático (gitGuide: true)?', {
        defaultYes: false
      });
    }
    if (!fs.existsSync(path.join(cwd, 'CLAUDE.md'))) {
      withClaude = await askConfirm('¿Generar también CLAUDE.md para Claude Code?', {
        defaultYes: false
      });
    }
    if (!existingManifest?.wiki) {
      const wantsWiki = await askConfirm('¿Deseas inicializar la memoria persistente (LLM Wiki) en este proyecto?', {
        defaultYes: false
      });
      if (wantsWiki) {
        const chosenMode = await askChoice(
          '¿Dónde deseas almacenar la wiki del proyecto?',
          [
            { value: 'repo', label: `En el repositorio (${WIKI_REPO_DIR}/)` },
            { value: 'external', label: 'Externa en tu equipo (~/.skill-workflow/wikis/<slug>/)' }
          ],
          { defaultValue: 'repo' }
        );
        wikiAction = { mode: chosenMode };
      }
    }
  } else if (withWikiFlag || rawWikiMode !== null) {
    wikiAction = { mode: rawWikiMode || 'repo' };
  }

  if (!git.gitAvailable) {
    warnings.push('Git no está instalado o no está en PATH.');
  } else if (!git.isRepo) {
    if (initGit) {
      if (!dryRun) {
        const res = initGitRepo(cwd);
        if (res.ok) {
          createdOrUpdated.push('Git inicializado con rama principal "main"');
          git = inspectGitStatus(cwd);
        } else {
          warnings.push(`No se pudo inicializar Git: ${res.stderr}`);
        }
      } else {
        createdOrUpdated.push('[dry-run] Inicializaría Git con rama "main"');
      }
    } else {
      warnings.push(
        'Esta carpeta aún no tiene Git iniciado. Ejecuta "git init -b main" o vuelve a correr con "--init-git".'
      );
    }
  }

  // 2. Verificar/crear rama dev cuando ya hay commits
  if (git.isRepo && !dryRun) {
    const devResult = ensureDevBranch(cwd);
    if (devResult.action === 'created') {
      createdOrUpdated.push(
        devResult.switched
          ? 'Rama "dev" creada y activada'
          : 'Rama "dev" creada desde HEAD'
      );
    } else if (devResult.action === 'switched') {
      createdOrUpdated.push('Rama cambiada de "main" a "dev"');
    } else if (devResult.action === 'pending-first-commit') {
      warnings.push(
        'El repo Git aún no tiene ningún commit. Haz un primer commit y luego ejecuta "git switch -c dev".'
      );
    } else if (devResult.action === 'error') {
      warnings.push(`No se pudo preparar la rama dev: ${devResult.reason}`);
    }
  } else if (git.isRepo && dryRun && git.hasCommits && !git.hasDev) {
    createdOrUpdated.push('[dry-run] Crearía rama "dev"');
  }

  // 3. Verificar conexión con GitHub
  if (git.isRepo) {
    if (!git.originUrl) {
      warnings.push(
        'No hay remoto "origin" configurado (GitHub). Sugerencia: "gh repo create <nombre> --private --source=. --remote=origin" o "git remote add origin <url>".'
      );
    } else if (!git.isGitHubOrigin) {
      warnings.push(`El remoto "origin" (${git.originUrl}) no apunta a github.com.`);
    }
  }

  // 4. Autodetectar perfil del proyecto
  const profile = detectProjectProfile(cwd);

  // 5. Escribir archivos gestionados y plantillas
  const contractStatus = writeFileManaged(
    path.join(cwd, '.agents', 'rules', 'contract.md'),
    readContractContent(),
    { dryRun, alwaysOverwrite: true }
  );
  createdOrUpdated.push(`.agents/rules/contract.md (${contractStatus})`);

  const manifest = {
    ...(existingManifest || {}),
    version: PACKAGE_VERSION,
    repo,
    stack: profile.stack,
    hasPersistence: profile.hasPersistence,
    gitGuide: withGuide ? true : Boolean(existingManifest?.gitGuide),
    updatedAt: new Date().toISOString()
  };

  if (wikiAction?.mode === 'repo') {
    manifest.wiki = {
      enabled: true,
      mode: 'repo',
      path: WIKI_REPO_DIR
    };
  } else if (existingManifest?.wiki && existingManifest.wiki.mode === 'repo') {
    manifest.wiki = existingManifest.wiki;
  }

  const manifestExisted = fs.existsSync(manifestPath);
  if (!dryRun) {
    writeJsonAtomic(manifestPath, manifest);
  }
  createdOrUpdated.push(`.agents/skill-workflow.json (${manifestExisted ? 'updated' : 'created'})`);

  const shouldHaveRepoWikiBlock =
    wikiAction?.mode === 'repo' ||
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
  const agentsPath = path.join(cwd, 'AGENTS.md');
  const agentsStatus = writeFileManaged(agentsPath, agentsRendered, {
    force,
    dryRun
  });
  if (agentsStatus === 'skipped') {
    if (wikiAction?.mode === 'repo') {
      const currentAgentsNorm = normalizeLf(fs.readFileSync(agentsPath, 'utf8'));
      const nextAgents = normalizeLf(upsertWikiAgentsBlock(currentAgentsNorm));
      if (nextAgents !== currentAgentsNorm) {
        if (!dryRun) {
          fs.writeFileSync(agentsPath, nextAgents, 'utf8');
        }
        createdOrUpdated.push('AGENTS.md (bloque LLM Wiki agregado)');
      } else {
        skipped.push('AGENTS.md (ya existe; bloque LLM Wiki ya presente)');
      }
    } else {
      skipped.push('AGENTS.md (ya existe; usa --force para sobrescribir)');
    }
  } else {
    createdOrUpdated.push(`AGENTS.md (${agentsStatus})`);
  }

  if (wikiAction) {
    let wikiResult;
    try {
      wikiResult = initProjectWiki({
        cwd,
        homeDir: flags.home,
        mode: wikiAction.mode,
        force,
        dryRun,
        projectName: profile.projectName,
        remoteUrl: git.originUrl
      });
    } catch (err) {
      return fail(err?.message || String(err));
    }

    if (wikiAction.mode === 'repo') {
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
  }

  const logStatus = writeFileManaged(
    path.join(cwd, 'docs', 'registro-cambios.md'),
    normalizeLf(readTemplate(path.join('docs', 'registro-cambios.md'))),
    { force, dryRun }
  );
  if (logStatus === 'skipped') {
    skipped.push('docs/registro-cambios.md (ya existe)');
  } else {
    createdOrUpdated.push(`docs/registro-cambios.md (${logStatus})`);
  }

  // Bloque seguro anti-secretos en .gitignore (sin borrar reglas existentes ni confiar en gitignore global)
  const gitignorePath = path.join(cwd, '.gitignore');
  const gitignoreExists = fs.existsSync(gitignorePath);
  const existingGitignore = gitignoreExists ? fs.readFileSync(gitignorePath, 'utf8') : '';
  const envAlreadyIgnored = git.isRepo
    ? isEnvProtectedInRepoGitignore(cwd)
    : /^\.env\s*$/m.test(existingGitignore);
  if (!gitignoreExists || !envAlreadyIgnored) {
    const updatedGitignore = upsertGitignoreSecretsBlock(existingGitignore);
    if (updatedGitignore !== normalizeLf(existingGitignore)) {
      if (!dryRun) {
        fs.writeFileSync(gitignorePath, updatedGitignore, 'utf8');
      }
      createdOrUpdated.push(`.gitignore (secrets block ${gitignoreExists ? 'updated' : 'created'})`);
    } else {
      skipped.push('.gitignore (bloque de secretos ya presente)');
    }
  } else {
    skipped.push('.gitignore (.env ya protegido)');
  }

  if (withEnv || profile.hasPersistence) {
    const envStatus = writeFileManaged(
      path.join(cwd, '.env.prod.example'),
      normalizeLf(readTemplate('env.prod.example')),
      { force, dryRun }
    );
    if (envStatus === 'skipped') {
      skipped.push('.env.prod.example (ya existe)');
    } else {
      createdOrUpdated.push(`.env.prod.example (${envStatus})`);
    }
  }

  if (withClaude) {
    const claudeStatus = writeFileManaged(
      path.join(cwd, 'CLAUDE.md'),
      normalizeLf(readTemplate('CLAUDE.md.tmpl')),
      { force, dryRun }
    );
    if (claudeStatus === 'skipped') {
      skipped.push('CLAUDE.md (ya existe)');
    } else {
      createdOrUpdated.push(`CLAUDE.md (${claudeStatus})`);
    }
  }

  if (withGithub) {
    const prTplStatus = writeFileManaged(
      path.join(cwd, '.github', 'PULL_REQUEST_TEMPLATE.md'),
      normalizeLf(readTemplate(path.join('github', 'PULL_REQUEST_TEMPLATE.md'))),
      { force, dryRun }
    );
    if (prTplStatus === 'skipped') {
      skipped.push('.github/PULL_REQUEST_TEMPLATE.md (ya existe)');
    } else {
      createdOrUpdated.push(`.github/PULL_REQUEST_TEMPLATE.md (${prTplStatus})`);
    }

    const wfStatus = writeFileManaged(
      path.join(cwd, '.github', 'workflows', 'protect-main-source.yml'),
      normalizeLf(readTemplate(path.join('github', 'workflows', 'protect-main-source.yml'))),
      { force, dryRun }
    );
    if (wfStatus === 'skipped') {
      skipped.push('.github/workflows/protect-main-source.yml (ya existe)');
    } else {
      createdOrUpdated.push(`.github/workflows/protect-main-source.yml (${wfStatus})`);
    }

    const ciStatus = writeFileManaged(
      path.join(cwd, '.github', 'workflows', 'ci.yml'),
      normalizeLf(renderCiWorkflow(profile)),
      { force, dryRun }
    );
    if (ciStatus === 'skipped') {
      skipped.push('.github/workflows/ci.yml (ya existe)');
    } else {
      createdOrUpdated.push(`.github/workflows/ci.yml (${ciStatus})`);
    }
  }

  // 6. Git hooks locales (.githooks/)
  if (!noHooks) {
    const preCommit = normalizeLf(readTemplate(path.join('githooks', 'pre-commit')));
    const prePush = normalizeLf(readTemplate(path.join('githooks', 'pre-push')));
    const hooksGitAttributes = normalizeLf(readTemplate(path.join('githooks', '.gitattributes')));

    const pcStatus = writeFileManaged(
      path.join(cwd, '.githooks', 'pre-commit'),
      preCommit,
      { dryRun, alwaysOverwrite: true, executable: true }
    );
    const ppStatus = writeFileManaged(
      path.join(cwd, '.githooks', 'pre-push'),
      prePush,
      { dryRun, alwaysOverwrite: true, executable: true }
    );
    const gaStatus = writeFileManaged(
      path.join(cwd, '.githooks', '.gitattributes'),
      hooksGitAttributes,
      { dryRun, alwaysOverwrite: true }
    );
    createdOrUpdated.push(`.githooks/pre-commit (${pcStatus})`);
    createdOrUpdated.push(`.githooks/pre-push (${ppStatus})`);
    createdOrUpdated.push(`.githooks/.gitattributes (${gaStatus})`);

    if (git.isRepo) {
      if (git.hasHusky) {
        warnings.push(
          'Se detectó ".husky/" en el repo. No se modificó core.hooksPath para no romper tus hooks actuales; integra las reglas de .githooks/ manualmente si lo deseas.'
        );
      } else if (git.hooksPath && git.hooksPath !== '.githooks') {
        warnings.push(
          `El repo ya tiene core.hooksPath="${git.hooksPath}". No se sobrescribió; activa ".githooks" manualmente si quieres usar los hooks de skill-workflow.`
        );
      } else if (!dryRun) {
        const cfg = configureHooksPath(cwd, '.githooks');
        if (cfg.ok) {
          createdOrUpdated.push('Git config core.hooksPath = .githooks');
        } else {
          warnings.push(`No se pudo configurar core.hooksPath: ${cfg.stderr}`);
        }
      } else {
        createdOrUpdated.push('[dry-run] Configuraría git config core.hooksPath .githooks');
      }
    } else if (initGit && dryRun) {
      createdOrUpdated.push('[dry-run] Configuraría git config core.hooksPath .githooks');
    }
  }

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun,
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

  // Resumen
  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(
    renderHeader(
      theme,
      dryRun
        ? `[dry-run] Inicialización simulada de "${profile.projectName}" (stack: ${profile.stack})`
        : `Proyecto "${profile.projectName}" inicializado con skill-workflow v${PACKAGE_VERSION} (stack: ${profile.stack}).`
    )
  );
  for (const item of createdOrUpdated) {
    console.log(`  ${renderStatusLine(theme, 'OK', item)}`);
  }
  for (const item of skipped) {
    console.log(`  ${renderStatusLine(theme, 'SKIP', item)}`);
  }
  for (const warn of warnings) {
    console.log(`  ${renderStatusLine(theme, 'WARN', warn)}`);
  }
  if (!noHooks && git.isRepo && !git.hasHusky && (!git.hooksPath || git.hooksPath === '.githooks')) {
    console.log('');
    console.log(
      renderNextStep(
        theme,
        'Haz commit de estos archivos en "dev" y fusiónalos en "main" para que .githooks/ proteja ambas ramas.',
        ['swf status', 'swf guide commit']
      )
    );
  }

  return 0;
}
