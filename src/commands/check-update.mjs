import { checkForUpdates, isPlaceholderRepo } from '../update-check.mjs';

export async function runCheckUpdate(flags = {}, cwd = process.cwd()) {
  const forceRefresh = Boolean(flags['force-refresh'] || flags.online);
  const jsonOutput = Boolean(flags.json);

  const info = await checkForUpdates({
    cwd,
    homeDir: flags.home,
    repoOverride: flags.repo,
    forceRefresh
  });

  if (jsonOutput) {
    console.log(JSON.stringify(info, null, 2));
    return 0;
  }

  console.log('Estado de versiones skill-workflow:');
  console.log(`  - Paquete CLI actual: v${info.currentPackageVersion}`);
  console.log(`  - Instalación global: ${info.globalVersion ? `v${info.globalVersion}` : 'no instalada'}`);
  console.log(`  - Proyecto actual:    ${info.projectVersion ? `v${info.projectVersion}` : 'sin .agents/skill-workflow.json'}`);

  if (isPlaceholderRepo(info.repo)) {
    console.log(`  - Remoto GitHub:      no configurado (${info.repo}). Usa --repo <owner/skill-workflow> cuando publiques en GitHub.`);
  } else if (info.remoteVersion) {
    console.log(`  - GitHub (${info.repo}): v${info.remoteVersion} (fuente: ${info.source})`);
  } else {
    console.log(`  - GitHub (${info.repo}): no disponible sin conexión o repo privado/inexistente.`);
  }

  if (info.hasAnyUpdate) {
    console.log('');
    console.log(`[UPDATE] ${info.message}`);
    if (info.hasGlobalUpdate) {
      console.log(`  -> Para actualizar global: npx --yes github:${info.repo}#main install-global`);
    }
    if (info.hasProjectUpdate) {
      console.log(`  -> Para actualizar este repo: npx --yes github:${info.repo}#main update`);
    }
  } else {
    console.log('');
    console.log('[OK] Estás al día.');
  }

  return 0;
}
