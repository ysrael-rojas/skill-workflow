import fs from 'node:fs';
import path from 'node:path';
import { readJsonIfExists } from './json-store.mjs';

const NODE_PERSISTENCE_DEPS = [
  'prisma',
  '@prisma/client',
  'drizzle-orm',
  'typeorm',
  'sequelize',
  'mongoose',
  'knex',
  'pg',
  'postgres',
  'mysql2',
  'better-sqlite3',
  'sqlite3',
  '@supabase/supabase-js'
];

const PYTHON_PERSISTENCE_KEYWORDS = [
  'sqlalchemy',
  'django',
  'psycopg',
  'alembic',
  'pymongo'
];

const GO_PERSISTENCE_KEYWORDS = ['gorm.io', 'pgx', 'database/sql'];
const RUST_PERSISTENCE_KEYWORDS = ['sqlx', 'diesel', 'sea-orm'];

const PERSISTENCE_MARKERS = [
  'prisma',
  'migrations',
  'drizzle.config.ts',
  'drizzle.config.js',
  'alembic.ini',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml'
];

const NODE_LOCKFILES = [
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lockb',
  'bun.lock'
];

function fileExists(cwd, relPath) {
  return fs.existsSync(path.join(cwd, relPath));
}

function readTextSafe(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function detectNodePackageManager(cwd) {
  if (fileExists(cwd, 'pnpm-lock.yaml')) return 'pnpm';
  if (fileExists(cwd, 'yarn.lock')) return 'yarn';
  if (fileExists(cwd, 'bun.lockb') || fileExists(cwd, 'bun.lock')) return 'bun';
  return 'npm';
}

function formatNodeScript(pm, scriptName) {
  if (pm === 'npm') {
    return scriptName === 'test' ? 'npm test' : `npm run ${scriptName}`;
  }
  return `${pm} ${scriptName}`;
}

function hasAnyKeyword(text, keywords) {
  return keywords.some((keyword) => text.includes(keyword));
}

function detectPersistence({ cwd, pkg, pyText, goModText, cargoText }) {
  if (PERSISTENCE_MARKERS.some((marker) => fileExists(cwd, marker))) {
    return true;
  }

  if (pkg) {
    const allDeps = {
      ...(pkg.dependencies || {}),
      ...(pkg.devDependencies || {})
    };
    if (NODE_PERSISTENCE_DEPS.some((dep) => Object.hasOwn(allDeps, dep))) {
      return true;
    }
  }

  if (hasAnyKeyword(pyText, PYTHON_PERSISTENCE_KEYWORDS)) return true;
  if (hasAnyKeyword(goModText, GO_PERSISTENCE_KEYWORDS)) return true;
  if (hasAnyKeyword(cargoText, RUST_PERSISTENCE_KEYWORDS)) return true;
  return false;
}

function detectNodeStack(cwd, pkg) {
  const packageManager = detectNodePackageManager(cwd);
  const hasLockfile = NODE_LOCKFILES.some((file) => fileExists(cwd, file));
  const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  const ciCommands = [];

  let lintCmd = 'N/A (configurar si se agrega linter)';
  if (scripts.lint) {
    lintCmd = formatNodeScript(packageManager, 'lint');
    ciCommands.push({ name: 'Lint', run: lintCmd });
  } else if (scripts.format) {
    lintCmd = formatNodeScript(packageManager, 'format');
  }

  let typecheckCmd = 'N/A';
  if (scripts.typecheck) {
    typecheckCmd = formatNodeScript(packageManager, 'typecheck');
    ciCommands.push({ name: 'Typecheck', run: typecheckCmd });
  } else if (scripts['type-check']) {
    typecheckCmd = formatNodeScript(packageManager, 'type-check');
    ciCommands.push({ name: 'Typecheck', run: typecheckCmd });
  } else if (scripts.check) {
    typecheckCmd = formatNodeScript(packageManager, 'check');
    ciCommands.push({ name: 'Typecheck', run: typecheckCmd });
  } else if (fileExists(cwd, 'tsconfig.json')) {
    typecheckCmd = packageManager === 'pnpm' ? 'pnpm exec tsc --noEmit' : 'npx tsc --noEmit';
    ciCommands.push({ name: 'Typecheck', run: typecheckCmd });
  }

  let testCmd = 'node --test (o configurar suite de tests)';
  if (scripts.test) {
    testCmd = formatNodeScript(packageManager, 'test');
    ciCommands.push({ name: 'Test', run: testCmd });
  }

  let buildCmd = 'N/A';
  if (scripts.build) {
    buildCmd = formatNodeScript(packageManager, 'build');
    ciCommands.push({ name: 'Build', run: buildCmd });
  }

  return {
    stack: 'node',
    lintCmd,
    typecheckCmd,
    testCmd,
    buildCmd,
    packageManager,
    hasLockfile,
    pythonDepsFile: null,
    ciCommands
  };
}

function detectPythonStack(cwd, pyText) {
  const pythonDepsFile = fileExists(cwd, 'requirements.txt')
    ? 'requirements.txt'
    : 'pyproject.toml';
  const ciCommands = [];
  if (pyText.includes('ruff')) {
    ciCommands.push({ name: 'Lint', run: 'ruff check .' });
  }
  if (pyText.includes('mypy')) {
    ciCommands.push({ name: 'Typecheck', run: 'mypy .' });
  }
  ciCommands.push({ name: 'Test', run: 'pytest' });

  return {
    stack: 'python',
    lintCmd: 'ruff check .',
    typecheckCmd: 'mypy . (o N/A si no usa tipado estático)',
    testCmd: 'pytest',
    buildCmd: 'N/A',
    packageManager: null,
    hasLockfile: false,
    pythonDepsFile,
    ciCommands
  };
}

function detectGoStack() {
  return {
    stack: 'go',
    lintCmd: 'go vet ./...',
    typecheckCmd: 'go build ./...',
    testCmd: 'go test ./...',
    buildCmd: 'go build ./...',
    packageManager: null,
    hasLockfile: false,
    pythonDepsFile: null,
    ciCommands: [
      { name: 'Vet', run: 'go vet ./...' },
      { name: 'Test', run: 'go test ./...' },
      { name: 'Build', run: 'go build ./...' }
    ]
  };
}

function detectRustStack() {
  return {
    stack: 'rust',
    lintCmd: 'cargo clippy --all-targets',
    typecheckCmd: 'cargo check',
    testCmd: 'cargo test',
    buildCmd: 'cargo build --release',
    packageManager: null,
    hasLockfile: false,
    pythonDepsFile: null,
    ciCommands: [
      { name: 'Clippy', run: 'cargo clippy --all-targets' },
      { name: 'Test', run: 'cargo test' },
      { name: 'Build', run: 'cargo build' }
    ]
  };
}

const ANDROID_GRADLE_MARKERS = [
  'build.gradle',
  'build.gradle.kts',
  'settings.gradle',
  'settings.gradle.kts'
];

function detectFlutterStack() {
  return {
    stack: 'flutter',
    lintCmd: 'flutter analyze',
    typecheckCmd: 'flutter analyze',
    testCmd: 'flutter test',
    buildCmd: 'flutter build apk --debug',
    packageManager: null,
    hasLockfile: false,
    pythonDepsFile: null,
    ciCommands: [
      { name: 'Analyze', run: 'flutter analyze' },
      { name: 'Test', run: 'flutter test' }
    ]
  };
}

function detectAndroidGradleStack(cwd) {
  const gradleCmd = fileExists(cwd, 'gradlew') ? './gradlew' : 'gradle';
  return {
    stack: 'android',
    lintCmd: `${gradleCmd} lint`,
    typecheckCmd: `${gradleCmd} compileDebugKotlin (o assembleDebug)`,
    testCmd: `${gradleCmd} test`,
    buildCmd: `${gradleCmd} assembleDebug`,
    packageManager: null,
    hasLockfile: false,
    pythonDepsFile: null,
    ciCommands: [
      { name: 'Lint', run: `${gradleCmd} lint` },
      { name: 'Test', run: `${gradleCmd} test` }
    ]
  };
}

function createGenericStackProfile() {
  return {
    stack: 'generic',
    lintCmd: '<comando lint o N/A>',
    typecheckCmd: '<comando typecheck o N/A>',
    testCmd: '<comando tests>',
    buildCmd: '<comando build o N/A>',
    packageManager: null,
    hasLockfile: false,
    pythonDepsFile: null,
    ciCommands: []
  };
}

function resolveStackProfile({ cwd, pkg, pyText, hasGoMod, hasCargoToml }) {
  if (pkg) return detectNodeStack(cwd, pkg);
  if (fileExists(cwd, 'pyproject.toml') || fileExists(cwd, 'requirements.txt')) {
    return detectPythonStack(cwd, pyText);
  }
  if (hasGoMod) return detectGoStack();
  if (hasCargoToml) return detectRustStack();
  if (fileExists(cwd, 'pubspec.yaml')) return detectFlutterStack();
  if (ANDROID_GRADLE_MARKERS.some((marker) => fileExists(cwd, marker))) {
    return detectAndroidGradleStack(cwd);
  }
  return createGenericStackProfile();
}

export function detectProjectProfile(cwd) {
  const pkg = readJsonIfExists(path.join(cwd, 'package.json'));
  const pyText = (
    `${readTextSafe(path.join(cwd, 'pyproject.toml'))}\n${readTextSafe(path.join(cwd, 'requirements.txt'))}`
  ).toLowerCase();
  const hasGoMod = fileExists(cwd, 'go.mod');
  const goModText = hasGoMod ? readTextSafe(path.join(cwd, 'go.mod')).toLowerCase() : '';
  const hasCargoToml = fileExists(cwd, 'Cargo.toml');
  const cargoText = hasCargoToml ? readTextSafe(path.join(cwd, 'Cargo.toml')).toLowerCase() : '';

  const fallbackName = path.basename(path.resolve(cwd));
  const projectName = pkg && typeof pkg.name === 'string' && pkg.name.trim()
    ? pkg.name.trim()
    : fallbackName;

  const stackProfile = resolveStackProfile({
    cwd,
    pkg,
    pyText,
    hasGoMod,
    hasCargoToml
  });
  const hasPersistence = detectPersistence({
    cwd,
    pkg,
    pyText,
    goModText,
    cargoText
  });

  return {
    projectName,
    ...stackProfile,
    hasPersistence,
    devDb: hasPersistence
      ? 'Base de datos local/dev aislada (describir instancia, puerto o contenedor).'
      : 'N/A (este proyecto no gestiona base de datos).',
    prodDb: hasPersistence
      ? 'Base de datos de producción independiente; solo migraciones versionadas tras backup verificado.'
      : 'N/A (sin base de datos de producción).',
    seedGuard: hasPersistence
      ? 'Scripts de seed abortan si NODE_ENV/APP_ENV/ENVIRONMENT=production.'
      : 'N/A (sin scripts de seed).'
  };
}
