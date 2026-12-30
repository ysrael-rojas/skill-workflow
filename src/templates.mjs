import fs from 'node:fs';
import path from 'node:path';
import {
  BLOCK_END_MARKER,
  BLOCK_START_PREFIX,
  PACKAGE_ROOT,
  WIKI_BLOCK_END,
  WIKI_BLOCK_START
} from './constants.mjs';

const CONTRACT_START_PATTERN = /<!-- skill-workflow:start[^>]*-->/;

export function readContractContent() {
  return fs.readFileSync(path.join(PACKAGE_ROOT, 'CONTRACT.md'), 'utf8');
}

export function readTemplate(relativePath) {
  const fullPath = path.join(PACKAGE_ROOT, 'templates', relativePath);
  return fs.readFileSync(fullPath, 'utf8');
}

export function renderTemplate(template, vars) {
  let output = template;
  for (const [key, value] of Object.entries(vars)) {
    output = output.replaceAll(`{{${key}}}`, String(value));
  }
  return output;
}

export function normalizeLf(content) {
  return String(content ?? '').replace(/\r\n?/g, '\n');
}

function findBlockBounds(content, startMatcher, endMarker) {
  let startIdx = -1;
  if (startMatcher instanceof RegExp) {
    const match = content.match(startMatcher);
    startIdx = match ? match.index : -1;
  } else {
    startIdx = content.indexOf(startMatcher);
  }
  const endIdx = content.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return null;
  }
  return { startIdx, endIdx };
}

function upsertBoundedBlock({ existingContent, wrapped, startMatcher, endMarker }) {
  const normalized = normalizeLf(existingContent);
  if (!normalized.trim()) {
    return `${wrapped}\n`;
  }

  const bounds = findBlockBounds(normalized, startMatcher, endMarker);
  if (!bounds) {
    return `${normalized.trimEnd()}\n\n${wrapped}\n`;
  }

  const before = normalized.slice(0, bounds.startIdx).trimEnd();
  const after = normalized.slice(bounds.endIdx + endMarker.length).trimStart();
  const parts = [];
  if (before) parts.push(before);
  parts.push(wrapped);
  if (after) parts.push(after);
  return `${parts.join('\n\n')}\n`;
}

function removeBoundedBlock({ existingContent, startMatcher, endMarker }) {
  if (!existingContent || typeof existingContent !== 'string') {
    return { found: false, content: '', isEmpty: true };
  }

  const normalized = normalizeLf(existingContent);
  const bounds = findBlockBounds(normalized, startMatcher, endMarker);
  if (!bounds) {
    return {
      found: false,
      content: existingContent,
      isEmpty: existingContent.trim().length === 0
    };
  }

  const before = normalized.slice(0, bounds.startIdx).trimEnd();
  const after = normalized.slice(bounds.endIdx + endMarker.length).trimStart();
  const parts = [];
  if (before) parts.push(before);
  if (after) parts.push(after);

  const content = parts.length > 0 ? `${parts.join('\n\n')}\n` : '';
  return {
    found: true,
    content,
    isEmpty: content.length === 0
  };
}

export const SECRETS_GITIGNORE_START = '# skill-workflow:secrets:start';
export const SECRETS_GITIGNORE_END = '# skill-workflow:secrets:end';

export const SECRETS_GITIGNORE_BLOCK = [
  SECRETS_GITIGNORE_START,
  '.env',
  '.env.*',
  '!.env.example',
  '!.env.prod.example',
  '!.env.sample',
  '!.env.template',
  '*.pem',
  '*.key',
  '*.keystore',
  '*.jks',
  '*.p12',
  '*.mobileprovision',
  'AuthKey_*.p8',
  'id_rsa',
  'id_ed25519',
  'credentials.json',
  'secrets.json',
  SECRETS_GITIGNORE_END
].join('\n');

export function upsertGitignoreSecretsBlock(existingContent = '') {
  return upsertBoundedBlock({
    existingContent,
    wrapped: SECRETS_GITIGNORE_BLOCK,
    startMatcher: SECRETS_GITIGNORE_START,
    endMarker: SECRETS_GITIGNORE_END
  });
}

export function upsertMarkedBlock(existingContent, blockBody, version) {
  const startMarker = `${BLOCK_START_PREFIX} v${version} -->`;
  const wrapped = `${startMarker}\n${normalizeLf(blockBody).trimEnd()}\n${BLOCK_END_MARKER}`;
  return upsertBoundedBlock({
    existingContent,
    wrapped,
    startMatcher: CONTRACT_START_PATTERN,
    endMarker: BLOCK_END_MARKER
  });
}

export function removeMarkedBlock(existingContent) {
  return removeBoundedBlock({
    existingContent,
    startMatcher: CONTRACT_START_PATTERN,
    endMarker: BLOCK_END_MARKER
  });
}

export const WIKI_AGENTS_BLOCK = [
  '## Memoria del proyecto (LLM Wiki)',
  '- **Índice:** `docs/wiki/index.md` (fuente de verdad estructural; micro-cambios siguen yendo solo a `docs/registro-cambios.md`).',
  '- **Lectura:** antes de cambios significativos o bugs complejos, revisa `index.md` y sus páginas relevantes.',
  '- **Compilación:** al cerrar cambios significativos o bugs no triviales, actualiza la wiki si cambió arquitectura, decisiones o gotchas, registra en `docs/wiki/log.md` y declara `Wiki: actualizada (...)` o `Wiki: sin cambios (...)`.',
  '- **Precedencia e higiene:** el código fuente e historial Git prevalecen sobre notas antiguas; nunca guardar secretos ni PII en la wiki.'
].join('\n');

export function upsertWikiAgentsBlock(existingContent = '', wikiBlockBody = WIKI_AGENTS_BLOCK) {
  let inner = normalizeLf(wikiBlockBody).trim();
  if (inner.startsWith(WIKI_BLOCK_START) && inner.endsWith(WIKI_BLOCK_END)) {
    inner = inner
      .slice(WIKI_BLOCK_START.length, inner.length - WIKI_BLOCK_END.length)
      .trim();
  }
  const wrapped = `${WIKI_BLOCK_START}\n${inner}\n${WIKI_BLOCK_END}`;
  return upsertBoundedBlock({
    existingContent,
    wrapped,
    startMatcher: WIKI_BLOCK_START,
    endMarker: WIKI_BLOCK_END
  });
}

export function removeWikiAgentsBlock(existingContent) {
  return removeBoundedBlock({
    existingContent,
    startMatcher: WIKI_BLOCK_START,
    endMarker: WIKI_BLOCK_END
  });
}

export function copyDirRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  fs.cpSync(srcDir, destDir, { recursive: true, force: true });
}
