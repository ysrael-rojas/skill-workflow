import { detectDefaultShell } from '../ui.mjs';

const POWERSHELL_NAMES = new Set(['ps', 'powershell', 'pwsh']);
const BASH_NAMES = new Set(['bash', 'sh', 'zsh']);

/**
 * Resolves target shell syntax ('ps' for PowerShell or 'bash' for POSIX shells).
 */
export function resolveShell(flagShell, platform = process.platform, env = process.env) {
  if (typeof flagShell === 'string') {
    const normalized = flagShell.trim().toLowerCase();
    if (POWERSHELL_NAMES.has(normalized)) return 'ps';
    if (BASH_NAMES.has(normalized)) return 'bash';
  }
  return detectDefaultShell(platform, env);
}

/**
 * Quotes a single command-line argument safely for PowerShell or Bash.
 */
export function quoteArg(value, shell = 'ps') {
  const text = String(value ?? '').replace(/[\r\n]+/g, ' ');
  if (shell === 'bash') {
    return `'${text.replace(/'/g, `'\\''`)}'`;
  }
  return `'${text.replace(/'/g, "''")}'`;
}

/**
 * Quotes a file path argument only when it contains characters needing shell quoting.
 */
export function quotePathArg(filePath, shell = 'ps') {
  if (/^[A-Za-z0-9_./\\:-]+$/.test(filePath)) {
    return filePath;
  }
  return quoteArg(filePath, shell);
}

/**
 * Encodes a Git branch name segment-by-segment for GitHub compare URLs.
 */
export function encodeBranchForCompareUrl(branch) {
  return String(branch ?? '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}
