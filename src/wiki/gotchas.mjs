import fs from 'node:fs';
import path from 'node:path';
import { WIKI_GOTCHA_TYPES } from '../constants.mjs';
import { scanSecretsInText } from '../security-rules.mjs';
import { normalizeLf } from '../templates.mjs';
import { collectMarkdownFiles } from './frontmatter.mjs';
import {
  iterateVisibleMarkdownLines,
  stripFencedCodeBlocks,
  stripHtmlComments
} from './markdown.mjs';
import { resolveProjectWiki } from './registry.mjs';

const VALID_GOTCHA_TYPES = new Set(WIKI_GOTCHA_TYPES);
const VALID_RESOLVE_STATUSES = new Set(['resolved', 'promoted']);
const DEFAULT_SEARCH_LIMIT = 30;
const ACTIVE_SECTION_REGEX = /^##\s+Activas\s*$/i;
const RESOLVED_SECTION_REGEX = /^##\s+Resueltas\s*\/\s*Promovidas\s*$/i;
const GOTCHA_ID_PAD_LEN = 3;

function formatToday() {
  return new Date().toISOString().slice(0, 10);
}

function formatSecretFindings(findings) {
  return findings.map((f) => ({ line: f.line, type: f.type || f.rule || 'secret' }));
}

export function appendWikiLog(wikiDir, { date, action, title, bullets = [] }) {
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

function getNextGotchaId(rawGotchas) {
  const cleaned = stripFencedCodeBlocks(stripHtmlComments(rawGotchas));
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

  return `G-${String(maxId + 1).padStart(GOTCHA_ID_PAD_LEN, '0')}`;
}

function normalizeGotchaId(rawId) {
  if (!rawId || typeof rawId !== 'string') return null;
  const match = rawId.trim().match(/^G-(\d+)$/i);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  if (!Number.isFinite(num) || num <= 0) return null;
  return `G-${String(num).padStart(GOTCHA_ID_PAD_LEN, '0')}`;
}

function normalizeSources(sources) {
  if (!sources) return [];
  const list = Array.isArray(sources) ? sources : String(sources).split(',');
  return list.map((s) => String(s ?? '').trim()).filter(Boolean);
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

export function findGotchaSectionRange(text, headingRegex) {
  const lines = normalizeLf(text).split('\n');
  let startLine = -1;
  let endLine = lines.length;

  iterateVisibleMarkdownLines(lines, (line, index) => {
    if (startLine === -1 && headingRegex.test(line)) {
      startLine = index;
      return;
    }
    if (startLine !== -1 && /^##\s+/.test(line)) {
      endLine = index;
      return false;
    }
  });

  return { lines, startLine, endLine };
}

export function findActiveGotchaBlockRange({ lines, start, end, targetId }) {
  const prefix = `### [${targetId}]`;
  let entryStart = -1;
  let entryTitle = '';
  let entryEnd = end;

  iterateVisibleMarkdownLines(
    lines,
    (line, index) => {
      if (entryStart === -1) {
        if (!line.startsWith(prefix)) return;
        const remainder = line.slice(prefix.length).match(/^\s+(.+)$/);
        if (remainder) {
          entryStart = index;
          entryTitle = remainder[1].trim();
        }
        return;
      }
      if (/^#{1,3}\s+/.test(line)) {
        entryEnd = index;
        return false;
      }
    },
    { start, end }
  );

  if (entryStart === -1) {
    return null;
  }
  return { start: entryStart, end: entryEnd, title: entryTitle };
}

function validateNewGotchaInput({ title, type, detail, sources }) {
  const normalizedType = String(type ?? 'gotcha').trim().toLowerCase();
  if (!VALID_GOTCHA_TYPES.has(normalizedType)) {
    return {
      ok: false,
      error: `Tipo inválido "${type}". Valores permitidos: ${WIKI_GOTCHA_TYPES.join(', ')}.`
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
  const payloadToScan = [cleanTitle, cleanDetail, sourceList.join('\n')].join('\n');
  const secretFindings = scanSecretsInText(payloadToScan);
  if (secretFindings.length > 0) {
    return {
      ok: false,
      error: 'Bloqueado: se detectó un posible secreto en el gotcha. Elimina credenciales antes de registrar.',
      secrets: formatSecretFindings(secretFindings)
    };
  }

  return { ok: true, type: normalizedType, title: cleanTitle, detail: cleanDetail, sourceList };
}

function insertEntryIntoActiveSection(raw, entryBlock) {
  const { lines, startLine, endLine } = findGotchaSectionRange(raw, ACTIVE_SECTION_REGEX);
  if (startLine === -1) {
    return `${raw.trimEnd()}\n\n## Activas\n\n${entryBlock}\n`;
  }
  const before = lines.slice(0, endLine).join('\n').trimEnd();
  const after = lines.slice(endLine).join('\n').trimStart();
  return after ? `${before}\n\n${entryBlock}\n\n${after}\n` : `${before}\n\n${entryBlock}\n`;
}

function formatActiveGotchaBlock({ id, title, type, date, sourceList, detail }) {
  const blockLines = [
    `### [${id}] ${title}`,
    `- **Tipo:** ${type}`,
    '- **Estado:** open',
    `- **Fecha:** ${date}`
  ];
  if (sourceList.length > 0) {
    blockLines.push(`- **Fuentes:** ${sourceList.map((s) => `\`${s}\``).join(', ')}`);
  }
  blockLines.push(`- **Detalle:** ${detail}`);
  return blockLines.join('\n');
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
  const validated = validateNewGotchaInput({ title, type, detail, sources });
  if (!validated.ok) {
    return validated;
  }

  const resolved = resolveProjectWiki(cwd, homeDir);
  if (!resolved.wikiDir || !fs.existsSync(resolved.wikiDir)) {
    return {
      ok: false,
      error: 'No hay una wiki inicializada en este proyecto. Ejecuta "swf wiki init" primero.'
    };
  }

  const gotchasPath = path.join(resolved.wikiDir, 'gotchas.md');
  const raw = fs.existsSync(gotchasPath)
    ? normalizeLf(fs.readFileSync(gotchasPath, 'utf8'))
    : defaultGotchasSkeleton();

  const id = getNextGotchaId(raw);
  const today = formatToday();
  const entryBlock = formatActiveGotchaBlock({ id, date: today, ...validated });
  const nextContent = insertEntryIntoActiveSection(raw, entryBlock);

  if (!dryRun) {
    fs.writeFileSync(gotchasPath, nextContent, 'utf8');
    appendWikiLog(resolved.wikiDir, {
      date: today,
      action: 'compile',
      title: `Gotcha [${id}] ${validated.title}`,
      bullets: [
        `Tipo: \`${validated.type}\` en \`gotchas.md\``,
        ...(validated.sourceList.length > 0
          ? [`Fuentes: ${validated.sourceList.map((s) => `\`${s}\``).join(', ')}`]
          : [])
      ]
    });
  }

  return {
    ok: true,
    id,
    type: validated.type,
    title: validated.title,
    date: today,
    sources: validated.sourceList,
    wikiDir: resolved.wikiDir,
    gotchasPath,
    dryRun: Boolean(dryRun)
  };
}

function validateResolveInput({ id, status, note }) {
  const normalizedId = normalizeGotchaId(id);
  if (!normalizedId) {
    return { ok: false, error: `ID inválido "${id}". Usa el formato G-001 (o g-1).` };
  }

  const normalizedStatus = String(status ?? 'resolved').trim().toLowerCase();
  if (!VALID_RESOLVE_STATUSES.has(normalizedStatus)) {
    return { ok: false, error: `Estado inválido "${status}". Valores permitidos: resolved, promoted.` };
  }

  const cleanNote = String(note ?? '').trim();
  if (cleanNote) {
    const secretFindings = scanSecretsInText(cleanNote);
    if (secretFindings.length > 0) {
      return {
        ok: false,
        error: 'Bloqueado: se detectó un posible secreto en la nota de resolución.',
        secrets: formatSecretFindings(secretFindings)
      };
    }
  }

  return { ok: true, id: normalizedId, status: normalizedStatus, note: cleanNote };
}

function moveBlockToResolvedSection({ activeSection, block, resolvedLine }) {
  const withoutEntry = [
    ...activeSection.lines.slice(0, block.start),
    ...activeSection.lines.slice(block.end)
  ];
  const intermediate = withoutEntry.join('\n').replace(/\n{3,}/g, '\n\n');
  const resolvedSection = findGotchaSectionRange(intermediate, RESOLVED_SECTION_REGEX);

  if (resolvedSection.startLine === -1) {
    return `${intermediate.trimEnd()}\n\n## Resueltas / Promovidas\n\n${resolvedLine}\n`;
  }

  const before = resolvedSection.lines.slice(0, resolvedSection.endLine).join('\n').trimEnd();
  const after = resolvedSection.lines.slice(resolvedSection.endLine).join('\n').trimStart();
  const sep = resolvedSection.endLine === resolvedSection.startLine + 1 ? '\n\n' : '\n';
  return after ? `${before}${sep}${resolvedLine}\n\n${after}\n` : `${before}${sep}${resolvedLine}\n`;
}

export function resolveWikiGotcha({
  cwd,
  homeDir,
  id,
  status = 'resolved',
  note = '',
  dryRun = false
} = {}) {
  const validated = validateResolveInput({ id, status, note });
  if (!validated.ok) {
    return validated;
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
    return { ok: false, error: 'No existe gotchas.md en la wiki del proyecto.' };
  }

  const raw = normalizeLf(fs.readFileSync(gotchasPath, 'utf8'));
  const activeSection = findGotchaSectionRange(raw, ACTIVE_SECTION_REGEX);
  const start = activeSection.startLine !== -1 ? activeSection.startLine + 1 : 0;
  const end = activeSection.startLine !== -1 ? activeSection.endLine : activeSection.lines.length;

  const block = findActiveGotchaBlockRange({ lines: activeSection.lines, start, end, targetId: validated.id });
  if (!block) {
    return { ok: false, error: `No se encontró la entrada activa [${validated.id}] en gotchas.md.` };
  }

  const today = formatToday();
  const metaParts = [validated.status, ...(validated.note ? [validated.note] : []), today];
  const resolvedLine = `- \`[${validated.id}]\` (${metaParts.join(', ')}) ${block.title}`;
  const nextContent = moveBlockToResolvedSection({ activeSection, block, resolvedLine });

  if (!dryRun) {
    fs.writeFileSync(gotchasPath, nextContent, 'utf8');
    appendWikiLog(resolved.wikiDir, {
      date: today,
      action: 'resolve',
      title: `[${validated.id}] ${validated.status}`,
      bullets: [
        `Movido de \`## Activas\` a \`## Resueltas / Promovidas\`: ${block.title}`,
        ...(validated.note ? [`Nota: ${validated.note}`] : [])
      ]
    });
  }

  return {
    ok: true,
    id: validated.id,
    title: block.title,
    status: validated.status,
    note: validated.note,
    date: today,
    wikiDir: resolved.wikiDir,
    gotchasPath,
    dryRun: Boolean(dryRun)
  };
}

export function searchProjectWiki({ cwd, homeDir, query, limit = DEFAULT_SEARCH_LIMIT } = {}) {
  const cleanQuery = String(query ?? '').trim();
  if (!cleanQuery) {
    return { ok: false, error: 'La consulta de búsqueda no puede estar vacía.' };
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
    : DEFAULT_SEARCH_LIMIT;
  const results = [];
  let total = 0;

  for (const { absPath, relPath } of collectMarkdownFiles(resolved.wikiDir)) {
    const lines = normalizeLf(fs.readFileSync(absPath, 'utf8')).split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (!lines[i].toLowerCase().includes(needle)) continue;
      total += 1;
      if (results.length < maxResults) {
        results.push({ file: relPath, line: i + 1, snippet: lines[i].trim() });
      }
    }
  }

  return { ok: true, mode: resolved.mode, wikiDir: resolved.wikiDir, query: cleanQuery, total, results };
}
