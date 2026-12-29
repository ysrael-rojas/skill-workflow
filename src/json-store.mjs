import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Reads and parses a JSON file, distinguishing missing vs corrupted states.
 */
export function readJsonState(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const data = JSON.parse(raw);
    return { status: 'ok', data };
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return { status: 'missing', data: null };
    }
    return { status: 'corrupted', data: null, error };
  }
}

/**
 * Reads and parses a JSON file, returning null when missing or corrupted.
 */
export function readJsonIfExists(filePath) {
  const state = readJsonState(filePath);
  return state.status === 'ok' ? state.data : null;
}

/**
 * Writes a JSON file atomically via a temporary sibling file and rename.
 * Falls back safely to direct write on Windows when rename hits EPERM/EBUSY.
 */
export function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  const payload = `${JSON.stringify(data, null, 2)}\n`;
  const rand = crypto.randomBytes(6).toString('hex');
  const tmpPath = `${filePath}.tmp.${process.pid}.${rand}`;

  try {
    fs.writeFileSync(tmpPath, payload, 'utf8');
    try {
      fs.renameSync(tmpPath, filePath);
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EBUSY')) {
        fs.writeFileSync(filePath, payload, 'utf8');
      } else {
        throw err;
      }
    }
  } finally {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore temp cleanup errors
    }
  }
}
