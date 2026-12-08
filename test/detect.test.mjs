import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { detectProjectProfile } from '../src/detect.mjs';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('detects Node + pnpm + persistence when prisma and pnpm-lock exist', (t) => {
  const dir = makeTempDir('sw-detect-node-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: 'mi-api',
      scripts: {
        lint: 'eslint .',
        typecheck: 'tsc --noEmit',
        test: 'vitest run',
        build: 'tsup'
      },
      dependencies: {
        '@prisma/client': '^5.0.0'
      }
    }),
    'utf8'
  );
  fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');

  const profile = detectProjectProfile(dir);
  assert.equal(profile.projectName, 'mi-api');
  assert.equal(profile.stack, 'node');
  assert.equal(profile.hasPersistence, true);
  assert.equal(profile.lintCmd, 'pnpm lint');
  assert.equal(profile.typecheckCmd, 'pnpm typecheck');
  assert.equal(profile.testCmd, 'pnpm test');
  assert.equal(profile.buildCmd, 'pnpm build');
  assert.match(profile.devDb, /Base de datos local\/dev/i);
});

test('detects Node CLI without persistence and marks DB as N/A', (t) => {
  const dir = makeTempDir('sw-detect-cli-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: 'pure-cli',
      scripts: {
        test: 'node --test'
      }
    }),
    'utf8'
  );

  const profile = detectProjectProfile(dir);
  assert.equal(profile.stack, 'node');
  assert.equal(profile.hasPersistence, false);
  assert.equal(profile.testCmd, 'npm test');
  assert.match(profile.devDb, /^N\/A/);
  assert.match(profile.prodDb, /^N\/A/);
});

test('detects Python, Go, and Rust stacks', (t) => {
  const pyDir = makeTempDir('sw-detect-py-');
  const goDir = makeTempDir('sw-detect-go-');
  const rsDir = makeTempDir('sw-detect-rs-');
  t.after(() => {
    fs.rmSync(pyDir, { recursive: true, force: true });
    fs.rmSync(goDir, { recursive: true, force: true });
    fs.rmSync(rsDir, { recursive: true, force: true });
  });

  fs.writeFileSync(path.join(pyDir, 'pyproject.toml'), '[project]\nname="app"\ndependencies=["sqlalchemy"]\n');
  fs.writeFileSync(path.join(goDir, 'go.mod'), 'module example.com/app\ngo 1.22\n');
  fs.writeFileSync(path.join(rsDir, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n');

  const py = detectProjectProfile(pyDir);
  assert.equal(py.stack, 'python');
  assert.equal(py.hasPersistence, true);
  assert.equal(py.testCmd, 'pytest');

  const go = detectProjectProfile(goDir);
  assert.equal(go.stack, 'go');
  assert.equal(go.hasPersistence, false);
  assert.equal(go.testCmd, 'go test ./...');

  const rs = detectProjectProfile(rsDir);
  assert.equal(rs.stack, 'rust');
  assert.equal(rs.hasPersistence, false);
  assert.equal(rs.testCmd, 'cargo test');
});
