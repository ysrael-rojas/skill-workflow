import fs from 'node:fs';
import path from 'node:path';
import { createGuideTheme, shouldUseColor } from '../colors.mjs';
import {
  PACKAGE_VERSION,
  WIKI_MAX_BYTES,
  WIKI_MAX_LINES,
  WIKI_REPO_DIR,
  getGlobalPaths,
  resolveRepoSlug
} from '../constants.mjs';
import { inspectGitStatus } from '../git.mjs';
import { askChoice, askConfirm, isInteractive } from '../prompt.mjs';
import { removeWikiAgentsBlock, upsertWikiAgentsBlock } from '../templates.mjs';
import { readJsonIfExists } from '../update-check.mjs';
import {
  countWikiPages,
  extractCompactIndex,
  formatWikiContextBlock,
  initProjectWiki,
  lintProjectWiki,
  resolveProjectWiki,
  reviewProjectWiki,
  setProjectWikiEnabled
} from '../wiki.mjs';

const VALID_MODES = new Set(['repo', 'external']);
const VALID_REVIEW_TYPES = new Set(['gotcha', 'contradiction', 'friction']);
const VALID_SUBCOMMANDS = new Set(['init', 'status', 'context', 'lint', 'on', 'off', 'review']);

function updateProjectManifestWiki(cwd, wikiPatch) {
  const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
  const existing = readJsonIfExists(manifestPath);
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
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return manifestPath;
}

function updateAgentsMdWikiBlock(cwd, enabled) {
  const agentsPath = path.join(cwd, 'AGENTS.md');
  if (!fs.existsSync(agentsPath)) return { updated: false, exists: false };

  const current = fs.readFileSync(agentsPath, 'utf8');
  if (enabled) {
    const next = upsertWikiAgentsBlock(current);
    if (next !== current) {
      fs.writeFileSync(agentsPath, next, 'utf8');
      return { updated: true, exists: true };
    }
    return { updated: false, exists: true };
  }

  const removed = removeWikiAgentsBlock(current);
  if (removed.found) {
    fs.writeFileSync(agentsPath, removed.content, 'utf8');
    return { updated: true, exists: true };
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
    const msg = `Modo inválido "${flags.mode}". Usa --mode repo o --mode external.`;
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    } else {
      console.error(msg);
    }
    return 1;
  }

  if (mode === null) {
    if (isInteractive({ flags })) {
      const accepted = await askConfirm(
        '¿Deseas instalar la memoria persistente (LLM Wiki) en este proyecto?',
        { defaultYes: false }
      );
      if (!accepted) {
        if (jsonOutput) {
          console.log(JSON.stringify({ ok: true, cancelled: true }, null, 2));
        } else {
          console.log('Operación cancelada. No se crearon ni modificaron archivos.');
        }
        return 0;
      }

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
  if (
    mode === 'repo' &&
    git.isRepo &&
    (git.currentBranch === 'main' || git.currentBranch === 'master') &&
    git.hasCommits
  ) {
    const msg = `Bloqueado en rama protegida "${git.currentBranch}". Cambia a "dev" antes de inicializar una wiki repo (o usa --mode external).`;
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: false, error: msg, branch: git.currentBranch }, null, 2));
    } else {
      console.error(msg);
      console.error(git.hasDev ? '  Sugerencia: git switch dev' : '  Sugerencia: git switch -c dev');
    }
    return 1;
  }

  const projectName = path.basename(cwd);
  const result = initProjectWiki({
    cwd,
    homeDir: flags.home,
    mode,
    force,
    dryRun,
    projectName,
    remoteUrl: git.originUrl
  });

  let manifestUpdated = false;
  let agentsUpdated = false;
  if (mode === 'repo' && !dryRun) {
    updateProjectManifestWiki(cwd, {
      enabled: true,
      mode: 'repo',
      path: WIKI_REPO_DIR
    });
    manifestUpdated = true;
    agentsUpdated = updateAgentsMdWikiBlock(cwd, true).updated;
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
    dryRun
      ? `[dry-run] Inicialización simulada de LLM Wiki (modo: ${result.mode})`
      : `LLM Wiki inicializada (modo: ${result.mode}).`
  );
  console.log(`  [OK] Ruta: ${result.mode === 'repo' ? WIKI_REPO_DIR : result.wikiDir}`);
  if (result.created.length > 0) {
    console.log(`  [OK] Creados: ${result.created.join(', ')}`);
  }
  if (result.updated.length > 0) {
    console.log(`  [OK] Actualizados: ${result.updated.join(', ')}`);
  }
  if (result.skipped.length > 0) {
    console.log(`  [SKIP] Existentes: ${result.skipped.join(', ')}`);
  }
  if (mode === 'repo') {
    if (dryRun) {
      console.log(`  [OK] [dry-run] Actualizaría .agents/skill-workflow.json (wiki.mode="repo") y AGENTS.md si existe.`);
    } else {
      console.log('  [OK] .agents/skill-workflow.json actualizado (wiki.enabled=true, mode="repo").');
      if (agentsUpdated) {
        console.log('  [OK] Bloque de memoria agregado en AGENTS.md.');
      }
    }
  } else {
    console.log('  [SAFE] Sin cambios en el repositorio (modo external: 0 archivos escritos en el proyecto).');
    console.log('  Hosts con inyección automática: Antigravity y Claude Code (si tienen el hook SessionStart registrado).');
    console.log('  En otros hosts, usa "swf wiki context" para obtener el bloque compacto de contexto.');
  }
  for (const warn of warnings) {
    console.log(`  ${theme.cmdAlt('[WARN]')} ${warn}`);
  }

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

  console.log(theme.header('Estado LLM Wiki:'));
  console.log(`  Estado:         ${stateLabel}`);
  console.log(`  Modo:           ${resolved.mode || 'N/A'}`);
  console.log(`  Ruta:           ${displayPath || 'N/A'}`);
  if (resolved.mode) {
    console.log(`  Páginas (.md):  ${pages}`);
    console.log(
      `  index.md:       ${compact.exists ? (compact.unseeded ? 'sin sembrar (unseeded)' : `${compact.lines}/${WIKI_MAX_LINES} líneas, ${compact.bytes}/${WIKI_MAX_BYTES} bytes${compact.truncated ? ' (truncado)' : ''}`) : 'no encontrado'}`
    );
    if (resolved.mode === 'repo' && !resolved.trusted) {
      console.log(`  ${theme.cmdAlt('[WARN]')} Wiki repo aún no aprobada localmente. Ejecuta "swf wiki on" si confías en este repositorio.`);
    }
  } else {
    console.log('  Sugerencia:     swf wiki init --mode repo  (o --mode external)');
  }
  const skillState = globalSkill.metaEnabled && (globalSkill.geminiInstalled || globalSkill.globalInstalled)
    ? theme.ok('instalada')
    : theme.cmdAlt('no instalada / desactivada');
  console.log(`  Skill global:   ${skillState}`);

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
  console.log(theme.header('Auditoría LLM Wiki (swf wiki lint):'));
  if (result.checks.length === 0) {
    console.log(`  ${theme.ok('[OK]')} Sin incidencias (${result.stats.pages} página(s), index: ${result.stats.indexLines}/${WIKI_MAX_LINES} líneas, ${result.stats.indexBytes}/${WIKI_MAX_BYTES} bytes).`);
  } else {
    for (const check of result.checks) {
      const tag = `[${check.level}]`;
      const styledTag =
        check.level === 'OK'
          ? theme.ok(tag)
          : check.level === 'FAIL'
            ? theme.danger(tag)
            : theme.cmdAlt(tag);
      console.log(`  ${styledTag} ${check.id}: ${check.message}`);
    }
  }

  return result.ok ? 0 : 1;
}

function handleWikiToggle(enabled, flags, cwd) {
  const dryRun = Boolean(flags['dry-run']);
  const jsonOutput = Boolean(flags.json);
  const result = setProjectWikiEnabled({
    cwd,
    homeDir: flags.home,
    enabled,
    dryRun
  });

  if (!result.ok) {
    const msg = result.error || 'No se pudo cambiar el estado de la wiki.';
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    } else {
      console.error(msg);
    }
    return 1;
  }

  let manifestUpdated = false;
  let agentsUpdated = false;
  if (result.mode === 'repo' && !dryRun) {
    updateProjectManifestWiki(cwd, {
      enabled,
      mode: 'repo',
      path: WIKI_REPO_DIR
    });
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

  const label = enabled ? 'activada' : 'desactivada';
  console.log(
    dryRun
      ? `[dry-run] Wiki (${result.mode}) sería ${label}.`
      : `Wiki (${result.mode}) ${label}.`
  );
  if (result.mode === 'repo' && !dryRun) {
    console.log(`  [OK] .agents/skill-workflow.json actualizado (wiki.enabled=${enabled}).`);
    if (agentsUpdated) {
      console.log(
        enabled
          ? '  [OK] Bloque de memoria agregado en AGENTS.md.'
          : '  [OK] Bloque de memoria eliminado de AGENTS.md.'
      );
    }
  }
  return 0;
}

function handleWikiReview(flags, cwd) {
  const jsonOutput = Boolean(flags.json);
  const type = flags.type !== undefined ? String(flags.type).trim().toLowerCase() : null;

  if (type !== null && !VALID_REVIEW_TYPES.has(type)) {
    const msg = `Tipo inválido "${flags.type}". Usa --type gotcha, contradiction o friction.`;
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    } else {
      console.error(msg);
    }
    return 1;
  }

  const result = reviewProjectWiki(cwd, flags.home, {
    type,
    all: Boolean(flags.all)
  });

  if (!result.ok) {
    if (jsonOutput) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.error(result.error || 'No hay una wiki activa en este proyecto.');
    }
    return 1;
  }

  if (jsonOutput) {
    console.log(JSON.stringify(result, null, 2));
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(theme.header(`Revisión LLM Wiki (${result.items.length}/${result.total} ítem(s)):`));
  console.log('');
  console.log(result.prompt);
  return 0;
}

export async function runWiki(subcommand, flags = {}, cwd = process.cwd()) {
  const action = subcommand ? String(subcommand).trim().toLowerCase() : 'status';
  if (!VALID_SUBCOMMANDS.has(action)) {
    const msg = `Subcomando desconocido para "wiki": "${subcommand}". Válidos: init, status, context, lint, on, off, review.`;
    if (flags.json) {
      console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    } else {
      console.error(msg);
    }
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
    default:
      return 1;
  }
}
