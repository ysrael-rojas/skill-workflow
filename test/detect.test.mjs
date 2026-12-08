import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { renderCiWorkflow } from '../src/ci-template.mjs';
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

test('renderCiWorkflow generates stack-appropriate LF workflows for Node, Python, Go, Rust, and generic', (t) => {
  const pnpmDir = makeTempDir('sw-ci-pnpm-');
  const npmNoLockDir = makeTempDir('sw-ci-npm-nolock-');
  const npmLockDir = makeTempDir('sw-ci-npm-lock-');
  const pyDir = makeTempDir('sw-ci-py-');
  const goDir = makeTempDir('sw-ci-go-');
  const rsDir = makeTempDir('sw-ci-rs-');
  const genericDir = makeTempDir('sw-ci-generic-');
  t.after(() => {
    for (const d of [pnpmDir, npmNoLockDir, npmLockDir, pyDir, goDir, rsDir, genericDir]) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  fs.writeFileSync(
    path.join(pnpmDir, 'package.json'),
    JSON.stringify({
      name: 'pnpm-app',
      scripts: { lint: 'eslint .', typecheck: 'tsc --noEmit', test: 'vitest run', build: 'tsup' }
    }),
    'utf8'
  );
  fs.writeFileSync(path.join(pnpmDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');

  fs.writeFileSync(
    path.join(npmNoLockDir, 'package.json'),
    JSON.stringify({ name: 'npm-nolock', scripts: { test: 'node --test' } }),
    'utf8'
  );

  fs.writeFileSync(
    path.join(npmLockDir, 'package.json'),
    JSON.stringify({ name: 'npm-lock', scripts: { test: 'node --test' } }),
    'utf8'
  );
  fs.writeFileSync(path.join(npmLockDir, 'package-lock.json'), '{"lockfileVersion":3}\n', 'utf8');

  fs.writeFileSync(
    path.join(pyDir, 'pyproject.toml'),
    '[project]\nname="py-app"\ndependencies=["ruff","pytest"]\n',
    'utf8'
  );
  fs.writeFileSync(path.join(goDir, 'go.mod'), 'module example.com/app\ngo 1.22\n', 'utf8');
  fs.writeFileSync(path.join(rsDir, 'Cargo.toml'), '[package]\nname = "rs-app"\nversion = "0.1.0"\n', 'utf8');

  const pnpmCi = renderCiWorkflow(detectProjectProfile(pnpmDir));
  assert.equal(pnpmCi.includes('\r\n'), false);
  assert.match(pnpmCi, /pnpm\/action-setup@v4/);
  assert.match(pnpmCi, /cache: 'pnpm'/);
  assert.match(pnpmCi, /pnpm install --frozen-lockfile/);
  assert.match(pnpmCi, /pnpm lint/);
  assert.match(pnpmCi, /pnpm typecheck/);
  assert.match(pnpmCi, /pnpm test/);
  assert.match(pnpmCi, /pnpm build/);

  const npmNoLockCi = renderCiWorkflow(detectProjectProfile(npmNoLockDir));
  assert.equal(npmNoLockCi.includes('\r\n'), false);
  assert.match(npmNoLockCi, /run: npm install/);
  assert.doesNotMatch(npmNoLockCi, /cache: 'npm'/);
  assert.doesNotMatch(npmNoLockCi, /npm ci/);
  assert.match(npmNoLockCi, /run: npm test/);

  const npmLockCi = renderCiWorkflow(detectProjectProfile(npmLockDir));
  assert.equal(npmLockCi.includes('\r\n'), false);
  assert.match(npmLockCi, /cache: 'npm'/);
  assert.match(npmLockCi, /run: npm ci/);

  const pyCi = renderCiWorkflow(detectProjectProfile(pyDir));
  assert.equal(pyCi.includes('\r\n'), false);
  assert.match(pyCi, /actions\/setup-python@v5/);
  assert.match(pyCi, /pip install -e \./);
  assert.match(pyCi, /ruff check \./);
  assert.match(pyCi, /pytest/);
  assert.doesNotMatch(pyCi, /mypy/);

  const goCi = renderCiWorkflow(detectProjectProfile(goDir));
  assert.equal(goCi.includes('\r\n'), false);
  assert.match(goCi, /actions\/setup-go@v5/);
  assert.match(goCi, /go vet \.\/\.\.\./);
  assert.match(goCi, /go test \.\/\.\.\./);
  assert.match(goCi, /go build \.\/\.\.\./);

  const rsCi = renderCiWorkflow(detectProjectProfile(rsDir));
  assert.equal(rsCi.includes('\r\n'), false);
  assert.match(rsCi, /dtolnay\/rust-toolchain@stable/);
  assert.match(rsCi, /cargo clippy --all-targets/);
  assert.match(rsCi, /cargo test/);
  assert.match(rsCi, /cargo build/);

  const genericCi = renderCiWorkflow(detectProjectProfile(genericDir));
  assert.equal(genericCi.includes('\r\n'), false);
  assert.match(genericCi, /Verification placeholder/);
  assert.doesNotMatch(genericCi, /<comando/);
});
