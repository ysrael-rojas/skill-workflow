import fs from 'node:fs';
import path from 'node:path';
import { inspectGitStatus, inspectWorkingTree, isProtectedBranch } from '../git.mjs';
import { askText, isInteractive } from '../prompt.mjs';
import { normalizeLf, readTemplate } from '../templates.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';
import { deduplicate, emitCommandError } from './_shared/cli-io.mjs';

const LOG_RELATIVE_PATH = 'docs/registro-cambios.md';
const LOG_TABLE_COLUMNS = 5;
const EMPTY_FILES_LABEL = '(sin archivos detectados)';
const PLACEHOLDER_DATE = 'YYYY-MM-DD HH:mm';
const PLACEHOLDER_ASKED = '<solicitud original>';
const LOG_USAGE =
  'Uso: swf log --asked "<qué se pidió>" --done "<qué se hizo y verificación>" [--files "a,b"] [--ref rama] [--dry-run]';

function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatLocalTimestamp(date = new Date()) {
  const dayPart = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  return `${dayPart} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function escapeMarkdownCell(value) {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

function splitMarkdownRow(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function isSkippableLogRow(cells) {
  if (cells.length < LOG_TABLE_COLUMNS) return true;
  if (cells.every((cell) => /^:?-+:?$/.test(cell))) return true;
  if (/^fecha/i.test(cells[0]) && /^rama/i.test(cells[1])) return true;
  return cells[0] === PLACEHOLDER_DATE && cells[2].includes(PLACEHOLDER_ASKED);
}

function parseFilesCell(filesRaw) {
  if (!filesRaw || filesRaw === EMPTY_FILES_LABEL) return [];
  return filesRaw
    .split(',')
    .map((item) => item.trim().replace(/^`|`$/g, ''))
    .filter(Boolean);
}

function normalizeFilesOption(rawFiles) {
  if (Array.isArray(rawFiles)) {
    return rawFiles
      .map((item) => String(item).trim().replace(/\\/g, '/'))
      .filter(Boolean);
  }
  if (typeof rawFiles !== 'string') return [];
  return rawFiles
    .split(',')
    .map((item) => item.trim().replace(/\\/g, '/'))
    .filter(Boolean);
}

function inspectLogGitContext(cwd, refInput) {
  const git = inspectGitStatus(cwd);
  if (!refInput && isProtectedBranch(git.currentBranch)) {
    return {
      ok: false,
      error: `Prohibido registrar micro-cambios directamente en "${git.currentBranch}". Cambia a "dev" antes de registrar micro-cambios (o pasa --ref si es retroactivo).`
    };
  }

  let autodetectedFiles = [];
  if (git.isRepo) {
    const workingTree = inspectWorkingTree(cwd);
    const normalized = workingTree.files.map((file) => file.path.replace(/\\/g, '/'));
    autodetectedFiles = deduplicate(normalized).filter((filePath) => filePath !== LOG_RELATIVE_PATH);
  }

  return { ok: true, git, autodetectedFiles };
}

async function promptMissingLogFields({ rawAsked, rawDone, rawFiles }, autodetectedFiles) {
  let asked = rawAsked;
  let done = rawDone;
  let files = rawFiles;

  if (!asked) {
    asked = await askText('¿Qué se pidió implementar?', { required: true });
  }
  if (!done) {
    done = await askText('¿Qué se hizo realmente y cómo se verificó?', { required: true });
  }
  if (!files) {
    const confirmed = await askText('Archivos modificados (separados por coma)', {
      defaultValue: autodetectedFiles.join(',')
    });
    files = confirmed.trim();
  }

  return { asked, done, files };
}

export function readMicroLogEntries(cwd = process.cwd()) {
  const filePath = path.join(cwd, 'docs', 'registro-cambios.md');
  if (!fs.existsSync(filePath)) {
    return { exists: false, filePath, entries: [], total: 0 };
  }

  const lines = normalizeLf(fs.readFileSync(filePath, 'utf8')).split('\n');
  const entries = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    const cells = splitMarkdownRow(trimmed);
    if (isSkippableLogRow(cells)) continue;
    entries.push({
      date: cells[0],
      ref: cells[1].replace(/^`|`$/g, ''),
      asked: cells[2],
      done: cells[3],
      files: parseFilesCell(cells[4] || '')
    });
  }

  return { exists: true, filePath, entries, total: entries.length };
}

export function appendMicroLogEntry(options = {}, cwd = process.cwd()) {
  const dryRun = Boolean(options.dryRun ?? options['dry-run']);
  const rawAsked = typeof options.asked === 'string' ? options.asked.trim() : '';
  const rawDone = typeof options.done === 'string' ? options.done.trim() : '';
  const refInput = typeof options.ref === 'string' ? options.ref.trim() : '';

  const gitContext = options.gitContext || inspectLogGitContext(cwd, refInput);
  if (!gitContext.ok) {
    return { ok: false, error: gitContext.error };
  }
  if (!rawAsked || !rawDone) {
    return { ok: false, error: LOG_USAGE };
  }

  const explicitFiles = normalizeFilesOption(options.files);
  const files = explicitFiles.length > 0 ? explicitFiles : gitContext.autodetectedFiles;
  const warnings = files.length === 0
    ? ['No se detectaron archivos modificados; usa --files "ruta/archivo" si deseas especificarlos.']
    : [];

  const ref = escapeMarkdownCell(refInput || gitContext.git.currentBranch || 'local').replace(/`/g, '');
  const dateSource = typeof options.date === 'string' && options.date.trim()
    ? options.date.trim()
    : formatLocalTimestamp();
  const date = escapeMarkdownCell(dateSource);
  const asked = escapeMarkdownCell(rawAsked);
  const done = escapeMarkdownCell(rawDone);
  const filesCell = files.length > 0
    ? files.map((filePath) => `\`${escapeMarkdownCell(filePath).replace(/`/g, '')}\``).join(', ')
    : EMPTY_FILES_LABEL;

  const row = `| ${date} | \`${ref}\` | ${asked} | ${done} | ${filesCell} |`;
  const logPath = path.join(cwd, 'docs', 'registro-cambios.md');
  const existed = fs.existsSync(logPath);

  if (!dryRun) {
    let baseContent = existed
      ? normalizeLf(fs.readFileSync(logPath, 'utf8'))
      : normalizeLf(readTemplate(path.join('docs', 'registro-cambios.md')));
    if (!baseContent.endsWith('\n')) baseContent += '\n';
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.writeFileSync(logPath, `${baseContent}${row}\n`, 'utf8');
  }

  return {
    ok: true,
    dryRun,
    file: logPath,
    created: !existed,
    entry: { date, ref, asked, done, files },
    row,
    warnings
  };
}

export async function runLog(flags = {}, cwd = process.cwd()) {
  const dryRun = Boolean(flags['dry-run']);
  const jsonOutput = Boolean(flags.json);
  const refInput = typeof flags.ref === 'string' ? flags.ref.trim() : '';

  const gitContext = inspectLogGitContext(cwd, refInput);
  if (!gitContext.ok) {
    return emitCommandError(gitContext.error, { json: jsonOutput });
  }

  let fields = {
    asked: typeof flags.asked === 'string' ? flags.asked.trim() : '',
    done: typeof flags.done === 'string' ? flags.done.trim() : '',
    files: typeof flags.files === 'string' ? flags.files.trim() : ''
  };

  if ((!fields.asked || !fields.done) && isInteractive({ flags })) {
    fields = await promptMissingLogFields(
      { rawAsked: fields.asked, rawDone: fields.done, rawFiles: fields.files },
      gitContext.autodetectedFiles
    );
  }

  const payload = appendMicroLogEntry(
    {
      asked: fields.asked,
      done: fields.done,
      files: fields.files,
      ref: refInput,
      date: flags.date,
      dryRun,
      gitContext
    },
    cwd
  );

  if (!payload.ok) {
    return emitCommandError(payload.error, { json: jsonOutput });
  }

  if (jsonOutput) {
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  const heading = dryRun
    ? '[dry-run] Fila de micro-cambio preparada (no se escribió el archivo):'
    : `Micro-cambio registrado en ${LOG_RELATIVE_PATH}${payload.created ? ' (archivo creado)' : ''}:`;
  console.log(renderHeader(theme, heading));
  console.log(`  ${payload.row}`);
  for (const warn of payload.warnings) {
    console.log(`  ${renderStatusLine(theme, 'WARN', warn)}`);
  }
  return 0;
}
