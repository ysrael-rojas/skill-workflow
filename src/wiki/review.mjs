import fs from 'node:fs';
import path from 'node:path';
import { runGitReadOnly } from '../git.mjs';
import { normalizeLf } from '../templates.mjs';
import { stripFencedCodeBlocks, stripHtmlComments } from './markdown.mjs';
import { resolveProjectWiki } from './registry.mjs';

export { stripFencedCodeBlocks };

export const PROMOTION_LADDER = ['regression-test', 'static-check', 'gotcha-note'];
const DEFAULT_ESCAPES_LIMIT = 20;
const STATIC_CHECK_REGEX = /(?:check\.mjs|pre-commit|pre-push|\bhooks?\b|\blint(?:er)?\b|eslint|\blf\b|crlf|frontmatter|paridad|CONTRACT\.md)/i;
const REGRESSION_TEST_REGEX = /(?:test|bug|regres|revert|escape|fallo|crash|seguridad|auth|bundle)/i;
const REVERT_SUBJECT_REGEX = /^revert\b/i;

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

export function recommendPromotionLevel(item) {
  const haystack = `${item?.title || ''} ${item?.sources || ''} ${item?.detail || ''}`;
  if (STATIC_CHECK_REGEX.test(haystack)) {
    return {
      level: 'static-check',
      label: 'Check estático / linter',
      ladder: PROMOTION_LADDER,
      reason: 'Invariante estructural verificable mecánicamente en npm run check o linter.'
    };
  }
  if (item?.type === 'gotcha' || item?.type === 'contradiction' || REGRESSION_TEST_REGEX.test(haystack)) {
    return {
      level: 'regression-test',
      label: 'Test de regresión',
      ladder: PROMOTION_LADDER,
      reason: 'Prioridad máxima: cubrir el comportamiento con un test automatizado.'
    };
  }
  return {
    level: 'gotcha-note',
    label: 'Nota en docs/wiki/gotchas.md',
    ladder: PROMOTION_LADDER,
    reason: 'Mantener documentado en gotchas.md hasta identificar automatización clara.'
  };
}

export function detectGitEscapes(cwd, { limit = DEFAULT_ESCAPES_LIMIT } = {}) {
  const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_ESCAPES_LIMIT;
  const res = runGitReadOnly(cwd, ['log', '-n', String(safeLimit), '--format=%h%x1f%cs%x1f%s']);
  if (!res.ok || !res.stdout) return [];

  const escapes = [];
  for (const line of res.stdout.split(/\r?\n/)) {
    if (!line) continue;
    const [hash = '', date = '', subject = ''] = line.split('\x1f');
    if (!hash || !REVERT_SUBJECT_REGEX.test(subject.trim())) continue;
    const cleaned = subject.trim().replace(/^revert[:\s]*/i, '').replace(/^"|"$/g, '').trim();
    escapes.push({
      hash,
      date,
      subject: subject.trim(),
      suggestedGotchaTitle: cleaned ? `Escape revertido: ${cleaned}` : `Escape revertido (${hash})`
    });
  }
  return escapes;
}

function formatReviewPrompt(items, escapes = []) {
  if (items.length === 0 && escapes.length === 0) {
    return 'No hay gotchas, contradicciones ni fricciones pendientes para revisar con estos filtros.';
  }

  const lines = [];
  if (items.length > 0) {
    const bullets = items.map((item) => {
      const meta = [item.type || 'sin-tipo', item.status || 'sin-estado', item.date || 'sin-fecha'].join(' · ');
      const src = item.sources ? ` | Fuentes: ${item.sources}` : '';
      const detail = item.detail ? `\n  Detalle: ${item.detail}` : '';
      const promotion = item.promotion
        ? `\n  Promoción sugerida: ${item.promotion.label} (1. Test de regresión → 2. Check estático → 3. Nota en gotchas.md)`
        : '';
      return `- [${item.id}] ${item.title} (${meta})${src}${detail}${promotion}`;
    });

    lines.push(
      'Revisión Nivel 1 de la wiki del proyecto (evalúa cada punto y propón resolución, ADR o promoción a AGENTS.md):',
      '',
      ...bullets
    );
  }

  if (escapes.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push('Escapes recientes (git revert):');
    for (const esc of escapes) {
      lines.push(`- ${esc.hash} (${esc.date}): ${esc.subject} → convertir en test de regresión o gotcha`);
    }
  }

  lines.push(
    '',
    'Para cada ítem: (1) confirma si sigue vigente contra el código actual, (2) propón la acción concreta (resolver, documentar ADR o promover regla), y (3) tras confirmar, actualiza gotchas.md y wiki/log.md.'
  );
  return lines.join('\n');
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
      escapes: [],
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
      escapes: [],
      prompt: '',
      error: 'No hay una wiki activa en este proyecto.'
    };
  }

  const gotchasPath = path.join(resolved.wikiDir, 'gotchas.md');
  const allItems = parseGotchasFile(gotchasPath);
  const normalizedType = type ? String(type).trim().toLowerCase() : null;

  const items = allItems
    .filter((item) => {
      if (!all && item.status !== 'open') return false;
      if (normalizedType && item.type !== normalizedType) return false;
      return true;
    })
    .map((item) => ({ ...item, promotion: recommendPromotionLevel(item) }));

  const escapes = detectGitEscapes(resolved.projectRoot || cwd);

  return {
    ok: true,
    wikiDir: resolved.wikiDir,
    mode: resolved.mode,
    total: allItems.length,
    items,
    escapes,
    prompt: formatReviewPrompt(items, escapes)
  };
}
