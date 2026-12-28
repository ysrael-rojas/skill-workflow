import fs from 'node:fs';
import path from 'node:path';
import { normalizeLf } from '../templates.mjs';
import { resolveProjectWiki } from './registry.mjs';

export function stripFencedCodeBlocks(text) {
  const lines = normalizeLf(text).split('\n');
  const out = [];
  let fence = null;

  for (const line of lines) {
    if (!fence) {
      const open = line.match(/^\s*(`{3,}|~{3,})/);
      if (open) {
        fence = open[1];
        out.push('');
        continue;
      }
      out.push(line);
    } else {
      const closeRegex = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
      if (closeRegex.test(line)) {
        fence = null;
      }
      out.push('');
    }
  }

  return out.join('\n');
}

function readGotchasSource(gotchasPathOrContent) {
  if (!gotchasPathOrContent || typeof gotchasPathOrContent !== 'string') {
    return null;
  }
  const looksLikeContent =
    gotchasPathOrContent.includes('\n') ||
    gotchasPathOrContent.trimStart().startsWith('#') ||
    gotchasPathOrContent.trimStart().startsWith('---');
  if (looksLikeContent) {
    return normalizeLf(gotchasPathOrContent);
  }
  if (!fs.existsSync(gotchasPathOrContent)) {
    return null;
  }
  return normalizeLf(fs.readFileSync(gotchasPathOrContent, 'utf8'));
}

export function parseGotchas(gotchasPathOrContent) {
  const raw = readGotchasSource(gotchasPathOrContent);
  if (raw === null) return [];

  const withoutComments = raw.replace(/<!--[\s\S]*?-->/g, '');
  const cleaned = stripFencedCodeBlocks(withoutComments);
  const lines = cleaned.split('\n');

  const items = [];
  let current = null;
  let inDetail = false;

  const pushCurrent = () => {
    if (current) {
      current.detail = current.detail.trim();
      items.push(current);
      current = null;
      inDetail = false;
    }
  };

  for (const line of lines) {
    const headingMatch = line.match(/^### \[(G-\d+)\]\s+(.+)$/);
    if (headingMatch) {
      pushCurrent();
      current = {
        id: headingMatch[1],
        title: headingMatch[2].trim(),
        type: '',
        status: '',
        date: '',
        sources: '',
        detail: ''
      };
      inDetail = false;
      continue;
    }

    if (/^#{1,2}\s+/.test(line)) {
      pushCurrent();
      continue;
    }

    if (!current) continue;

    const fieldMatch = line.match(/^-\s+\*\*(Tipo|Estado|Fecha|Fuentes|Detalle):\*\*\s*(.*)$/);
    if (fieldMatch) {
      const [, fieldName, rawValue] = fieldMatch;
      const value = rawValue.trim();
      inDetail = false;
      if (fieldName === 'Tipo') current.type = value.toLowerCase();
      else if (fieldName === 'Estado') current.status = value.toLowerCase();
      else if (fieldName === 'Fecha') current.date = value;
      else if (fieldName === 'Fuentes') current.sources = value;
      else if (fieldName === 'Detalle') {
        current.detail = value;
        inDetail = true;
      }
      continue;
    }

    if (inDetail && line.trim()) {
      current.detail = current.detail ? `${current.detail} ${line.trim()}` : line.trim();
    }
  }

  pushCurrent();
  return items;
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
  const allItems = parseGotchas(gotchasPath);
  const normalizedType = type ? String(type).trim().toLowerCase() : null;

  const items = allItems.filter((item) => {
    if (!all && item.status !== 'open') return false;
    if (normalizedType && item.type !== normalizedType) return false;
    return true;
  });

  let prompt = '';
  if (items.length > 0) {
    const bullets = items.map((item) => {
      const meta = [item.type || 'sin-tipo', item.status || 'sin-estado', item.date || 'sin-fecha'].join(' · ');
      const src = item.sources ? ` | Fuentes: ${item.sources}` : '';
      const detail = item.detail ? `\n  Detalle: ${item.detail}` : '';
      return `- [${item.id}] ${item.title} (${meta})${src}${detail}`;
    });
    prompt = [
      'Revisión Nivel 1 de la wiki del proyecto (evalúa cada punto y propón resolución, ADR o promoción a AGENTS.md):',
      '',
      ...bullets,
      '',
      'Para cada ítem: (1) confirma si sigue vigente contra el código actual, (2) propón la acción concreta (resolver, documentar ADR o promover regla), y (3) tras confirmar, actualiza gotchas.md y wiki/log.md.'
    ].join('\n');
  } else {
    prompt = 'No hay gotchas, contradicciones ni fricciones pendientes para revisar con estos filtros.';
  }

  return {
    ok: true,
    wikiDir: resolved.wikiDir,
    mode: resolved.mode,
    total: allItems.length,
    items,
    prompt
  };
}
