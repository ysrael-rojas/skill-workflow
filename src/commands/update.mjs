import fs from 'node:fs';
import path from 'node:path';
import { PACKAGE_VERSION, WIKI_REPO_DIR, resolveRepoSlug } from '../constants.mjs';
import { assertSafeBranchForWrite } from '../git.mjs';
import { readJsonState, writeJsonAtomic } from '../json-store.mjs';
import {
  normalizeLf,
  readContractContent,
  readTemplate
} from '../templates.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';

function writeManaged(filePath, content, dryRun, executable = false) {
  const existed = fs.existsSync(filePath);
  if (!dryRun) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
    if (executable && process.platform !== 'win32') {
      fs.chmodSync(filePath, 0o755);
    }
  }
  return existed ? 'updated' : 'created';
}

export async function runUpdate(flags = {}, cwd = process.cwd()) {
  const dryRun = Boolean(flags['dry-run']);
  const jsonOutput = Boolean(flags.json);
  const theme = createGuideTheme(shouldUseColor(flags));

  const fail = (message, extra = {}) => {
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: false, error: message, ...extra }, null, 2));
    } else {
      console.error(message);
    }
    return 1;
  };

  const guard = assertSafeBranchForWrite(cwd, 'actualizar el contrato del proyecto');
  if (!guard.ok) {
    return fail(guard.error, { branch: guard.branch });
  }

  const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
  const manifestState = readJsonState(manifestPath);
  if (manifestState.status === 'corrupted') {
    return fail(
      `El manifiesto ${manifestPath} contiene JSON inválido (${manifestState.error?.message || manifestState.error}). Repáralo antes de ejecutar update.`
    );
  }
  const existingManifest =
    manifestState.status === 'ok' &&
    manifestState.data &&
    typeof manifestState.data === 'object' &&
    !Array.isArray(manifestState.data)
      ? manifestState.data
      : null;
  const hasContractFile = fs.existsSync(path.join(cwd, '.agents', 'rules', 'contract.md'));

  if (!existingManifest && !hasContractFile) {
    if (jsonOutput) {
      console.log(
        JSON.stringify(
          {
            ok: false,
            error: 'Este proyecto no tiene archivos locales de skill-workflow (.agents/skill-workflow.json).'
          },
          null,
          2
        )
      );
      return 1;
    }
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

  const prevVersion = existingManifest?.version || 'desconocida';
  const repo = resolveRepoSlug(flags.repo || existingManifest?.repo);
  const actions = [];

  // 1. Actualizar Capa A local
  const contractStatus = writeManaged(
    path.join(cwd, '.agents', 'rules', 'contract.md'),
    readContractContent(),
    dryRun
  );
  actions.push(`.agents/rules/contract.md (${contractStatus})`);

  // 2. Actualizar hooks si el proyecto usa .githooks/
  if (fs.existsSync(path.join(cwd, '.githooks'))) {
    const pcStatus = writeManaged(
      path.join(cwd, '.githooks', 'pre-commit'),
      normalizeLf(readTemplate(path.join('githooks', 'pre-commit'))),
      dryRun,
      true
    );
    const ppStatus = writeManaged(
      path.join(cwd, '.githooks', 'pre-push'),
      normalizeLf(readTemplate(path.join('githooks', 'pre-push'))),
      dryRun,
      true
    );
    const gaStatus = writeManaged(
      path.join(cwd, '.githooks', '.gitattributes'),
      normalizeLf(readTemplate(path.join('githooks', '.gitattributes'))),
      dryRun
    );
    actions.push(`.githooks/pre-commit (${pcStatus})`);
    actions.push(`.githooks/pre-push (${ppStatus})`);
    actions.push(`.githooks/.gitattributes (${gaStatus})`);
  }

  // 3. Actualizar plantillas de GitHub solo si ya fueron adoptadas
  const prTemplatePath = path.join(cwd, '.github', 'PULL_REQUEST_TEMPLATE.md');
  if (fs.existsSync(prTemplatePath)) {
    const prStatus = writeManaged(
      prTemplatePath,
      normalizeLf(readTemplate(path.join('github', 'PULL_REQUEST_TEMPLATE.md'))),
      dryRun
    );
    actions.push(`.github/PULL_REQUEST_TEMPLATE.md (${prStatus})`);
  }

  const wfPath = path.join(cwd, '.github', 'workflows', 'protect-main-source.yml');
  if (fs.existsSync(wfPath)) {
    const wfStatus = writeManaged(
      wfPath,
      normalizeLf(readTemplate(path.join('github', 'workflows', 'protect-main-source.yml'))),
      dryRun
    );
    actions.push(`.github/workflows/protect-main-source.yml (${wfStatus})`);
  }

  // 4. Actualizar manifiesto .agents/skill-workflow.json
  const nextManifest = {
    ...(existingManifest || {}),
    version: PACKAGE_VERSION,
    repo,
    updatedAt: new Date().toISOString()
  };
  if (!dryRun) {
    writeJsonAtomic(manifestPath, nextManifest);
  }
  actions.push(`.agents/skill-workflow.json (v${prevVersion} -> v${PACKAGE_VERSION})`);

  const preservedList = fs.existsSync(path.join(cwd, WIKI_REPO_DIR))
    ? 'AGENTS.md, docs/registro-cambios.md, docs/wiki/, .env.prod.example y .github/workflows/ci.yml.'
    : 'AGENTS.md, docs/registro-cambios.md, .env.prod.example y .github/workflows/ci.yml.';

  if (jsonOutput) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun,
          fromVersion: prevVersion,
          toVersion: PACKAGE_VERSION,
          actions,
          preserved: preservedList
        },
        null,
        2
      )
    );
    return 0;
  }

  console.log(
    renderHeader(
      theme,
      dryRun
        ? `[dry-run] Actualización simulada del contrato (v${prevVersion} -> v${PACKAGE_VERSION}):`
        : `Contrato actualizado en el proyecto (v${prevVersion} -> v${PACKAGE_VERSION}):`
    )
  );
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

  return 0;
}
