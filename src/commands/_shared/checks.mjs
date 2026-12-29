import fs from 'node:fs';
import path from 'node:path';
import {
  checkGitHubBranchProtection,
  inspectBranchDivergence,
  isEnvProtectedInRepoGitignore,
  parseGitHubRepoSlug
} from '../../git.mjs';
import { formatShellCommands, renderStatusLine } from '../../ui.mjs';
import { deduplicate } from './cli-io.mjs';

/**
 * Creates a mutable check and recommendation collector shared by doctor and release commands.
 */
export function createCheckCollector() {
  const checks = [];
  const recommendations = [];

  function add(status, name, detail, recommendation = null) {
    checks.push({ status, name, detail });
    if (Array.isArray(recommendation)) {
      for (const item of recommendation) {
        if (item) recommendations.push(item);
      }
    } else if (recommendation) {
      recommendations.push(recommendation);
    }
  }

  return {
    checks,
    recommendations,
    add,
    getUniqueRecommendations: () => deduplicate(recommendations),
    hasFail: () => checks.some((check) => check.status === 'FAIL'),
    hasWarn: () => checks.some((check) => check.status === 'WARN')
  };
}

/**
 * Adds the `branch-sync` check comparing dev vs main divergence.
 */
export function addBranchSyncCheck(collector, cwd, shell) {
  const divergence = inspectBranchDivergence(cwd, 'dev', 'main');
  if (!divergence.comparable) return;

  if (divergence.rightAhead > 0) {
    const syncCmd = formatShellCommands(
      ['git switch dev', `git merge ${divergence.rightRef}`],
      shell
    );
    collector.add(
      'WARN',
      'branch-sync',
      `Rama ${divergence.rightRef} tiene ${divergence.rightAhead} commit(s) que no están en dev (ej. hotfix sin back-merge; dev está ${divergence.leftAhead} commit(s) adelante).`,
      syncCmd
    );
  } else if (divergence.leftAhead > 0) {
    collector.add(
      'OK',
      'branch-sync',
      `dev está ${divergence.leftAhead} commit(s) adelante de ${divergence.rightRef} (sin back-merge pendiente).`
    );
  } else {
    collector.add('OK', 'branch-sync', `dev y ${divergence.rightRef} están alineadas.`);
  }
}

/**
 * Adds GitHub remote origin and optional online branch-protection checks.
 */
export function addGitHubRemoteAndProtectionChecks(collector, git, { online = false } = {}) {
  if (!git.originUrl) {
    collector.add(
      'WARN',
      'github-remote',
      'Sin remoto "origin" configurado en GitHub.',
      'gh repo create --source=. --private --push'
    );
    return;
  }

  if (!git.isGitHubOrigin) {
    collector.add('WARN', 'github-remote', `Remoto "origin" no apunta a GitHub: ${git.originUrl}`);
    return;
  }

  collector.add('OK', 'github-remote', `Remoto GitHub conectado: ${git.originUrl}`);
  if (!online) return;

  const slug = parseGitHubRepoSlug(git.originUrl);
  const protection = checkGitHubBranchProtection(slug, 'main');
  if (protection.checked && protection.protected) {
    collector.add(
      'OK',
      'branch-protection',
      `Protección activa en GitHub para "main" (${protection.source}).`
    );
  } else if (protection.checked && protection.protected === false) {
    collector.add(
      'WARN',
      'branch-protection',
      `La rama "main" en ${slug} no tiene Branch Protection ni Rulesets activos.`,
      `https://github.com/${slug}/settings/rules`
    );
  } else {
    collector.add(
      'WARN',
      'branch-protection',
      `No se pudo verificar protección de "main" en GitHub (${protection.reason}).`
    );
  }
}

/**
 * Adds the `.gitignore` secrets check scoped to the repository's own ignore rules.
 */
export function addGitignoreSecretsCheck(collector, cwd) {
  if (isEnvProtectedInRepoGitignore(cwd)) {
    collector.add('OK', 'gitignore-secrets', 'Archivos .env protegidos en .gitignore del repositorio.');
  } else {
    collector.add(
      'WARN',
      'gitignore-secrets',
      'El patrón ".env" no está protegido en .gitignore del repositorio (riesgo al ejecutar "git add .").',
      'swf init'
    );
  }
}

/**
 * Adds the `agents-md` check ensuring AGENTS.md exists and has no unfilled placeholders.
 */
export function addAgentsPlaceholderCheck(collector, cwd, { missingDetail, placeholderDetail, placeholderRec } = {}) {
  const agentsPath = path.join(cwd, 'AGENTS.md');
  if (!fs.existsSync(agentsPath)) {
    collector.add(
      'WARN',
      'agents-md',
      missingDetail || 'Falta AGENTS.md en la raíz del proyecto.',
      'swf init'
    );
    return;
  }
  const content = fs.readFileSync(agentsPath, 'utf8');
  if (/<comando\s/i.test(content)) {
    collector.add(
      'WARN',
      'agents-md',
      placeholderDetail || 'AGENTS.md contiene placeholders <comando ...> sin completar.',
      placeholderRec || 'Revisa y completa AGENTS.md'
    );
    return;
  }
  collector.add('OK', 'agents-md', 'AGENTS.md configurado sin placeholders.');
}

/**
 * Renders check results and deduplicated suggested commands consistently for doctor and release.
 */
export function renderChecksAndRecommendations(checks, recommendations, theme) {
  const lines = [];
  for (const check of checks) {
    lines.push(`  ${renderStatusLine(theme, check.status, `${check.name}: ${check.detail}`)}`);
  }
  if (Array.isArray(recommendations) && recommendations.length > 0) {
    lines.push('');
    lines.push(`  ${theme.suggestBold('Comandos recomendados para corregir avisos:')}`);
    for (const item of recommendations) {
      const isCommand = /^(swf |git |gh |npm )/.test(item);
      lines.push(`    - ${isCommand ? theme.cmdAlt(item) : item}`);
    }
  }
  return lines;
}
