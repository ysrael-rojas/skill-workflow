import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runGitReadOnly } from '../git.mjs';
import { readJsonState, writeJsonAtomic } from '../json-store.mjs';

export const CACHE_FILENAME = 'swf-verify-last.json';
const CACHE_VERSION = 1;
const MAX_HASH_FILE_BYTES = 2 * 1024 * 1024;
const MAX_FINGERPRINT_FILES = 200;
const FINGERPRINT_HEX_LEN = 24;

export function resolveGitDir(cwd) {
  const res = runGitReadOnly(cwd, ['rev-parse', '--git-dir']);
  if (!res.ok || !res.stdout) return null;
  return path.resolve(cwd, res.stdout);
}

export function getVerifyCachePath(cwd) {
  const gitDir = resolveGitDir(cwd);
  return gitDir ? path.join(gitDir, CACHE_FILENAME) : null;
}

function hashFileEntry(hash, cwd, statusLine) {
  const filePath = statusLine.slice(3).replace(/^"(.*)"$/, '$1');
  hash.update(`F:${statusLine}\n`);
  const absPath = path.join(cwd, filePath);
  try {
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) {
      hash.update('NONFILE\n');
      return;
    }
    if (stat.size > MAX_HASH_FILE_BYTES) {
      hash.update(`BIG:${stat.size}:${stat.mtimeMs}\n`);
      return;
    }
    hash.update(fs.readFileSync(absPath));
    hash.update('\n');
  } catch {
    hash.update('MISSING\n');
  }
}

export function computeRepoDiffFingerprint(cwd) {
  const hash = crypto.createHash('sha256');
  const headRes = runGitReadOnly(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  hash.update(`HEAD:${headRes.ok ? headRes.stdout : 'NO_HEAD'}\n`);

  const statusRes = runGitReadOnly(cwd, ['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '-uall']);
  const statusLines = statusRes.ok && statusRes.stdout
    ? statusRes.stdout.split(/\r?\n/).filter(Boolean).sort()
    : [];

  for (const line of statusLines.slice(0, MAX_FINGERPRINT_FILES)) {
    hashFileEntry(hash, cwd, line);
  }
  return hash.digest('hex').slice(0, FINGERPRINT_HEX_LEN);
}

export function writeVerifyCache(cwd, { ok, tier, commandSummary = {} }) {
  const cachePath = getVerifyCachePath(cwd);
  if (!cachePath) return null;

  const record = {
    version: CACHE_VERSION,
    timestamp: new Date().toISOString(),
    fingerprint: computeRepoDiffFingerprint(cwd),
    ok: Boolean(ok),
    status: ok ? 'OK' : 'FAIL',
    tier: Number.isInteger(tier) ? tier : 0,
    commandSummary
  };
  writeJsonAtomic(cachePath, record);
  return { path: cachePath, record };
}

export function readVerifyCache(cwd) {
  const cachePath = getVerifyCachePath(cwd);
  if (!cachePath) {
    return { fresh: false, status: 'NOT_RUN', currentFingerprint: null, record: null };
  }

  const currentFingerprint = computeRepoDiffFingerprint(cwd);
  const state = readJsonState(cachePath);
  if (state.status !== 'ok' || !state.data || typeof state.data !== 'object') {
    return { fresh: false, status: 'NOT_RUN', currentFingerprint, record: null };
  }

  const record = state.data;
  const fresh = record.version === CACHE_VERSION && record.fingerprint === currentFingerprint;
  return {
    fresh,
    status: fresh ? (record.ok ? 'OK' : 'FAIL') : 'NOT_RUN',
    currentFingerprint,
    record
  };
}
