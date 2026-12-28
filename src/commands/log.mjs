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

  if (!rawAsked || !rawDone) {
    return fail(
      'Uso: swf log --asked "<qué se pidió>" --done "<qué se hizo y verificación>" [--files "a,b"] [--ref rama] [--dry-run]'
    );
  }

  const ref = escapeMarkdownCell(refInput || git.currentBranch || 'local').replace(/`/g, '');
  const date = escapeMarkdownCell(
    typeof flags.date === 'string' && flags.date.trim()
      ? flags.date.trim()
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

  const payload = {
    ok: true,
    dryRun,
    file: logPath,
    created: !existed,
    entry: { date, ref, asked, done, files },
    row,
    warnings
  };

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
