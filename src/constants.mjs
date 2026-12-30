import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PACKAGE_ROOT = path.resolve(__dirname, '..');

function readPackageMeta() {
  const pkgPath = path.join(PACKAGE_ROOT, 'package.json');
  try {
    return JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  } catch {
    return { name: 'skill-workflow', version: '1.0.0' };
  }
}

const pkg = readPackageMeta();

export const PACKAGE_NAME = pkg.name || 'skill-workflow';
export const PACKAGE_VERSION = pkg.version || '1.0.0';

export const PLACEHOLDER_OWNER = '<tu-usuario>';
export const DEFAULT_REPO = 'ysrael-rojas/skill-workflow';
export const GITHUB_REPO_SLUG_REGEX = /github\.com(?::\d+)?[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i;

export const PROTECTED_BRANCHES = new Set(['main', 'master']);

export const UPDATE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const FETCH_TIMEOUT_MS = 2000;

export const BLOCK_START_PREFIX = '<!-- skill-workflow:start';
export const BLOCK_END_MARKER = '<!-- skill-workflow:end -->';

export const WIKI_MAX_LINES = 40;
export const WIKI_MAX_BYTES = 2560;
export const WIKI_REPO_DIR = 'docs/wiki';
export const SPECS_REPO_DIR = 'docs/specs';
export const CORE_SKILLS = ['skill-workflow', 'spec-and-slice', 'debug', 'security-audit'];
export const OPTIONAL_SKILLS = ['llm-wiki'];
export const ALL_SKILLS = [...CORE_SKILLS, ...OPTIONAL_SKILLS];
export const WIKI_MODES = ['repo', 'external'];
export const WIKI_GOTCHA_TYPES = ['gotcha', 'contradiction', 'friction'];
export const WIKI_GOTCHA_STATUSES = ['open', 'resolved', 'promoted'];
export const WIKI_BLOCK_START = '<!-- skill-workflow:wiki:start -->';
export const WIKI_BLOCK_END = '<!-- skill-workflow:wiki:end -->';
export const WIKI_TEMPLATE_FILES = [
  'index.md.tmpl',
  'architecture.md.tmpl',
  'decisions/README.md.tmpl',
  'gotchas.md.tmpl',
  'log.md.tmpl'
];

export function resolveHomeDir(customHome) {
  if (customHome && typeof customHome === 'string') {
    return path.resolve(customHome);
  }
  if (process.env.SKILL_WORKFLOW_HOME) {
    return path.resolve(process.env.SKILL_WORKFLOW_HOME);
  }
  return os.homedir();
}

export function resolveRepoSlug(repoOverride) {
  if (repoOverride && typeof repoOverride === 'string' && repoOverride.trim()) {
    return repoOverride.trim();
  }
  if (process.env.SKILL_WORKFLOW_REPO && process.env.SKILL_WORKFLOW_REPO.trim()) {
    return process.env.SKILL_WORKFLOW_REPO.trim();
  }
  const repoUrl = pkg?.repository?.url;
  if (typeof repoUrl === 'string') {
    const match = repoUrl.match(GITHUB_REPO_SLUG_REGEX);
    if (match) {
      return match[1];
    }
  }
  return DEFAULT_REPO;
}

export function getGlobalPaths(homeDir) {
  const home = resolveHomeDir(homeDir);
  return {
    home,
    geminiConfigDir: path.join(home, '.gemini', 'config'),
    geminiPluginsDir: path.join(home, '.gemini', 'config', 'plugins'),
    geminiUiPluginDir: path.join(home, '.gemini', 'config', 'plugins', 'skill-workflow'),
    geminiAgentsMd: path.join(home, '.gemini', 'config', 'AGENTS.md'),
    geminiHooksJson: path.join(home, '.gemini', 'config', 'hooks.json'),
    claudeDir: path.join(home, '.claude'),
    claudeMd: path.join(home, '.claude', 'CLAUDE.md'),
    geminiSkillsDir: path.join(home, '.gemini', 'config', 'skills'),
    geminiSkillDir: path.join(home, '.gemini', 'config', 'skills', 'skill-workflow'),
    geminiWikiSkillDir: path.join(home, '.gemini', 'config', 'skills', 'llm-wiki'),
    globalSkillsDir: path.join(home, '.agents', 'skills'),
    globalSkillDir: path.join(home, '.agents', 'skills', 'skill-workflow'),
    globalWikiSkillDir: path.join(home, '.agents', 'skills', 'llm-wiki'),
    claudeSkillsDir: path.join(home, '.claude', 'skills'),
    claudeSkillDir: path.join(home, '.claude', 'skills', 'skill-workflow'),
    claudeWikiSkillDir: path.join(home, '.claude', 'skills', 'llm-wiki'),
    claudeSettingsJson: path.join(home, '.claude', 'settings.json'),
    stateDir: path.join(home, '.skill-workflow'),
    metaJson: path.join(home, '.skill-workflow', 'meta.json'),
    updateCacheJson: path.join(home, '.skill-workflow', 'update-check.json'),
    sessionStartHook: path.join(home, '.skill-workflow', 'session-start-hook.mjs'),
    wikisDir: path.join(home, '.skill-workflow', 'wikis'),
    wikisRegistryJson: path.join(home, '.skill-workflow', 'wikis', 'registry.json')
  };
}
