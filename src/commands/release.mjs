import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { WIKI_TEMPLATE_FILES } from '../constants.mjs';
import { detectProjectProfile } from '../detect.mjs';
import {
  checkGitHubBranchProtection,
  inspectBranchDivergence,
  inspectGitStatus,
  inspectWorkingTree,
  isPathIgnoredByGit,
  isSensitiveFile,
  parseGitHubRepoSlug
} from '../git.mjs';
import { normalizeLf } from '../templates.mjs';
import {
  createGuideTheme,
  detectDefaultShell,
  formatShellCommands,
  shouldUseColor
} from '../ui.mjs';
import { checkForUpdates, readJsonIfExists } from '../update-check.mjs';
import { lintProjectWiki, resolveProjectWiki } from '../wiki.mjs';

function deduplicate(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (item && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function getTrackedSensitiveFiles(cwd) {
  try {
    const out = execFileSync('git', ['ls-files'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .filter((filePath) => isSensitiveFile(filePath));
  } catch {
    return [];
  }
}

function checkSkillWorkflowRepoParity(cwd, pkg) {
  const issues = [];
  const skillMdPath = path.join(cwd, 'skills', 'skill-workflow', 'SKILL.md');
  if (fs.existsSync(skillMdPath)) {
    const skillMd = fs.readFileSync(skillMdPath, 'utf8');
    const verMatch = skillMd.match(/^\s*version:\s*"?([^"\r\n]+)"?\s*$/m);
    if (!verMatch || verMatch[1].trim() !== pkg.version) {
      issues.push(
        `SKILL.md metadata.version (${verMatch ? verMatch[1].trim() : 'ausente'}) != package.json (${pkg.version})`
      );
    }
  } else {
    issues.push('Falta skills/skill-workflow/SKILL.md');
  }

  const rootContractPath = path.join(cwd, 'CONTRACT.md');
  const skillContractPath = path.join(cwd, 'skills', 'skill-workflow', 'references', 'contract.md');
  const localContractPath = path.join(cwd, '.agents', 'rules', 'contract.md');
  if (fs.existsSync(rootContractPath)) {
    const rootNorm = normalizeLf(fs.readFileSync(rootContractPath, 'utf8'));
    if (fs.existsSync(skillContractPath)) {
      const skillNorm = normalizeLf(fs.readFileSync(skillContractPath, 'utf8'));
      if (rootNorm !== skillNorm) {
        issues.push('CONTRACT.md difiere de skills/skill-workflow/references/contract.md');
      }
    } else {
      issues.push('Falta skills/skill-workflow/references/contract.md');
    }
    if (fs.existsSync(localContractPath)) {
      const localNorm = normalizeLf(fs.readFileSync(localContractPath, 'utf8'));
      if (rootNorm !== localNorm) {
        issues.push('CONTRACT.md difiere de .agents/rules/contract.md');
      }
    }
  }

  const changelogPath = path.join(cwd, 'CHANGELOG.md');
  if (fs.existsSync(changelogPath)) {
    const changelog = fs.readFileSync(changelogPath, 'utf8');
    if (!changelog.includes(`## [${pkg.version}]`)) {
      issues.push(`CHANGELOG.md no contiene entrada para ## [${pkg.version}]`);
    }
  } else {
    issues.push('Falta CHANGELOG.md');
  }

  const wikiSkillMdPath = path.join(cwd, 'skills', 'llm-wiki', 'SKILL.md');
  if (fs.existsSync(wikiSkillMdPath)) {
    const wikiSkillMd = fs.readFileSync(wikiSkillMdPath, 'utf8');
    const verMatch = wikiSkillMd.match(/^\s*version:\s*"?([^"\r\n]+)"?\s*$/m);
    if (!verMatch || verMatch[1].trim() !== pkg.version) {
      issues.push(
        `skills/llm-wiki/SKILL.md metadata.version (${verMatch ? verMatch[1].trim() : 'ausente'}) != package.json (${pkg.version})`
      );
    }
  } else {
    issues.push('Falta skills/llm-wiki/SKILL.md');
  }

  for (const tmplName of WIKI_TEMPLATE_FILES) {
    const tmplPath = path.join(cwd, 'templates', 'wiki', tmplName);
    if (!fs.existsSync(tmplPath)) {
      issues.push(`Falta plantilla templates/wiki/${tmplName}`);
    }
  }

  return issues;
}

function runProjectTests(cwd) {
  const profile = detectProjectProfile(cwd);
  const testCmd = String(profile?.testCmd || '').trim();

  const isPlaceholder =
    !testCmd ||
    testCmd.toUpperCase() === 'N/A' ||
    /^<comando\b/i.test(testCmd) ||
    /\(o\s+configurar\b/i.test(testCmd);

  if (isPlaceholder) {
    return {
      status: 'WARN',
      detail: `No se detectó un comando de tests automático para este proyecto (${testCmd || 'N/A'}).`,
      recommendation: null
    };
  }

  const isWin = process.platform === 'win32';
  const res = isWin
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', testCmd], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      })
    : spawnSync('sh', ['-c', testCmd], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      });

  if (res.status === 0) {
    return {
      status: 'OK',
      detail: `Suite de tests (${testCmd}) pasó en verde.`,
      recommendation: null
    };
  }

  return {
    status: 'FAIL',
    detail: `${testCmd} falló (exit code ${res.status ?? 'desconocido'}). Ejecuta "${testCmd}" para ver el detalle.`,
    recommendation: testCmd
  };
}

export async function collectReleaseData(flags = {}, cwd = process.cwd()) {
  const online = Boolean(flags.online);
  const shouldRunTests = Boolean(flags['run-tests']);
  const shell = detectDefaultShell();
  const checks = [];
  const recommendations = [];

  const add = (status, name, detail, recommendation = null) => {
    checks.push({ status, name, detail });
    if (recommendation && (status === 'WARN' || status === 'FAIL')) {
      recommendations.push(recommendation);
    }
  };

  // 1. Repositorio Git y commits
  const git = inspectGitStatus(cwd);
  if (!git.gitAvailable) {
    add('FAIL', 'git-repo', 'Git no está instalado o no está disponible en PATH.');
  } else if (!git.isRepo) {
    add(
      'FAIL',
      'git-repo',
      'La carpeta no es un repositorio Git.',
      'swf init --init-git'
    );
  } else if (!git.hasCommits) {
    add(
      'FAIL',
      'git-repo',
      'El repositorio Git aún no tiene commits.',
      formatShellCommands(['git add .', 'git commit -m "chore: initial commit"'], shell)
    );
  } else {
    add('OK', 'git-repo', 'Repositorio Git válido con commits.');
  }

  // 2. Rama de origen válida (dev o hotfix/*)
  if (git.isRepo && git.hasCommits) {
    const branch = git.currentBranch;
    const isReleaseSource = branch === 'dev' || (branch && branch.startsWith('hotfix/'));
    if (isReleaseSource) {
      add('OK', 'release-branch', `Rama de origen válida: "${branch}".`);
    } else {
      add(
        'FAIL',
        'release-branch',
        `Rama activa "${branch || 'DETACHED HEAD'}" no es válida para liberar a main (usa "dev" o "hotfix/*").`,
        'git switch dev'
      );
    }

    // 2b. Alineación entre dev y main
    if (git.hasDev && git.hasMain) {
      const div = inspectBranchDivergence(cwd, 'dev', 'main');
      if (div.comparable) {
        if (div.rightAhead > 0) {
          add(
            'WARN',
            'branch-sync',
            `"${div.rightRef}" está ${div.rightAhead} commit(s) por delante de "dev"; conviene sincronizar antes o después del release.`,
            formatShellCommands(['git switch dev', `git merge ${div.rightRef}`], shell)
          );
        } else {
          add(
            'OK',
            'branch-sync',
            `"dev" incluye todos los commits de "${div.rightRef}" (${div.leftAhead} commit(s) nuevos para liberar).`
          );
        }
      }
    }

    // 3. Árbol de trabajo limpio
    const wt = inspectWorkingTree(cwd);
    if (wt.files.length === 0) {
      add('OK', 'working-tree', 'Árbol de trabajo limpio (sin cambios sin commitear).');
    } else {
      add(
        'FAIL',
        'working-tree',
        `Hay ${wt.files.length} archivo(s) con cambios sin commitear.`,
        'swf guide commit'
      );
    }

    // 4. Remoto GitHub
    if (!git.originUrl) {
      add(
        'WARN',
        'github-remote',
        'Falta remoto "origin" para abrir Pull Request en GitHub.',
        'gh repo create <nombre-repo> --private --source=. --remote=origin'
      );
    } else if (!git.isGitHubOrigin) {
      add(
        'WARN',
        'github-remote',
        `Remoto "origin" (${git.originUrl}) no apunta a GitHub.`,
        null
      );
    } else {
      add('OK', 'github-remote', `Remoto GitHub configurado: ${git.originUrl}.`);
      if (online) {
        const slug = parseGitHubRepoSlug(git.originUrl);
        const bp = checkGitHubBranchProtection(slug, 'main');
        if (bp.checked && bp.protected) {
          add('OK', 'branch-protection', `Rama "main" protegida en GitHub (${bp.source}).`);
        } else if (bp.checked && !bp.protected) {
          const settingsUrl = `https://github.com/${slug}/settings/branches`;
          add(
            'WARN',
            'branch-protection',
            'Rama "main" NO tiene Branch Protection ni Rulesets en GitHub.',
            settingsUrl
          );
        } else {
          add(
            'OK',
            'branch-protection',
            'No se pudo consultar Branch Protection (requiere gh autenticado y red; verifica manualmente en GitHub).'
          );
        }
      }
    }

    // 4b. Protección .env en .gitignore
    if (isPathIgnoredByGit(cwd, '.env')) {
      add('OK', 'gitignore-secrets', 'Archivos .env protegidos en .gitignore.');
    } else {
      add(
        'WARN',
        'gitignore-secrets',
        'El patrón ".env" no está ignorado en .gitignore (riesgo al ejecutar "git add .").',
        'swf init'
      );
    }

    // 5. Archivos sensibles trackeados
    const trackedSensitive = getTrackedSensitiveFiles(cwd);
    if (trackedSensitive.length > 0) {
      add(
        'FAIL',
        'sensitive-files',
        `Se detectaron archivos sensibles trackeados en Git: ${trackedSensitive.join(', ')}.`,
        `git rm --cached "${trackedSensitive[0]}"`
      );
    } else {
      add('OK', 'sensitive-files', 'Sin archivos sensibles (.env, *.key, *.pem) trackeados.');
    }
  }

  // 6. AGENTS.md sin placeholders
  const agentsPath = path.join(cwd, 'AGENTS.md');
  if (fs.existsSync(agentsPath)) {
    const agentsText = fs.readFileSync(agentsPath, 'utf8');
    if (/<comando\s/i.test(agentsText)) {
      add(
        'WARN',
        'agents-md',
        'AGENTS.md aún contiene placeholders <comando ...> sin completar.',
        'Revisa y completa AGENTS.md antes de liberar'
      );
    } else {
      add('OK', 'agents-md', 'AGENTS.md configurado sin placeholders.');
    }
  } else {
    add('WARN', 'agents-md', 'No se encontró AGENTS.md en la raíz del proyecto.', 'swf init');
  }

  // 7. Sincronización de versiones y contrato
  const pkg = readJsonIfExists(path.join(cwd, 'package.json'));
  const manifest = readJsonIfExists(path.join(cwd, '.agents', 'skill-workflow.json'));
  const versionIssues = [];

  if (pkg?.version && manifest?.version && pkg.name === 'skill-workflow' && pkg.version !== manifest.version) {
    versionIssues.push(
      `.agents/skill-workflow.json (${manifest.version}) != package.json (${pkg.version})`
    );
  }

  if (pkg?.name === 'skill-workflow' && pkg.version) {
    versionIssues.push(...checkSkillWorkflowRepoParity(cwd, pkg));
  }

  if (versionIssues.length > 0) {
    add(
      'FAIL',
      'version-sync',
      `Desfase detectado: ${versionIssues.join(' | ')}`,
      'npm run check'
    );
  } else {
    const updateInfo = await checkForUpdates({
      cwd,
      homeDir: flags.home,
      repoOverride: flags.repo,
      forceRefresh: online
    });
    if (updateInfo.hasAnyUpdate) {
      const rec = updateInfo.hasProjectUpdate ? 'swf update' : 'swf install-global';
      add('WARN', 'version-sync', updateInfo.message, rec);
    } else {
      add('OK', 'version-sync', 'Versiones del proyecto y contrato sincronizadas.');
    }
  }

  // 7b. Auditoría de LLM Wiki (si está activa en el proyecto)
  const resolvedWiki = resolveProjectWiki(cwd, flags.home);
  if (resolvedWiki.active) {
    const lintResult = lintProjectWiki(cwd, flags.home);
    const hasSecrets = lintResult.stats.secrets > 0 || lintResult.checks.some((c) => c.id === 'secret-detected');
    if (hasSecrets) {
      add(
        'FAIL',
        'wiki-lint',
        `Se detectaron ${lintResult.stats.secrets} posible(s) secreto(s) en la wiki.`,
        'swf wiki lint'
      );
    } else if (lintResult.checks.length > 0) {
      add(
        'WARN',
        'wiki-lint',
        `LLM Wiki con ${lintResult.checks.length} incidencia(s) no bloqueante(s) (revisa links, páginas huérfanas o obsolescencia).`,
        'swf wiki lint'
      );
    } else {
      add('OK', 'wiki-lint', `LLM Wiki (${resolvedWiki.mode}) auditada sin incidencias.`);
    }
  }

  // 8. Pruebas (opcionales con --run-tests)
  if (shouldRunTests) {
    const testResult = runProjectTests(cwd);
    add(testResult.status, 'tests', testResult.detail, testResult.recommendation);
  } else {
    add(
      'OK',
      'tests',
      'Pruebas omitidas en modo rápido (usa --run-tests para ejecutarlas ahora).'
    );
  }

  const uniqueRecommendations = deduplicate(recommendations);
  const hasFail = checks.some((c) => c.status === 'FAIL');

  return {
    ok: !hasFail,
    mode: 'release-check',
    checks,
    recommendations: uniqueRecommendations
  };
}

export async function runReleaseCheck(flags = {}, cwd = process.cwd()) {
  const jsonOutput = Boolean(flags.json);
  const { ok, mode, checks, recommendations: uniqueRecommendations } = await collectReleaseData(flags, cwd);
  const hasFail = !ok;

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok,
          mode,
          checks,
          recommendations: uniqueRecommendations
        },
        null,
        2
      )
    );
    return hasFail ? 1 : 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(theme.header('Verificación pre-release (dev → main):'));
  for (const check of checks) {
    const tag = `[${check.status}]`;
    const styledTag =
      check.status === 'OK'
        ? theme.ok(tag)
        : check.status === 'FAIL'
          ? theme.danger(tag)
          : theme.cmdAlt(tag);
    console.log(`  ${styledTag} ${check.name}: ${check.detail}`);
  }

  if (uniqueRecommendations.length > 0) {
    console.log('');
    console.log(theme.header('Comandos recomendados para corregir avisos:'));
    for (const cmd of uniqueRecommendations) {
      console.log(`  ${theme.cmd(cmd)}`);
    }
  }

  console.log('');
  if (hasFail) {
    console.log(theme.danger('Release bloqueado: corrige los ítems [FAIL] antes de abrir PR hacia main.'));
  } else {
    console.log(theme.ok('Listo para preparar Pull Request hacia main:'));
    console.log(`  ${theme.cmd('swf guide pr --base main')}`);
    console.log(
      theme.dim('  Incluye también el bloque [POST-MERGE] (tag y alineación main -> dev) para ejecutar tras el Merge en GitHub.')
    );
  }

  return hasFail ? 1 : 0;
}

export async function runRelease(flags = {}, cwd = process.cwd()) {
  return runReleaseCheck(flags, cwd);
}
