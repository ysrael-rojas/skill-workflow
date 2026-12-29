import { WIKI_MAX_BYTES, WIKI_MAX_LINES } from '../../constants.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderSection,
  renderStatusLine,
  shouldUseColor
} from '../../ui.mjs';
import {
  countWikiPages,
  extractCompactIndex,
  formatWikiContextBlock,
  lintProjectWiki,
  resolveProjectWiki,
  searchProjectWiki
} from '../../wiki.mjs';
import {
  checkGlobalWikiSkill,
  emitError,
  emitJson,
  resolveDisplayPath
} from './shared.mjs';

function buildStatusPayload(cwd, homeDir) {
  const resolved = resolveProjectWiki(cwd, homeDir);
  const pages = resolved.wikiDir && resolved.exists ? countWikiPages(resolved.wikiDir) : 0;
  const compact = resolved.indexPath
    ? extractCompactIndex(resolved.indexPath)
    : { exists: false, unseeded: false, lines: 0, bytes: 0, truncated: false };
  const globalSkill = checkGlobalWikiSkill(homeDir);
  const displayPath = resolveDisplayPath(resolved);

  return {
    resolved,
    compact,
    payload: {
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
    }
  };
}

function renderIndexSummary(compact) {
  if (!compact.exists) return 'no encontrado';
  if (compact.unseeded) return 'sin poblar (unseeded)';
  const suffix = compact.truncated ? ' (truncado)' : '';
  return `${compact.lines}/${WIKI_MAX_LINES} líneas, ${compact.bytes}/${WIKI_MAX_BYTES} bytes${suffix}`;
}

function renderStatusOutput(flags, { resolved, compact, payload }) {
  const theme = createGuideTheme(shouldUseColor(flags));
  const stateLabel = resolved.active
    ? theme.ok('activa')
    : resolved.mode
      ? theme.cmdAlt('desactivada')
      : theme.dim('no configurada');

  console.log(renderHeader(theme, 'Estado LLM Wiki:'));
  console.log(`  Estado:         ${stateLabel}`);
  console.log(`  Modo:           ${resolved.mode || 'N/A'}`);
  console.log(`  Ruta:           ${payload.path || 'N/A'}`);

  if (resolved.mode) {
    console.log(`  Páginas (.md):  ${payload.pages}`);
    console.log(`  index.md:       ${renderIndexSummary(compact)}`);
    if (resolved.mode === 'repo' && !resolved.trusted) {
      console.log(`  ${renderStatusLine(theme, 'WARN', 'Wiki repo aún no aprobada localmente. Ejecuta "swf wiki on" si confías en este repositorio.')}`);
    }
  } else {
    console.log('');
    console.log(
      renderNextStep(theme, 'Inicializa la memoria persistente en este proyecto.', [
        'swf wiki init --mode repo',
        'swf wiki init --mode external'
      ])
    );
  }

  const { globalSkill } = payload;
  const skillState = globalSkill.metaEnabled && (globalSkill.geminiInstalled || globalSkill.globalInstalled)
    ? theme.ok('instalada')
    : theme.cmdAlt('no instalada / desactivada');
  console.log(`  Skill global:   ${skillState}`);

  if (resolved.active && compact.unseeded) {
    console.log('');
    console.log(
      renderNextStep(theme, 'La wiki aún está sin poblar (Bootstrap). Pide a tu agente que documente arquitectura e índice.')
    );
  }
}

export function handleWikiStatus(flags, cwd) {
  const status = buildStatusPayload(cwd, flags.home);
  if (flags.json) {
    emitJson(status.payload);
    return 0;
  }
  renderStatusOutput(flags, status);
  return 0;
}

export function handleWikiContext(flags, cwd) {
  const resolved = resolveProjectWiki(cwd, flags.home);
  if (!resolved.active) {
    if (flags.json) {
      emitJson({ active: false, context: '' });
    }
    return 0;
  }

  const compact = resolved.indexPath ? extractCompactIndex(resolved.indexPath) : null;
  const context = formatWikiContextBlock(resolved, compact);

  if (flags.json) {
    emitJson({
      active: true,
      mode: resolved.mode,
      path: resolveDisplayPath(resolved),
      unseeded: Boolean(compact?.unseeded),
      truncated: Boolean(compact?.truncated),
      lines: compact?.lines || 0,
      bytes: compact?.bytes || 0,
      context
    });
    return 0;
  }

  if (context) {
    console.log(context);
  }
  return 0;
}

export function handleWikiLint(flags, cwd) {
  const result = lintProjectWiki(cwd, flags.home);
  if (flags.json) {
    emitJson(result);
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
    return 0;
  }

  for (const check of result.checks) {
    console.log(`  ${renderStatusLine(theme, check.level, `${check.id}: ${check.message}`)}`);
  }
  return result.ok ? 0 : 1;
}

export function handleWikiPath(flags, cwd) {
  const resolved = resolveProjectWiki(cwd, flags.home);
  if (!resolved.wikiDir) {
    emitError(flags, 'No hay una wiki configurada para este proyecto. Ejecuta "swf wiki init".');
    return 1;
  }

  if (flags.json) {
    emitJson({
      ok: true,
      mode: resolved.mode,
      active: resolved.active,
      exists: resolved.exists,
      path: resolveDisplayPath(resolved),
      wikiDir: resolved.wikiDir
    });
    return 0;
  }

  console.log(resolved.wikiDir);
  return 0;
}

export function handleWikiSearch(flags, cwd, extraArg) {
  const query = (extraArg || (typeof flags.query === 'string' ? flags.query : '')).trim();
  if (!query) {
    emitError(flags, 'Uso: swf wiki search <query> (o --query "<texto>")');
    return 1;
  }

  const result = searchProjectWiki({ cwd, homeDir: flags.home, query });
  if (!result.ok) {
    emitError(flags, result.error);
    return 1;
  }

  if (flags.json) {
    emitJson(result);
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
