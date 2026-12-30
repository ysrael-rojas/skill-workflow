import path from 'node:path';

export const ALLOWED_ENV_EXAMPLES = new Set([
  '.env.example',
  '.env.prod.example',
  '.env.sample',
  '.env.template'
]);

export const SENSITIVE_EXACT_NAMES = new Set([
  'id_rsa',
  'id_ed25519',
  'credentials.json',
  'secrets.json'
]);

export const SENSITIVE_EXTENSIONS = [
  '.pem',
  '.key',
  '.keystore',
  '.jks',
  '.p12',
  '.mobileprovision'
];

export const SENSITIVE_NAME_PATTERNS = [
  { name: 'apple-auth-key', regex: /^authkey_[^/]+\.p8$/i, posix: 'authkey_[^/]+\\.p8' }
];

/**
 * Identifies files that likely contain secrets and should not be staged blindly.
 */
export function isSensitiveFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  const base = path.posix.basename(filePath.replace(/\\/g, '/')).toLowerCase();
  if (ALLOWED_ENV_EXAMPLES.has(base)) {
    return false;
  }
  if (base === '.env' || base.startsWith('.env.')) {
    return true;
  }
  if (SENSITIVE_EXTENSIONS.some((ext) => base.endsWith(ext))) {
    return true;
  }
  if (SENSITIVE_EXACT_NAMES.has(base)) {
    return true;
  }
  if (SENSITIVE_NAME_PATTERNS.some((pattern) => pattern.regex.test(base))) {
    return true;
  }
  return false;
}

/**
 * Secret detection rules for JS scanning (no global flag so .test() is stateless).
 */
export const SECRET_RULES = [
  { name: 'private-key', regex: /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/, posix: '-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----' },
  { name: 'github-classic-token', regex: /ghp_[A-Za-z0-9]{36}/, posix: 'ghp_[A-Za-z0-9]{36}' },
  { name: 'github-pat', regex: /github_pat_[A-Za-z0-9_]{20,}/, posix: 'github_pat_[A-Za-z0-9_]{20,}' },
  { name: 'github-oauth-token', regex: /gho_[A-Za-z0-9]{36}/, posix: 'gho_[A-Za-z0-9]{36}' },
  { name: 'aws-access-key', regex: /AKIA[0-9A-Z]{16}/, posix: 'AKIA[0-9A-Z]{16}' },
  { name: 'google-api-key', regex: /AIza[0-9A-Za-z_-]{35}/, posix: 'AIza[0-9A-Za-z_-]{35}' },
  { name: 'api-secret-key', regex: /sk-(proj-|ant-api03-)?[A-Za-z0-9_-]{20,}/, posix: 'sk-(proj-|ant-api03-)?[A-Za-z0-9_-]{20,}' },
  { name: 'stripe-live-key', regex: /sk_live_[0-9A-Za-z]{24,}/, posix: 'sk_live_[0-9A-Za-z]{24,}' },
  { name: 'slack-token', regex: /xox[baprs]-[0-9A-Za-z-]{10,}/, posix: 'xox[baprs]-[0-9A-Za-z-]{10,}' },
  { name: 'webhook-secret', regex: /whsec_[A-Za-z0-9]{20,}/, posix: 'whsec_[A-Za-z0-9]{20,}' },
  { name: 'npm-token', regex: /npm_[A-Za-z0-9]{20,}/, posix: 'npm_[A-Za-z0-9]{20,}' },
  // JS-only: POSIX ERE lacks \b and case-insensitive inline flags; pre-commit stays compatible with BusyBox/macOS grep.
  { name: 'jwt', regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, posix: null },
  { name: 'bearer-token', regex: /Authorization:\s*Bearer\s+[A-Za-z0-9._~+/=-]{20,}/i, posix: null },
  { name: 'uri-with-credentials', regex: /[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/, posix: '[a-zA-Z][a-zA-Z0-9+.-]*://[^/[:space:]:@]+:[^/[:space:]@]+@' }
];

/**
 * POSIX ERE pattern matching templates/githooks/pre-commit and CI secret scans.
 */
export const POSIX_SECRET_PATTERN = SECRET_RULES
  .map((rule) => rule.posix)
  .filter(Boolean)
  .join('|');

/**
 * Scans text content for potential secrets without returning the literal matched value.
 * Returns an array of { line, type } with 1-indexed line numbers.
 */
export function scanSecretsInText(content) {
  if (!content || typeof content !== 'string') {
    return [];
  }

  const findings = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i];
    if (!lineText) continue;
    for (const rule of SECRET_RULES) {
      if (rule.regex.test(lineText)) {
        findings.push({ line: i + 1, type: rule.name });
      }
    }
  }
  return findings;
}
