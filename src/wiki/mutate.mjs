import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getGlobalPaths, WIKI_TEMPLATE_FILES } from '../constants.mjs';
import { scanSecretsInText } from '../security-rules.mjs';
import { normalizeLf, readTemplate, renderTemplate } from '../templates.mjs';
import { collectMarkdownFiles } from './frontmatter.mjs';
import {
  buildExternalSlug,
  canonicalizeProjectPath,
  findRegistryEntryForDir,
  getConfiguredRepoWikiPath,
  isContainedInside,
  readProjectManifestState,
  readWikiRegistryOrThrow,
  resolveContainedRepoDir,
  resolveProjectWiki,
  sanitizeRemoteUrl,
  writeWikiRegistry
} from './registry.mjs';
import { stripFencedCodeBlocks } from './review.mjs';

const VALID_GOTCHA_TYPES = new Set(['gotcha', 'contradiction', 'friction']);
const VALID_RESOLVE_STATUSES = new Set(['resolved', 'promoted']);

function formatToday() {
  return new Date().toISOString().slice(0, 10);
}

function appendWikiLog(wikiDir, { date, action, title, bullets = [] }) {
  const logPath = path.join(wikiDir, 'log.md');
  const lines = [`## [${date}] ${action} | ${title}`, ...bullets.map((b) => `- ${b}`)];
  const entryText = lines.join('\n');

  if (fs.existsSync(logPath)) {
    const current = normalizeLf(fs.readFileSync(logPath, 'utf8')).trimEnd();
    fs.writeFileSync(logPath, `${current}\n\n${entryText}\n`, 'utf8');
  } else {
    fs.mkdirSync(wikiDir, { recursive: true });
    fs.writeFileSync(logPath, `# Wiki Log\n\n${entryText}\n`, 'utf8');
  }
  return logPath;
}

function allocateExternalSlug(canonicalCwd, resolvedName, registry) {
  let slug = buildExternalSlug(canonicalCwd, resolvedName);
  const takenByOther = Object.entries(registry.projects).some(
    ([projKey, entry]) => projKey !== canonicalCwd && entry?.slug === slug
  );
  if (takenByOther) {
    const extra = crypto
      .createHash('sha256')
      .update(`${canonicalCwd}:collision`)
      .digest('hex')
      .slice(0, 4);
    slug = `${slug}${extra}`;
  }
  return slug;
}

export function initProjectWiki({
  cwd,
  homeDir,
  mode = 'repo',
  force = false,
  dryRun = false,
  projectName,
  remoteUrl
}) {
  if (mode !== 'repo' && mode !== 'external') {
    throw new Error(`Modo de wiki inválido: "${mode}". Usa "repo" o "external".`);
  }

  const canonicalCwd = canonicalizeProjectPath(cwd);
  const paths = getGlobalPaths(homeDir);
  const manifestState = readProjectManifestState(cwd);
  const registry = readWikiRegistryOrThrow(homeDir);
  const existingEntry = Object.prototype.hasOwnProperty.call(registry.projects, canonicalCwd)
    ? registry.projects[canonicalCwd]
    : null;

  const resolvedName =
    projectName && typeof projectName === 'string' && projectName.trim()
      ? projectName.trim()
      : path.posix.basename(canonicalCwd) || 'proyecto';
  const today = formatToday();

  let slug = null;
  let wikiDir = null;
  let relPath = null;

  if (mode === 'repo') {
    const configuredRelPath = getConfiguredRepoWikiPath(manifestState.manifest);
    const contained = resolveContainedRepoDir(cwd, configuredRelPath);
    if (!contained.ok) {
      throw new Error(contained.error);
    }
    wikiDir = contained.absDir;
    relPath = contained.relPath;
  } else {
    if (existingEntry?.mode === 'external' && existingEntry.slug && existingEntry.wikiDir) {
      slug = existingEntry.slug;
      wikiDir = existingEntry.wikiDir;
    } else {
      slug = allocateExternalSlug(canonicalCwd, resolvedName, registry);
      wikiDir = path.join(paths.wikisDir, slug);
    }

    if (!isContainedInside(wikiDir, paths.wikisDir)) {
      throw new Error('La ruta de la wiki externa escapa de ~/.skill-workflow/wikis/.');
    }
  }

  const created = [];
  const skipped = [];
  const updated = [];

  for (const tmplName of WIKI_TEMPLATE_FILES) {
    const relOut = tmplName.replace(/\.tmpl$/, '');
    const targetPath = path.join(wikiDir, relOut);
    const existed = fs.existsSync(targetPath);

    if (existed && !force) {
      skipped.push(relOut);
      continue;
    }

    const rendered = normalizeLf(
      renderTemplate(readTemplate(`wiki/${tmplName}`), {
        PROJECT_NAME: resolvedName,
        DATE: today
      })
    );

    if (!dryRun) {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, rendered, 'utf8');
    }

    if (existed) {
      updated.push(relOut);
    } else {
      created.push(relOut);
    }
  }

  let registryPath = paths.wikisRegistryJson;
  if (!dryRun) {
    registry.projects[canonicalCwd] = {
      mode,
      enabled: true,
      slug,
      wikiDir,
      trusted: true,
      remoteUrl: sanitizeRemoteUrl(remoteUrl),
      updatedAt: new Date().toISOString()
    };
    registryPath = writeWikiRegistry(homeDir, registry);
  }

  return {
    mode,
    slug,
    wikiDir,
    ...(relPath ? { relPath } : {}),
    created,
    skipped,
    updated,
    registryPath,
    dryRun: Boolean(dryRun)
  };
}

export function setProjectWikiEnabled({ cwd, homeDir, enabled, dryRun = false }) {
  const canonicalCwd = canonicalizeProjectPath(cwd);
  const paths = getGlobalPaths(homeDir);
  const manifestState = readProjectManifestState(cwd);
  const manifest = manifestState.manifest;
  let registry;
  try {
    registry = readWikiRegistryOrThrow(homeDir);
  } catch (err) {
    return { ok: false, error: err.message };
  }
  const flag = Boolean(enabled);

  if (manifest?.wiki?.mode === 'repo') {
    const configuredRelPath = getConfiguredRepoWikiPath(manifest);
    const contained = resolveContainedRepoDir(cwd, configuredRelPath);
    if (!contained.ok) {
      return { ok: false, error: contained.error };
    }
    const existing = Object.prototype.hasOwnProperty.call(registry.projects, canonicalCwd)
      ? registry.projects[canonicalCwd]
      : null;

    if (!dryRun) {
      registry.projects[canonicalCwd] = {
        mode: 'repo',
        enabled: flag,
        slug: null,
        wikiDir: contained.absDir,
        trusted: flag ? true : Boolean(existing?.trusted),
        remoteUrl: existing?.remoteUrl || null,
        updatedAt: new Date().toISOString()
      };
      writeWikiRegistry(homeDir, registry);
    }

    return {
      ok: true,
      mode: 'repo',
      enabled: flag,
      wikiDir: contained.absDir,
      relPath: contained.relPath,
      slug: null,
      registryKey: canonicalCwd,
      registryPath: paths.wikisRegistryJson,
      dryRun: Boolean(dryRun),
      needsManifestUpdate: true
    };
  }

  const found = findRegistryEntryForDir(cwd, registry);
  if (!found) {
    return {
      ok: false,
      error: 'No hay una wiki inicializada en este proyecto. Ejecuta "swf wiki init" primero.'
    };
  }

  const { key, entry } = found;
  if (!dryRun) {
    registry.projects[key] = {
      ...entry,
      enabled: flag,
      trusted: flag ? true : Boolean(entry.trusted),
      updatedAt: new Date().toISOString()
    };
    writeWikiRegistry(homeDir, registry);
  }

  return {
    ok: true,
    mode: entry.mode,
    enabled: flag,
    wikiDir: entry.wikiDir,
    slug: entry.slug || null,
    registryKey: key,
    registryPath: paths.wikisRegistryJson,
    dryRun: Boolean(dryRun),
    needsManifestUpdate: entry.mode === 'repo'
  };
}

function getNextGotchaId(rawGotchas) {
  const cleaned = stripFencedCodeBlocks(rawGotchas.replace(/<!--[\s\S]*?-->/g, ''));
  let maxId = 0;

  const headingRegex = /^### \[G-(\d+)\]\s+/gm;
  let match;
  while ((match = headingRegex.exec(cleaned)) !== null) {
    const num = Number.parseInt(match[1], 10);
    if (Number.isFinite(num) && num > maxId) maxId = num;
  }

  const resolvedRegex = /^-\s+`?\[G-(\d+)\]`?\s+/gm;
  while ((match = resolvedRegex.exec(cleaned)) !== null) {
    const num = Number.parseInt(match[1], 10);
    if (Number.isFinite(num) && num > maxId) maxId = num;
  }

  return `G-${String(maxId + 1).padStart(3, '0')}`;
}

function normalizeGotchaId(rawId) {
  if (!rawId || typeof rawId !== 'string') return null;
  const trimmed = rawId.trim();
  const match = trimmed.match(/^G-(\d+)$/i);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  if (!Number.isFinite(num) || num <= 0) return null;
  return `G-${String(num).padStart(3, '0')}`;
}

function normalizeSources(sources) {
  if (!sources) return [];
  if (Array.isArray(sources)) {
    return sources.map((s) => String(s ?? '').trim()).filter(Boolean);
  }
  return String(sources)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function findGotchaSectionRange(text, headingRegex) {
  const lines = normalizeLf(text).split('\n');
  let startLine = -1;
  let endLine = lines.length;
  let fence = null;
  let inComment = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (inComment) {
      if (line.includes('-->')) inComment = false;
      continue;
    }
    if (!fence && line.includes('<!--') && !line.includes('-->')) {
      inComment = true;
      continue;
    }
    if (!fence) {
      const open = line.match(/^\s*(`{3,}|~{3,})/);
      if (open) {
        fence = open[1];
        continue;
      }
    } else {
      const closeRegex = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
      if (closeRegex.test(line)) fence = null;
      continue;
    }

    if (startLine === -1 && headingRegex.test(line)) {
      startLine = i;
    } else if (startLine !== -1 && /^##\s+/.test(line)) {
      endLine = i;
      break;
    }
  }

  return { lines, startLine, endLine };
}

function defaultGotchasSkeleton() {
  return [
    '# Gotchas, Contradicciones y Fricciones',
    '',
    '## Activas',
    '',
    '## Resueltas / Promovidas',
    ''
  ].join('\n');
}

export function addWikiGotcha({
  cwd,
  homeDir,
  title,
  type = 'gotcha',
  detail,
  sources = [],
  dryRun = false
} = {}) {
  const normalizedType = String(type ?? 'gotcha').trim().toLowerCase();
  if (!VALID_GOTCHA_TYPES.has(normalizedType)) {
    return {
      ok: false,
      error: `Tipo inválido "${type}". Valores permitidos: gotcha, contradiction, friction.`
    };
  }

  const cleanTitle = String(title ?? '').trim();
  const cleanDetail = String(detail ?? '').trim();
  if (!cleanTitle) {
    return { ok: false, error: 'El título del gotcha no puede estar vacío.' };
  }
  if (!cleanDetail) {
    return { ok: false, error: 'El detalle del gotcha no puede estar vacío.' };
  }

  const sourceList = normalizeSources(sources);

  const resolved = resolveProjectWiki(cwd, homeDir);
  if (!resolved.wikiDir || !fs.existsSync(resolved.wikiDir)) {
    return {
      ok: false,
      error: 'No hay una wiki inicializada en este proyecto. Ejecuta "swf wiki init" primero.'
    };
  }

  // Escaneo de secretos antes de escribir (jamás exponer el valor literal)
  const payloadToScan = [cleanTitle, cleanDetail, sourceList.join('\n')].join('\n');
  const secretFindings = scanSecretsInText(payloadToScan);
  if (secretFindings.length > 0) {
    return {
      ok: false,
      error: 'Bloqueado: se detectó un posible secreto en el gotcha. Elimina credenciales antes de registrar.',
      secrets: secretFindings.map((f) => ({ line: f.line, type: f.type || f.rule || 'secret' }))
    };
  }

  const gotchasPath = path.join(resolved.wikiDir, 'gotchas.md');
  const raw = fs.existsSync(gotchasPath)
    ? normalizeLf(fs.readFileSync(gotchasPath, 'utf8'))
    : defaultGotchasSkeleton();

  const id = getNextGotchaId(raw);
  const today = formatToday();

  const blockLines = [
    `### [${id}] ${cleanTitle}`,
    `- **Tipo:** ${normalizedType}`,
    '- **Estado:** open',
    `- **Fecha:** ${today}`
  ];
  if (sourceList.length > 0) {
    blockLines.push(`- **Fuentes:** ${sourceList.map((s) => `\`${s}\``).join(', ')}`);
  }
  blockLines.push(`- **Detalle:** ${cleanDetail}`);
  const entryBlock = blockLines.join('\n');

  const { lines, startLine, endLine } = findGotchaSectionRange(raw, /^##\s+Activas\s*$/i);
  let nextContent;

  if (startLine === -1) {
    const base = raw.trimEnd();
    nextContent = `${base}\n\n## Activas\n\n${entryBlock}\n`;
  } else {
    const before = lines.slice(0, endLine).join('\n').trimEnd();
    const after = lines.slice(endLine).join('\n').trimStart();
    nextContent = after
      ? `${before}\n\n${entryBlock}\n\n${after}\n`
      : `${before}\n\n${entryBlock}\n`;
  }

  if (!dryRun) {
    fs.writeFileSync(gotchasPath, nextContent, 'utf8');
    appendWikiLog(resolved.wikiDir, {
      date: today,
      action: 'compile',
      title: `Gotcha [${id}] ${cleanTitle}`,
      bullets: [
        `Tipo: \`${normalizedType}\` en \`gotchas.md\``,
        ...(sourceList.length > 0 ? [`Fuentes: ${sourceList.map((s) => `\`${s}\``).join(', ')}`] : [])
      ]
    });
  }

  return {
    ok: true,
    id,
    type: normalizedType,
    title: cleanTitle,
    date: today,
    sources: sourceList,
    wikiDir: resolved.wikiDir,
    gotchasPath,
    dryRun: Boolean(dryRun)
  };
}

function findActiveGotchaBlockRange(lines, rangeStart, rangeEnd, targetId) {
  let fence = null;
  let inComment = false;
  let entryStart = -1;
  let entryTitle = '';
  const targetRegex = new RegExp(`^### \\[${targetId}\\]\\s+(.+)$`);

  for (let i = rangeStart; i < rangeEnd; i += 1) {
    const line = lines[i];
    if (inComment) {
      if (line.includes('-->')) inComment = false;
      continue;
    }
    if (!fence && line.includes('<!--') && !line.includes('-->')) {
      inComment = true;
      continue;
    }
    if (!fence) {
      const open = line.match(/^\s*(`{3,}|~{3,})/);
      if (open) {
        fence = open[1];
        continue;
      }
    } else {
      const closeRegex = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
      if (closeRegex.test(line)) fence = null;
      continue;
    }

    if (entryStart === -1) {
      const match = line.match(targetRegex);
      if (match) {
        entryStart = i;
        entryTitle = match[1].trim();
      }
    } else if (/^#{1,3}\s+/.test(line)) {
      return { start: entryStart, end: i, title: entryTitle };
    }
  }

  if (entryStart !== -1) {
    return { start: entryStart, end: rangeEnd, title: entryTitle };
  }
  return null;
}

export function resolveWikiGotcha({
  cwd,
  homeDir,
  id,
  status = 'resolved',
  note = '',
  dryRun = false
} = {}) {
  const normalizedId = normalizeGotchaId(id);
  if (!normalizedId) {
    return {
      ok: false,
      error: `ID inválido "${id}". Usa el formato G-001 (o g-1).`
    };
  }

  const normalizedStatus = String(status ?? 'resolved').trim().toLowerCase();
  if (!VALID_RESOLVE_STATUSES.has(normalizedStatus)) {
    return {
      ok: false,
      error: `Estado inválido "${status}". Valores permitidos: resolved, promoted.`
    };
  }

  const cleanNote = String(note ?? '').trim();
  if (cleanNote) {
    const secretFindings = scanSecretsInText(cleanNote);
    if (secretFindings.length > 0) {
      return {
        ok: false,
        error: 'Bloqueado: se detectó un posible secreto en la nota de resolución.',
        secrets: secretFindings.map((f) => ({ line: f.line, type: f.type || f.rule || 'secret' }))
      };
    }
  }

  const resolved = resolveProjectWiki(cwd, homeDir);
  if (!resolved.wikiDir || !fs.existsSync(resolved.wikiDir)) {
    return {
      ok: false,
      error: 'No hay una wiki inicializada en este proyecto. Ejecuta "swf wiki init" primero.'
    };
  }

  const gotchasPath = path.join(resolved.wikiDir, 'gotchas.md');
  if (!fs.existsSync(gotchasPath)) {
    return {
      ok: false,
      error: 'No existe gotchas.md en la wiki del proyecto.'
    };
  }

  const raw = normalizeLf(fs.readFileSync(gotchasPath, 'utf8'));
  const activeSection = findGotchaSectionRange(raw, /^##\s+Activas\s*$/i);
  const searchStart = activeSection.startLine !== -1 ? activeSection.startLine + 1 : 0;
  const searchEnd = activeSection.startLine !== -1 ? activeSection.endLine : activeSection.lines.length;

  const block = findActiveGotchaBlockRange(activeSection.lines, searchStart, searchEnd, normalizedId);
  if (!block) {
    return {
      ok: false,
      error: `No se encontró la entrada activa [${normalizedId}] en gotchas.md.`
    };
  }

  const today = formatToday();
  const metaParts = [normalizedStatus];
  if (cleanNote) metaParts.push(cleanNote);
  metaParts.push(today);
  const resolvedLine = `- \`[${normalizedId}]\` (${metaParts.join(', ')}) ${block.title}`;

  // Eliminar el bloque de ## Activas preservando líneas vecinas limpias
  const withoutEntryLines = [
    ...activeSection.lines.slice(0, block.start),
    ...activeSection.lines.slice(block.end)
  ];
  const intermediate = withoutEntryLines.join('\n').replace(/\n{3,}/g, '\n\n');

  // Insertar línea compacta en ## Resueltas / Promovidas
  const resolvedSection = findGotchaSectionRange(
    intermediate,
    /^##\s+Resueltas\s*\/\s*Promovidas\s*$/i
  );
  let nextContent;
  if (resolvedSection.startLine === -1) {
    nextContent = `${intermediate.trimEnd()}\n\n## Resueltas / Promovidas\n\n${resolvedLine}\n`;
  } else {
    const before = resolvedSection.lines.slice(0, resolvedSection.endLine).join('\n').trimEnd();
    const after = resolvedSection.lines.slice(resolvedSection.endLine).join('\n').trimStart();
    const sep = resolvedSection.endLine === resolvedSection.startLine + 1 ? '\n\n' : '\n';
    nextContent = after
      ? `${before}${sep}${resolvedLine}\n\n${after}\n`
      : `${before}${sep}${resolvedLine}\n`;
  }

  if (!dryRun) {
    fs.writeFileSync(gotchasPath, nextContent, 'utf8');
    appendWikiLog(resolved.wikiDir, {
      date: today,
      action: 'resolve',
      title: `[${normalizedId}] ${normalizedStatus}`,
      bullets: [
        `Movido de \`## Activas\` a \`## Resueltas / Promovidas\`: ${block.title}`,
        ...(cleanNote ? [`Nota: ${cleanNote}`] : [])
      ]
    });
  }

  return {
    ok: true,
    id: normalizedId,
    title: block.title,
    status: normalizedStatus,
    note: cleanNote,
    date: today,
    wikiDir: resolved.wikiDir,
    gotchasPath,
    dryRun: Boolean(dryRun)
  };
}

export function searchProjectWiki({ cwd, homeDir, query, limit = 30 } = {}) {
  const cleanQuery = String(query ?? '').trim();
  if (!cleanQuery) {
    return {
      ok: false,
      error: 'La consulta de búsqueda no puede estar vacía.'
    };
  }

  const resolved = resolveProjectWiki(cwd, homeDir);
  if (!resolved.wikiDir || !fs.existsSync(resolved.wikiDir)) {
    return {
      ok: false,
      mode: resolved.mode,
      wikiDir: resolved.wikiDir,
      query: cleanQuery,
      total: 0,
      results: [],
      error: 'No hay una wiki inicializada en este proyecto.'
    };
  }

  const needle = cleanQuery.toLowerCase();
  const maxResults = Number.isFinite(Number(limit)) && Number(limit) > 0
    ? Math.floor(Number(limit))
    : 30;
  const mdFiles = collectMarkdownFiles(resolved.wikiDir);
  const results = [];
  let total = 0;

  for (const { absPath, relPath } of mdFiles) {
    const content = normalizeLf(fs.readFileSync(absPath, 'utf8'));
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].toLowerCase().includes(needle)) {
        total += 1;
        if (results.length < maxResults) {
          results.push({
            file: relPath,
            line: i + 1,
            snippet: lines[i].trim()
          });
        }
      }
    }
  }

  return {
    ok: true,
    mode: resolved.mode,
    wikiDir: resolved.wikiDir,
    query: cleanQuery,
    total,
    results
  };
}

export function migrateProjectWiki({
  cwd,
  homeDir,
  toMode,
  force = false,
  dryRun = false,
  projectName,
  remoteUrl
} = {}) {
  const targetMode = String(toMode ?? '').trim().toLowerCase();
  if (targetMode !== 'repo' && targetMode !== 'external') {
    return {
      ok: false,
      error: `Modo destino inválido "${toMode}". Usa "repo" o "external".`
    };
  }

  const resolved = resolveProjectWiki(cwd, homeDir);
  if (!resolved.mode || !resolved.wikiDir || !fs.existsSync(resolved.wikiDir)) {
    return {
      ok: false,
      error: 'No hay una wiki inicializada para migrar. Ejecuta "swf wiki init" primero.'
    };
  }

  if (resolved.mode === targetMode) {
    return {
      ok: false,
      error: `La wiki ya está en modo "${targetMode}".`
    };
  }

  let registry;
  try {
    registry = readWikiRegistryOrThrow(homeDir);
  } catch (err) {
    return { ok: false, error: err.message };
  }

  const canonicalCwd = canonicalizeProjectPath(cwd);
  const registryKey = resolved.projectRoot || canonicalCwd;
  const existingEntry = Object.prototype.hasOwnProperty.call(registry.projects, registryKey)
    ? registry.projects[registryKey]
    : null;
  const paths = getGlobalPaths(homeDir);
  const fromMode = resolved.mode;
  const fromDir = resolved.wikiDir;
  const resolvedName =
    projectName && typeof projectName === 'string' && projectName.trim()
      ? projectName.trim()
      : path.posix.basename(registryKey) || 'proyecto';

  let toDir = null;
  let slug = null;
  let relPath = null;

  if (targetMode === 'repo') {
    const manifestState = readProjectManifestState(cwd);
    const configuredRelPath = getConfiguredRepoWikiPath(manifestState.manifest);
    const contained = resolveContainedRepoDir(cwd, configuredRelPath);
    if (!contained.ok) {
      return { ok: false, error: contained.error };
    }
    toDir = contained.absDir;
    relPath = contained.relPath;
  } else {
    slug = existingEntry?.slug || allocateExternalSlug(registryKey, resolvedName, registry);
    toDir = path.join(paths.wikisDir, slug);
    if (!isContainedInside(toDir, paths.wikisDir)) {
      return {
        ok: false,
        error: 'La ruta de la wiki externa escapa de ~/.skill-workflow/wikis/.'
      };
    }
  }

  const mdFiles = collectMarkdownFiles(fromDir);
  const destHasFiles = fs.existsSync(toDir) && fs.readdirSync(toDir).length > 0;
  if (destHasFiles && !force) {
    return {
      ok: false,
      error: `El destino "${toDir}" ya contiene archivos. Usa --force para sobrescribir.`
    };
  }

  const copiedFiles = mdFiles.map((f) => f.relPath);
  if (!dryRun) {
    for (const { absPath, relPath: fileRel } of mdFiles) {
      const destAbs = path.join(toDir, fileRel);
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
      fs.copyFileSync(absPath, destAbs);
    }

    registry.projects[registryKey] = {
      mode: targetMode,
      enabled: true,
      slug,
      wikiDir: toDir,
      trusted: true,
      remoteUrl: sanitizeRemoteUrl(remoteUrl ?? existingEntry?.remoteUrl ?? null),
      updatedAt: new Date().toISOString()
    };
    writeWikiRegistry(homeDir, registry);
  }

  return {
    ok: true,
    fromMode,
    toMode: targetMode,
    fromDir,
    toDir,
    ...(relPath ? { relPath } : {}),
    slug,
    copiedFiles,
    dryRun: Boolean(dryRun)
  };
}
