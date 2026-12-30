import fs from 'node:fs';
import path from 'node:path';
import { runGitReadOnly } from '../git.mjs';
import { isSensitiveFile, scanSecretsInText } from '../security-rules.mjs';

export const DEFAULT_MAX_DIFF_LINES = 400;
export const DEFAULT_MAX_FILE_LINES = 400;
export const MICRO_CHANGE_MAX_FILES = 2;

const MAX_UNTRACKED_READ_BYTES = 1024 * 1024;
export const TEST_FILE_REGEX = /(?:^|\/)(?:test|tests|__tests__)\/.*|\.(?:test|spec)\.[a-z0-9]+$/i;
export const CODE_FILE_REGEX = /\.(?:mjs|cjs|js|jsx|ts|tsx|py|go|rs|java|kt|dart)$/i;
const TEST_CHEAT_REGEX = /\b(?:(?:test|it|describe)\.(?:skip|only)|xit|xdescribe)\s*\(|\.(?:skip|only)\s*\(/;
const EMPTY_CATCH_REGEX = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/;
const SKIP_SECRET_SCAN_PATTERNS = [/^\.githooks\//, /^\.github\/workflows\/ci\.yml$/];
const HUNK_HEADER_REGEX = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

function refExists(cwd, ref) {
  if (!ref || typeof ref !== 'string') return false;
  return runGitReadOnly(cwd, ['rev-parse', '--verify', '--quiet', ref]).ok;
}

export function resolveDiffBaseRef(cwd, explicitBase = null) {
  if (explicitBase && refExists(cwd, explicitBase)) {
    return explicitBase;
  }

  const branchRes = runGitReadOnly(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']);
  const branch = branchRes.ok ? branchRes.stdout : null;

  if (branch === 'dev') {
    if (refExists(cwd, 'main')) return 'main';
    if (refExists(cwd, 'master')) return 'master';
  } else if (branch && branch !== 'main' && branch !== 'master') {
    if (refExists(cwd, 'dev')) return 'dev';
    if (refExists(cwd, 'main')) return 'main';
    if (refExists(cwd, 'master')) return 'master';
  }

  return refExists(cwd, 'HEAD') ? 'HEAD' : null;
}

function getOrCreateFileEntry(map, rawPath) {
  const filePath = String(rawPath || '').replace(/\\/g, '/');
  if (!map.has(filePath)) {
    map.set(filePath, { path: filePath, addedLines: [], addedCount: 0, removedCount: 0 });
  }
  return map.get(filePath);
}

function parseUnifiedDiff(diffText, fileMap) {
  if (!diffText) return;
  let current = null;
  let nextLine = 0;

  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('+++ ')) {
      const target = rawLine.slice(4).trim();
      current = target === '/dev/null' ? null : getOrCreateFileEntry(fileMap, target.replace(/^b\//, ''));
      continue;
    }
    if (rawLine.startsWith('diff --git ') || rawLine.startsWith('--- ')) continue;

    const hunk = rawLine.match(HUNK_HEADER_REGEX);
    if (hunk) {
      nextLine = Number.parseInt(hunk[1], 10);
      continue;
    }
    if (!current) continue;

    if (rawLine.startsWith('+')) {
      current.addedLines.push({ line: nextLine, text: rawLine.slice(1) });
      current.addedCount += 1;
      nextLine += 1;
    } else if (rawLine.startsWith('-')) {
      current.removedCount += 1;
    }
  }
}

function readUntrackedFileLines(absPath) {
  try {
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size > MAX_UNTRACKED_READ_BYTES) return [];
    const buf = fs.readFileSync(absPath);
    if (buf.includes(0)) return [];
    return buf.toString('utf8').split(/\r?\n/).map((text, idx) => ({ line: idx + 1, text }));
  } catch {
    return [];
  }
}

export function collectDiffChanges(cwd, baseRef) {
  const fileMap = new Map();
  if (baseRef) {
    const diffRes = runGitReadOnly(cwd, ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef]);
    if (diffRes.ok) parseUnifiedDiff(diffRes.stdout, fileMap);
  } else {
    const staged = runGitReadOnly(cwd, ['-c', 'core.quotepath=false', 'diff', '--cached', '-U0']);
    if (staged.ok) parseUnifiedDiff(staged.stdout, fileMap);
    const unstaged = runGitReadOnly(cwd, ['-c', 'core.quotepath=false', 'diff', '-U0']);
    if (unstaged.ok) parseUnifiedDiff(unstaged.stdout, fileMap);
  }

  const untrackedRes = runGitReadOnly(cwd, [
    '-c',
    'core.quotepath=false',
    'ls-files',
    '--others',
    '--exclude-standard'
  ]);
  if (untrackedRes.ok && untrackedRes.stdout) {
    for (const relPath of untrackedRes.stdout.split(/\r?\n/)) {
      if (!relPath) continue;
      const entry = getOrCreateFileEntry(fileMap, relPath);
      const lines = readUntrackedFileLines(path.join(cwd, relPath));
      entry.addedLines.push(...lines);
      entry.addedCount += lines.length;
    }
  }

  return [...fileMap.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function scanFileFindings({ cwd, file, maxFileLines }) {
  const findings = [];
  if (isSensitiveFile(file.path)) {
    findings.push({
      id: 'sensitive-file',
      level: 'FAIL',
      file: file.path,
      line: null,
      message: `Archivo sensible detectado en el diff: ${file.path}`
    });
  }

  const skipSecrets = SKIP_SECRET_SCAN_PATTERNS.some((pattern) => pattern.test(file.path));
  if (!skipSecrets && file.addedLines.length > 0) {
    const joined = file.addedLines.map((item) => item.text).join('\n');
    for (const secret of scanSecretsInText(joined)) {
      const actualLine = file.addedLines[secret.line - 1]?.line ?? secret.line;
      findings.push({
        id: 'secret-detected',
        level: 'FAIL',
        file: file.path,
        line: actualLine,
        message: `Posible secreto (${secret.type}) en ${file.path}:${actualLine}`
      });
    }
  }

  const isTestFile = TEST_FILE_REGEX.test(file.path);
  const isCodeFile = CODE_FILE_REGEX.test(file.path);
  for (const item of file.addedLines) {
    const trimmed = item.text.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

    if (isTestFile && TEST_CHEAT_REGEX.test(item.text)) {
      findings.push({
        id: 'test-cheat',
        level: 'WARN',
        file: file.path,
        line: item.line,
        message: `Posible omisión o enfoque forzado (.skip/.only/xit/xdescribe) en ${file.path}:${item.line}`
      });
    }
    if (isCodeFile && EMPTY_CATCH_REGEX.test(item.text)) {
      findings.push({
        id: 'empty-catch',
        level: 'WARN',
        file: file.path,
        line: item.line,
        message: `Bloque catch vacío detectado en ${file.path}:${item.line}`
      });
    }
  }

  if (isCodeFile) {
    const absPath = path.join(cwd, file.path);
    if (fs.existsSync(absPath)) {
      try {
        const lineCount = fs.readFileSync(absPath, 'utf8').split(/\r?\n/).length;
        if (lineCount > maxFileLines) {
          findings.push({
            id: 'large-file',
            level: 'WARN',
            file: file.path,
            line: null,
            message: `${file.path} tiene ${lineCount} líneas (presupuesto: ${maxFileLines}).`
          });
        }
      } catch {
        // Ignore unreadable files during advisory line-count scan.
      }
    }
  }

  return findings;
}

export function scanDiff({
  cwd,
  baseRef = null,
  maxDiffLines = DEFAULT_MAX_DIFF_LINES,
  maxFileLines = DEFAULT_MAX_FILE_LINES
}) {
  const files = collectDiffChanges(cwd, baseRef);
  const findings = [];
  let linesAdded = 0;
  let linesRemoved = 0;

  for (const file of files) {
    linesAdded += file.addedCount;
    linesRemoved += file.removedCount;
    findings.push(...scanFileFindings({ cwd, file, maxFileLines }));
  }

  const totalLines = linesAdded + linesRemoved;
  const exceedsBudget = totalLines > maxDiffLines;
  if (exceedsBudget) {
    findings.push({
      id: 'diff-budget',
      level: 'WARN',
      file: null,
      line: null,
      message: `Diff supera el presupuesto de ${maxDiffLines} líneas (${totalLines} líneas); considera dividir con chained-pr.`
    });
  }

  return {
    baseRef,
    files,
    budget: {
      filesChanged: files.length,
      linesAdded,
      linesRemoved,
      totalLines,
      maxDiffLines,
      exceedsBudget,
      exceedsMicroScope: files.length > MICRO_CHANGE_MAX_FILES
    },
    findings
  };
}
