import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { WIKI_MAX_BYTES, WIKI_MAX_LINES, WIKI_TEMPLATE_FILES } from '../constants.mjs';
import { scanSecretsInText } from '../security-rules.mjs';
import { normalizeLf } from '../templates.mjs';
import { collectMarkdownFiles, splitFrontmatter, stripFrontmatterAndComments } from './frontmatter.mjs';
import { resolveProjectWiki } from './registry.mjs';
import { parseGotchas, stripFencedCodeBlocks } from './review.mjs';

const VALID_GOTCHA_TYPES = new Set(['gotcha', 'contradiction', 'friction']);
const VALID_GOTCHA_STATUSES = new Set(['open', 'resolved', 'promoted']);
const MAX_PAGE_LINES_WARN = 250;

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
    if (!raw || raw.startsWith('#')) continue;
    if (/^(?:https?:|mailto:|data:)/i.test(raw)) continue;
    const withoutAnchor = raw.split('#')[0].split('?')[0];
    if (!withoutAnchor) continue;
    links.push(safeDecodeUriComponent(withoutAnchor));
  }
  return links;
}

function isInsideGitRepo(cwd) {
  try {
    const out = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
    return out === 'true';
  } catch {
    return false;
  }
}

function isShallowGitRepo(cwd) {
  try {
    const out = execFileSync('git', ['rev-parse', '--is-shallow-repository'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
    return out === 'true';
  } catch {
    return false;
  }
}

function getLastGitDateForFile(cwd, relSource) {
  try {
    const out = execFileSync('git', ['log', '-1', '--format=%cs', '--', relSource], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(out) ? out : null;
  } catch {
    return null;
  }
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
        {
          status: 'WARN',
          name: 'wiki-disabled',
          detail: 'La wiki está pausada (enabled: false). Ejecuta "swf wiki on" para reactivarla.'
        }
      ],
      stats: {}
    };
  }

  const checks = [];
  const stats = {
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

  if (!resolved.wikiDir || !fs.existsSync(resolved.wikiDir)) {
    checks.push({
      id: 'wiki-exists',
      level: 'FAIL',
      file: null,
      line: null,
      message: 'No existe un directorio de wiki activo para este proyecto.'
    });
    return {
      ok: false,
      mode: resolved.mode,
      wikiDir: resolved.wikiDir,
      stats,
      checks
    };
  }

  const requiredFiles = WIKI_TEMPLATE_FILES.map((t) => t.replace(/\.tmpl$/, ''));
  for (const rel of requiredFiles) {
    if (!fs.existsSync(path.join(resolved.wikiDir, rel))) {
      checks.push({
        id: 'required-file',
        level: 'FAIL',
        file: rel,
        line: null,
        message: `Falta el archivo base obligatorio: ${rel}`
      });
    }
  }

  const mdFiles = collectMarkdownFiles(resolved.wikiDir);
  stats.pages = mdFiles.length;

  const sourceRoot = resolved.projectRoot || cwd;
  const referencedFromIndex = new Set();
  const isGit = isInsideGitRepo(sourceRoot);
  const isShallow = isGit ? isShallowGitRepo(sourceRoot) : false;
  let rawGotchas = null;

  for (const { absPath, relPath } of mdFiles) {
    const raw = normalizeLf(fs.readFileSync(absPath, 'utf8'));

    if (relPath === 'index.md') {
      stats.indexTotalLines = raw.split('\n').length;
      stats.indexTotalBytes = Buffer.byteLength(raw, 'utf8');

      const cleaned = stripFrontmatterAndComments(raw);
      const cleanLines = cleaned ? cleaned.split('\n').length : 0;
      const cleanBytes = cleaned ? Buffer.byteLength(cleaned, 'utf8') : 0;
      stats.indexLines = cleanLines;
      stats.indexBytes = cleanBytes;

      if (cleanLines > WIKI_MAX_LINES || cleanBytes > WIKI_MAX_BYTES) {
        checks.push({
          id: 'index-size',
          level: 'WARN',
          file: 'index.md',
          line: null,
          message: `index.md excede el presupuesto compacto (${cleanLines}/${WIKI_MAX_LINES} líneas, ${cleanBytes}/${WIKI_MAX_BYTES} bytes).`
        });
      }
    } else if (relPath === 'gotchas.md') {
      rawGotchas = raw;
    }

    // Escaneo de secretos en todos los .md (sin imprimir el literal)
    const secretFindings = scanSecretsInText(raw);
    for (const finding of secretFindings) {
      stats.secrets += 1;
      const ruleName = finding.type || finding.rule || 'secret';
      checks.push({
        id: 'secret-detected',
        level: 'FAIL',
        file: relPath,
        line: finding.line,
        message: `Posible secreto detectado (${ruleName}) en ${relPath}:${finding.line}`
      });
    }

    // Tamaño de página de síntesis
    const totalLines = raw.split('\n').length;
    if (relPath !== 'log.md' && totalLines > MAX_PAGE_LINES_WARN) {
      checks.push({
        id: 'page-size',
        level: 'WARN',
        file: relPath,
        line: null,
        message: `${relPath} tiene ${totalLines} líneas (sugerencia: dividir en topics/<slug>.md al superar ${MAX_PAGE_LINES_WARN}).`
      });
    }

    // Links internos Markdown
    const links = extractMarkdownLinks(raw);
    const fileDir = path.dirname(absPath);
    for (const href of links) {
      const targetAbs = path.resolve(fileDir, href);
      if (!fs.existsSync(targetAbs)) {
        stats.brokenLinks += 1;
        checks.push({
          id: 'broken-link',
          level: 'FAIL',
          file: relPath,
          line: null,
          message: `Link interno roto en ${relPath}: "${href}"`
        });
      } else if (relPath === 'index.md' || relPath === 'decisions/README.md') {
        const targetRel = path.relative(resolved.wikiDir, targetAbs).replace(/\\/g, '/');
        referencedFromIndex.add(targetRel);
      }
    }

    // Staleness en frontmatter (updated + sources)
    const { hasFrontmatter, data } = splitFrontmatter(raw);
    if (hasFrontmatter && Array.isArray(data.sources) && data.sources.length > 0) {
      const updated =
        typeof data.updated === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.updated)
          ? data.updated
          : null;

      for (const source of data.sources) {
        if (!source || typeof source !== 'string' || /^https?:\/\//i.test(source)) continue;
        const srcAbs = path.resolve(sourceRoot, source);
        if (!fs.existsSync(srcAbs)) {
          stats.stale += 1;
          checks.push({
            id: 'missing-source',
            level: 'WARN',
            file: relPath,
            line: null,
            message: `Fuente referenciada no existe en el proyecto: "${source}" (${relPath})`
          });
        } else if (isGit && !isShallow && updated) {
          const lastCommitDate = getLastGitDateForFile(sourceRoot, source);
          if (lastCommitDate && lastCommitDate > updated) {
            stats.stale += 1;
            checks.push({
              id: 'stale-source',
              level: 'WARN',
              file: relPath,
              line: null,
              message: `${relPath} puede estar desactualizada: "${source}" cambió el ${lastCommitDate} (updated: ${updated}).`
            });
          }
        }
      }
    }
  }

  // Páginas huérfanas (no referenciadas desde index.md ni decisions/README.md)
  const nonOrphanDefaults = new Set(['index.md', 'log.md', 'decisions/README.md']);
  for (const { relPath } of mdFiles) {
    if (nonOrphanDefaults.has(relPath)) continue;
    if (!referencedFromIndex.has(relPath)) {
      stats.orphans += 1;
      checks.push({
        id: 'orphan-page',
        level: 'WARN',
        file: relPath,
        line: null,
        message: `Página huérfana (no enlazada desde index.md ni decisions/README.md): ${relPath}`
      });
    }
  }

  // Formato estructurado de gotchas.md (reutiliza lectura única)
  if (rawGotchas !== null) {
    const cleanedGotchas = stripFencedCodeBlocks(rawGotchas.replace(/<!--[\s\S]*?-->/g, ''));
    const gotchas = parseGotchas(rawGotchas);
    stats.gotchas = gotchas.length;

    const activeSectionMatch = cleanedGotchas.match(/##\s+Activas([\s\S]*?)(?:\n##\s+|$)/i);
    if (activeSectionMatch) {
      const headings = activeSectionMatch[1].match(/^###\s+.+$/gm) || [];
      for (const h of headings) {
        if (!/^### \[G-\d+\]\s+.+$/.test(h)) {
          checks.push({
            id: 'gotcha-format',
            level: 'WARN',
            file: 'gotchas.md',
            line: null,
            message: `Encabezado en gotchas.md fuera de formato "### [G-NNN] Título": ${h}`
          });
        }
      }
    }

    for (const g of gotchas) {
      if (!g.type || !VALID_GOTCHA_TYPES.has(g.type)) {
        checks.push({
          id: 'gotcha-type',
          level: 'WARN',
          file: 'gotchas.md',
          line: null,
          message: `[${g.id}] tiene Tipo inválido o faltante: "${g.type || '(vacío)'}".`
        });
      }
      if (!g.status || !VALID_GOTCHA_STATUSES.has(g.status)) {
        checks.push({
          id: 'gotcha-status',
          level: 'WARN',
          file: 'gotchas.md',
          line: null,
          message: `[${g.id}] tiene Estado inválido o faltante: "${g.status || '(vacío)'}".`
        });
      }
    }
  }

  const ok = !checks.some((c) => c.level === 'FAIL');
  return {
    ok,
    mode: resolved.mode,
    wikiDir: resolved.wikiDir,
    stats,
    checks
  };
}
