import fs from 'node:fs';
import path from 'node:path';
import { suggestClosest } from '../cli-spec.mjs';
import {
  PACKAGE_ROOT,
  PACKAGE_VERSION,
  getGlobalPaths
} from '../constants.mjs';
import { writeJsonAtomic } from '../json-store.mjs';
import { copyDirRecursive } from '../templates.mjs';
import {
  createGuideTheme,
  renderHeader,
  renderNextStep,
  renderStatusLine,
  shouldUseColor
} from '../ui.mjs';
import { readJsonIfExists } from '../update-check.mjs';

export const ANTIGRAVITY_PLUGIN_DIRNAME = 'skill-workflow';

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

export function getAntigravityUiStatus(flags = {}) {
  const paths = getGlobalPaths(flags.home);
  const pluginDir = paths.geminiUiPluginDir;
  const antigravityDetected = fs.existsSync(paths.geminiConfigDir);
  const installed = fs.existsSync(pluginDir);
  const missingFiles = REQUIRED_PLUGIN_FILES.filter(
    (relPath) => !fs.existsSync(path.join(pluginDir, relPath))
  );
  const hasRuntimePkg = fs.existsSync(path.join(pluginDir, 'runtime', 'package.json'));
  const hasRuntimeSrc = fs.existsSync(path.join(pluginDir, 'runtime', 'src'));
  if (!hasRuntimePkg) missingFiles.push(path.join('runtime', 'package.json'));
  if (!hasRuntimeSrc) missingFiles.push(path.join('runtime', 'src'));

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
  const force = Boolean(flags.force);
  const paths = getGlobalPaths(flags.home);
  const srcDir = getPluginSourceDir();
  const destDir = paths.geminiUiPluginDir;
  const actions = [];
  const warnings = [];

  if (!fs.existsSync(srcDir)) {
    return {
      ok: false,
      error: `No se encontró el directorio fuente del plugin de Antigravity en: ${srcDir}`,
      pluginDir: destDir,
      actions,
      warnings
    };
  }

  const missingSourceFiles = REQUIRED_PLUGIN_FILES.filter(
    (relPath) => !fs.existsSync(path.join(srcDir, relPath))
  );
  if (missingSourceFiles.length > 0) {
    return {
      ok: false,
      error: `Faltan artefactos fuente del plugin UI (${missingSourceFiles.join(', ')}).`,
      pluginDir: destDir,
      actions,
      warnings
    };
  }

  const antigravityDetected = fs.existsSync(paths.geminiConfigDir);
  if (!antigravityDetected && !force && !flags.home) {
    return {
      ok: false,
      error: `El panel UI es exclusivo de Antigravity y no se detectó ${paths.geminiConfigDir}. Instálalo con Antigravity presente o usa --force para crear el directorio.`,
      pluginDir: destDir,
      actions,
      warnings
    };
  }

  if (!antigravityDetected) {
    warnings.push(
      `No existía ${paths.geminiConfigDir}; se creará únicamente para el plugin de Antigravity.`
    );
  }

  // 1. plugin.json con versión sincronizada al CLI
  const rawPluginJson = JSON.parse(fs.readFileSync(path.join(srcDir, 'plugin.json'), 'utf8'));
  const syncedPluginJson = {
    ...rawPluginJson,
    version: PACKAGE_VERSION
  };
  if (!dryRun) {
    writeJsonAtomic(path.join(destDir, 'plugin.json'), syncedPluginJson);
  }
  actions.push(`Manifiesto del plugin Antigravity escrito: ${path.join(destDir, 'plugin.json')}`);

  // 2. Archivos del plugin (sin tocar ~/.claude ni ~/.agents)
  for (const relPath of REQUIRED_PLUGIN_FILES) {
    if (relPath === 'plugin.json') continue;
    const srcFile = path.join(srcDir, relPath);
    const destFile = path.join(destDir, relPath);
    copyFileSafe(srcFile, destFile, dryRun);
    actions.push(`Archivo instalado: ${destFile}`);
  }

  // 3. Runtime autocontenido (copia in-place segura: evita EPERM en Windows cuando el sidecar está activo)
  const runtimeDir = path.join(destDir, 'runtime');
  const runtimePkgSrc = path.join(PACKAGE_ROOT, 'package.json');
  const runtimeContractSrc = path.join(PACKAGE_ROOT, 'CONTRACT.md');
  const runtimeSrcDir = path.join(PACKAGE_ROOT, 'src');
  const runtimeTemplatesDir = path.join(PACKAGE_ROOT, 'templates');

  if (!dryRun) {
    fs.mkdirSync(runtimeDir, { recursive: true });
    fs.copyFileSync(runtimePkgSrc, path.join(runtimeDir, 'package.json'));
    if (fs.existsSync(runtimeContractSrc)) {
      fs.copyFileSync(runtimeContractSrc, path.join(runtimeDir, 'CONTRACT.md'));
    }
    copyDirRecursive(runtimeSrcDir, path.join(runtimeDir, 'src'));
    copyDirRecursive(runtimeTemplatesDir, path.join(runtimeDir, 'templates'));

    // Limpieza no bloqueante de restos del antiguo MCP App v1
    for (const entry of LEGACY_MCP_ENTRIES) {
      const legacyPath = path.join(destDir, entry);
      if (fs.existsSync(legacyPath)) {
        try {
          fs.rmSync(legacyPath, { recursive: true, force: true });
          actions.push(`Resto antiguo MCP App eliminado: ${legacyPath}`);
        } catch {
          warnings.push(`No se pudo eliminar resto antiguo (${legacyPath}); se limpiará al reiniciar Antigravity.`);
        }
      }
    }
  }
  actions.push(`Runtime autocontenido actualizado (in-place): ${runtimeDir}`);

  // 4. Sincronizar flag uiEnabled en meta.json si ya existe
  const existingMeta = readJsonIfExists(paths.metaJson);
  if (existingMeta && typeof existingMeta === 'object' && !Array.isArray(existingMeta)) {
    if (!dryRun) {
      writeJsonAtomic(paths.metaJson, {
        ...existingMeta,
        uiEnabled: true
      });
    }
  }

  return {
    ok: true,
    dryRun,
    pluginDir: destDir,
    version: PACKAGE_VERSION,
    actions,
    warnings
  };
}

export function uninstallAntigravityUiPlugin(flags = {}) {
  const dryRun = Boolean(flags['dry-run']);
  const paths = getGlobalPaths(flags.home);
  const pluginDir = paths.geminiUiPluginDir;
  const existed = fs.existsSync(pluginDir);

  if (existed && !dryRun) {
    fs.rmSync(pluginDir, { recursive: true, force: true });
  }

  const existingMeta = readJsonIfExists(paths.metaJson);
  if (existingMeta && typeof existingMeta === 'object' && !Array.isArray(existingMeta)) {
    if (!dryRun && existingMeta.uiEnabled !== false) {
      writeJsonAtomic(paths.metaJson, {
        ...existingMeta,
        uiEnabled: false
      });
    }
  }

  return {
    ok: true,
    dryRun,
    removed: existed,
    pluginDir
  };
}

export async function runUi(subcommand = 'status', flags = {}) {
  const rawSub = typeof subcommand === 'string' && subcommand.trim() ? subcommand.trim().toLowerCase() : 'status';
  const jsonOutput = Boolean(flags.json);

  if (!VALID_SUBCOMMAND_SET.has(rawSub)) {
    const suggestion = suggestClosest(rawSub, VALID_SUBCOMMANDS);
    const hint = suggestion ? ` ¿Quisiste decir "${suggestion}"?` : '';
    const msg = `Subcomando desconocido para ui: "${subcommand}".${hint} Usa: install, uninstall o status.`;
    if (jsonOutput) {
      console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
    } else {
      console.error(msg);
    }
    return 1;
  }

  const theme = createGuideTheme(shouldUseColor(flags));

  if (rawSub === 'status') {
    const status = getAntigravityUiStatus(flags);
    if (jsonOutput) {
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
    console.log(
      `  ${renderStatusLine(
        theme,
        status.complete && status.versionMatch ? 'OK' : status.installed ? 'WARN' : 'SKIP',
        status.complete
          ? `Plugin instalado en ${status.pluginDir} (v${status.version || '?'} | CLI v${status.cliVersion})`
          : status.installed
            ? `Plugin incompleto en ${status.pluginDir} (faltan: ${status.missingFiles.join(', ')})`
            : `Plugin no instalado (${status.pluginDir})`
      )}`
    );
    console.log('');
    console.log(
      renderNextStep(
        theme,
        status.complete && status.versionMatch
          ? 'En Antigravity, abre el panel con el pill [Skill Workflow](sidecar://skill-workflow/swf_panel/) o el botón "+" del panel lateral.'
          : 'Instala o actualiza el plugin sidecar exclusivo de Antigravity.',
        [status.complete && status.versionMatch ? 'swf doctor' : 'swf ui install']
      )
    );
    return 0;
  }

  if (rawSub === 'install') {
    const res = installAntigravityUiPlugin(flags);
    if (jsonOutput) {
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

  // uninstall
  const res = uninstallAntigravityUiPlugin(flags);
  if (jsonOutput) {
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
