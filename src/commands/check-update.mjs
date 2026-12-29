import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';
import { checkForUpdates, isPlaceholderRepo } from '../update-check.mjs';

function formatRemoteStatusLine(info) {
  if (isPlaceholderRepo(info.repo)) {
    return `  - Remoto GitHub:      no configurado (${info.repo}). Usa --repo <owner/skill-workflow> cuando publiques en GitHub.`;
  }
  if (info.remoteVersion) {
    return `  - GitHub (${info.repo}): v${info.remoteVersion} (fuente: ${info.source})`;
  }
  return `  - GitHub (${info.repo}): no disponible sin conexión o repo privado/inexistente.`;
}

function buildUpdateCommands(info) {
  const commands = [];
  if (info.hasGlobalUpdate) {
    commands.push('swf install-global', `npx --yes github:${info.repo}#main install-global`);
  }
  if (info.hasProjectUpdate) {
    commands.push('swf update', `npx --yes github:${info.repo}#main update`);
  }
  return commands;
}

export async function runCheckUpdate(flags = {}, cwd = process.cwd()) {
  const forceRefresh = Boolean(flags['force-refresh'] || flags.online);
  const info = await checkForUpdates({
    cwd,
    homeDir: flags.home,
    repoOverride: flags.repo,
    forceRefresh
  });

  if (flags.json) {
    console.log(JSON.stringify(info, null, 2));
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  console.log(renderHeader(theme, 'Estado de versiones skill-workflow:'));
  console.log(`  - Paquete CLI actual: v${info.currentPackageVersion}`);
  console.log(`  - Instalación global: ${info.globalVersion ? `v${info.globalVersion}` : 'no instalada'}`);
  console.log(`  - Proyecto actual:    ${info.projectVersion ? `v${info.projectVersion}` : 'sin .agents/skill-workflow.json'}`);
  console.log(formatRemoteStatusLine(info));
  console.log('');

  if (!info.hasAnyUpdate) {
    console.log(renderStatusLine(theme, 'OK', 'Estás al día.'));
    return 0;
  }

  console.log(renderStatusLine(theme, 'WARN', info.message));
  console.log('');
  console.log(
    renderNextStep(
      theme,
      'Actualiza cuando quieras con confirmación explícita:',
      buildUpdateCommands(info)
    )
  );
  return 0;
}
