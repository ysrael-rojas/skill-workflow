import fs from 'node:fs';
import path from 'node:path';
import { SPECS_REPO_DIR } from './constants.mjs';
import { normalizeLf } from './templates.mjs';
import { splitFrontmatter } from './wiki/frontmatter.mjs';
import { stripFencedCodeBlocks } from './wiki/markdown.mjs';
import { resolveProjectWiki } from './wiki/registry.mjs';

export const VALID_SPEC_STATUSES = ['draft', 'approved', 'in-progress', 'done'];
export const ACTIVE_SPEC_STATUSES = new Set(['in-progress', 'approved']);

const VALID_SPEC_STATUS_SET = new Set(VALID_SPEC_STATUSES);
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const CHECKLIST_REGEX = /^\s*-\s+\[([ xX])\]\s+(.+)$/;
const SLICES_HEADING_REGEX = /^##\s+(?:plan\s+de\s+slices|slices|tareas)\b/i;
const SECTION_HEADING_REGEX = /^##\s+/;
const H1_HEADING_REGEX = /^#\s+(.+)$/m;
const CLOSING_ITEM_REGEX = /^\s*cierre\b/i;

export function resolveSpecsDir(cwd, homeDir) {
  const wiki = resolveProjectWiki(cwd, homeDir);
  if (wiki.mode === 'external' && wiki.wikiDir) {
    const specsDir = path.join(wiki.wikiDir, 'specs');
    return { mode: 'external', specsDir, displayBase: specsDir };
  }
  return {
    mode: 'repo',
    specsDir: path.join(cwd, SPECS_REPO_DIR),
    displayBase: SPECS_REPO_DIR
  };
}

function extractSlugFromFileName(fileName) {
  const base = String(fileName || '').replace(/\.md$/i, '');
  return base.replace(/^\d{4}-\d{2}-\d{2}-/, '') || base;
}

function extractTitle(data, body, slug) {
  if (typeof data.title === 'string' && data.title.trim()) {
    return data.title.trim();
  }
  const h1Match = body.match(H1_HEADING_REGEX);
  if (h1Match) {
    return h1Match[1].replace(/^Spec\s*[—-]\s*/i, '').trim() || slug;
  }
  return slug;
}

function countSpecChecklists(body) {
  const cleaned = stripFencedCodeBlocks(body);
  let tasksTotal = 0;
  let tasksDone = 0;
  let inSlicesSection = false;
  let sawSlicesSection = false;
  let slicesCount = 0;

  for (const line of cleaned.split('\n')) {
    if (SECTION_HEADING_REGEX.test(line)) {
      inSlicesSection = SLICES_HEADING_REGEX.test(line);
      if (inSlicesSection) sawSlicesSection = true;
      continue;
    }

    const match = line.match(CHECKLIST_REGEX);
    if (!match) continue;
    tasksTotal += 1;
    if (match[1].toLowerCase() === 'x') tasksDone += 1;
    if (inSlicesSection && !CLOSING_ITEM_REGEX.test(match[2])) {
      slicesCount += 1;
    }
  }

  return {
    tasksDone,
    tasksTotal,
    slicesCount: sawSlicesSection ? slicesCount : tasksTotal
  };
}

export function parseSpecContent(rawMarkdown, { fileName = '', relPath = '', absPath = '' } = {}) {
  const normalized = normalizeLf(rawMarkdown);
  const { data, body } = splitFrontmatter(normalized);
  const slug = extractSlugFromFileName(fileName);

  const rawStatus = typeof data.status === 'string' ? data.status.trim().toLowerCase() : '';
  const status = VALID_SPEC_STATUS_SET.has(rawStatus) ? rawStatus : 'draft';
  const gates = Number(data.gates) === 2 ? 2 : 1;
  const parsedTier = Number(data.tier);
  const tier = [0, 1, 2].includes(parsedTier) ? parsedTier : 1;
  const updated = typeof data.updated === 'string' && ISO_DATE_REGEX.test(data.updated.trim())
    ? data.updated.trim()
    : null;

  const title = extractTitle(data, body, slug);
  const { tasksDone, tasksTotal, slicesCount } = countSpecChecklists(body);
  const swarmReady = status === 'approved' && slicesCount >= 2;

  return {
    fileName,
    slug,
    relPath,
    absPath,
    title,
    status,
    gates,
    tier,
    updated,
    tasksDone,
    tasksTotal,
    slicesCount,
    swarmReady
  };
}

export function pickActiveSpec(specs) {
  if (!Array.isArray(specs) || specs.length === 0) return null;
  return (
    specs.find((spec) => spec.status === 'in-progress') ||
    specs.find((spec) => spec.status === 'approved') ||
    null
  );
}

export function listProjectSpecs(cwd, homeDir) {
  const { mode, specsDir, displayBase } = resolveSpecsDir(cwd, homeDir);
  if (!fs.existsSync(specsDir)) {
    return { ok: true, mode, specsDir, exists: false, specs: [], activeSpec: null };
  }

  let fileNames = [];
  try {
    fileNames = fs.readdirSync(specsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md') && entry.name.toLowerCase() !== 'readme.md')
      .map((entry) => entry.name)
      .sort((a, b) => b.localeCompare(a));
  } catch {
    return { ok: false, mode, specsDir, exists: true, specs: [], activeSpec: null };
  }

  const specs = [];
  for (const fileName of fileNames) {
    const absPath = path.join(specsDir, fileName);
    const relPath = mode === 'repo'
      ? path.posix.join(displayBase.replace(/\\/g, '/'), fileName)
      : absPath.replace(/\\/g, '/');
    try {
      const raw = fs.readFileSync(absPath, 'utf8');
      specs.push(parseSpecContent(raw, { fileName, relPath, absPath }));
    } catch {
      // Skip unreadable spec entries gracefully.
    }
  }

  return {
    ok: true,
    mode,
    specsDir,
    exists: true,
    specs,
    activeSpec: pickActiveSpec(specs)
  };
}

export function findActiveProjectSpec(cwd, homeDir) {
  return listProjectSpecs(cwd, homeDir).activeSpec;
}
