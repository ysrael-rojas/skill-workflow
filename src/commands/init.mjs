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
  isPathIgnoredByGit
} from '../git.mjs';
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
  const initGit = Boolean(flags['init-git']);
  const withClaude = Boolean(flags['with-claude']);
  const withGithub = Boolean(flags['with-github']);
  const withEnv = Boolean(flags['with-env']);
  const withGuide = Boolean(flags['with-guide']);
  const withWikiFlag = Boolean(flags['with-wiki']);
  const noWikiFlag = Boolean(flags['no-wiki']);
  const rawWikiMode = flags['wiki-mode'] !== undefined ? String(flags['wiki-mode']).trim().toLowerCase() : null;
  const noHooks = Boolean(flags['no-hooks']);
  const repo = resolveRepoSlug(flags.repo);

  if (withWikiFlag && noWikiFlag) {
    console.error('No puedes usar --with-wiki y --no-wiki al mismo tiempo.');
    return 1;
  }
  if (rawWikiMode !== null && rawWikiMode !== 'repo' && rawWikiMode !== 'external') {
    console.error(`Modo de wiki inválido "${flags['wiki-mode']}". Usa --wiki-mode repo o --wiki-mode external.`);
    return 1;
  }

  const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
  const existingManifest = readJsonIfExists(manifestPath);

  const createdOrUpdated = [];
  const skipped = [];
  const warnings = [];

  // 1. Verificar Git e inicializar si --init-git
  let git = inspectGitStatus(cwd);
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

  // 4b. Determinar opt-in opcional de LLM Wiki
  let wikiAction = null;
  if (withWikiFlag || rawWikiMode !== null) {
    wikiAction = { mode: rawWikiMode || 'repo' };
  } else if (noWikiFlag) {
    wikiAction = null;
  } else if (!existingManifest?.wiki && isInteractive({ flags })) {
    const wantsWiki = await askConfirm(
      '¿Deseas inicializar la memoria persistente (LLM Wiki) en este proyecto?',
      { defaultYes: false }
    );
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

  const manifestStatus = writeFileManaged(
    manifestPath,
    JSON.stringify(manifest, null, 2) + '\n',
    { dryRun, alwaysOverwrite: true }
  );
  createdOrUpdated.push(`.agents/skill-workflow.json (${manifestStatus})`);

  const shouldHaveRepoWikiBlock =
    wikiAction?.mode === 'repo' ||
    (existingManifest?.wiki?.mode === 'repo' && existingManifest?.wiki?.enabled !== false);

  const baseAgentsRendered = renderTemplate(readTemplate('AGENTS.md.tmpl'), {
    PROJECT_NAME: profile.projectName,
    CONTRACT_VERSION: PACKAGE_VERSION,
    LINT_CMD: profile.lintCmd,
    TYPECHECK_CMD: profile.typecheckCmd,
    TEST_CMD: profile.testCmd,
    BUILD_CMD: profile.buildCmd,
    DEV_DB: profile.devDb,
    PROD_DB: profile.prodDb,
    SEED_GUARD: profile.seedGuard
  });
  const agentsRendered = shouldHaveRepoWikiBlock
    ? upsertWikiAgentsBlock(baseAgentsRendered)
    : baseAgentsRendered;
  const agentsPath = path.join(cwd, 'AGENTS.md');
  const agentsStatus = writeFileManaged(agentsPath, agentsRendered, {
    force,
    dryRun
  });
  if (agentsStatus === 'skipped') {
    if (wikiAction?.mode === 'repo') {
      const currentAgents = fs.readFileSync(agentsPath, 'utf8');
      const nextAgents = upsertWikiAgentsBlock(currentAgents);
      if (nextAgents !== currentAgents) {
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
    const wikiResult = initProjectWiki({
      cwd,
      homeDir: flags.home,
      mode: wikiAction.mode,
      force,
      dryRun,
      projectName: profile.projectName,
      remoteUrl: git.originUrl
    });
    if (wikiAction.mode === 'repo') {
      createdOrUpdated.push(
        `${WIKI_REPO_DIR}/ (wiki repo: ${wikiResult.created.length} creado(s), ${wikiResult.updated.length} actualizado(s), ${wikiResult.skipped.length} omitido(s))`
      );
    } else {
      createdOrUpdated.push(
        `LLM Wiki externa inicializada (${wikiResult.wikiDir})`
      );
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
    readTemplate(path.join('docs', 'registro-cambios.md')),
    { force, dryRun }
  );
  if (logStatus === 'skipped') {
    skipped.push('docs/registro-cambios.md (ya existe)');
  } else {
    createdOrUpdated.push(`docs/registro-cambios.md (${logStatus})`);
  }

  // Bloque seguro anti-secretos en .gitignore (sin borrar reglas existentes)
  const gitignorePath = path.join(cwd, '.gitignore');
  const gitignoreExists = fs.existsSync(gitignorePath);
  const existingGitignore = gitignoreExists ? fs.readFileSync(gitignorePath, 'utf8') : '';
  const envAlreadyIgnored = git.isRepo
    ? isPathIgnoredByGit(cwd, '.env')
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
      readTemplate('env.prod.example'),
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
      readTemplate('CLAUDE.md.tmpl'),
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
      readTemplate(path.join('github', 'PULL_REQUEST_TEMPLATE.md')),
      { force, dryRun }
    );
    if (prTplStatus === 'skipped') {
      skipped.push('.github/PULL_REQUEST_TEMPLATE.md (ya existe)');
    } else {
      createdOrUpdated.push(`.github/PULL_REQUEST_TEMPLATE.md (${prTplStatus})`);
    }

    const wfStatus = writeFileManaged(
      path.join(cwd, '.github', 'workflows', 'protect-main-source.yml'),
      readTemplate(path.join('github', 'workflows', 'protect-main-source.yml')),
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
    }
  }

  // Resumen
  console.log(
    dryRun
      ? `[dry-run] Inicialización simulada de "${profile.projectName}" (stack: ${profile.stack})`
      : `Proyecto "${profile.projectName}" inicializado con skill-workflow v${PACKAGE_VERSION} (stack: ${profile.stack}).`
  );
  for (const item of createdOrUpdated) {
    console.log(`  [OK] ${item}`);
  }
  for (const item of skipped) {
    console.log(`  [SKIP] ${item}`);
  }
  for (const warn of warnings) {
    console.log(`  [WARN] ${warn}`);
  }
  if (!noHooks && git.isRepo && !git.hasHusky && (!git.hooksPath || git.hooksPath === '.githooks')) {
    console.log('');
    console.log('Siguiente paso recomendado: haz commit de estos archivos en "dev" y fusiónalos en "main" para que .githooks/ proteja ambas ramas.');
  }

  return 0;
}
