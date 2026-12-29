import { createGuideTheme, shouldUseColor } from './colors.mjs';

export { createGuideTheme, shouldUseColor };

const BADGE_STYLES = {
  OK: 'ok',
  SAFE: 'ok',
  WARN: 'cmd',
  FAIL: 'danger',
  SKIP: 'dim'
};

const BOX_BORDER = '──────────────────────────────────────────────────────────────────';

/**
 * Renders a titled section header banner.
 */
export function renderHeader(theme, title, subtitle = '') {
  const heading = theme.header(title);
  if (!subtitle) {
    return heading;
  }
  return `${heading}\n${theme.dim(subtitle)}`;
}

/**
 * Renders a boxed header banner matching guide/status/commands styling.
 */
export function renderBoxBanner(theme, titleLines = []) {
  const lines = [theme.border(`╭${BOX_BORDER}`)];
  for (const line of titleLines) {
    lines.push(`${theme.border('│')} ${line}`);
  }
  lines.push(theme.border(`╰${BOX_BORDER}`));
  return lines.join('\n');
}

/**
 * Renders a subtle inline section divider label.
 */
export function renderSectionDivider(theme, label) {
  return theme.border(`├─ [${label}]`);
}

/**
 * Renders a compact section label.
 */
export function renderSection(theme, label) {
  return theme.suggestBold(label);
}

/**
 * Renders a colored status badge (OK, WARN, FAIL, SKIP, SAFE).
 */
export function renderBadge(theme, status) {
  const key = String(status || '').trim().toUpperCase();
  const label = key || 'INFO';
  const token = `[${label}]`;
  const styleKey = BADGE_STYLES[key] || 'dim';
  const styleFn = typeof theme[styleKey] === 'function' ? theme[styleKey] : theme.dim;
  return styleFn(token);
}

/**
 * Renders a single status line prefixed by its badge.
 */
export function renderStatusLine(theme, status, message) {
  return `${renderBadge(theme, status)} ${message}`;
}

/**
 * Renders a recommended next step with optional copy-pasteable commands.
 */
export function renderNextStep(theme, reason, commands = []) {
  const lines = [`${theme.suggestBold('Siguiente paso:')} ${reason}`];
  if (Array.isArray(commands)) {
    for (const cmd of commands) {
      if (cmd) {
        lines.push(`  ${theme.cmd(cmd)}`);
      }
    }
  }
  return lines.join('\n');
}

/**
 * Detects the default interactive shell syntax ('ps' or 'bash').
 */
export function detectDefaultShell(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    if (env?.MSYSTEM) {
      return 'bash';
    }
    if (typeof env?.SHELL === 'string' && /(?:^|[/\\])(?:bash|sh|zsh)(?:\.exe)?$/i.test(env.SHELL)) {
      return 'bash';
    }
    return 'ps';
  }
  return 'bash';
}

/**
 * Formats an ordered list of shell commands as a single chained line.
 */
export function formatShellCommands(commands, shell = detectDefaultShell()) {
  if (!Array.isArray(commands)) return '';
  const cleaned = commands.map((cmd) => String(cmd ?? '').trim()).filter(Boolean);
  if (cleaned.length === 0) return '';
  const separator = shell === 'ps' ? '; ' : ' && ';
  return cleaned.join(separator);
}
