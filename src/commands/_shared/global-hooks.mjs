import path from 'node:path';
import { ALL_SKILLS, CORE_SKILLS, OPTIONAL_SKILLS } from '../../constants.mjs';
import { readJsonState, writeJsonAtomic } from '../../json-store.mjs';
import { isPlainObject } from './cli-io.mjs';

export const CLAUDE_HOOK_MARKER = 'session-start-hook.mjs';
export const SKILL_WORKFLOW_DIR_MARKER = '.skill-workflow';
export const GEMINI_HOOK_KEY = 'skill-workflow-update-check';
export const SESSION_START_HOOK_TIMEOUT_SEC = 5;

/**
 * Reads a JSON file and guarantees a plain object root, distinguishing I/O errors from invalid JSON.
 */
export function readJsonObjectFile(filePath, { label = filePath } = {}) {
  const state = readJsonState(filePath);
  if (state.status === 'missing') {
    return { status: 'missing', data: {}, warning: null };
  }
  if (state.status === 'corrupted') {
    const isSyntax = state.error instanceof SyntaxError;
    const reason = isSyntax
      ? 'contiene JSON inválido'
      : `no se pudo leer (${state.error?.message || state.error})`;
    return {
      status: 'error',
      data: null,
      warning: `${label} ${reason}; no se modificó.`
    };
  }
  if (!isPlainObject(state.data)) {
    return {
      status: 'error',
      data: null,
      warning: `${label} no tiene un objeto JSON en la raíz; no se modificó.`
    };
  }
  return { status: 'ok', data: state.data, warning: null };
}

export function isSkillWorkflowClaudeHook(hook) {
  if (!isPlainObject(hook) || hook.type !== 'command' || typeof hook.command !== 'string') {
    return false;
  }
  const normalized = hook.command.replace(/\\/g, '/');
  return normalized.includes(`${SKILL_WORKFLOW_DIR_MARKER}/${CLAUDE_HOOK_MARKER}`);
}

function updateClaudeHookEntry(entry, expectedCommand) {
  if (!isPlainObject(entry) || !Array.isArray(entry.hooks)) {
    return { entry, found: false, changed: false };
  }
  let found = false;
  let changed = false;
  const hooks = entry.hooks.map((hook) => {
    if (!isSkillWorkflowClaudeHook(hook)) return hook;
    found = true;
    if (hook.command === expectedCommand && hook.timeout === SESSION_START_HOOK_TIMEOUT_SEC) {
      return hook;
    }
    changed = true;
    return {
      ...hook,
      type: 'command',
      command: expectedCommand,
      timeout: SESSION_START_HOOK_TIMEOUT_SEC
    };
  });
  return { entry: { ...entry, hooks }, found, changed };
}

/**
 * Registers or updates the skill-workflow SessionStart hook in Claude's settings.json.
 */
export function upsertClaudeSessionStartHook(settingsPath, hookScriptPath, { dryRun = false } = {}) {
  const actions = [];
  const warnings = [];
  const loaded = readJsonObjectFile(settingsPath, { label: settingsPath });
  if (loaded.status === 'error') {
    warnings.push(`${settingsPath} ${loaded.warning.replace(`${settingsPath} `, '').replace('no se modificó.', 'no se registró el hook de Claude.')}`);
    return { status: 'error', actions, warnings };
  }

  const settings = loaded.data;
  if (settings.hooks !== undefined && !isPlainObject(settings.hooks)) {
    warnings.push(`${settingsPath} tiene un campo "hooks" no válido; no se registró el hook de Claude.`);
    return { status: 'error', actions, warnings };
  }

  const hooksObj = isPlainObject(settings.hooks) ? { ...settings.hooks } : {};
  const existingEntries = hooksObj.SessionStart;
  if (existingEntries !== undefined && !Array.isArray(existingEntries)) {
    warnings.push(`${settingsPath} tiene "hooks.SessionStart" con formato no válido; no se registró el hook de Claude.`);
    return { status: 'error', actions, warnings };
  }

  const expectedCommand = `node "${hookScriptPath}" --host claude`;
  const entries = Array.isArray(existingEntries) ? existingEntries : [];
  let found = false;
  let changed = false;

  const updatedEntries = entries.map((entry) => {
    const res = updateClaudeHookEntry(entry, expectedCommand);
    if (res.found) found = true;
    if (res.changed) changed = true;
    return res.entry;
  });

  if (!found) {
    updatedEntries.push({
      hooks: [
        {
          type: 'command',
          command: expectedCommand,
          timeout: SESSION_START_HOOK_TIMEOUT_SEC
        }
      ]
    });
    changed = true;
  }

  if (changed && !dryRun) {
    hooksObj.SessionStart = updatedEntries;
    writeJsonAtomic(settingsPath, { ...settings, hooks: hooksObj });
  }

  if (changed) {
    actions.push(`Hook SessionStart de Claude registrado en: ${settingsPath}`);
  } else {
    actions.push(`Hook SessionStart de Claude ya actualizado en: ${settingsPath}`);
  }
  return { status: changed ? 'updated' : 'unchanged', actions, warnings };
}

function pruneClaudeHookEntry(entry) {
  if (!isPlainObject(entry) || !Array.isArray(entry.hooks)) {
    return { keep: true, entry, removedAny: false };
  }
  const filtered = entry.hooks.filter((hook) => !isSkillWorkflowClaudeHook(hook));
  const removedAny = filtered.length !== entry.hooks.length;
  if (removedAny && filtered.length === 0) {
    return { keep: false, entry: null, removedAny: true };
  }
  return { keep: true, entry: removedAny ? { ...entry, hooks: filtered } : entry, removedAny };
}

/**
 * Removes only the skill-workflow SessionStart hook from Claude's settings.json.
 */
export function removeClaudeSessionStartHook(settingsPath, { dryRun = false } = {}) {
  const removed = [];
  const skipped = [];
  const warnings = [];
  const loaded = readJsonObjectFile(settingsPath, { label: settingsPath });
  if (loaded.status === 'missing') {
    return { status: 'missing', removed, skipped, warnings };
  }
  if (loaded.status === 'error') {
    warnings.push(`${settingsPath} ${loaded.warning.replace(`${settingsPath} `, '').replace('no se modificó.', 'no se limpió el hook de Claude.')}`);
    return { status: 'error', removed, skipped, warnings };
  }

  const settings = loaded.data;
  if (!isPlainObject(settings.hooks) || !Array.isArray(settings.hooks.SessionStart)) {
    skipped.push(`${settingsPath} (sin hook SessionStart de skill-workflow)`);
    return { status: 'skipped', removed, skipped, warnings };
  }

  let removedAny = false;
  const nextEntries = [];
  for (const entry of settings.hooks.SessionStart) {
    const res = pruneClaudeHookEntry(entry);
    if (res.removedAny) removedAny = true;
    if (res.keep) nextEntries.push(res.entry);
  }

  if (!removedAny) {
    skipped.push(`${settingsPath} (sin hook de skill-workflow; hooks de terceros preservados)`);
    return { status: 'skipped', removed, skipped, warnings };
  }

  if (!dryRun) {
    const nextHooks = { ...settings.hooks };
    if (nextEntries.length > 0) {
      nextHooks.SessionStart = nextEntries;
    } else {
      delete nextHooks.SessionStart;
    }
    const nextSettings = { ...settings };
    if (Object.keys(nextHooks).length > 0) {
      nextSettings.hooks = nextHooks;
    } else {
      delete nextSettings.hooks;
    }
    writeJsonAtomic(settingsPath, nextSettings);
  }

  removed.push(`Hook SessionStart de skill-workflow removido de ${settingsPath}`);
  return { status: 'removed', removed, skipped, warnings };
}

/**
 * Registers or updates the skill-workflow SessionStart hook in Gemini's hooks.json.
 */
export function upsertGeminiSessionStartHook(hooksJsonPath, hookScriptPath, { dryRun = false } = {}) {
  const actions = [];
  const warnings = [];
  const loaded = readJsonObjectFile(hooksJsonPath, { label: hooksJsonPath });
  if (loaded.status === 'error') {
    warnings.push(`${hooksJsonPath} ${loaded.warning.replace(`${hooksJsonPath} `, '').replace('no se modificó.', 'no se sobrescribió.')}`);
    return { status: 'error', actions, warnings };
  }

  const existingHooks = loaded.data;
  // Antigravity expects the nested SessionStart array schema with POSIX slashes.
  const normalizedHookScript = hookScriptPath.replace(/\\/g, '/');
  const mergedHooks = {
    ...existingHooks,
    [GEMINI_HOOK_KEY]: {
      enabled: true,
      SessionStart: [
        {
          type: 'command',
          command: `node "${normalizedHookScript}"`,
          timeout: SESSION_START_HOOK_TIMEOUT_SEC
        }
      ]
    }
  };
  if (!dryRun) {
    writeJsonAtomic(hooksJsonPath, mergedHooks);
  }
  actions.push(`Hook SessionStart registrado en: ${hooksJsonPath}`);
  return { status: 'updated', actions, warnings };
}

/**
 * Removes only the skill-workflow SessionStart hook from Gemini's hooks.json.
 */
export function removeGeminiSessionStartHook(hooksJsonPath, { dryRun = false } = {}) {
  const removed = [];
  const skipped = [];
  const warnings = [];
  const loaded = readJsonObjectFile(hooksJsonPath, { label: hooksJsonPath });
  if (loaded.status === 'missing') {
    return { status: 'missing', removed, skipped, warnings };
  }
  if (loaded.status === 'error') {
    warnings.push(`${hooksJsonPath} ${loaded.warning.replace(`${hooksJsonPath} `, '').replace('no se modificó.', 'no se limpió el hook.')}`);
    return { status: 'error', removed, skipped, warnings };
  }

  const hooksData = loaded.data;
  if (!Object.hasOwn(hooksData, GEMINI_HOOK_KEY)) {
    skipped.push(`${hooksJsonPath} (sin hook de skill-workflow)`);
    return { status: 'skipped', removed, skipped, warnings };
  }

  const nextHooks = { ...hooksData };
  delete nextHooks[GEMINI_HOOK_KEY];
  if (!dryRun) {
    writeJsonAtomic(hooksJsonPath, nextHooks);
  }
  removed.push(`Hook ${GEMINI_HOOK_KEY} removido de ${hooksJsonPath}`);
  return { status: 'removed', removed, skipped, warnings };
}

/**
 * Returns the canonical list of global skill target directories.
 */
export function getGlobalSkillTargets(paths, { includeClaude = false, includeWiki = false } = {}) {
  const roots = [paths.geminiSkillsDir, paths.globalSkillsDir];
  if (includeClaude) {
    roots.push(paths.claudeSkillsDir);
  }
  const skillNames = includeWiki ? [...CORE_SKILLS, ...OPTIONAL_SKILLS] : CORE_SKILLS;
  const targets = [];
  for (const skillName of skillNames) {
    for (const rootDir of roots) {
      targets.push({ source: skillName, dest: path.join(rootDir, skillName) });
    }
  }
  return targets;
}

/**
 * Returns every installable skill directory across Gemini, Agents, and Claude roots.
 */
export function getAllGlobalSkillDirs(paths) {
  const roots = [paths.geminiSkillsDir, paths.globalSkillsDir, paths.claudeSkillsDir];
  const dirs = [];
  for (const rootDir of roots) {
    for (const skillName of ALL_SKILLS) {
      dirs.push(path.join(rootDir, skillName));
    }
  }
  return dirs;
}
