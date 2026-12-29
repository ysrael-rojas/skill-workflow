import fs from 'node:fs';
import path from 'node:path';
import {
  WIKI_GOTCHA_STATUSES,
  WIKI_GOTCHA_TYPES,
  WIKI_MAX_BYTES,
  WIKI_MAX_LINES,
  WIKI_TEMPLATE_FILES
} from '../constants.mjs';
import { runGitReadOnly } from '../git.mjs';
import { scanSecretsInText } from '../security-rules.mjs';
import { normalizeLf } from '../templates.mjs';
import { collectMarkdownFiles, splitFrontmatter, stripFrontmatterAndComments } from './frontmatter.mjs';
import { stripFencedCodeBlocks, stripHtmlComments } from './markdown.mjs';
import { resolveProjectWiki } from './registry.mjs';
import { parseGotchas } from './review.mjs';

const VALID_GOTCHA_TYPES = new Set(WIKI_GOTCHA_TYPES);
const VALID_GOTCHA_STATUSES = new Set(WIKI_GOTCHA_STATUSES);
const NON_ORPHAN_DEFAULTS = new Set(['index.md', 'log.md', 'decisions/README.md']);
const INDEX_REFERENCE_SOURCES = new Set(['index.md', 'decisions/README.md']);
const MAX_PAGE_LINES_WARN = 250;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function createLintCheck({ id, level, file = null, line = null, message }) {
  return { id, level, file, line, message };
}

function createEmptyStats() {
  return {
    pages: 0,
    indexLines: 0,
    indexBytes: 0,
    indexTotalLines: 0,
    indexTotalBytes: 0,
    brokenLinks: 0,
    orphans: 0,
    stale: 0,
    secrets: 0,
    gotchas: 0
  };
}

function stripCodeFromMarkdown(text) {
  return stripFencedCodeBlocks(text).replace(/(`+)([\s\S]*?)\1/g, '');
}

function safeDecodeUriComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function extractMarkdownLinks(text) {
  const cleaned = stripCodeFromMarkdown(text);
  const links = [];
  const regex = /\[[^\]]*\]\(([^)]+)\)/g;
  let match;
  while ((match = regex.exec(cleaned)) !== null) {
    let raw = match[1].trim();
    if (raw.startsWith('<') && raw.endsWith('>')) {
      raw = raw.slice(1, -1).trim();
    } else {
      raw = raw.split(/\s+/)[0];
    }
    if (!raw || raw.startsWith('#') || /^(?:https?:|mailto:|data:)/i.test(raw)) {
      continue;
    }
    const withoutAnchor = raw.split('#')[0].split('?')[0];
    if (withoutAnchor) {
      links.push(safeDecodeUriComponent(withoutAnchor));
    }
  }
  return links;
}

function runGitStdout(cwd, args) {
  const res = runGitReadOnly(cwd, args);
  return res.ok ? res.stdout : null;
}

function getLastGitDateForFile(cwd, relSource, cache) {
  if (cache.has(relSource)) {
    return cache.get(relSource);
  }
  const out = runGitStdout(cwd, ['log', '-1', '--format=%cs', '--', relSource]);
  const date = out && ISO_DATE_REGEX.test(out) ? out : null;
  cache.set(relSource, date);
  return date;
}

function checkRequiredTemplateFiles(wikiDir, checks) {
  const requiredFiles = WIKI_TEMPLATE_FILES.map((t) => t.replace(/\.tmpl$/, ''));
  for (const rel of requiredFiles) {
    if (!fs.existsSync(path.join(wikiDir, rel))) {
      checks.push(
        createLintCheck({
          id: 'required-file',
          level: 'FAIL',
          file: rel,
          message: `Falta el archivo base obligatorio: ${rel}`
        })
      );
    }
  }
}

function checkIndexBudget(raw, stats, checks) {
  stats.indexTotalLines = raw.split('\n').length;
  stats.indexTotalBytes = Buffer.byteLength(raw, 'utf8');

  const cleaned = stripFrontmatterAndComments(raw);
  const cleanLines = cleaned ? cleaned.split('\n').length : 0;
  const cleanBytes = cleaned ? Buffer.byteLength(cleaned, 'utf8') : 0;
  stats.indexLines = cleanLines;
  stats.indexBytes = cleanBytes;

  if (cleanLines > WIKI_MAX_LINES || cleanBytes > WIKI_MAX_BYTES) {
    checks.push(
      createLintCheck({
        id: 'index-size',
        level: 'WARN',
        file: 'index.md',
        message: `index.md excede el presupuesto compacto (${cleanLines}/${WIKI_MAX_LINES} líneas, ${cleanBytes}/${WIKI_MAX_BYTES} bytes).`
      })
    );
  }
}

function checkPageSecrets(relPath, raw, stats, checks) {
  for (const finding of scanSecretsInText(raw)) {
    stats.secrets += 1;
    const ruleName = finding.type || finding.rule || 'secret';
    checks.push(
      createLintCheck({
        id: 'secret-detected',
        level: 'FAIL',
        file: relPath,
        line: finding.line,
        message: `Posible secreto detectado (${ruleName}) en ${relPath}:${finding.line}`
      })
    );
  }
}

function checkPageLinks({ wikiDir, absPath, relPath, raw }, state) {
  const fileDir = path.dirname(absPath);
  for (const href of extractMarkdownLinks(raw)) {
    const targetAbs = path.resolve(fileDir, href);
    if (!fs.existsSync(targetAbs)) {
      state.stats.brokenLinks += 1;
      state.checks.push(
        createLintCheck({
          id: 'broken-link',
          level: 'FAIL',
          file: relPath,
          message: `Link interno roto en ${relPath}: "${href}"`
        })
      );
      continue;
    }
    if (INDEX_REFERENCE_SOURCES.has(relPath)) {
      state.referencedFromIndex.add(path.relative(wikiDir, targetAbs).replace(/\\/g, '/'));
    }
  }
}

function checkFrontmatterSources(page, context) {
  const { hasFrontmatter, data } = splitFrontmatter(page.raw);
  if (!hasFrontmatter || !Array.isArray(data.sources) || data.sources.length === 0) {
    return;
  }

  const updated =
    typeof data.updated === 'string' && ISO_DATE_REGEX.test(data.updated) ? data.updated : null;

  for (const source of data.sources) {
    if (!source || typeof source !== 'string' || /^https?:\/\//i.test(source)) continue;
    const srcAbs = path.resolve(context.sourceRoot, source);
    if (!fs.existsSync(srcAbs)) {
      context.stats.stale += 1;
      context.checks.push(
        createLintCheck({
          id: 'missing-source',
          level: 'WARN',
          file: page.relPath,
          message: `Fuente referenciada no existe en el proyecto: "${source}" (${page.relPath})`
        })
      );
      continue;
    }
    if (!context.isGit || context.isShallow || !updated) continue;

    const lastCommitDate = getLastGitDateForFile(context.sourceRoot, source, context.gitDateCache);
    if (lastCommitDate && lastCommitDate > updated) {
      context.stats.stale += 1;
      context.checks.push(
        createLintCheck({
          id: 'stale-source',
          level: 'WARN',
          file: page.relPath,
          message: `${page.relPath} puede estar desactualizada: "${source}" cambió el ${lastCommitDate} (updated: ${updated}).`
        })
      );
    }
  }
}

function checkOrphanPages(mdFiles, referencedFromIndex, stats, checks) {
  for (const { relPath } of mdFiles) {
    if (NON_ORPHAN_DEFAULTS.has(relPath) || referencedFromIndex.has(relPath)) continue;
    stats.orphans += 1;
    checks.push(
      createLintCheck({
        id: 'orphan-page',
        level: 'WARN',
        file: relPath,
        message: `Página huérfana (no enlazada desde index.md ni decisions/README.md): ${relPath}`
      })
    );
  }
}

function checkGotchasFile(rawGotchas, stats, checks) {
  const cleanedGotchas = stripFencedCodeBlocks(stripHtmlComments(rawGotchas));
  const gotchas = parseGotchas(rawGotchas);
  stats.gotchas = gotchas.length;

  const activeSectionMatch = cleanedGotchas.match(/##\s+Activas([\s\S]*?)(?:\n##\s+|$)/i);
  if (activeSectionMatch) {
    const headings = activeSectionMatch[1].match(/^###\s+.+$/gm) || [];
    for (const heading of headings) {
      if (!/^### \[G-\d+\]\s+.+$/.test(heading)) {
        checks.push(
          createLintCheck({
            id: 'gotcha-format',
            level: 'WARN',
            file: 'gotchas.md',
            message: `Encabezado en gotchas.md fuera de formato "### [G-NNN] Título": ${heading}`
          })
        );
      }
    }
  }

  for (const gotcha of gotchas) {
    if (!gotcha.type || !VALID_GOTCHA_TYPES.has(gotcha.type)) {
      checks.push(
        createLintCheck({
          id: 'gotcha-type',
          level: 'WARN',
          file: 'gotchas.md',
          message: `[${gotcha.id}] tiene Tipo inválido o faltante: "${gotcha.type || '(vacío)'}".`
        })
      );
    }
    if (!gotcha.status || !VALID_GOTCHA_STATUSES.has(gotcha.status)) {
      checks.push(
        createLintCheck({
          id: 'gotcha-status',
          level: 'WARN',
          file: 'gotchas.md',
          message: `[${gotcha.id}] tiene Estado inválido o faltante: "${gotcha.status || '(vacío)'}".`
        })
      );
    }
  }
}

function lintWikiPage(page, context) {
  if (page.relPath === 'index.md') {
    checkIndexBudget(page.raw, context.stats, context.checks);
  }
  checkPageSecrets(page.relPath, page.raw, context.stats, context.checks);

  const totalLines = page.raw.split('\n').length;
  if (page.relPath !== 'log.md' && totalLines > MAX_PAGE_LINES_WARN) {
    context.checks.push(
      createLintCheck({
        id: 'page-size',
        level: 'WARN',
        file: page.relPath,
        message: `${page.relPath} tiene ${totalLines} líneas (sugerencia: dividir en topics/<slug>.md al superar ${MAX_PAGE_LINES_WARN}).`
      })
    );
  }

  checkPageLinks(page, context);
  checkFrontmatterSources(page, context);
}

export function lintProjectWiki(cwd, homeDir) {
  const resolved = resolveProjectWiki(cwd, homeDir);

  if (resolved.mode && resolved.enabled === false) {
    return {
      ok: true,
      disabled: true,
      mode: resolved.mode,
      wikiDir: resolved.wikiDir,
      checks: [
        createLintCheck({
          id: 'wiki-disabled',
          level: 'WARN',
          message: 'La LLM Wiki está desactivada (enabled: false). Ejecuta "swf wiki on" para reactivarla.'
        })
      ],
      stats: {}
    };
  }

  const checks = [];
  const stats = createEmptyStats();

  if (!resolved.wikiDir || !fs.existsSync(resolved.wikiDir)) {
    checks.push(
      createLintCheck({
        id: 'wiki-exists',
        level: 'FAIL',
        message: 'No existe un directorio de wiki activo para este proyecto.'
      })
    );
    return { ok: false, mode: resolved.mode, wikiDir: resolved.wikiDir, stats, checks };
  }

  checkRequiredTemplateFiles(resolved.wikiDir, checks);

  const mdFiles = collectMarkdownFiles(resolved.wikiDir);
  stats.pages = mdFiles.length;

  const sourceRoot = resolved.projectRoot || cwd;
  const isGit = runGitStdout(sourceRoot, ['rev-parse', '--is-inside-work-tree']) === 'true';
  const context = {
    sourceRoot,
    isGit,
    isShallow: isGit ? runGitStdout(sourceRoot, ['rev-parse', '--is-shallow-repository']) === 'true' : false,
    gitDateCache: new Map(),
    referencedFromIndex: new Set(),
    stats,
    checks
  };

  let rawGotchas = null;
  for (const { absPath, relPath } of mdFiles) {
    const raw = normalizeLf(fs.readFileSync(absPath, 'utf8'));
    if (relPath === 'gotchas.md') {
      rawGotchas = raw;
    }
    lintWikiPage({ wikiDir: resolved.wikiDir, absPath, relPath, raw }, context);
  }

  checkOrphanPages(mdFiles, context.referencedFromIndex, stats, checks);
  if (rawGotchas !== null) {
    checkGotchasFile(rawGotchas, stats, checks);
  }

  return {
    ok: !checks.some((c) => c.level === 'FAIL'),
    mode: resolved.mode,
    wikiDir: resolved.wikiDir,
    stats,
    checks
  };
}
