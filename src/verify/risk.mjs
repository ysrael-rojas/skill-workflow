import { runGitReadOnly } from '../git.mjs';
import { CODE_FILE_REGEX, TEST_FILE_REGEX } from './diff-scanner.mjs';

const TIER_LABELS = ['low', 'standard', 'high'];
const MAX_RULE_PATTERN_LEN = 200;

const TIER_2_BUILTIN_PATTERNS = [
  { regex: /(?:^|\/)(?:migrations|prisma|drizzle)(?:\/|$)/i, reason: 'Cambios en migraciones o esquema de BD.' },
  { regex: /\.sql$/i, reason: 'Cambios en archivos SQL.' },
  { regex: /(?:^|\/|[-_])(?:auth|security|permission|rbac|jwt|oauth)(?:$|\/|[-_.])/i, reason: 'Cambios en autenticación, permisos o seguridad.' },
  { regex: /^\.github\/workflows\//i, reason: 'Cambios en pipelines CI/CD.' },
  { regex: /(?:^|\/)(?:Dockerfile|docker-compose\.ya?ml|compose\.ya?ml)$/i, reason: 'Cambios en contenedores/infraestructura.' },
  { regex: /^\.githooks\//i, reason: 'Cambios en hooks de protección Git.' },
  { regex: /(?:^|\/)(?:CONTRACT\.md|\.agents\/rules\/contract\.md)$/i, reason: 'Cambios en Capa A (contrato universal).' },
  { regex: /(?:^|\/)(?:package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|Cargo\.toml|go\.mod|go\.sum|poetry\.lock|pyproject\.toml)$/i, reason: 'Cambios en dependencias o lockfiles.' }
];

const TIER_1_CONFIG_EXT_REGEX = /\.(?:sh|ps1|json|yml|yaml|toml|html|css)$/i;

function isSafeRegexPattern(pattern) {
  if (typeof pattern !== 'string' || !pattern || pattern.length > MAX_RULE_PATTERN_LEN) {
    return false;
  }
  // Reject backreferences and lookarounds to avoid pathological patterns in custom policy rules.
  if (/\\[1-9]|\(\?[=!<]/.test(pattern)) {
    return false;
  }
  return true;
}

function compileCustomRules(rawRules) {
  if (!Array.isArray(rawRules)) return [];
  const rules = [];
  for (const item of rawRules) {
    if (!item || typeof item !== 'object') continue;
    const tier = Number(item.tier);
    if (![0, 1, 2].includes(tier)) continue;
    if (!isSafeRegexPattern(item.path)) continue;
    try {
      rules.push({
        tier,
        regex: new RegExp(item.path, 'i'),
        reason: typeof item.reason === 'string' && item.reason.trim()
          ? item.reason.trim()
          : `Regla personalizada de rama base (Tier ${tier}).`
      });
    } catch {
      // Skip invalid regex entries without aborting verification.
    }
  }
  return rules;
}

/**
 * Reads risk policy exclusively from the base branch so feature branches cannot downgrade their own risk tier.
 */
export function readTrustedRiskPolicyFromBase(cwd, baseRef) {
  if (!baseRef) {
    return { source: 'builtin', rules: [] };
  }
  const res = runGitReadOnly(cwd, ['show', `${baseRef}:.agents/skill-workflow.json`]);
  if (!res.ok || !res.stdout) {
    return { source: 'builtin', rules: [] };
  }
  try {
    const parsed = JSON.parse(res.stdout);
    const rules = compileCustomRules(parsed?.verify?.riskRules);
    return rules.length > 0
      ? { source: `base-ref:${baseRef}`, rules }
      : { source: 'builtin', rules: [] };
  } catch {
    return { source: 'builtin', rules: [] };
  }
}

function classifySingleFile(filePath, customRules) {
  let tier = 0;
  const reasons = [];

  for (const rule of customRules) {
    if (!rule.regex.test(filePath)) continue;
    if (rule.tier > tier) tier = rule.tier;
    reasons.push(`${filePath}: ${rule.reason}`);
  }

  for (const rule of TIER_2_BUILTIN_PATTERNS) {
    if (!rule.regex.test(filePath)) continue;
    tier = 2;
    reasons.push(`${filePath}: ${rule.reason}`);
    break;
  }

  if (tier < 1 && (CODE_FILE_REGEX.test(filePath) || TEST_FILE_REGEX.test(filePath) || TIER_1_CONFIG_EXT_REGEX.test(filePath))) {
    tier = 1;
  }

  return { tier, reasons };
}

export function classifyDiffRisk({ cwd, baseRef = null, files = [], findings = [] }) {
  const policy = readTrustedRiskPolicyFromBase(cwd, baseRef);
  if (files.length === 0) {
    return { tier: 0, label: TIER_LABELS[0], policySource: policy.source, reasons: ['Sin cambios en el diff.'] };
  }

  let maxTier = 0;
  const reasons = [];

  for (const file of files) {
    const result = classifySingleFile(file.path, policy.rules);
    if (result.tier > maxTier) maxTier = result.tier;
    reasons.push(...result.reasons);
  }

  const hasSecretFinding = findings.some((f) => f.id === 'secret-detected' || f.id === 'sensitive-file');
  if (hasSecretFinding) {
    maxTier = 2;
    reasons.push('Secuencia o archivo sensible detectado en el diff (floor Tier 2).');
  }

  if (reasons.length === 0) {
    reasons.push(
      maxTier === 0
        ? 'Solo documentación o archivos de bajo riesgo.'
        : 'Cambios en código, tests o configuración estándar.'
    );
  }

  return {
    tier: maxTier,
    label: TIER_LABELS[maxTier] || 'standard',
    policySource: policy.source,
    reasons: [...new Set(reasons)].slice(0, 12)
  };
}
