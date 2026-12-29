import { inspectGitStatus, inspectWorkingTree } from '../../git.mjs';
import { askChoice, askText, isInteractive } from '../../prompt.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderStatusLine,
  shouldUseColor
} from '../../ui.mjs';
import {
  addWikiGotcha,
  resolveWikiGotcha,
  reviewProjectWiki
} from '../../wiki.mjs';
import { VALID_GOTCHA_TYPE_SET, emitError, emitJson } from './shared.mjs';

const MAX_DEFAULT_GIT_SOURCES = 5;

const GOTCHA_TYPE_CHOICES = [
  { value: 'gotcha', label: 'gotcha (comportamiento inesperado o trampa técnica)' },
  { value: 'contradiction', label: 'contradiction (docs/reglas vs código real)' },
  { value: 'friction', label: 'friction (paso repetitivo o dolor de DX)' }
];

export function handleWikiReview(flags, cwd) {
  const type = flags.type !== undefined ? String(flags.type).trim().toLowerCase() : null;
  if (type !== null && !VALID_GOTCHA_TYPE_SET.has(type)) {
    emitError(flags, `Tipo inválido "${flags.type}". Usa --type gotcha, contradiction o friction.`);
    return 1;
  }

  const result = reviewProjectWiki(cwd, flags.home, { type, all: Boolean(flags.all) });
  if (!result.ok) {
    emitError(flags, result.error || 'No hay una wiki activa en este proyecto.');
    return 1;
  }

  if (flags.json) {
    emitJson(result);
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  if (result.disabled) {
    console.log(renderHeader(theme, 'Revisión LLM Wiki:'));
    console.log(`  ${renderStatusLine(theme, 'WARN', 'La wiki está pausada (enabled: false).')}`);
    console.log('');
    console.log(renderNextStep(theme, 'Reactiva la wiki para revisar gotchas.', ['swf wiki on']));
    return 0;
  }

  console.log(renderHeader(theme, `Revisión LLM Wiki (${result.items.length}/${result.total} ítem(s)):`));
  console.log('');
  console.log(result.prompt);
  return 0;
}

async function promptMissingGotchaFields(cwd, initial) {
  const fields = { ...initial };
  if (!fields.title) {
    fields.title = await askText('Título del gotcha/fricción', { required: true });
  }
  if (fields.type === null) {
    fields.type = await askChoice('Tipo de entrada:', GOTCHA_TYPE_CHOICES, { defaultValue: 'gotcha' });
  }
  if (!fields.detail) {
    fields.detail = await askText('Detalle e impacto', { required: true });
  }
  if (!fields.sources) {
    const git = inspectGitStatus(cwd);
    const modified = git.isRepo
      ? inspectWorkingTree(cwd).files.map((f) => f.path.replace(/\\/g, '/')).slice(0, MAX_DEFAULT_GIT_SOURCES)
      : [];
    fields.sources = await askText('Fuentes (rutas separadas por coma, opcional)', {
      defaultValue: modified.join(',')
    });
  }
  return fields;
}

export async function handleWikiAdd(flags, cwd) {
  const dryRun = Boolean(flags['dry-run']);
  let fields = {
    title: typeof flags.title === 'string' ? flags.title.trim() : '',
    detail: typeof flags.detail === 'string' ? flags.detail.trim() : '',
    type: flags.type !== undefined ? String(flags.type).trim().toLowerCase() : null,
    sources: typeof flags.sources === 'string' ? flags.sources : ''
  };

  if (isInteractive({ flags }) && (!fields.title || !fields.detail)) {
    fields = await promptMissingGotchaFields(cwd, fields);
  }

  const result = addWikiGotcha({
    cwd,
    homeDir: flags.home,
    title: fields.title,
    type: fields.type || 'gotcha',
    detail: fields.detail,
    sources: fields.sources,
    dryRun
  });

  if (!result.ok) {
    emitError(flags, result.error, result.secrets ? { secrets: result.secrets } : null);
    return 1;
  }

  if (flags.json) {
    emitJson(result);
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(
    renderHeader(
      theme,
      dryRun
        ? `[dry-run] Entrada [${result.id}] preparada (no se escribió en disco).`
        : `Entrada [${result.id}] registrada en gotchas.md.`
    )
  );
  console.log(`  ${renderStatusLine(theme, 'OK', `[${result.id}] ${result.title} (${result.type})`)}`);
  if (result.sources.length > 0) {
    console.log(`  ${theme.dim(`Fuentes: ${result.sources.join(', ')}`)}`);
  }
  console.log('');
  console.log(
    renderNextStep(theme, 'Consulta o resuelve la entrada cuando corresponda.', [
      'swf wiki review',
      `swf wiki resolve ${result.id} --note "..."`
    ])
  );
  return 0;
}

export function handleWikiResolve(flags, cwd, extraArg) {
  const dryRun = Boolean(flags['dry-run']);
  const id = (extraArg || (typeof flags.id === 'string' ? flags.id : '')).trim();
  const status = flags.status !== undefined ? String(flags.status).trim().toLowerCase() : 'resolved';
  const note = typeof flags.note === 'string' ? flags.note : '';

  if (!id) {
    emitError(flags, 'Uso: swf wiki resolve <G-NNN> [--status resolved|promoted] [--note "<nota>"]');
    return 1;
  }

  const result = resolveWikiGotcha({ cwd, homeDir: flags.home, id, status, note, dryRun });
  if (!result.ok) {
    emitError(flags, result.error, result.secrets ? { secrets: result.secrets } : null);
    return 1;
  }

  if (flags.json) {
    emitJson(result);
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(
    renderHeader(
      theme,
      dryRun
        ? `[dry-run] Entrada [${result.id}] sería marcada como ${result.status}.`
        : `Entrada [${result.id}] marcada como ${result.status}.`
    )
  );
  console.log(`  ${renderStatusLine(theme, 'OK', result.title)}`);
  if (result.note) {
    console.log(`  ${theme.dim(`Nota: ${result.note}`)}`);
  }
  return 0;
}
