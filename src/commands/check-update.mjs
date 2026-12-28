import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';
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

  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(renderHeader(theme, 'Estado de versiones skill-workflow:'));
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

  console.log('');
  if (info.hasAnyUpdate) {
    console.log(renderStatusLine(theme, 'WARN', info.message));
    const commands = [];
    if (info.hasGlobalUpdate) {
      commands.push('swf install-global');
      commands.push(`npx --yes github:${info.repo}#main install-global`);
    }
    if (info.hasProjectUpdate) {
      commands.push('swf update');
      commands.push(`npx --yes github:${info.repo}#main update`);
    }
    console.log('');
    console.log(renderNextStep(theme, 'Actualiza cuando quieras con confirmación explícita:', commands));
  } else {
    console.log(renderStatusLine(theme, 'OK', 'Estás al día.'));
  }

  return 0;
}
