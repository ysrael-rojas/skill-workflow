const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[90m',
  magenta: '\x1b[95m',
  boldMagenta: '\x1b[1;95m',
  gold: '\x1b[1;33m',
  brightGold: '\x1b[1;93m',
  cyan: '\x1b[96m',
  boldCyan: '\x1b[1;96m',
  red: '\x1b[1;91m',
  green: '\x1b[1;92m'
};

const ANSI_PATTERN = /\x1b\[[0-9;]*m/g;

/**
 * Removes ANSI escape sequences from a string.
 */
export function stripAnsi(text) {
  return String(text ?? '').replace(ANSI_PATTERN, '');
}

/**
 * Resolves whether ANSI colors should be enabled for terminal output.
 */
export function shouldUseColor(flags = {}, stream = process.stdout) {
  if (flags.json || flags['no-color']) {
    return false;
  }
  if (flags.color) {
    return true;
  }
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '') {
    return false;
  }
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== '0' && process.env.FORCE_COLOR !== '') {
    return true;
  }
  return Boolean(stream && stream.isTTY);
}

/**
 * Builds the dedicated color theme for the `guide` command.
 */
export function createGuideTheme(enabled = true) {
  const wrap = (code) => (text) => {
    const value = String(text ?? '');
    return enabled ? `${code}${value}${ANSI.reset}` : value;
  };

  return {
    enabled: Boolean(enabled),
    badge: wrap(ANSI.boldMagenta),
    header: wrap(ANSI.boldMagenta),
    border: wrap(ANSI.magenta),
    cmd: wrap(ANSI.brightGold),
    cmdAlt: wrap(ANSI.gold),
    suggest: wrap(ANSI.cyan),
    suggestBold: wrap(ANSI.boldCyan),
    danger: wrap(ANSI.red),
    ok: wrap(ANSI.green),
    dim: wrap(ANSI.dim),
    bold: wrap(ANSI.bold),
    stripAnsi
  };
}
