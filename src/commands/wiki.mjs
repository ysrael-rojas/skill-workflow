import fs from 'node:fs';
import path from 'node:path';
import { suggestClosest } from '../cli-spec.mjs';
import {
  PACKAGE_VERSION,
  WIKI_MAX_BYTES,
  WIKI_MAX_LINES,
  WIKI_REPO_DIR,
  getGlobalPaths,
  resolveRepoSlug
} from '../constants.mjs';
import { detectProjectProfile } from '../detect.mjs';
import { assertSafeBranchForWrite, inspectGitStatus, inspectWorkingTree } from '../git.mjs';
import { readJsonState, writeJsonAtomic } from '../json-store.mjs';
import { askChoice, askText, isInteractive } from '../prompt.mjs';
import {
  normalizeLf,
  removeWikiAgentsBlock,
  upsertWikiAgentsBlock
} from '../templates.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderSection,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';
import { readJsonIfExists } from '../update-check.mjs';
import {
  addWikiGotcha,
  countWikiPages,
  extractCompactIndex,
  formatWikiContextBlock,
  initProjectWiki,
  lintProjectWiki,
  migrateProjectWiki,
  pruneWikiRegistry,
  resolveProjectWiki,
  resolveWikiGotcha,
  reviewProjectWiki,
  searchProjectWiki,
  setProjectWikiEnabled
} from '../wiki.mjs';

const VALID_MODES = new Set(['repo', 'external']);
const VALID_REVIEW_TYPES = new Set(['gotcha', 'contradiction', 'friction']);
const VALID_SUBCOMMANDS = [
  'init',
  'status',
  'context',
  'lint',
  'on',
  'off',
  'review',
  'add',
  'resolve',
  'search',
  'migrate',
  'path',
  'prune'
];
const VALID_SUBCOMMAND_SET = new Set(VALID_SUBCOMMANDS);

function emitError(flags, message, extra = {}) {
  if (flags.json) {
    console.log(JSON.stringify({ ok: false, error: message, ...extra }, null, 2));
  } else {
    console.error(message);
  }
}

function updateProjectManifestWiki(cwd, wikiPatch) {
  const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
  const state = readJsonState(manifestPath);
  if (state.status === 'corrupted') {
    return {
      ok: false,
      error: `El manifiesto ${manifestPath} está corrupto (${state.error?.message || state.error}). Repáralo antes de continuar.`
    };
  }
  const existing = state.status === 'ok' && state.data && typeof state.data === 'object' && !Array.isArray(state.data)
    ? state.data
    : null;
  const next = existing
    ? {
        ...existing,
        wiki: {
          ...(existing.wiki && typeof existing.wiki === 'object' ? existing.wiki : {}),
          ...wikiPatch
        },
        updatedAt: new Date().toISOString()
      }
    : {
        version: PACKAGE_VERSION,
        repo: resolveRepoSlug(),
        gitGuide: false,
        wiki: { ...wikiPatch },
        updatedAt: new Date().toISOString()
      };
  writeJsonAtomic(manifestPath, next);
  return { ok: true, manifestPath, updated: true };
}

function clearProjectManifestWiki(cwd) {
  const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
  const state = readJsonState(manifestPath);
  if (state.status === 'missing') {
    return { ok: true, manifestPath, updated: false };
  }
  if (state.status === 'corrupted') {
    return {
      ok: false,
      error: `El manifiesto ${manifestPath} está corrupto (${state.error?.message || state.error}). Repáralo antes de continuar.`
    };
  }
  const existing = state.data;
  if (!existing || typeof existing !== 'object' || Array.isArray(existing) || !('wiki' in existing)) {
    return { ok: true, manifestPath, updated: false };
  }
  const next = { ...existing, updatedAt: new Date().toISOString() };
  delete next.wiki;
  writeJsonAtomic(manifestPath, next);
  return { ok: true, manifestPath, updated: true };
}

function updateAgentsMdWikiBlock(cwd, enabled) {
  const agentsPath = path.join(cwd, 'AGENTS.md');
  if (!fs.existsSync(agentsPath)) return { updated: false, exists: false };

  const currentRaw = fs.readFileSync(agentsPath, 'utf8');
  const currentNorm = normalizeLf(currentRaw);
  if (enabled) {
    const next = normalizeLf(upsertWikiAgentsBlock(currentNorm));
    if (next !== currentNorm) {
      fs.writeFileSync(agentsPath, next, 'utf8');
      return { updated: true, exists: true };
    }
    return { updated: false, exists: true };
  }

  const removed = removeWikiAgentsBlock(currentNorm);
  if (removed.found) {
    const next = normalizeLf(removed.content);
    if (next !== currentNorm) {
      fs.writeFileSync(agentsPath, next, 'utf8');
      return { updated: true, exists: true };
    }
  }
  return { updated: false, exists: true };
}

function checkGlobalWikiSkill(homeDir) {
  const paths = getGlobalPaths(homeDir);
  const meta = readJsonIfExists(paths.metaJson);
  return {
    metaEnabled: meta?.wikiEnabled === true,
    geminiInstalled: fs.existsSync(path.join(paths.geminiWikiSkillDir, 'SKILL.md')),
    globalInstalled: fs.existsSync(path.join(paths.globalWikiSkillDir, 'SKILL.md'))
  };
}

async function handleWikiInit(flags, cwd) {
  const dryRun = Boolean(flags['dry-run']);
  const force = Boolean(flags.force);
  const jsonOutput = Boolean(flags.json);
  const theme = createGuideTheme(shouldUseColor(flags));
  const warnings = [];

  let mode = flags.mode !== undefined ? String(flags.mode).trim().toLowerCase() : null;
  if (mode !== null && !VALID_MODES.has(mode)) {
    emitError(flags, `Modo inválido "${flags.mode}". Usa --mode repo o --mode external.`);
    return 1;
  }

  if (mode === null) {
    if (isInteractive({ flags })) {
      mode = await askChoice(
        '¿Dónde deseas almacenar la wiki del proyecto?',
        [
          { value: 'repo', label: `En el repositorio (${WIKI_REPO_DIR}/)` },
          { value: 'external', label: 'Externa en tu equipo (~/.skill-workflow/wikis/<slug>/)' }
        ],
        { defaultValue: 'repo' }
      );
    } else {
      mode = 'repo';
    }
  }

  const git = inspectGitStatus(cwd);
  if (mode === 'repo') {
    const guard = assertSafeBranchForWrite(cwd, 'inicializar una wiki repo');
    if (!guard.ok) {
      const msg = `Bloqueado en rama protegida "${guard.branch}". Cambia a "dev" antes de inicializar una wiki repo (o usa --mode external).`;
      emitError(flags, msg, { branch: guard.branch });
      if (!jsonOutput) {
        console.error(git.hasDev ? '  Sugerencia: git switch dev' : '  Sugerencia: git switch -c dev');
      }
      return 1;
    }
  }

  const manifestState = readJsonState(path.join(cwd, '.agents', 'skill-workflow.json'));
  if (manifestState.status === 'corrupted') {
    emitError(
      flags,
      `El manifiesto .agents/skill-workflow.json está corrupto (${manifestState.error?.message || manifestState.error}). Repáralo antes de continuar.`
    );
    return 1;
  }
  const previousRepoMode = manifestState.data?.wiki?.mode === 'repo';

  const projectName = detectProjectProfile(cwd).projectName || path.basename(cwd);
  let result;
  try {
    result = initProjectWiki({
      cwd,
      homeDir: flags.home,
      mode,
      force,
      dryRun,
      projectName,
      remoteUrl: git.originUrl
    });
  } catch (err) {
    emitError(flags, err?.message || String(err));
    return 1;
  }

  let manifestUpdated = false;
  let agentsUpdated = false;
  let cleanedRepoConfig = false;

  if (mode === 'repo' && !dryRun) {
    const mRes = updateProjectManifestWiki(cwd, {
      enabled: true,
      mode: 'repo',
      path: WIKI_REPO_DIR
    });
    if (!mRes.ok) {
      emitError(flags, mRes.error);
      return 1;
    }
    manifestUpdated = true;
    agentsUpdated = updateAgentsMdWikiBlock(cwd, true).updated;
  } else if (mode === 'external' && previousRepoMode) {
    const repoGuard = assertSafeBranchForWrite(cwd, 'limpiar configuración wiki repo');
    if (!repoGuard.ok) {
      warnings.push(
        `No se limpió manifest.wiki ni AGENTS.md en "${repoGuard.branch}" (rama protegida). Cambia a "dev" y ejecuta "swf wiki migrate --to external" o limpia manualmente.`
      );
    } else if (!dryRun) {
      const clearRes = clearProjectManifestWiki(cwd);
      if (!clearRes.ok) {
        emitError(flags, clearRes.error);
        return 1;
      }
      manifestUpdated = clearRes.updated;
      agentsUpdated = updateAgentsMdWikiBlock(cwd, false).updated;
      cleanedRepoConfig = manifestUpdated || agentsUpdated;
    } else {
      cleanedRepoConfig = true;
    }
  }

  const globalWiki = checkGlobalWikiSkill(flags.home);
  if (!globalWiki.metaEnabled) {
    warnings.push(
      'El módulo global llm-wiki no está activado en meta.json. Sugerencia: swf install-global --with-wiki'
    );
  }

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: result.mode,
          slug: result.slug,
          wikiDir: result.wikiDir,
          created: result.created,
          skipped: result.skipped,
          updated: result.updated,
          dryRun,
          manifestUpdated,
          agentsUpdated,
          cleanedRepoConfig,
          globalSkillEnabled: globalWiki.metaEnabled,
          warnings
        },
        null,
        2
      )
    );
    return 0;
  }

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
      if (agentsUpdated) {
        console.log(`  ${renderStatusLine(theme, 'OK', 'Bloque de memoria agregado en AGENTS.md.')}`);
      }
    }
  } else {
    if (previousRepoMode) {
      if (dryRun) {
        console.log(`  ${renderStatusLine(theme, 'OK', '[dry-run] Limpiaría manifest.wiki y bloque LLM Wiki de AGENTS.md.')}`);
      } else if (cleanedRepoConfig) {
        console.log(`  ${renderStatusLine(theme, 'OK', 'Configuración repo previa limpiada (.agents/skill-workflow.json / AGENTS.md).')}`);
      }
    } else {
      console.log(`  ${renderStatusLine(theme, 'SAFE', 'Sin cambios en el repositorio (modo external: 0 archivos escritos en el proyecto).')}`);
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

  return 0;
}

function handleWikiStatus(flags, cwd) {
  const jsonOutput = Boolean(flags.json);
  const resolved = resolveProjectWiki(cwd, flags.home);
  const pages = resolved.wikiDir && resolved.exists ? countWikiPages(resolved.wikiDir) : 0;
  const compact = resolved.indexPath ? extractCompactIndex(resolved.indexPath) : {
    exists: false,
    unseeded: false,
    lines: 0,
    bytes: 0,
    truncated: false
  };
  const globalSkill = checkGlobalWikiSkill(flags.home);
  const displayPath = resolved.mode === 'repo'
    ? resolved.relPath || WIKI_REPO_DIR
    : resolved.wikiDir;

  const payload = {
    active: resolved.active,
    enabled: resolved.enabled,
    mode: resolved.mode,
    path: displayPath,
    wikiDir: resolved.wikiDir,
    exists: resolved.exists,
    trusted: resolved.trusted,
    unseeded: resolved.unseeded,
    pages,
    index: {
      exists: compact.exists,
      lines: compact.lines,
      bytes: compact.bytes,
      maxLines: WIKI_MAX_LINES,
      maxBytes: WIKI_MAX_BYTES,
      truncated: compact.truncated
    },
    globalSkill
  };

  if (jsonOutput) {
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  const stateLabel = resolved.active
    ? theme.ok('activa')
    : resolved.mode
      ? theme.cmdAlt('desactivada')
      : theme.dim('no configurada');

  console.log(renderHeader(theme, 'Estado LLM Wiki:'));
  console.log(`  Estado:         ${stateLabel}`);
  console.log(`  Modo:           ${resolved.mode || 'N/A'}`);
  console.log(`  Ruta:           ${displayPath || 'N/A'}`);
  if (resolved.mode) {
    console.log(`  Páginas (.md):  ${pages}`);
    console.log(
      `  index.md:       ${compact.exists ? (compact.unseeded ? 'sin poblar (unseeded)' : `${compact.lines}/${WIKI_MAX_LINES} líneas, ${compact.bytes}/${WIKI_MAX_BYTES} bytes${compact.truncated ? ' (truncado)' : ''}`) : 'no encontrado'}`
    );
    if (resolved.mode === 'repo' && !resolved.trusted) {
      console.log(`  ${renderStatusLine(theme, 'WARN', 'Wiki repo aún no aprobada localmente. Ejecuta "swf wiki on" si confías en este repositorio.')}`);
    }
  } else {
    console.log('');
    console.log(renderNextStep(theme, 'Inicializa la memoria persistente en este proyecto.', ['swf wiki init --mode repo', 'swf wiki init --mode external']));
  }
  const skillState = globalSkill.metaEnabled && (globalSkill.geminiInstalled || globalSkill.globalInstalled)
    ? theme.ok('instalada')
    : theme.cmdAlt('no instalada / desactivada');
  console.log(`  Skill global:   ${skillState}`);

  if (resolved.active && compact.unseeded) {
    console.log('');
    console.log(renderNextStep(theme, 'La wiki aún está sin poblar (Bootstrap). Pide a tu agente que documente arquitectura e índice.'));
  }

  return 0;
}

function handleWikiContext(flags, cwd) {
  const jsonOutput = Boolean(flags.json);
  const resolved = resolveProjectWiki(cwd, flags.home);

  if (!resolved.active) {
    if (jsonOutput) {
      console.log(JSON.stringify({ active: false, context: '' }, null, 2));
    }
    return 0;
  }

  const compact = resolved.indexPath ? extractCompactIndex(resolved.indexPath) : null;
  const context = formatWikiContextBlock(resolved, compact);
  const displayPath = resolved.mode === 'repo'
    ? resolved.relPath || WIKI_REPO_DIR
    : resolved.wikiDir;

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          active: true,
          mode: resolved.mode,
          path: displayPath,
          unseeded: Boolean(compact?.unseeded),
          truncated: Boolean(compact?.truncated),
          lines: compact?.lines || 0,
          bytes: compact?.bytes || 0,
          context
        },
        null,
        2
      )
    );
    return 0;
  }

  if (context) {
    console.log(context);
  }
  return 0;
}

function handleWikiLint(flags, cwd) {
  const jsonOutput = Boolean(flags.json);
  const result = lintProjectWiki(cwd, flags.home);

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(renderHeader(theme, 'Auditoría LLM Wiki (swf wiki lint):'));

  if (result.disabled) {
    console.log(`  ${renderStatusLine(theme, 'WARN', 'La wiki está pausada (enabled: false).')}`);
    console.log('');
    console.log(renderNextStep(theme, 'Reactiva la wiki para auditar su contenido.', ['swf wiki on']));
    return 0;
  }

  if (result.checks.length === 0) {
    console.log(
      `  ${renderStatusLine(
        theme,
        'OK',
        `Sin incidencias (${result.stats.pages} página(s), index: ${result.stats.indexLines}/${WIKI_MAX_LINES} líneas, ${result.stats.indexBytes}/${WIKI_MAX_BYTES} bytes).`
      )}`
    );
  } else {
    for (const check of result.checks) {
      const level = check.level || check.status || 'WARN';
      const id = check.id || check.name || 'check';
      const msg = check.message || check.detail || '';
      console.log(`  ${renderStatusLine(theme, level, `${id}: ${msg}`)}`);
    }
  }

  return result.ok ? 0 : 1;
}

function handleWikiToggle(enabled, flags, cwd) {
  const dryRun = Boolean(flags['dry-run']);
  const jsonOutput = Boolean(flags.json);
  const resolved = resolveProjectWiki(cwd, flags.home);

  if (resolved.mode === 'repo') {
    const guard = assertSafeBranchForWrite(cwd, `${enabled ? 'activar' : 'desactivar'} la wiki repo`);
    if (!guard.ok) {
      emitError(flags, guard.error, { branch: guard.branch });
      return 1;
    }
  }

  const result = setProjectWikiEnabled({
    cwd,
    homeDir: flags.home,
    enabled,
    dryRun
  });

  if (!result.ok) {
    emitError(flags, result.error || 'No se pudo cambiar el estado de la wiki.');
    return 1;
  }

  let manifestUpdated = false;
  let agentsUpdated = false;
  if (result.mode === 'repo' && !dryRun) {
    const mRes = updateProjectManifestWiki(cwd, {
      enabled,
      mode: 'repo',
      path: WIKI_REPO_DIR
    });
    if (!mRes.ok) {
      emitError(flags, mRes.error);
      return 1;
    }
    manifestUpdated = true;
    agentsUpdated = updateAgentsMdWikiBlock(cwd, enabled).updated;
  }

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: result.mode,
          enabled: result.enabled,
          wikiDir: result.wikiDir,
          dryRun,
          manifestUpdated,
          agentsUpdated
        },
        null,
        2
      )
    );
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

function handleWikiReview(flags, cwd) {
  const jsonOutput = Boolean(flags.json);
  const type = flags.type !== undefined ? String(flags.type).trim().toLowerCase() : null;

  if (type !== null && !VALID_REVIEW_TYPES.has(type)) {
    emitError(flags, `Tipo inválido "${flags.type}". Usa --type gotcha, contradiction o friction.`);
    return 1;
  }

  const result = reviewProjectWiki(cwd, flags.home, {
    type,
    all: Boolean(flags.all)
  });

  if (!result.ok) {
    emitError(flags, result.error || 'No hay una wiki activa en este proyecto.');
    return 1;
  }

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  if (result.disabled) {
    console.log(renderHeader(theme, 'Revisión LLM Wiki:'));
    console.log(`  ${renderStatusLine(theme, 'WARN', 'La wiki está pausada (enabled: false).')}`);
    console.log('');
    console.log(renderNextStep(theme, 'Reactiva la wiki para revisar gotchas.', ['swf wiki on']));
    return 0;
  }

  console.log(renderHeader(theme, `Revisión LLM Wiki (${result.items.length}/${result.total} ítem(s)):`));
  console.log('');
  console.log(result.prompt);
  return 0;
}

async function handleWikiAdd(flags, cwd) {
  const dryRun = Boolean(flags['dry-run']);
  const jsonOutput = Boolean(flags.json);
  let title = typeof flags.title === 'string' ? flags.title.trim() : '';
  let detail = typeof flags.detail === 'string' ? flags.detail.trim() : '';
  let type = flags.type !== undefined ? String(flags.type).trim().toLowerCase() : null;
  let sources = typeof flags.sources === 'string' ? flags.sources : '';

  if (isInteractive({ flags }) && (!title || !detail)) {
    if (!title) {
      title = await askText('Título del gotcha/fricción', { required: true });
    }
    if (type === null) {
      type = await askChoice(
        'Tipo de entrada:',
        [
          { value: 'gotcha', label: 'gotcha (comportamiento inesperado o trampa técnica)' },
          { value: 'contradiction', label: 'contradiction (docs/reglas vs código real)' },
          { value: 'friction', label: 'friction (paso repetitivo o dolor de DX)' }
        ],
        { defaultValue: 'gotcha' }
      );
    }
    if (!detail) {
      detail = await askText('Detalle e impacto', { required: true });
    }
    if (!sources) {
      const git = inspectGitStatus(cwd);
      const modified = git.isRepo
        ? inspectWorkingTree(cwd).files.map((f) => f.path.replace(/\\/g, '/')).slice(0, 5)
        : [];
      const defaultSources = modified.join(',');
      sources = await askText('Fuentes (rutas separadas por coma, opcional)', {
        defaultValue: defaultSources
      });
    }
  }

  const effectiveType = type || 'gotcha';
  const result = addWikiGotcha({
    cwd,
    homeDir: flags.home,
    title,
    type: effectiveType,
    detail,
    sources,
    dryRun
  });

  if (!result.ok) {
    emitError(flags, result.error, result.secrets ? { secrets: result.secrets } : {});
    return 1;
  }

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(
    renderHeader(
      theme,
      dryRun
        ? `[dry-run] Entrada [${result.id}] preparada (no se escribió en disco).`
        : `Entrada [${result.id}] registrada en gotchas.md.`
    )
  );
  console.log(`  ${renderStatusLine(theme, 'OK', `[${result.id}] ${result.title} (${result.type})`)}`);
  if (result.sources.length > 0) {
    console.log(`  ${theme.dim(`Fuentes: ${result.sources.join(', ')}`)}`);
  }
  console.log('');
  console.log(renderNextStep(theme, 'Consulta o resuelve la entrada cuando corresponda.', ['swf wiki review', `swf wiki resolve ${result.id} --note "..."`]));
  return 0;
}

function handleWikiResolve(flags, cwd, extraArg) {
  const dryRun = Boolean(flags['dry-run']);
  const jsonOutput = Boolean(flags.json);
  const id = (extraArg || (typeof flags.id === 'string' ? flags.id : '')).trim();
  const status = flags.status !== undefined ? String(flags.status).trim().toLowerCase() : 'resolved';
  const note = typeof flags.note === 'string' ? flags.note : '';

  if (!id) {
    emitError(flags, 'Uso: swf wiki resolve <G-NNN> [--status resolved|promoted] [--note "<nota>"]');
    return 1;
  }

  const result = resolveWikiGotcha({
    cwd,
    homeDir: flags.home,
    id,
    status,
    note,
    dryRun
  });

  if (!result.ok) {
    emitError(flags, result.error, result.secrets ? { secrets: result.secrets } : {});
    return 1;
  }

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(
    renderHeader(
      theme,
      dryRun
        ? `[dry-run] Entrada [${result.id}] sería marcada como ${result.status}.`
        : `Entrada [${result.id}] marcada como ${result.status}.`
    )
  );
  console.log(`  ${renderStatusLine(theme, 'OK', `${result.title}`)}`);
  if (result.note) {
    console.log(`  ${theme.dim(`Nota: ${result.note}`)}`);
  }
  return 0;
}

function handleWikiSearch(flags, cwd, extraArg) {
  const jsonOutput = Boolean(flags.json);
  const query = (extraArg || (typeof flags.query === 'string' ? flags.query : '')).trim();

  if (!query) {
    emitError(flags, 'Uso: swf wiki search <query> (o --query "<texto>")');
    return 1;
  }

  const result = searchProjectWiki({
    cwd,
    homeDir: flags.home,
    query
  });

  if (!result.ok) {
    emitError(flags, result.error);
    return 1;
  }

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(renderHeader(theme, `Búsqueda en LLM Wiki ("${result.query}"): ${result.total} coincidencia(s)`));
  if (result.results.length === 0) {
    console.log(theme.dim('  Sin resultados.'));
    return 0;
  }

  console.log(renderSection(theme, 'Resultados:'));
  for (const hit of result.results) {
    console.log(`  ${theme.cmd(`${hit.file}:${hit.line}`)}  ${hit.snippet}`);
  }
  if (result.total > result.results.length) {
    console.log(theme.dim(`  ... (${result.total - result.results.length} resultado(s) adicional(es) omitidos)`));
  }
  return 0;
}

function handleWikiMigrate(flags, cwd) {
  const dryRun = Boolean(flags['dry-run']);
  const force = Boolean(flags.force);
  const jsonOutput = Boolean(flags.json);
  const toMode = typeof flags.to === 'string' ? flags.to.trim().toLowerCase() : '';

  if (!toMode || !VALID_MODES.has(toMode)) {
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
  const projectName = detectProjectProfile(cwd).projectName || path.basename(cwd);
  const result = migrateProjectWiki({
    cwd,
    homeDir: flags.home,
    toMode,
    force,
    dryRun,
    projectName,
    remoteUrl: git.originUrl
  });

  if (!result.ok) {
    emitError(flags, result.error);
    return 1;
  }

  let manifestUpdated = false;
  let agentsUpdated = false;

  if (!dryRun) {
    if (toMode === 'repo') {
      const mRes = updateProjectManifestWiki(cwd, {
        enabled: true,
        mode: 'repo',
        path: WIKI_REPO_DIR
      });
      if (!mRes.ok) {
        emitError(flags, mRes.error);
        return 1;
      }
      manifestUpdated = true;
      agentsUpdated = updateAgentsMdWikiBlock(cwd, true).updated;
    } else {
      const clearRes = clearProjectManifestWiki(cwd);
      if (!clearRes.ok) {
        emitError(flags, clearRes.error);
        return 1;
      }
      manifestUpdated = clearRes.updated;
      agentsUpdated = updateAgentsMdWikiBlock(cwd, false).updated;
    }
  }

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ...result,
          manifestUpdated,
          agentsUpdated
        },
        null,
        2
      )
    );
    return 0;
  }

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
  return 0;
}

function handleWikiPath(flags, cwd) {
  const jsonOutput = Boolean(flags.json);
  const resolved = resolveProjectWiki(cwd, flags.home);

  if (!resolved.wikiDir) {
    emitError(flags, 'No hay una wiki configurada para este proyecto. Ejecuta "swf wiki init".');
    return 1;
  }

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: resolved.mode,
          active: resolved.active,
          exists: resolved.exists,
          path: resolved.mode === 'repo' ? resolved.relPath || WIKI_REPO_DIR : resolved.wikiDir,
          wikiDir: resolved.wikiDir
        },
        null,
        2
      )
    );
    return 0;
  }

  console.log(resolved.wikiDir);
  return 0;
}

function handleWikiPrune(flags) {
  const dryRun = Boolean(flags['dry-run']);
  const jsonOutput = Boolean(flags.json);

  let result;
  try {
    result = pruneWikiRegistry({ homeDir: flags.home, dryRun });
  } catch (err) {
    emitError(flags, err?.message || String(err));
    return 1;
  }

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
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
  } else {
    for (const entry of result.removed) {
      console.log(`  ${renderStatusLine(theme, 'OK', `${dryRun ? 'Se eliminaría' : 'Eliminada'}: ${entry.projectPath} (${entry.mode || 'unknown'})`)}`);
    }
    console.log(theme.dim(`  Vigentes conservadas: ${result.kept}`));
  }
  return 0;
}

export async function runWiki(subcommand, flags = {}, cwd = process.cwd(), extraArg = null) {
  const action = subcommand ? String(subcommand).trim().toLowerCase() : 'status';
  if (!VALID_SUBCOMMAND_SET.has(action)) {
    const suggestion = suggestClosest(action, VALID_SUBCOMMANDS);
    const hint = suggestion ? ` ¿Quisiste decir "${suggestion}"?` : '';
    emitError(
      flags,
      `Subcomando desconocido para "wiki": "${subcommand}".${hint} Válidos: ${VALID_SUBCOMMANDS.join(', ')}.`
    );
    return 1;
  }

  switch (action) {
    case 'init':
      return handleWikiInit(flags, cwd);
    case 'status':
      return handleWikiStatus(flags, cwd);
    case 'context':
      return handleWikiContext(flags, cwd);
    case 'lint':
      return handleWikiLint(flags, cwd);
    case 'on':
      return handleWikiToggle(true, flags, cwd);
    case 'off':
      return handleWikiToggle(false, flags, cwd);
    case 'review':
      return handleWikiReview(flags, cwd);
    case 'add':
      return handleWikiAdd(flags, cwd);
    case 'resolve':
      return handleWikiResolve(flags, cwd, extraArg);
    case 'search':
      return handleWikiSearch(flags, cwd, extraArg);
    case 'migrate':
      return handleWikiMigrate(flags, cwd);
    case 'path':
      return handleWikiPath(flags, cwd);
    case 'prune':
      return handleWikiPrune(flags);
    default:
      return 1;
  }
}
