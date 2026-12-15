import fs from 'node:fs';
import path from 'node:path';
import { getGlobalPaths } from '../constants.mjs';
import { inspectGitStatus } from '../git.mjs';
import { checkForUpdates, readJsonIfExists } from '../update-check.mjs';

export async function runDoctor(flags = {}, cwd = process.cwd()) {
  const jsonOutput = Boolean(flags.json);
  const online = Boolean(flags.online);
  const paths = getGlobalPaths(flags.home);
  const checks = [];

  const add = (status, name, detail) => {
    checks.push({ status, name, detail });
  };

  // 1. Git y ramas
  const git = inspectGitStatus(cwd);
  if (!git.gitAvailable) {
    add('FAIL', 'git', 'Git no está instalado o no está disponible en PATH.');
  } else if (!git.isRepo) {
    add('FAIL', 'git-repo', 'La carpeta no es un repositorio Git. Ejecuta "git init -b main" o "skill-workflow init --init-git".');
  } else {
    add('OK', 'git-repo', 'Repositorio Git detectado.');

    if (!git.hasCommits) {
      add('WARN', 'git-commits', 'El repo aún no tiene commits; crea el primer commit y luego la rama "dev".');
    } else if (!git.hasDev) {
      add('WARN', 'branch-dev', 'No existe la rama "dev". Créala con "git switch -c dev".');
    } else {
      add('OK', 'branch-dev', 'Rama "dev" presente.');
    }

    if (git.currentBranch === 'main' || git.currentBranch === 'master') {
      if (git.hasCommits) {
        add('FAIL', 'active-branch', `Rama activa es "${git.currentBranch}". Cambia a "dev" antes de editar.`);
      } else {
        add('WARN', 'active-branch', `Rama inicial es "${git.currentBranch}" (sin commits todavía).`);
      }
    } else if (git.currentBranch) {
      add('OK', 'active-branch', `Rama activa: "${git.currentBranch}".`);
    }

    if (!git.originUrl) {
      add('WARN', 'github-remote', 'Falta remoto "origin". Conecta con "gh repo create" o "git remote add origin <url>".');
    } else if (!git.isGitHubOrigin) {
      add('WARN', 'github-remote', `Remoto "origin" configurado (${git.originUrl}), no es GitHub.`);
    } else {
      add('OK', 'github-remote', `Conectado a GitHub: ${git.originUrl} (recuerda activar Branch Protection en "main").`);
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
    add('WARN', 'layer-a', 'No se detectó Capa A ni global ni local. Ejecuta "install-global" o "init".');
  }

  // 3. Capa B (AGENTS.md)
  const agentsPath = path.join(cwd, 'AGENTS.md');
  if (fs.existsSync(agentsPath)) {
    const agentsText = fs.readFileSync(agentsPath, 'utf8');
    if (/<comando\s/i.test(agentsText)) {
      add('WARN', 'agents-md', 'AGENTS.md existe, pero contiene placeholders <comando ...> sin completar.');
    } else {
      add('OK', 'agents-md', 'AGENTS.md configurado.');
    }
  } else {
    add('WARN', 'agents-md', 'No existe AGENTS.md en la raíz del proyecto (opcional si usas solo regla global).');
  }

  // 4. Registro de cambios
  const logPath = path.join(cwd, 'docs', 'registro-cambios.md');
  if (fs.existsSync(logPath)) {
    add('OK', 'changelog', 'docs/registro-cambios.md presente.');
  } else {
    add('WARN', 'changelog', 'No existe docs/registro-cambios.md.');
  }

  // 5. Git hooks
  if (git.isRepo) {
    if (git.hasHusky) {
      add('WARN', 'git-hooks', 'Proyecto usa Husky (.husky/). Verifica manualmente que proteja commits en main.');
    } else if (git.hooksPath === '.githooks' && fs.existsSync(path.join(cwd, '.githooks', 'pre-commit'))) {
      add('OK', 'git-hooks', 'Hooks .githooks/ activos (core.hooksPath = .githooks).');
    } else {
      add('WARN', 'git-hooks', 'Hooks .githooks/ no están activos en este repo (ejecuta "init" o "git config core.hooksPath .githooks").');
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
      `Falta copia global de la skill en ${missing}. Ejecuta "install-global" para cobertura completa en Antigravity App y multi-agente.`
    );
  } else {
    add('WARN', 'global-skill', 'Skill global no instalada (ejecuta "install-global").');
  }

  // 8. Versiones y Hook SessionStart
  const hasGlobalHook = fs.existsSync(paths.sessionStartHook);
  if (hasGlobalHook) {
    add('OK', 'auto-update-hook', 'Hook global SessionStart instalado.');
  } else {
    add('WARN', 'auto-update-hook', 'Hook global SessionStart no instalado (ejecuta "install-global").');
  }

  const updateInfo = await checkForUpdates({
    cwd,
    homeDir: flags.home,
    repoOverride: flags.repo,
    forceRefresh: online
  });

  if (updateInfo.hasAnyUpdate) {
    add('WARN', 'version', updateInfo.message);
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

  const hasFail = checks.some((c) => c.status === 'FAIL');

  if (jsonOutput) {
    console.log(JSON.stringify({ ok: !hasFail, checks, updateInfo }, null, 2));
  } else {
    console.log('Diagnóstico skill-workflow:');
    for (const check of checks) {
      console.log(`  [${check.status}] ${check.name}: ${check.detail}`);
    }
  }

  return hasFail ? 1 : 0;
}
