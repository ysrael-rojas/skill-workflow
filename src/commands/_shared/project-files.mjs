import fs from 'node:fs';
import path from 'node:path';
import { PACKAGE_ROOT } from '../../constants.mjs';
import { readJsonState } from '../../json-store.mjs';
import { normalizeLf } from '../../templates.mjs';
import { isPlainObject } from './cli-io.mjs';

const EXECUTABLE_MODE = 0o755;

/**
 * Returns canonical paths for project-level skill-workflow artifacts.
 */
export function getProjectPaths(cwd) {
  return {
    root: cwd,
    agentsDir: path.join(cwd, '.agents'),
    rulesDir: path.join(cwd, '.agents', 'rules'),
    manifestJson: path.join(cwd, '.agents', 'skill-workflow.json'),
    contractMd: path.join(cwd, '.agents', 'rules', 'contract.md'),
    agentsMd: path.join(cwd, 'AGENTS.md'),
    claudeMd: path.join(cwd, 'CLAUDE.md'),
    changelogMd: path.join(cwd, 'docs', 'registro-cambios.md'),
    envProdExample: path.join(cwd, '.env.prod.example'),
    gitignore: path.join(cwd, '.gitignore'),
    githooksDir: path.join(cwd, '.githooks'),
    preCommitHook: path.join(cwd, '.githooks', 'pre-commit'),
    prePushHook: path.join(cwd, '.githooks', 'pre-push'),
    hooksGitAttributes: path.join(cwd, '.githooks', '.gitattributes'),
    githubDir: path.join(cwd, '.github'),
    prTemplate: path.join(cwd, '.github', 'PULL_REQUEST_TEMPLATE.md'),
    workflowsDir: path.join(cwd, '.github', 'workflows'),
    protectMainWorkflow: path.join(cwd, '.github', 'workflows', 'protect-main-source.yml'),
    ciWorkflow: path.join(cwd, '.github', 'workflows', 'ci.yml'),
    packageJson: path.join(cwd, 'package.json')
  };
}

/**
 * Reads `.agents/skill-workflow.json` while explicitly distinguishing missing vs corrupted states.
 */
export function readProjectManifest(cwd) {
  const manifestPath = path.join(cwd, '.agents', 'skill-workflow.json');
  const state = readJsonState(manifestPath);
  if (state.status === 'missing') {
    return { status: 'missing', data: null, path: manifestPath, error: null };
  }
  if (state.status === 'corrupted') {
    return {
      status: 'corrupted',
      data: null,
      path: manifestPath,
      error: state.error?.message || String(state.error || 'JSON inválido')
    };
  }
  if (!isPlainObject(state.data)) {
    return {
      status: 'corrupted',
      data: null,
      path: manifestPath,
      error: 'El contenido raíz no es un objeto JSON válido.'
    };
  }
  return { status: 'ok', data: state.data, path: manifestPath, error: null };
}

/**
 * Writes a managed text file respecting dry-run, overwrite policy, and executable mode.
 */
export function writeManagedFile(
  filePath,
  content,
  { overwrite = true, dryRun = false, executable = false } = {}
) {
  const exists = fs.existsSync(filePath);
  if (exists && !overwrite) {
    return 'skipped';
  }
  if (!dryRun) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
    if (executable) {
      fs.chmodSync(filePath, EXECUTABLE_MODE);
    }
  }
  return exists ? 'updated' : 'created';
}

/**
 * Synchronizes `.githooks/{pre-commit,pre-push,.gitattributes}` from bundled templates using LF endings.
 */
export function syncProjectGitHooks(cwd, { dryRun = false } = {}) {
  const paths = getProjectPaths(cwd);
  const specs = [
    { src: 'pre-commit', dest: paths.preCommitHook, executable: true },
    { src: 'pre-push', dest: paths.prePushHook, executable: true },
    { src: '.gitattributes', dest: paths.hooksGitAttributes, executable: false }
  ];

  const results = [];
  for (const spec of specs) {
    const srcPath = path.join(PACKAGE_ROOT, 'templates', 'githooks', spec.src);
    const content = normalizeLf(fs.readFileSync(srcPath, 'utf8'));
    const status = writeManagedFile(spec.dest, content, {
      overwrite: true,
      dryRun,
      executable: spec.executable
    });
    results.push({ name: `.githooks/${spec.src}`, path: spec.dest, status });
  }
  return results;
}

/**
 * Synchronizes GitHub PR template and main-branch protection workflow.
 */
export function syncGithubProtectionTemplates(
  cwd,
  { overwrite = true, dryRun = false, onlyIfExists = false } = {}
) {
  const paths = getProjectPaths(cwd);
  const specs = [
    {
      label: '.github/PULL_REQUEST_TEMPLATE.md',
      src: path.join(PACKAGE_ROOT, 'templates', 'github', 'PULL_REQUEST_TEMPLATE.md'),
      dest: paths.prTemplate
    },
    {
      label: '.github/workflows/protect-main-source.yml',
      src: path.join(PACKAGE_ROOT, 'templates', 'github', 'workflows', 'protect-main-source.yml'),
      dest: paths.protectMainWorkflow
    }
  ];

  const results = [];
  for (const spec of specs) {
    if (onlyIfExists && !fs.existsSync(spec.dest)) {
      continue;
    }
    const content = normalizeLf(fs.readFileSync(spec.src, 'utf8'));
    const status = writeManagedFile(spec.dest, content, { overwrite, dryRun });
    results.push({ label: spec.label, path: spec.dest, status });
  }
  return results;
}
