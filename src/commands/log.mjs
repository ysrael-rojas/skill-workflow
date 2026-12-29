import fs from 'node:fs';
import path from 'node:path';
import { inspectGitStatus, inspectWorkingTree } from '../git.mjs';
import { askText, isInteractive } from '../prompt.mjs';
import { normalizeLf, readTemplate } from '../templates.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';

function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatLocalTimestamp(date = new Date()) {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hour = pad2(date.getHours());
  const minute = pad2(date.getMinutes());
  return `${year}-${month}-${day} ${hour}:${minute}`;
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

export function readMicroLogEntries(cwd = process.cwd()) {
  const filePath = path.join(cwd, 'docs', 'registro-cambios.md');
  if (!fs.existsSync(filePath)) {
    return {
      exists: false,
      filePath,
      entries: [],
      total: 0
    };
  }
  const content = normalizeLf(fs.readFileSync(filePath, 'utf8'));
  const lines = content.split('\n');
  const entries = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    const cells = splitMarkdownRow(trimmed);
    if (cells.length < 5) continue;
    // Skip header, separator and template placeholder rows
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    if (/^fecha/i.test(cells[0]) && /^rama/i.test(cells[1])) continue;
    if (cells[0] === 'YYYY-MM-DD HH:mm' && cells[2].includes('<solicitud original>')) continue;
    const filesRaw = cells[4] || '';
    const files = filesRaw === '(sin archivos detectados)'
      ? []
      : filesRaw
          .split(',')
          .map((item) => item.trim().replace(/^`|`$/g, ''))
          .filter(Boolean);
    entries.push({
      date: cells[0],
      ref: cells[1].replace(/^`|`$/g, ''),
      asked: cells[2],
      done: cells[3],
      files
    });
  }
  return {
    exists: true,
    filePath,
    entries,
    total: entries.length
  };
}

export function appendMicroLogEntry(options = {}, cwd = process.cwd()) {
  const dryRun = Boolean(options.dryRun ?? options['dry-run']);
  const rawAsked = typeof options.asked === 'string' ? options.asked.trim() : '';
  const rawDone = typeof options.done === 'string' ? options.done.trim() : '';
  const rawFiles = Array.isArray(options.files)
    ? options.files.map((item) => String(item).trim()).filter(Boolean).join(',')
    : typeof options.files === 'string'
      ? options.files.trim()
      : '';

  const git = inspectGitStatus(cwd);
  const refInput = typeof options.ref === 'string' ? options.ref.trim() : '';
  if (!refInput && (git.currentBranch === 'main' || git.currentBranch === 'master')) {
    return {
      ok: false,
      error: `Prohibido registrar micro-cambios directamente en "${git.currentBranch}". Cambia a "dev" antes de registrar micro-cambios (o pasa --ref si es retroactivo).`
    };
  }

  let autodetectedFiles = [];
  if (git.isRepo) {
    const wt = inspectWorkingTree(cwd);
    autodetectedFiles = [...new Set(wt.files.map((f) => f.path.replace(/\\/g, '/')))].filter(
      (filePath) => filePath !== 'docs/registro-cambios.md'
    );
  }

  if (!rawAsked || !rawDone) {
    return {
      ok: false,
      error: 'Uso: swf log --asked "<qué se pidió>" --done "<qué se hizo y verificación>" [--files "a,b"] [--ref rama] [--dry-run]'
    };
  }

  const ref = escapeMarkdownCell(refInput || git.currentBranch || 'local').replace(/`/g, '');
  const date = escapeMarkdownCell(
    typeof options.date === 'string' && options.date.trim()
      ? options.date.trim()
      : formatLocalTimestamp()
  );

  let files = [];
  const warnings = [];
  if (rawFiles) {
    files = rawFiles
      .split(',')
      .map((item) => item.trim().replace(/\\/g, '/'))
      .filter(Boolean);
  } else {
    files = autodetectedFiles;
  }

  if (files.length === 0) {
    warnings.push('No se detectaron archivos modificados; usa --files "ruta/archivo" si deseas especificarlos.');
  }

  const asked = escapeMarkdownCell(rawAsked);
  const done = escapeMarkdownCell(rawDone);
  const filesCell =
    files.length > 0
      ? files.map((filePath) => `\`${escapeMarkdownCell(filePath).replace(/`/g, '')}\``).join(', ')
      : '(sin archivos detectados)';

  const row = `| ${date} | \`${ref}\` | ${asked} | ${done} | ${filesCell} |`;
  const logPath = path.join(cwd, 'docs', 'registro-cambios.md');
  const existed = fs.existsSync(logPath);

  if (!dryRun) {
    let baseContent = existed
      ? normalizeLf(fs.readFileSync(logPath, 'utf8'))
      : normalizeLf(readTemplate(path.join('docs', 'registro-cambios.md')));
    if (!baseContent.endsWith('\n')) {
      baseContent += '\n';
    }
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
  let rawAsked = typeof flags.asked === 'string' ? flags.asked.trim() : '';
  let rawDone = typeof flags.done === 'string' ? flags.done.trim() : '';
  let rawFiles = typeof flags.files === 'string' ? flags.files.trim() : '';

  const fail = (error) => {
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: false, error }, null, 2));
    } else {
      console.error(error);
    }
    return 1;
  };

  const git = inspectGitStatus(cwd);
  const refInput = typeof flags.ref === 'string' ? flags.ref.trim() : '';
  if (!refInput && (git.currentBranch === 'main' || git.currentBranch === 'master')) {
    return fail(
      `Prohibido registrar micro-cambios directamente en "${git.currentBranch}". Cambia a "dev" antes de registrar micro-cambios (o pasa --ref si es retroactivo).`
    );
  }

  let autodetectedFiles = [];
  if (git.isRepo) {
    const wt = inspectWorkingTree(cwd);
    autodetectedFiles = [...new Set(wt.files.map((f) => f.path.replace(/\\/g, '/')))].filter(
      (filePath) => filePath !== 'docs/registro-cambios.md'
    );
  }

  if ((!rawAsked || !rawDone) && isInteractive({ flags })) {
    if (!rawAsked) {
      rawAsked = await askText('¿Qué se pidió implementar?', { required: true });
    }
    if (!rawDone) {
      rawDone = await askText('¿Qué se hizo realmente y cómo se verificó?', { required: true });
    }
    if (!rawFiles) {
      const confirmedFiles = await askText('Archivos modificados (separados por coma)', {
        defaultValue: autodetectedFiles.join(',')
      });
      rawFiles = confirmedFiles.trim();
    }
  }

  const payload = appendMicroLogEntry(
    {
      asked: rawAsked,
      done: rawDone,
      files: rawFiles,
      ref: refInput,
      date: flags.date,
      dryRun
    },
    cwd
  );

  if (!payload.ok) {
    return fail(payload.error);
  }

  const existed = !payload.created;
  const { row, warnings } = payload;

  if (jsonOutput) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    const theme = createGuideTheme(shouldUseColor(flags));
    console.log(
      renderHeader(
        theme,
        dryRun
          ? '[dry-run] Fila de micro-cambio preparada (no se escribió el archivo):'
          : `Micro-cambio registrado en docs/registro-cambios.md${existed ? '' : ' (archivo creado)'}:`
      )
    );
    console.log(`  ${row}`);
    for (const warn of warnings) {
      console.log(`  ${renderStatusLine(theme, 'WARN', warn)}`);
    }
  }

  return 0;
}
