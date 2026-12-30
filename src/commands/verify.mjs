import { PACKAGE_VERSION } from '../constants.mjs';
import { inspectGitStatus } from '../git.mjs';
import {
  createGuideTheme,
  renderBoxBanner,
  renderNextStep,
  renderSectionDivider,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';
import {
  classifyDiffRisk,
  readVerifyCache,
  resolveDiffBaseRef,
  runVerifyCommands,
  scanDiff,
  writeVerifyCache
} from '../verify.mjs';
import { emitCommandError } from './_shared/cli-io.mjs';
import { readProjectManifest } from './_shared/project-files.mjs';

function parseTimeoutFlag(rawTimeout) {
  if (rawTimeout === undefined) return { ok: true, value: undefined };
  const parsed = Number(rawTimeout);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return {
      ok: false,
      error: `Valor inválido para --timeout ("${rawTimeout}"). Usa un entero positivo en milisegundos.`
    };
  }
  return { ok: true, value: parsed };
}

function summarizeCommandStatuses(checks) {
  const summary = { ok: 0, fail: 0, skip: 0, notRun: 0 };
  for (const check of checks) {
    if (check.status === 'OK') summary.ok += 1;
    else if (check.status === 'FAIL') summary.fail += 1;
    else if (check.status === 'SKIP') summary.skip += 1;
    else summary.notRun += 1;
  }
  return summary;
}

export function collectVerifyData(flags = {}, cwd = process.cwd()) {
  const diffOnly = Boolean(flags['diff-only']);
  const noCache = Boolean(flags['no-cache']);
  const manifestState = readProjectManifest(cwd);
  const manifest = manifestState.status === 'ok' ? manifestState.data : null;
  const git = inspectGitStatus(cwd);
  const branch = git.isRepo ? (git.currentBranch || 'DETACHED HEAD') : null;
  const baseRef = git.isRepo ? resolveDiffBaseRef(cwd, flags.base || null) : null;

  const diff = git.isRepo ? scanDiff({ cwd, baseRef }) : null;
  const risk = git.isRepo
    ? classifyDiffRisk({ cwd, baseRef, files: diff.files, findings: diff.findings })
    : { tier: 0, label: 'low', policySource: 'builtin', reasons: ['Carpeta sin Git.'] };

  const commandRun = runVerifyCommands({
    cwd,
    manifest,
    diffOnly,
    timeoutMs: flags.timeout !== undefined ? Number(flags.timeout) : undefined
  });

  const findings = diff ? diff.findings : [];
  const hasCommandFail = commandRun.checks.some((check) => check.status === 'FAIL');
  const hasFindingFail = findings.some((finding) => finding.level === 'FAIL');
  const ok = !hasCommandFail && !hasFindingFail;
  const commandSummary = summarizeCommandStatuses(commandRun.checks);

  let cache = null;
  if (git.isRepo) {
    if (!diffOnly && !noCache) {
      const written = writeVerifyCache(cwd, { ok, tier: risk.tier, commandSummary });
      cache = written ? { fresh: true, status: ok ? 'OK' : 'FAIL', record: written.record } : null;
    } else {
      cache = readVerifyCache(cwd);
    }
  }

  return {
    ok,
    mode: diffOnly ? 'diff-only' : 'full',
    branch,
    baseRef,
    tier: risk.tier,
    risk,
    budget: diff ? diff.budget : null,
    commandSource: commandRun.source,
    timeoutMs: commandRun.timeoutMs,
    commands: commandRun.checks,
    commandSummary,
    findings,
    cache
  };
}

function renderVerifyOutput(result, theme) {
  const titleLines = [
    `${theme.header(`QUALITY GATE · skill-workflow (swf verify) v${PACKAGE_VERSION}`)}`,
    `Modo: ${result.mode} | Rama: ${result.branch || 'sin Git'} | Base: ${result.baseRef || 'N/A'} | Tier: ${result.tier} (${result.risk.label})`
  ];
  console.log(renderBoxBanner(theme, titleLines));
  console.log('');

  console.log(renderSectionDivider(theme, 'COMANDOS'));
  for (const check of result.commands) {
    const badge = check.status === 'NOT_RUN' ? 'NOT RUN' : check.status;
    const cmdLabel = check.command ? ` (${check.command})` : '';
    console.log(`  ${renderStatusLine(theme, badge, `${check.name}${cmdLabel}: ${check.summary}`)}`);
  }
  console.log('');

  console.log(renderSectionDivider(theme, 'DIFF Y RIESGO'));
  console.log(`  Política de riesgo: ${result.risk.policySource} → Tier ${result.tier} (${result.risk.label})`);
  if (result.budget) {
    console.log(
      `  Alcance: ${result.budget.filesChanged} archivo(s) | +${result.budget.linesAdded} / -${result.budget.linesRemoved} (${result.budget.totalLines}/${result.budget.maxDiffLines} líneas)`
    );
  }
  for (const reason of result.risk.reasons) {
    console.log(`  ${theme.dim(`- ${reason}`)}`);
  }
  console.log('');

  if (result.findings.length > 0) {
    console.log(renderSectionDivider(theme, 'HALLAZGOS DIFF'));
    for (const finding of result.findings) {
      console.log(`  ${renderStatusLine(theme, finding.level, `[${finding.id}] ${finding.message}`)}`);
    }
    console.log('');
  }

  if (result.ok) {
    const msg = result.mode === 'diff-only'
      ? 'Análisis de diff completado sin bloqueos (comandos en NOT RUN).'
      : 'Quality Gate en verde y evidencia guardada en .git/swf-verify-last.json.';
    console.log(renderNextStep(theme, msg, result.mode === 'diff-only' ? ['swf verify'] : ['swf status']));
    return;
  }
  console.log(theme.danger('Verify bloqueado: corrige los ítems [FAIL] y vuelve a ejecutar "swf verify".'));
}

export async function runVerify(flags = {}, cwd = process.cwd()) {
  const timeoutParsed = parseTimeoutFlag(flags.timeout);
  if (!timeoutParsed.ok) {
    return emitCommandError(timeoutParsed.error, { json: Boolean(flags.json) });
  }

  const normalizedFlags = timeoutParsed.value !== undefined
    ? { ...flags, timeout: timeoutParsed.value }
    : flags;
  const result = collectVerifyData(normalizedFlags, cwd);

  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  renderVerifyOutput(result, theme);
  return result.ok ? 0 : 1;
}
