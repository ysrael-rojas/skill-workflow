import fs from 'node:fs';
import path from 'node:path';
import { normalizeLf } from '../templates.mjs';
import { stripFencedCodeBlocks, stripHtmlComments } from './markdown.mjs';
import { resolveProjectWiki } from './registry.mjs';

export { stripFencedCodeBlocks };

const GOTCHA_HEADING_REGEX = /^### \[(G-\d+)\]\s+(.+)$/;
const GOTCHA_FIELD_REGEX = /^-\s+\*\*(Tipo|Estado|Fecha|Fuentes|Detalle):\*\*\s*(.*)$/;
const SECTION_HEADING_REGEX = /^#{1,2}\s+/;

const GOTCHA_FIELD_MAP = {
  Tipo: (item, value) => {
    item.type = value.toLowerCase();
    return false;
  },
  Estado: (item, value) => {
    item.status = value.toLowerCase();
    return false;
  },
  Fecha: (item, value) => {
    item.date = value;
    return false;
  },
  Fuentes: (item, value) => {
    item.sources = value;
    return false;
  },
  Detalle: (item, value) => {
    item.detail = value;
    return true;
  }
};

function looksLikeMarkdownContent(value) {
  const trimmedStart = value.trimStart();
  return value.includes('\n') || trimmedStart.startsWith('#') || trimmedStart.startsWith('---');
}

function parseGotchasContent(rawMarkdown) {
  const cleaned = stripFencedCodeBlocks(stripHtmlComments(rawMarkdown));
  const items = [];
  let current = null;
  let inDetail = false;

  const flushCurrent = () => {
    if (!current) return;
    current.detail = current.detail.trim();
    items.push(current);
    current = null;
    inDetail = false;
  };

  for (const line of cleaned.split('\n')) {
    const headingMatch = line.match(GOTCHA_HEADING_REGEX);
    if (headingMatch) {
      flushCurrent();
      current = {
        id: headingMatch[1],
        title: headingMatch[2].trim(),
        type: '',
        status: '',
        date: '',
        sources: '',
        detail: ''
      };
      continue;
    }

    if (SECTION_HEADING_REGEX.test(line)) {
      flushCurrent();
      continue;
    }
    if (!current) continue;

    const fieldMatch = line.match(GOTCHA_FIELD_REGEX);
    if (fieldMatch) {
      const applyField = GOTCHA_FIELD_MAP[fieldMatch[1]];
      inDetail = applyField ? applyField(current, fieldMatch[2].trim()) : false;
      continue;
    }

    if (inDetail && line.trim()) {
      current.detail = current.detail ? `${current.detail} ${line.trim()}` : line.trim();
    }
  }

  flushCurrent();
  return items;
}

function parseGotchasFile(filePath) {
  try {
    return parseGotchasContent(normalizeLf(fs.readFileSync(filePath, 'utf8')));
  } catch (err) {
    if (err?.code === 'ENOENT') return [];
    throw err;
  }
}

export function parseGotchas(gotchasPathOrContent) {
  if (!gotchasPathOrContent || typeof gotchasPathOrContent !== 'string') {
    return [];
  }
  if (looksLikeMarkdownContent(gotchasPathOrContent)) {
    return parseGotchasContent(normalizeLf(gotchasPathOrContent));
  }
  return parseGotchasFile(gotchasPathOrContent);
}

function formatReviewPrompt(items) {
  if (items.length === 0) {
    return 'No hay gotchas, contradicciones ni fricciones pendientes para revisar con estos filtros.';
  }

  const bullets = items.map((item) => {
    const meta = [item.type || 'sin-tipo', item.status || 'sin-estado', item.date || 'sin-fecha'].join(' · ');
    const src = item.sources ? ` | Fuentes: ${item.sources}` : '';
    const detail = item.detail ? `\n  Detalle: ${item.detail}` : '';
    return `- [${item.id}] ${item.title} (${meta})${src}${detail}`;
  });

  return [
    'Revisión Nivel 1 de la wiki del proyecto (evalúa cada punto y propón resolución, ADR o promoción a AGENTS.md):',
    '',
    ...bullets,
    '',
    'Para cada ítem: (1) confirma si sigue vigente contra el código actual, (2) propón la acción concreta (resolver, documentar ADR o promover regla), y (3) tras confirmar, actualiza gotchas.md y wiki/log.md.'
  ].join('\n');
}

export function reviewProjectWiki(cwd, homeDir, { type = null, all = false } = {}) {
  const resolved = resolveProjectWiki(cwd, homeDir);

  if (resolved.mode && resolved.enabled === false) {
    return {
      ok: true,
      disabled: true,
      wikiDir: resolved.wikiDir,
      mode: resolved.mode,
      total: 0,
      items: [],
      prompt: '',
      message: 'La wiki está pausada (enabled: false). Ejecuta "swf wiki on" para reactivarla.'
    };
  }

  if (!resolved.wikiDir || !fs.existsSync(resolved.wikiDir)) {
    return {
      ok: false,
      wikiDir: resolved.wikiDir,
      mode: resolved.mode,
      total: 0,
      items: [],
      prompt: '',
      error: 'No hay una wiki activa en este proyecto.'
    };
  }

  const gotchasPath = path.join(resolved.wikiDir, 'gotchas.md');
  const allItems = parseGotchasFile(gotchasPath);
  const normalizedType = type ? String(type).trim().toLowerCase() : null;

  const items = allItems.filter((item) => {
    if (!all && item.status !== 'open') return false;
    if (normalizedType && item.type !== normalizedType) return false;
    return true;
  });

  return {
    ok: true,
    wikiDir: resolved.wikiDir,
    mode: resolved.mode,
    total: allItems.length,
    items,
    prompt: formatReviewPrompt(items)
  };
}
