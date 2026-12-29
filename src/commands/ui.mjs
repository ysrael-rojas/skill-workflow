import fs from 'node:fs';
import path from 'node:path';
import { suggestClosest } from '../cli-spec.mjs';
import {
  PACKAGE_ROOT,
  PACKAGE_VERSION,
  getGlobalPaths
} from '../constants.mjs';
import { readJsonState, writeJsonAtomic } from '../json-store.mjs';
import { copyDirRecursive } from '../templates.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';
import { readJsonIfExists } from '../update-check.mjs';
import { emitCommandError, isPlainObject } from './_shared/cli-io.mjs';

const VALID_SUBCOMMANDS = ['install', 'uninstall', 'status'];
const VALID_SUBCOMMAND_SET = new Set(VALID_SUBCOMMANDS);

const REQUIRED_PLUGIN_FILES = [
  'plugin.json',
  path.join('assets', 'logo.svg'),
  path.join('sidecars', 'swf_panel', 'sidecar.json'),
  path.join('sidecars', 'swf_panel', 'package.json'),
  path.join('sidecars', 'swf_panel', 'main.mjs'),
  path.join('sidecars', 'swf_panel', 'server-core.mjs'),
  path.join('sidecars', 'swf_panel', 'index.html'),
  path.join('sidecars', 'swf_panel', 'styles.css'),
  path.join('sidecars', 'swf_panel', 'app.js')
];

const LEGACY_MCP_ENTRIES = ['mcp_config.json', 'bin', 'ui'];

function getPluginSourceDir() {
  return path.join(PACKAGE_ROOT, 'plugins', 'antigravity');
}

function copyFileSafe(src, dest, dryRun) {
  if (dryRun) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function validatePluginSource(srcDir, paths, flags) {
  if (!fs.existsSync(srcDir)) {
    return {
      ok: false,
      error: `No se encontró el directorio fuente del plugin de Antigravity en: ${srcDir}`,
      warnings: []
    };
  }

  const missingSourceFiles = REQUIRED_PLUGIN_FILES.filter(
    (relPath) => !fs.existsSync(path.join(srcDir, relPath))
  );
  if (missingSourceFiles.length > 0) {
    return {
      ok: false,
      error: `Faltan artefactos fuente del plugin UI (${missingSourceFiles.join(', ')}).`,
      warnings: []
    };
  }

  const antigravityDetected = fs.existsSync(paths.geminiConfigDir);
  if (!antigravityDetected && !flags.force && !flags.home) {
    return {
      ok: false,
      error: `El panel UI es exclusivo de Antigravity y no se detectó ${paths.geminiConfigDir}. Instálalo con Antigravity presente o usa --force para crear el directorio.`,
      warnings: []
    };
  }

  const pluginJsonSrcPath = path.join(srcDir, 'plugin.json');
  const pluginJsonState = readJsonState(pluginJsonSrcPath);
  if (pluginJsonState.status !== 'ok' || !isPlainObject(pluginJsonState.data)) {
    const reason = pluginJsonState.status === 'missing'
      ? 'archivo faltante'
      : (pluginJsonState.error?.message || 'JSON inválido');
    return {
      ok: false,
      error: `No se pudo leer ${pluginJsonSrcPath} (${reason}).`,
      warnings: []
    };
  }

  const warnings = antigravityDetected
    ? []
    : [`No existía ${paths.geminiConfigDir}; se creará únicamente para el plugin de Antigravity.`];

  return { ok: true, pluginJson: pluginJsonState.data, warnings };
}

function cleanupLegacyMcpArtifacts(destDir, actions, warnings) {
  for (const entry of LEGACY_MCP_ENTRIES) {
    const legacyPath = path.join(destDir, entry);
    if (!fs.existsSync(legacyPath)) continue;
    try {
      fs.rmSync(legacyPath, { recursive: true, force: true });
      actions.push(`Resto antiguo MCP App eliminado: ${legacyPath}`);
    } catch (err) {
      const reason = err?.code || err?.message || String(err);
      warnings.push(
        `No se pudo eliminar resto antiguo (${legacyPath}: ${reason}); se limpiará al reiniciar Antigravity.`
      );
    }
  }
}

function copyPluginRuntime(destDir, { dryRun, actions, warnings }) {
  const runtimeDir = path.join(destDir, 'runtime');
  if (!dryRun) {
    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.copyFileSync(path.join(PACKAGE_ROOT, 'package.json'), path.join(runtimeDir, 'package.json'));
    const contractSrc = path.join(PACKAGE_ROOT, 'CONTRACT.md');
    if (fs.existsSync(contractSrc)) {
      fs.copyFileSync(contractSrc, path.join(runtimeDir, 'CONTRACT.md'));
    }
    // In-place recursive copy avoids EPERM on Windows while the sidecar process holds handles.
    copyDirRecursive(path.join(PACKAGE_ROOT, 'src'), path.join(runtimeDir, 'src'));
    copyDirRecursive(path.join(PACKAGE_ROOT, 'templates'), path.join(runtimeDir, 'templates'));
    cleanupLegacyMcpArtifacts(destDir, actions, warnings);
  }
  actions.push(`Runtime autocontenido actualizado (in-place): ${runtimeDir}`);
}

function syncUiEnabledMeta(metaJsonPath, enabled, dryRun) {
  if (dryRun) return;
  const existingMeta = readJsonIfExists(metaJsonPath);
  if (!isPlainObject(existingMeta)) return;
  if (existingMeta.uiEnabled === enabled) return;
  writeJsonAtomic(metaJsonPath, { ...existingMeta, uiEnabled: enabled });
}

export function getAntigravityUiStatus(flags = {}) {
  const paths = getGlobalPaths(flags.home);
  const pluginDir = paths.geminiUiPluginDir;
  const antigravityDetected = fs.existsSync(paths.geminiConfigDir);
  const installed = fs.existsSync(pluginDir);
  const missingFiles = REQUIRED_PLUGIN_FILES.filter(
    (relPath) => !fs.existsSync(path.join(pluginDir, relPath))
  );
  if (!fs.existsSync(path.join(pluginDir, 'runtime', 'package.json'))) {
    missingFiles.push(path.join('runtime', 'package.json'));
  }
  if (!fs.existsSync(path.join(pluginDir, 'runtime', 'src'))) {
    missingFiles.push(path.join('runtime', 'src'));
  }

  const pluginMeta = readJsonIfExists(path.join(pluginDir, 'plugin.json'));
  const version = typeof pluginMeta?.version === 'string' ? pluginMeta.version : null;
  const meta = readJsonIfExists(paths.metaJson);

  return {
    installed,
    complete: installed && missingFiles.length === 0,
    version,
    cliVersion: PACKAGE_VERSION,
    versionMatch: version === PACKAGE_VERSION,
    antigravityDetected,
    pluginDir,
    missingFiles,
    uiEnabledInMeta: typeof meta?.uiEnabled === 'boolean' ? meta.uiEnabled : null
  };
}

export function installAntigravityUiPlugin(flags = {}) {
  const dryRun = Boolean(flags['dry-run']);
  const paths = getGlobalPaths(flags.home);
  const srcDir = getPluginSourceDir();
  const destDir = paths.geminiUiPluginDir;
  const actions = [];

  const validation = validatePluginSource(srcDir, paths, flags);
  if (!validation.ok) {
    return { ok: false, error: validation.error, pluginDir: destDir, actions, warnings: validation.warnings };
  }

  const warnings = [...validation.warnings];
  const manifestDest = path.join(destDir, 'plugin.json');
  if (!dryRun) {
    writeJsonAtomic(manifestDest, { ...validation.pluginJson, version: PACKAGE_VERSION });
  }
  actions.push(`Manifiesto del plugin Antigravity escrito: ${manifestDest}`);

  const logoSrc = path.join(srcDir, 'assets', 'logo.svg');
  const logoDest = path.join(destDir, 'assets', 'logo.svg');
  copyFileSafe(logoSrc, logoDest, dryRun);
  actions.push(`Archivo instalado: ${logoDest}`);

  const sidecarSrcDir = path.join(srcDir, 'sidecars', 'swf_panel');
  const sidecarDestDir = path.join(destDir, 'sidecars', 'swf_panel');
  if (!dryRun) {
    copyDirRecursive(sidecarSrcDir, sidecarDestDir);
  }
  actions.push(`Directorio sidecar instalado: ${sidecarDestDir}`);

  copyPluginRuntime(destDir, { dryRun, actions, warnings });
  syncUiEnabledMeta(paths.metaJson, true, dryRun);

  return { ok: true, dryRun, pluginDir: destDir, version: PACKAGE_VERSION, actions, warnings };
}

export function uninstallAntigravityUiPlugin(flags = {}) {
  const dryRun = Boolean(flags['dry-run']);
  const updateMeta = flags.updateMeta !== false;
  const paths = getGlobalPaths(flags.home);
  const pluginDir = paths.geminiUiPluginDir;
  const existed = fs.existsSync(pluginDir);

  if (existed && !dryRun) {
    fs.rmSync(pluginDir, { recursive: true, force: true });
  }
  if (updateMeta) {
    syncUiEnabledMeta(paths.metaJson, false, dryRun);
  }

  return { ok: true, dryRun, removed: existed, pluginDir };
}

function formatUiPluginStatusLine(status, theme) {
  if (status.complete) {
    const level = status.versionMatch ? 'OK' : 'WARN';
    const msg = `Plugin instalado en ${status.pluginDir} (v${status.version || '?'} | CLI v${status.cliVersion})`;
    return renderStatusLine(theme, level, msg);
  }
  if (status.installed) {
    const msg = `Plugin incompleto en ${status.pluginDir} (faltan: ${status.missingFiles.join(', ')})`;
    return renderStatusLine(theme, 'WARN', msg);
  }
  return renderStatusLine(theme, 'SKIP', `Plugin no instalado (${status.pluginDir})`);
}

function renderUiStatus(flags, theme) {
  const status = getAntigravityUiStatus(flags);
  if (flags.json) {
    console.log(JSON.stringify({ ok: true, ...status }, null, 2));
    return 0;
  }

  console.log(renderHeader(theme, 'Panel UI exclusivo de Antigravity (skill-workflow):'));
  console.log(
    `  ${renderStatusLine(
      theme,
      status.antigravityDetected ? 'OK' : 'WARN',
      `Antigravity (~/.gemini/config): ${status.antigravityDetected ? 'detectado' : 'no encontrado'}`
    )}`
  );
  console.log(`  ${formatUiPluginStatusLine(status, theme)}`);
  console.log('');

  const synced = status.complete && status.versionMatch;
  console.log(
    renderNextStep(
      theme,
      synced
        ? 'En Antigravity, abre el panel con el pill [Skill Workflow](sidecar://skill-workflow/swf_panel/) o el botón "+" del panel lateral.'
        : 'Instala o actualiza el plugin sidecar exclusivo de Antigravity.',
      [synced ? 'swf doctor' : 'swf ui install']
    )
  );
  return 0;
}

function renderUiInstall(flags, theme) {
  const res = installAntigravityUiPlugin(flags);
  if (flags.json) {
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }
  if (!res.ok) {
    console.error(res.error);
    return 1;
  }

  console.log(
    renderHeader(
      theme,
      res.dryRun
        ? `[dry-run] Instalación simulada del plugin UI de Antigravity v${res.version}:`
        : `Plugin UI exclusivo de Antigravity instalado (v${res.version}).`
    )
  );
  for (const item of res.actions) {
    console.log(`  ${renderStatusLine(theme, 'OK', item)}`);
  }
  for (const warn of res.warnings) {
    console.log(`  ${renderStatusLine(theme, 'WARN', warn)}`);
  }
  console.log('');
  console.log(
    renderNextStep(
      theme,
      'En Antigravity, el panel aparecerá con el pill clicable [Skill Workflow](sidecar://skill-workflow/swf_panel/) en chat y en el botón "+" del panel lateral. Solo funciona en Antigravity.',
      ['swf ui status']
    )
  );
  return 0;
}

function renderUiUninstall(flags, theme) {
  const res = uninstallAntigravityUiPlugin(flags);
  if (flags.json) {
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }

  console.log(
    renderHeader(
      theme,
      res.dryRun
        ? '[dry-run] Desinstalación simulada del plugin UI de Antigravity:'
        : 'Plugin UI exclusivo de Antigravity gestionado:'
    )
  );
  console.log(
    `  ${renderStatusLine(
      theme,
      res.removed ? 'OK' : 'SKIP',
      res.removed ? `Eliminado: ${res.pluginDir}` : `No existía: ${res.pluginDir}`
    )}`
  );
  return 0;
}

export async function runUi(subcommand = 'status', flags = {}) {
  const rawSub = typeof subcommand === 'string' && subcommand.trim() ? subcommand.trim().toLowerCase() : 'status';
  if (!VALID_SUBCOMMAND_SET.has(rawSub)) {
    const suggestion = suggestClosest(rawSub, VALID_SUBCOMMANDS);
    const hint = suggestion ? ` ¿Quisiste decir "${suggestion}"?` : '';
    return emitCommandError(
      `Subcomando desconocido para ui: "${subcommand}".${hint} Usa: install, uninstall o status.`,
      { json: Boolean(flags.json) }
    );
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  if (rawSub === 'status') return renderUiStatus(flags, theme);
  if (rawSub === 'install') return renderUiInstall(flags, theme);
  return renderUiUninstall(flags, theme);
}
