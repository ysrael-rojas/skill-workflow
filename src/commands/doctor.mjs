import fs from 'node:fs';
import path from 'node:path';
import { PACKAGE_VERSION, getGlobalPaths } from '../constants.mjs';
import {
  checkGitHubBranchProtection,
  inspectBranchDivergence,
  inspectGitStatus,
  isPathIgnoredByGit,
  parseGitHubRepoSlug
} from '../git.mjs';
import {
  createGuideTheme,
  detectDefaultShell,
  formatShellCommands,
  shouldUseColor
} from '../ui.mjs';
import { checkForUpdates, readJsonIfExists } from '../update-check.mjs';
import {
  lintProjectWiki,
  listOrphanedRegistryEntries,
  resolveProjectWiki
} from '../wiki.mjs';
import { runReleaseCheck } from './release.mjs';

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

export async function collectDoctorData(flags = {}, cwd = process.cwd()) {
  const online = Boolean(flags.online);
  const shell = detectDefaultShell();
  const paths = getGlobalPaths(flags.home);
  const checks = [];
  const recommendations = [];

  const add = (status, name, detail, recommendation = null) => {
    checks.push({ status, name, detail });
    if (recommendation && (status === 'WARN' || status === 'FAIL')) {
      if (Array.isArray(recommendation)) {
        recommendations.push(...recommendation);
      } else {
        recommendations.push(recommendation);
      }
    }
  };

  // 1. Git y ramas
  const git = inspectGitStatus(cwd);
  if (!git.gitAvailable) {
    add('FAIL', 'git', 'Git no está instalado o no está disponible en PATH.');
  } else if (!git.isRepo) {
    add(
      'FAIL',
      'git-repo',
      'La carpeta no es un repositorio Git. Ejecuta "git init -b main" o "skill-workflow init --init-git".',
      'swf init --init-git'
    );
  } else {
    add('OK', 'git-repo', 'Repositorio Git detectado.');

    if (!git.hasCommits) {
      add(
        'WARN',
        'git-commits',
        'El repo aún no tiene commits; crea el primer commit y luego la rama "dev".',
        formatShellCommands(['git add .', 'git commit -m "chore: initial commit"'], shell)
      );
    } else if (!git.hasDev) {
      add(
        'WARN',
        'branch-dev',
        'No existe la rama "dev". Créala con "git switch -c dev".',
        'git switch -c dev'
      );
    } else {
      add('OK', 'branch-dev', 'Rama "dev" presente.');
    }

    if (git.currentBranch === 'main' || git.currentBranch === 'master') {
      if (git.hasCommits) {
        add(
          'FAIL',
          'active-branch',
          `Rama activa es "${git.currentBranch}". Cambia a "dev" antes de editar.`,
          'git switch dev'
        );
      } else {
        add('WARN', 'active-branch', `Rama inicial es "${git.currentBranch}" (sin commits todavía).`);
      }
    } else if (git.currentBranch) {
      add('OK', 'active-branch', `Rama activa: "${git.currentBranch}".`);
    } else if (git.hasCommits) {
      add(
        'WARN',
        'active-branch',
        'El repositorio está en estado DETACHED HEAD (sin rama activa). Cambia a "dev" antes de editar.',
        'git switch dev'
      );
    }

    if (git.hasCommits && git.hasDev && git.hasMain) {
      const div = inspectBranchDivergence(cwd, 'dev', 'main');
      if (div.comparable) {
        if (div.rightAhead > 0) {
          add(
            'WARN',
            'branch-sync',
            `"${div.rightRef}" está ${div.rightAhead} commit(s) por delante de "dev" (probable merge en GitHub pendiente de sincronizar).`,
            formatShellCommands(['git switch dev', `git merge ${div.rightRef}`], shell)
          );
        } else {
          add(
            'OK',
            'branch-sync',
            `Rama "dev" alineada con "${div.rightRef}" (${div.leftAhead} commit(s) adelante en dev).`
          );
        }
      }
    }

    if (!git.originUrl) {
      add(
        'WARN',
        'github-remote',
        'Falta remoto "origin". Conecta con "gh repo create" o "git remote add origin <url>".',
        'gh repo create <nombre-repo> --private --source=. --remote=origin'
      );
    } else if (!git.isGitHubOrigin) {
      add('WARN', 'github-remote', `Remoto "origin" configurado (${git.originUrl}), no es GitHub.`);
    } else {
      add('OK', 'github-remote', `Conectado a GitHub: ${git.originUrl} (recuerda activar Branch Protection en "main").`);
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
  }

  // 2. Capa A (local o global)
  const hasLocalContract = fs.existsSync(path.join(cwd, '.agents', 'rules', 'contract.md'));
  const hasGlobalContract = fs.existsSync(paths.geminiAgentsMd) &&
    fs.readFileSync(paths.geminiAgentsMd, 'utf8').includes('skill-workflow:start');
  if (hasLocalContract || hasGlobalContract) {
    const scope = [hasLocalContract ? 'local' : null, hasGlobalContract ? 'global' : null]
      .filter(Boolean)
      .join(' + ');
    add('OK', 'layer-a', `Capa A activa (${scope}).`);
  } else {
    add(
      'WARN',
      'layer-a',
      'No se detectó Capa A ni global ni local. Ejecuta "install-global" o "init".',
      'swf install-global'
    );
  }

  // 3. Capa B (AGENTS.md)
  const agentsPath = path.join(cwd, 'AGENTS.md');
  if (fs.existsSync(agentsPath)) {
    const agentsText = fs.readFileSync(agentsPath, 'utf8');
    if (/<comando\s/i.test(agentsText)) {
      add(
        'WARN',
        'agents-md',
        'AGENTS.md existe, pero contiene placeholders <comando ...> sin completar.',
        'Revisa y completa los placeholders en AGENTS.md'
      );
    } else {
      add('OK', 'agents-md', 'AGENTS.md configurado.');
    }
  } else {
    add(
      'WARN',
      'agents-md',
      'No existe AGENTS.md en la raíz del proyecto (opcional si usas solo regla global).',
      'swf init'
    );
  }

  // 4. Registro de cambios
  const logPath = path.join(cwd, 'docs', 'registro-cambios.md');
  if (fs.existsSync(logPath)) {
    add('OK', 'changelog', 'docs/registro-cambios.md presente.');
  } else {
    add('WARN', 'changelog', 'No existe docs/registro-cambios.md.', 'swf init');
  }

  // 5. Git hooks
  if (git.isRepo) {
    const hasPreCommit = fs.existsSync(path.join(cwd, '.githooks', 'pre-commit'));
    if (git.hasHusky) {
      add('WARN', 'git-hooks', 'Proyecto usa Husky (.husky/). Verifica manualmente que proteja commits en main.');
    } else if (git.hooksPath === '.githooks' && hasPreCommit) {
      add('OK', 'git-hooks', 'Hooks .githooks/ activos (core.hooksPath = .githooks).');
    } else {
      add(
        'WARN',
        'git-hooks',
        'Hooks .githooks/ no están activos en este repo (ejecuta "init" o "git config core.hooksPath .githooks").',
        hasPreCommit ? 'git config core.hooksPath .githooks' : 'swf init'
      );
    }
  }

  // 6. Modo guía Git/PR
  const projectManifest = readJsonIfExists(path.join(cwd, '.agents', 'skill-workflow.json'));
  if (projectManifest?.gitGuide === true) {
    add('OK', 'git-guide', 'Modo guía Git activo (gitGuide: true).');
  } else {
    add(
      'OK',
      'git-guide',
      'Modo guía Git apagado por defecto (activa con "swf guide on" o usa "swf guide" bajo demanda).'
    );
  }

  // 6b. Memoria persistente (LLM Wiki)
  const globalMeta = readJsonIfExists(paths.metaJson);
  const wiki = resolveProjectWiki(cwd, flags.home);
  if (!wiki.mode) {
    add('OK', 'wiki', 'desactivada (opcional; activa con "swf wiki init").');
  } else if (!wiki.active) {
    add('OK', 'wiki', `configurada en modo ${wiki.mode}, pero desactivada (activa con "swf wiki on").`);
  } else {
    const hasIndex = Boolean(wiki.indexPath && fs.existsSync(wiki.indexPath));
    if (!hasIndex) {
      add(
        'WARN',
        'wiki',
        `activa (${wiki.mode}), pero falta index.md. Ejecuta "swf wiki init --force" o "swf wiki lint".`,
        ['swf wiki lint', 'swf wiki init --force']
      );
    } else {
      const lintResult = lintProjectWiki(cwd, flags.home);
      if (!lintResult.ok) {
        add(
          'FAIL',
          'wiki',
          `activa (${wiki.mode}), pero lint detectó fallos (${lintResult.checks.filter((c) => c.level === 'FAIL').length} FAIL).`,
          'swf wiki lint'
        );
      } else if (lintResult.checks.length > 0) {
        add(
          'WARN',
          'wiki',
          `activa (${wiki.mode}), con ${lintResult.checks.length} advertencia(s) en lint.`,
          'swf wiki lint'
        );
      } else {
        add('OK', 'wiki', `activa (${wiki.mode}, ${lintResult.stats.pages} página(s), sana).`);
      }
    }

    const hasGeminiWikiSkill = fs.existsSync(path.join(paths.geminiWikiSkillDir, 'SKILL.md'));
    const hasGlobalWikiSkill = fs.existsSync(path.join(paths.globalWikiSkillDir, 'SKILL.md'));
    if (globalMeta?.wikiEnabled !== true || !hasGeminiWikiSkill || !hasGlobalWikiSkill) {
      add(
        'WARN',
        'wiki-skill',
        'Wiki activa localmente, pero la skill global llm-wiki no está completa o habilitada en meta.json.',
        'swf install-global --with-wiki'
      );
    }
  }

  const orphanedEntries = listOrphanedRegistryEntries(flags.home);
  if (orphanedEntries.length > 0) {
    add(
      'WARN',
      'wiki-registry-orphans',
      `Hay ${orphanedEntries.length} entrada(s) huérfana(s) en registry.json cuyos directorios ya no existen.`,
      'swf wiki prune'
    );
  }

  // 7. Skill global (Antigravity App + multi-agente)
  const hasGeminiSkill = fs.existsSync(path.join(paths.geminiSkillDir, 'SKILL.md'));
  const hasAgentsSkill = fs.existsSync(path.join(paths.globalSkillDir, 'SKILL.md'));
  if (hasGeminiSkill && hasAgentsSkill) {
    add('OK', 'global-skill', 'Skill global instalada en ~/.gemini/config/skills/ y ~/.agents/skills/.');
  } else if (hasGeminiSkill || hasAgentsSkill) {
    const missing = hasGeminiSkill ? '~/.agents/skills/skill-workflow/' : '~/.gemini/config/skills/skill-workflow/';
    add(
      'WARN',
      'global-skill',
      `Falta copia global de la skill en ${missing}. Ejecuta "install-global" para cobertura completa en Antigravity App y multi-agente.`,
      'swf install-global'
    );
  } else {
    add(
      'WARN',
      'global-skill',
      'Skill global no instalada (ejecuta "install-global").',
      'swf install-global'
    );
  }

  // 8. Versiones y Hook SessionStart
  const hasGlobalHook = fs.existsSync(paths.sessionStartHook);
  if (hasGlobalHook) {
    add('OK', 'auto-update-hook', 'Hook global SessionStart instalado.');
  } else {
    add(
      'WARN',
      'auto-update-hook',
      'Hook global SessionStart no instalado (ejecuta "install-global").',
      'swf install-global'
    );
  }

  const updateInfo = await checkForUpdates({
    cwd,
    homeDir: flags.home,
    repoOverride: flags.repo,
    forceRefresh: online
  });

  if (updateInfo.hasAnyUpdate) {
    const versionRecs = [];
    if (updateInfo.hasGlobalUpdate) versionRecs.push('swf install-global');
    if (updateInfo.hasProjectUpdate) versionRecs.push('swf update');
    add('WARN', 'version', updateInfo.message, versionRecs);
  } else {
    const parts = [
      `CLI v${updateInfo.currentPackageVersion}`,
      updateInfo.globalVersion ? `global v${updateInfo.globalVersion}` : 'global no instalado',
      updateInfo.projectVersion ? `proyecto v${updateInfo.projectVersion}` : 'sin manifiesto local'
    ];
    if (updateInfo.remoteVersion) {
      parts.push(`GitHub v${updateInfo.remoteVersion}`);
    }
    add('OK', 'version', parts.join(' | '));
  }

  // 8b. Plugin UI exclusivo para Antigravity
  const uiPluginDir = paths.geminiUiPluginDir;
  const uiPluginInstalled = fs.existsSync(uiPluginDir);
  if (uiPluginInstalled || globalMeta?.uiEnabled === true) {
    const requiredUiFiles = [
      'plugin.json',
      path.join('sidecars', 'swf_panel', 'sidecar.json'),
      path.join('sidecars', 'swf_panel', 'main.mjs'),
      path.join('sidecars', 'swf_panel', 'server-core.mjs'),
      path.join('sidecars', 'swf_panel', 'index.html'),
      path.join('sidecars', 'swf_panel', 'styles.css'),
      path.join('sidecars', 'swf_panel', 'app.js'),
      path.join('runtime', 'package.json')
    ];
    const missingUiFiles = requiredUiFiles.filter(
      (relPath) => !fs.existsSync(path.join(uiPluginDir, relPath))
    );
    const pluginMeta = readJsonIfExists(path.join(uiPluginDir, 'plugin.json'));
    if (missingUiFiles.length > 0) {
      add(
        'WARN',
        'antigravity-ui-plugin',
        `Plugin UI de Antigravity incompleto (faltan: ${missingUiFiles.join(', ')}).`,
        'swf ui install'
      );
    } else if (pluginMeta?.version && pluginMeta.version !== PACKAGE_VERSION) {
      add(
        'WARN',
        'antigravity-ui-plugin',
        `Plugin UI de Antigravity desactualizado (v${pluginMeta.version} != CLI v${PACKAGE_VERSION}).`,
        'swf ui install'
      );
    } else {
      add(
        'OK',
        'antigravity-ui-plugin',
        `Plugin UI de Antigravity instalado y sincronizado (v${pluginMeta?.version || PACKAGE_VERSION}).`
      );
    }
  } else {
    add(
      'OK',
      'antigravity-ui-plugin',
      'no instalado (opcional exclusivo de Antigravity; activa con "swf ui install").'
    );
  }

  const uniqueRecommendations = deduplicate(recommendations);
  const hasFail = checks.some((c) => c.status === 'FAIL');

  return {
    ok: !hasFail,
    checks,
    recommendations: uniqueRecommendations,
    updateInfo
  };
}

export async function runDoctor(flags = {}, cwd = process.cwd()) {
  if (flags.release) {
    return runReleaseCheck(flags, cwd);
  }

  const jsonOutput = Boolean(flags.json);
  const { ok, checks, recommendations: uniqueRecommendations, updateInfo } = await collectDoctorData(flags, cwd);
  const hasFail = !ok;

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok: !hasFail,
          checks,
          recommendations: uniqueRecommendations,
          updateInfo
        },
        null,
        2
      )
    );
  } else {
    const theme = createGuideTheme(shouldUseColor(flags));
    console.log(theme.header('Diagnóstico skill-workflow:'));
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
  }

  return hasFail ? 1 : 0;
}
