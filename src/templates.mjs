import fs from 'node:fs';
import path from 'node:path';
import {
  BLOCK_END_MARKER,
  BLOCK_START_PREFIX,
  PACKAGE_ROOT,
  WIKI_BLOCK_END,
  WIKI_BLOCK_START
} from './constants.mjs';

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
  'id_rsa',
  'id_ed25519',
  'credentials.json',
  'secrets.json',
  SECRETS_GITIGNORE_END
].join('\n');

export function upsertGitignoreSecretsBlock(existingContent = '') {
  const normalized = normalizeLf(String(existingContent ?? ''));
  if (!normalized.trim()) {
    return `${SECRETS_GITIGNORE_BLOCK}\n`;
  }

  const startIdx = normalized.indexOf(SECRETS_GITIGNORE_START);
  const endIdx = normalized.indexOf(SECRETS_GITIGNORE_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = normalized.slice(0, startIdx).trimEnd();
    const after = normalized.slice(endIdx + SECRETS_GITIGNORE_END.length).trimStart();
    const parts = [];
    if (before) parts.push(before);
    parts.push(SECRETS_GITIGNORE_BLOCK);
    if (after) parts.push(after);
    return `${parts.join('\n\n')}\n`;
  }

  return `${normalized.trimEnd()}\n\n${SECRETS_GITIGNORE_BLOCK}\n`;
}

export function upsertMarkedBlock(existingContent, blockBody, version) {
  const startMarker = `${BLOCK_START_PREFIX} v${version} -->`;
  const wrapped = `${startMarker}\n${blockBody.trimEnd()}\n${BLOCK_END_MARKER}`;

  if (!existingContent || !existingContent.trim()) {
    return `${wrapped}\n`;
  }

  const startRegex = /<!-- skill-workflow:start[^>]*-->/;
  const startMatch = existingContent.match(startRegex);
  const endIdx = existingContent.indexOf(BLOCK_END_MARKER);

  if (startMatch && endIdx !== -1 && endIdx > startMatch.index) {
    const before = existingContent.slice(0, startMatch.index).trimEnd();
    const after = existingContent.slice(endIdx + BLOCK_END_MARKER.length).trimStart();
    const parts = [];
    if (before) parts.push(before);
    parts.push(wrapped);
    if (after) parts.push(after);
    return `${parts.join('\n\n')}\n`;
  }

  return `${existingContent.trimEnd()}\n\n${wrapped}\n`;
}

export function removeMarkedBlock(existingContent) {
  if (!existingContent || typeof existingContent !== 'string') {
    return { found: false, content: '', isEmpty: true };
  }

  const startRegex = /<!-- skill-workflow:start[^>]*-->/;
  const startMatch = existingContent.match(startRegex);
  const endIdx = existingContent.indexOf(BLOCK_END_MARKER);

  if (!startMatch || endIdx === -1 || endIdx <= startMatch.index) {
    return {
      found: false,
      content: existingContent,
      isEmpty: existingContent.trim().length === 0
    };
  }

  const before = existingContent.slice(0, startMatch.index).trimEnd();
  const after = existingContent.slice(endIdx + BLOCK_END_MARKER.length).trimStart();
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

export const WIKI_AGENTS_BLOCK = [
  '## Memoria del proyecto (LLM Wiki)',
  '- **Índice:** `docs/wiki/index.md` (fuente de verdad estructural; micro-cambios siguen yendo solo a `docs/registro-cambios.md`).',
  '- **Lectura:** antes de cambios significativos o bugs complejos, revisa `index.md` y sus páginas relevantes.',
  '- **Compilación:** al cerrar cambios significativos o bugs no triviales, actualiza la wiki si cambió arquitectura, decisiones o gotchas, registra en `docs/wiki/log.md` y declara `Wiki: actualizada (...)` o `Wiki: sin cambios (...)`.',
  '- **Precedencia e higiene:** el código fuente e historial Git prevalecen sobre notas antiguas; nunca guardar secretos ni PII en la wiki.'
].join('\n');

export function upsertWikiAgentsBlock(existingContent = '', wikiBlockBody = WIKI_AGENTS_BLOCK) {
  let inner = normalizeLf(String(wikiBlockBody ?? '')).trim();
  if (inner.startsWith(WIKI_BLOCK_START) && inner.endsWith(WIKI_BLOCK_END)) {
    inner = inner
      .slice(WIKI_BLOCK_START.length, inner.length - WIKI_BLOCK_END.length)
      .trim();
  }
  const wrapped = `${WIKI_BLOCK_START}\n${inner}\n${WIKI_BLOCK_END}`;
  const normalized = normalizeLf(String(existingContent ?? ''));

  if (!normalized.trim()) {
    return `${wrapped}\n`;
  }

  const startIdx = normalized.indexOf(WIKI_BLOCK_START);
  const endIdx = normalized.indexOf(WIKI_BLOCK_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = normalized.slice(0, startIdx).trimEnd();
    const after = normalized.slice(endIdx + WIKI_BLOCK_END.length).trimStart();
    const parts = [];
    if (before) parts.push(before);
    parts.push(wrapped);
    if (after) parts.push(after);
    return `${parts.join('\n\n')}\n`;
  }

  return `${normalized.trimEnd()}\n\n${wrapped}\n`;
}

export function removeWikiAgentsBlock(existingContent) {
  if (!existingContent || typeof existingContent !== 'string') {
    return { found: false, content: '', isEmpty: true };
  }

  const startIdx = existingContent.indexOf(WIKI_BLOCK_START);
  const endIdx = existingContent.indexOf(WIKI_BLOCK_END);

  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return {
      found: false,
      content: existingContent,
      isEmpty: existingContent.trim().length === 0
    };
  }

  const normalized = normalizeLf(existingContent);
  const nStartIdx = normalized.indexOf(WIKI_BLOCK_START);
  const nEndIdx = normalized.indexOf(WIKI_BLOCK_END);
  const before = normalized.slice(0, nStartIdx).trimEnd();
  const after = normalized.slice(nEndIdx + WIKI_BLOCK_END.length).trimStart();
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

export function copyDirRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}
