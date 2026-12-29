import fs from 'node:fs';
import path from 'node:path';
import { normalizeLf } from '../templates.mjs';
import { stripHtmlComments } from './markdown.mjs';

function unquoteScalar(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed.replace(/\s+#.*$/, '').trim();
}

function parseYamlMini(yamlText) {
  const data = {};
  let currentListKey = null;

  for (const rawLine of yamlText.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const listMatch = line.match(/^\s*-\s+(.*)$/);
    if (listMatch && currentListKey) {
      if (!Array.isArray(data[currentListKey])) {
        data[currentListKey] = [];
      }
      data[currentListKey].push(unquoteScalar(listMatch[1]));
      continue;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kvMatch) {
      currentListKey = null;
      continue;
    }

    const key = kvMatch[1];
    const val = kvMatch[2].trim();
    if (val === '[]' || val === '') {
      data[key] = [];
      currentListKey = key;
    } else {
      data[key] = unquoteScalar(val);
      currentListKey = null;
    }
  }

  return data;
}

export function splitFrontmatter(text) {
  const normalized = normalizeLf(String(text ?? ''));
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) {
    return { hasFrontmatter: false, raw: '', data: {}, body: normalized };
  }
  return {
    hasFrontmatter: true,
    raw: match[1],
    data: parseYamlMini(match[1]),
    body: normalized.slice(match[0].length)
  };
}

export function parseFrontmatter(text) {
  return splitFrontmatter(text).data;
}

export function stripFrontmatterAndComments(text) {
  const { body } = splitFrontmatter(text);
  return stripHtmlComments(body).trim();
}

function collectMarkdownFilesInto(dir, baseDir, results) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const absPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectMarkdownFilesInto(absPath, baseDir, results);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      const relPath = path.relative(baseDir, absPath).replace(/\\/g, '/');
      results.push({ absPath, relPath });
    }
  }
}

export function collectMarkdownFiles(rootDir, baseDir = rootDir) {
  const results = [];
  if (!rootDir || !fs.existsSync(rootDir)) return results;
  collectMarkdownFilesInto(rootDir, baseDir, results);
  return results.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

export function countWikiPages(wikiDir) {
  return collectMarkdownFiles(wikiDir).length;
}
