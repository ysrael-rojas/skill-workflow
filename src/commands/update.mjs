import fs from 'node:fs';
import path from 'node:path';
import { PACKAGE_VERSION, WIKI_REPO_DIR, resolveRepoSlug } from '../constants.mjs';
import { assertSafeBranchForWrite } from '../git.mjs';
import { writeJsonAtomic } from '../json-store.mjs';
import { readContractContent } from '../templates.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';
import { emitCommandError } from './_shared/cli-io.mjs';
import {
  getProjectPaths,
  readProjectManifest,
  syncGithubProtectionTemplates,
  syncProjectGitHooks,
  writeManagedFile
} from './_shared/project-files.mjs';

function syncUpdatedFiles({ cwd, projectPaths, dryRun }) {
  const actions = [];
  const contractStatus = writeManagedFile(projectPaths.contractMd, readContractContent(), {
    overwrite: true,
    dryRun
  });
  actions.push(`.agents/rules/contract.md (${contractStatus})`);

  if (fs.existsSync(projectPaths.githooksDir)) {
    for (const item of syncProjectGitHooks(cwd, { dryRun })) {
      actions.push(`${item.name} (${item.status})`);
    }
  }

  const githubResults = syncGithubProtectionTemplates(cwd, {
    overwrite: true,
    dryRun,
    onlyIfExists: true
  });
  for (const item of githubResults) {
    actions.push(`${item.label} (${item.status})`);
  }

  return actions;
}

function renderMissingProjectWarning(theme) {
  console.log(
    renderStatusLine(
      theme,
      'WARN',
      'Este proyecto no tiene archivos locales de skill-workflow (.agents/skill-workflow.json).'
    )
  );
  console.log(
    '       Si trabajas solo con la instalación global, actualiza con "swf install-global". Para inicializar este repo, usa "swf init".'
  );
  return 1;
}

function renderUpdateSummary({ theme, dryRun, prevVersion, actions, preservedList }) {
  const heading = dryRun
    ? `[dry-run] Actualización simulada del contrato (v${prevVersion} -> v${PACKAGE_VERSION}):`
    : `Contrato actualizado en el proyecto (v${prevVersion} -> v${PACKAGE_VERSION}):`;
  console.log(renderHeader(theme, heading));
  for (const item of actions) {
    console.log(`  ${renderStatusLine(theme, 'OK', item)}`);
  }
  console.log(`  ${renderStatusLine(theme, 'SAFE', `Preservados sin cambios: ${preservedList}`)}`);
  console.log('');
  console.log(
    renderNextStep(theme, 'Verifica el estado del repositorio y prepara commit en dev.', [
      'swf doctor',
      'swf status'
    ])
  );
}

export async function runUpdate(flags = {}, cwd = process.cwd()) {
  const dryRun = Boolean(flags['dry-run']);
  const jsonOutput = Boolean(flags.json);
  const theme = createGuideTheme(shouldUseColor(flags));

  const guard = assertSafeBranchForWrite(cwd, 'actualizar el contrato del proyecto');
  if (!guard.ok) {
    return emitCommandError(guard.error, { json: jsonOutput, extra: { branch: guard.branch } });
  }

  const projectPaths = getProjectPaths(cwd);
  const manifestState = readProjectManifest(cwd);
  if (manifestState.status === 'corrupted') {
    return emitCommandError(
      `El manifiesto ${manifestState.path} contiene JSON inválido (${manifestState.error}). Repáralo antes de ejecutar update.`,
      { json: jsonOutput }
    );
  }

  const existingManifest = manifestState.status === 'ok' ? manifestState.data : null;
  if (!existingManifest && !fs.existsSync(projectPaths.contractMd)) {
    const missingMsg = 'Este proyecto no tiene archivos locales de skill-workflow (.agents/skill-workflow.json).';
    if (jsonOutput) return emitCommandError(missingMsg, { json: true });
    return renderMissingProjectWarning(theme);
  }

  const prevVersion = existingManifest?.version || 'desconocida';
  const repo = resolveRepoSlug(flags.repo || existingManifest?.repo);
  const actions = syncUpdatedFiles({ cwd, projectPaths, dryRun });

  if (!dryRun) {
    writeJsonAtomic(projectPaths.manifestJson, {
      ...(existingManifest || {}),
      version: PACKAGE_VERSION,
      repo,
      updatedAt: new Date().toISOString()
    });
  }
  actions.push(`.agents/skill-workflow.json (v${prevVersion} -> v${PACKAGE_VERSION})`);

  const preservedList = fs.existsSync(path.join(cwd, WIKI_REPO_DIR))
    ? 'AGENTS.md, docs/registro-cambios.md, docs/wiki/, .env.prod.example y .github/workflows/ci.yml.'
    : 'AGENTS.md, docs/registro-cambios.md, .env.prod.example y .github/workflows/ci.yml.';

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        { ok: true, dryRun, fromVersion: prevVersion, toVersion: PACKAGE_VERSION, actions, preserved: preservedList },
        null,
        2
      )
    );
    return 0;
  }

  renderUpdateSummary({ theme, dryRun, prevVersion, actions, preservedList });
  return 0;
}
