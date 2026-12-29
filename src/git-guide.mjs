import path from 'node:path';
import {
  inspectBranchRange,
  inspectGitStatus,
  inspectUpstream,
  inspectWorkingTree,
  isGhAvailable
} from './git.mjs';
import { buildCommitSection, buildPushSection, recommendCommitMessage } from './git/commit-advisor.mjs';
import { buildPostMergeSection, buildPrSection, resolvePrBaseBranch } from './git/pr-advisor.mjs';
import { quoteArg, resolveShell } from './git/shell-quote.mjs';
import { readJsonIfExists } from './json-store.mjs';

export {
  buildCommitSection,
  buildPostMergeSection,
  buildPrSection,
  buildPushSection,
  quoteArg,
  recommendCommitMessage,
  resolvePrBaseBranch,
  resolveShell
};

/**
 * Collects full read-only context and builds commit, push, and PR guidance for a project.
 */
export function buildGitGuideData(cwd, flags = {}) {
  const manifest = readJsonIfExists(path.join(cwd, '.agents', 'skill-workflow.json'));
  const gitGuideEnabled = Boolean(manifest && manifest.gitGuide === true);

  const shell = resolveShell(flags.shell);
  const git = inspectGitStatus(cwd);
  const workingTree = git.isRepo
    ? inspectWorkingTree(cwd)
    : { files: [], staged: [], unstaged: [], untracked: [], sensitiveFiles: [], safeFiles: [] };
  const upstream = git.isRepo && git.hasCommits
    ? inspectUpstream(cwd)
    : { hasUpstream: false, upstream: null, behind: 0, ahead: 0 };

  let baseBranch = resolvePrBaseBranch(git.currentBranch, git, flags.base);
  let range = git.isRepo && git.hasCommits
    ? inspectBranchRange(cwd, baseBranch)
    : { baseExists: false, baseRef: null, commits: [], changedFiles: [] };

  if (!flags.base && baseBranch === 'main' && !range.baseExists && git.isRepo && git.hasCommits) {
    const masterRange = inspectBranchRange(cwd, 'master');
    if (masterRange.baseExists) {
      baseBranch = 'master';
      range = masterRange;
    }
  }

  const ghAvailable = isGhAvailable();
  const overrides = { type: flags.type, scope: flags.scope, msg: flags.msg };
  const commit = buildCommitSection({ git, workingTree, shell, overrides });
  const push = buildPushSection({ git, upstream, workingTree });
  const pr = buildPrSection({ cwd, git, workingTree, range, baseBranch, shell, ghAvailable, manifest });

  return {
    cwd,
    gitGuideEnabled,
    hasManifest: Boolean(manifest),
    shell,
    git: {
      isRepo: git.isRepo,
      hasCommits: git.hasCommits,
      currentBranch: git.currentBranch,
      hasDev: git.hasDev,
      hasMain: git.hasMain,
      originUrl: git.originUrl,
      isGitHubOrigin: git.isGitHubOrigin,
      upstream
    },
    workingTree: {
      total: workingTree.files.length,
      staged: workingTree.staged.length,
      unstaged: workingTree.unstaged.length,
      untracked: workingTree.untracked.length,
      sensitiveFiles: workingTree.sensitiveFiles,
      safeFiles: workingTree.safeFiles
    },
    commit,
    push,
    pr
  };
}
