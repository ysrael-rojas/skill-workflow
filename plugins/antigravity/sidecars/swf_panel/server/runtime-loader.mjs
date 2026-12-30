import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function resolveRuntimeRoot(baseDir) {
  const installedRuntime = path.resolve(baseDir, '..', '..', 'runtime');
  if (fs.existsSync(path.join(installedRuntime, 'src', 'constants.mjs'))) {
    return installedRuntime;
  }
  const repoRoot = path.resolve(baseDir, '..', '..', '..', '..');
  if (fs.existsSync(path.join(repoRoot, 'src', 'constants.mjs'))) {
    return repoRoot;
  }
  throw new Error('No se encontró el runtime de skill-workflow (src/constants.mjs).');
}

export async function loadRuntimeModules(baseDir) {
  const runtimeRoot = resolveRuntimeRoot(baseDir);
  const importRuntime = (relPath) => import(pathToFileURL(path.join(runtimeRoot, relPath)).href);

  const [
    constantsMod,
    gitMod,
    gitGuideMod,
    gitGraphMod,
    jsonStoreMod,
    statusCmdMod,
    doctorCmdMod,
    releaseCmdMod,
    guideCmdMod,
    logCmdMod,
    commandsCmdMod,
    wikiMod,
    verifyMod,
    verifyCmdMod,
    specsMod
  ] = await Promise.all([
    importRuntime('src/constants.mjs'),
    importRuntime('src/git.mjs'),
    importRuntime('src/git-guide.mjs'),
    importRuntime('src/git-graph.mjs'),
    importRuntime('src/json-store.mjs'),
    importRuntime('src/commands/status.mjs'),
    importRuntime('src/commands/doctor.mjs'),
    importRuntime('src/commands/release.mjs'),
    importRuntime('src/commands/guide.mjs'),
    importRuntime('src/commands/log.mjs'),
    importRuntime('src/commands/commands.mjs'),
    importRuntime('src/wiki.mjs'),
    importRuntime('src/verify.mjs'),
    importRuntime('src/commands/verify.mjs'),
    importRuntime('src/specs.mjs')
  ]);

  return {
    constantsMod,
    gitMod,
    gitGuideMod,
    gitGraphMod,
    jsonStoreMod,
    statusCmdMod,
    doctorCmdMod,
    releaseCmdMod,
    guideCmdMod,
    logCmdMod,
    commandsCmdMod,
    wikiMod,
    verifyMod,
    verifyCmdMod,
    specsMod
  };
}
