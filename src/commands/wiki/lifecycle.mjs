import { WIKI_REPO_DIR } from '../../constants.mjs';
import { assertSafeBranchForWrite, inspectGitStatus } from '../../git.mjs';
import { askChoice, isInteractive } from '../../prompt.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderStatusLine,
  shouldUseColor
} from '../../ui.mjs';
import {
  initProjectWiki,
  migrateProjectWiki,
  pruneWikiRegistry,
  readProjectManifestState,
  resolveProjectWiki,
  setProjectWikiEnabled
} from '../../wiki.mjs';
import {
  VALID_WIKI_MODES,
  checkGlobalWikiSkill,
  clearProjectManifestWiki,
  emitError,
  emitJson,
  removeProjectAgentsWikiBlock,
  resolveProjectDisplayName,
  syncRepoWikiConfig
} from './shared.mjs';

async function resolveInitMode(flags) {
  if (flags.mode !== undefined) {
    const mode = String(flags.mode).trim().toLowerCase();
    if (!VALID_WIKI_MODES.has(mode)) {
      emitError(flags, `Modo inválido "${flags.mode}". Usa --mode repo o --mode external.`);
      return null;
    }
    return mode;
  }

  if (!isInteractive({ flags })) {
    return 'repo';
  }

  return askChoice(
    '¿Dónde deseas almacenar la wiki del proyecto?',
    [
      { value: 'repo', label: `En el repositorio (${WIKI_REPO_DIR}/)` },
      { value: 'external', label: 'Externa en tu equipo (~/.skill-workflow/wikis/<slug>/)' }
    ],
    { defaultValue: 'repo' }
  );
}

function applyInitRepoSync({ cwd, mode, previousRepoMode, dryRun, warnings }) {
  if (mode === 'repo') {
    if (dryRun) {
      return { ok: true, manifestUpdated: false, agentsUpdated: false, cleanedRepoConfig: false };
    }
    const sync = syncRepoWikiConfig(cwd, { enabled: true, mode: 'repo', path: WIKI_REPO_DIR });
    return { ...sync, cleanedRepoConfig: false };
  }

  if (!previousRepoMode) {
    return { ok: true, manifestUpdated: false, agentsUpdated: false, cleanedRepoConfig: false };
  }

  const repoGuard = assertSafeBranchForWrite(cwd, 'limpiar configuración wiki repo');
  if (!repoGuard.ok) {
    warnings.push(
      `No se limpió manifest.wiki ni AGENTS.md en "${repoGuard.branch}" (rama protegida). Cambia a "dev" y ejecuta "swf wiki migrate --to external" o limpia manualmente.`
    );
    return { ok: true, manifestUpdated: false, agentsUpdated: false, cleanedRepoConfig: false };
  }

  if (dryRun) {
    return { ok: true, manifestUpdated: false, agentsUpdated: false, cleanedRepoConfig: true };
  }

  const clearRes = clearProjectManifestWiki(cwd);
  if (!clearRes.ok) {
    return { ok: false, error: clearRes.error };
  }
  const agentsUpdated = removeProjectAgentsWikiBlock(cwd).updated;
  return {
    ok: true,
    manifestUpdated: clearRes.updated,
    agentsUpdated,
    cleanedRepoConfig: clearRes.updated || agentsUpdated
  };
}

function renderInitOutput({ flags, result, mode, dryRun, previousRepoMode, sync, warnings }) {
  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(
    renderHeader(
      theme,
      dryRun
        ? `[dry-run] Inicialización simulada de LLM Wiki (modo: ${result.mode})`
        : `LLM Wiki inicializada (modo: ${result.mode}).`
    )
  );
  console.log(`  ${renderStatusLine(theme, 'OK', `Ruta: ${result.mode === 'repo' ? WIKI_REPO_DIR : result.wikiDir}`)}`);
  if (result.created.length > 0) {
    console.log(`  ${renderStatusLine(theme, 'OK', `Creados: ${result.created.join(', ')}`)}`);
  }
  if (result.updated.length > 0) {
    console.log(`  ${renderStatusLine(theme, 'OK', `Actualizados: ${result.updated.join(', ')}`)}`);
  }
  if (result.skipped.length > 0) {
    console.log(`  ${renderStatusLine(theme, 'SKIP', `Existentes: ${result.skipped.join(', ')}`)}`);
  }

  if (mode === 'repo') {
    if (dryRun) {
      console.log(`  ${renderStatusLine(theme, 'OK', '[dry-run] Actualizaría .agents/skill-workflow.json (wiki.mode="repo") y AGENTS.md si existe.')}`);
    } else {
      console.log(`  ${renderStatusLine(theme, 'OK', '.agents/skill-workflow.json actualizado (wiki.enabled=true, mode="repo").')}`);
      if (sync.agentsUpdated) {
        console.log(`  ${renderStatusLine(theme, 'OK', 'Bloque de memoria agregado en AGENTS.md.')}`);
      }
    }
  } else {
    if (!previousRepoMode) {
      console.log(`  ${renderStatusLine(theme, 'SAFE', 'Sin cambios en el repositorio (modo external: 0 archivos escritos en el proyecto).')}`);
    } else if (dryRun) {
      console.log(`  ${renderStatusLine(theme, 'OK', '[dry-run] Limpiaría manifest.wiki y bloque LLM Wiki de AGENTS.md.')}`);
    } else if (sync.cleanedRepoConfig) {
      console.log(`  ${renderStatusLine(theme, 'OK', 'Configuración repo previa limpiada (.agents/skill-workflow.json / AGENTS.md).')}`);
    }
    console.log(theme.dim('  Hosts con inyección automática: Antigravity y Claude Code (si tienen el hook SessionStart registrado).'));
    console.log(theme.dim('  En otros hosts, usa "swf wiki context" para obtener el bloque compacto de contexto.'));
  }

  for (const warn of warnings) {
    console.log(`  ${renderStatusLine(theme, 'WARN', warn)}`);
  }
  console.log('');
  console.log(
    renderNextStep(
      theme,
      'Bootstrap: pide a tu agente que lea la estructura del repo y pueble index.md y architecture.md (cambiando status: unseeded -> status: active).',
      ['swf wiki status', 'swf wiki lint']
    )
  );
}

export async function handleWikiInit(flags, cwd) {
  const dryRun = Boolean(flags['dry-run']);
  const mode = await resolveInitMode(flags);
  if (!mode) return 1;

  const git = inspectGitStatus(cwd);
  if (mode === 'repo') {
    const guard = assertSafeBranchForWrite(cwd, 'inicializar una wiki repo');
    if (!guard.ok) {
      const msg = `Bloqueado en rama protegida "${guard.branch}". Cambia a "dev" antes de inicializar una wiki repo (o usa --mode external).`;
      emitError(flags, msg, { branch: guard.branch });
      if (!flags.json) {
        console.error(git.hasDev ? '  Sugerencia: git switch dev' : '  Sugerencia: git switch -c dev');
      }
      return 1;
    }
  }

  const manifestState = readProjectManifestState(cwd);
  if (manifestState.corrupted) {
    emitError(
      flags,
      `El manifiesto .agents/skill-workflow.json está corrupto (${manifestState.error}). Repáralo antes de continuar.`
    );
    return 1;
  }
  const previousRepoMode = manifestState.manifest?.wiki?.mode === 'repo';

  let result;
  try {
    result = initProjectWiki({
      cwd,
      homeDir: flags.home,
      mode,
      force: Boolean(flags.force),
      dryRun,
      projectName: resolveProjectDisplayName(cwd),
      remoteUrl: git.originUrl
    });
  } catch (err) {
    emitError(flags, err?.message || String(err));
    return 1;
  }

  const warnings = [];
  const sync = applyInitRepoSync({ cwd, mode, previousRepoMode, dryRun, warnings });
  if (!sync.ok) {
    emitError(flags, sync.error);
    return 1;
  }

  const globalWiki = checkGlobalWikiSkill(flags.home);
  if (!globalWiki.metaEnabled) {
    warnings.push(
      'El módulo global llm-wiki no está activado en meta.json. Sugerencia: swf install-global --with-wiki'
    );
  }

  if (flags.json) {
    emitJson({
      ok: true,
      mode: result.mode,
      slug: result.slug,
      wikiDir: result.wikiDir,
      created: result.created,
      skipped: result.skipped,
      updated: result.updated,
      dryRun,
      manifestUpdated: sync.manifestUpdated,
      agentsUpdated: sync.agentsUpdated,
      cleanedRepoConfig: sync.cleanedRepoConfig,
      globalSkillEnabled: globalWiki.metaEnabled,
      warnings
    });
    return 0;
  }

  renderInitOutput({ flags, result, mode, dryRun, previousRepoMode, sync, warnings });
  return 0;
}

function runWikiToggle(cwd, { flags, enabled }) {
  const dryRun = Boolean(flags['dry-run']);
  const resolved = resolveProjectWiki(cwd, flags.home);

  if (resolved.mode === 'repo') {
    const guard = assertSafeBranchForWrite(cwd, `${enabled ? 'activar' : 'desactivar'} la wiki repo`);
    if (!guard.ok) {
      emitError(flags, guard.error, { branch: guard.branch });
      return 1;
    }
  }

  const result = setProjectWikiEnabled({ cwd, homeDir: flags.home, enabled, dryRun });
  if (!result.ok) {
    emitError(flags, result.error || 'No se pudo cambiar el estado de la wiki.');
    return 1;
  }

  let manifestUpdated = false;
  let agentsUpdated = false;
  if (result.mode === 'repo' && !dryRun) {
    const sync = syncRepoWikiConfig(cwd, { enabled, mode: 'repo', path: WIKI_REPO_DIR });
    if (!sync.ok) {
      emitError(flags, sync.error);
      return 1;
    }
    manifestUpdated = sync.manifestUpdated;
    agentsUpdated = sync.agentsUpdated;
  }

  if (flags.json) {
    emitJson({
      ok: true,
      mode: result.mode,
      enabled: result.enabled,
      wikiDir: result.wikiDir,
      dryRun,
      manifestUpdated,
      agentsUpdated
    });
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  const label = enabled ? 'activada' : 'desactivada';
  console.log(
    renderHeader(
      theme,
      dryRun
        ? `[dry-run] Wiki (${result.mode}) sería ${label}.`
        : `Wiki (${result.mode}) ${label}.`
    )
  );
  if (result.mode === 'repo' && !dryRun) {
    console.log(`  ${renderStatusLine(theme, 'OK', `.agents/skill-workflow.json actualizado (wiki.enabled=${enabled}).`)}`);
    if (agentsUpdated) {
      console.log(
        `  ${renderStatusLine(
          theme,
          'OK',
          enabled ? 'Bloque de memoria agregado en AGENTS.md.' : 'Bloque de memoria eliminado de AGENTS.md.'
        )}`
      );
    }
  }
  return 0;
}

export function handleWikiOn(flags, cwd) {
  return runWikiToggle(cwd, { flags, enabled: true });
}

export function handleWikiOff(flags, cwd) {
  return runWikiToggle(cwd, { flags, enabled: false });
}

function applyMigrateRepoSync(cwd, toMode) {
  if (toMode === 'repo') {
    return syncRepoWikiConfig(cwd, { enabled: true, mode: 'repo', path: WIKI_REPO_DIR });
  }
  const clearRes = clearProjectManifestWiki(cwd);
  if (!clearRes.ok) {
    return { ok: false, error: clearRes.error, manifestUpdated: false, agentsUpdated: false };
  }
  return {
    ok: true,
    manifestUpdated: clearRes.updated,
    agentsUpdated: removeProjectAgentsWikiBlock(cwd).updated
  };
}

function renderMigrateOutput({ flags, result, toMode, dryRun }) {
  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(
    renderHeader(
      theme,
      dryRun
        ? `[dry-run] Migración simulada de wiki (${result.fromMode} -> ${result.toMode}):`
        : `Wiki migrada (${result.fromMode} -> ${result.toMode}).`
    )
  );
  console.log(`  ${renderStatusLine(theme, 'OK', `Origen:  ${result.fromDir}`)}`);
  console.log(`  ${renderStatusLine(theme, 'OK', `Destino: ${result.toDir}`)}`);
  console.log(`  ${renderStatusLine(theme, 'OK', `Archivos copiados: ${result.copiedFiles.length}`)}`);
  if (toMode === 'external' && !dryRun) {
    console.log(theme.dim('  Nota: los archivos originales en docs/wiki/ se preservaron; elimínalos manualmente si ya no los necesitas.'));
  }
}

export function handleWikiMigrate(flags, cwd) {
  const dryRun = Boolean(flags['dry-run']);
  const toMode = typeof flags.to === 'string' ? flags.to.trim().toLowerCase() : '';

  if (!toMode || !VALID_WIKI_MODES.has(toMode)) {
    emitError(flags, 'Uso: swf wiki migrate --to <repo|external> [--force] [--dry-run]');
    return 1;
  }

  const resolved = resolveProjectWiki(cwd, flags.home);
  if (toMode === 'repo' || resolved.mode === 'repo') {
    const guard = assertSafeBranchForWrite(cwd, 'migrar la wiki del repositorio');
    if (!guard.ok) {
      emitError(flags, guard.error, { branch: guard.branch });
      return 1;
    }
  }

  const git = inspectGitStatus(cwd);
  const result = migrateProjectWiki({
    cwd,
    homeDir: flags.home,
    toMode,
    force: Boolean(flags.force),
    dryRun,
    projectName: resolveProjectDisplayName(cwd),
    remoteUrl: git.originUrl
  });

  if (!result.ok) {
    emitError(flags, result.error);
    return 1;
  }

  let sync = { ok: true, manifestUpdated: false, agentsUpdated: false };
  if (!dryRun) {
    sync = applyMigrateRepoSync(cwd, toMode);
    if (!sync.ok) {
      emitError(flags, sync.error);
      return 1;
    }
  }

  if (flags.json) {
    emitJson({ ...result, manifestUpdated: sync.manifestUpdated, agentsUpdated: sync.agentsUpdated });
    return 0;
  }

  renderMigrateOutput({ flags, result, toMode, dryRun });
  return 0;
}

export function handleWikiPrune(flags) {
  const dryRun = Boolean(flags['dry-run']);
  let result;
  try {
    result = pruneWikiRegistry({ homeDir: flags.home, dryRun });
  } catch (err) {
    emitError(flags, err?.message || String(err));
    return 1;
  }

  if (flags.json) {
    emitJson(result);
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(
    renderHeader(
      theme,
      dryRun
        ? '[dry-run] Poda simulada del registro de wikis:'
        : 'Poda del registro de wikis completada:'
    )
  );
  if (result.removed.length === 0) {
    console.log(`  ${renderStatusLine(theme, 'OK', `Sin entradas huérfanas (${result.kept} proyecto(s) vigente(s)).`)}`);
    return 0;
  }
  for (const entry of result.removed) {
    console.log(`  ${renderStatusLine(theme, 'OK', `${dryRun ? 'Se eliminaría' : 'Eliminada'}: ${entry.projectPath} (${entry.mode || 'unknown'})`)}`);
  }
  console.log(theme.dim(`  Vigentes conservadas: ${result.kept}`));
  return 0;
}
