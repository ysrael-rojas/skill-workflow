import fs from 'node:fs';
import path from 'node:path';

const PERSISTENCE_DEPS = [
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
  '@supabase/supabase-js',
  'sqlalchemy',
  'alembic',
  'django',
  'sqlx',
  'diesel',
  'gorm.io/gorm'
];

function fileExists(cwd, relPath) {
  return fs.existsSync(path.join(cwd, relPath));
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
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

function detectPersistence(cwd, pkg) {
  if (
    fileExists(cwd, 'prisma') ||
    fileExists(cwd, 'migrations') ||
    fileExists(cwd, 'drizzle.config.ts') ||
    fileExists(cwd, 'drizzle.config.js') ||
    fileExists(cwd, 'alembic.ini') ||
    fileExists(cwd, 'docker-compose.yml') ||
    fileExists(cwd, 'docker-compose.yaml') ||
    fileExists(cwd, 'compose.yml') ||
    fileExists(cwd, 'compose.yaml')
  ) {
    return true;
  }

  if (pkg) {
    const allDeps = {
      ...(pkg.dependencies || {}),
      ...(pkg.devDependencies || {})
    };
    for (const dep of PERSISTENCE_DEPS) {
      if (Object.prototype.hasOwnProperty.call(allDeps, dep)) {
        return true;
      }
    }
  }

  const pyText = (
    readTextSafe(path.join(cwd, 'pyproject.toml')) +
    '\n' +
    readTextSafe(path.join(cwd, 'requirements.txt'))
  ).toLowerCase();
  if (
    pyText.includes('sqlalchemy') ||
    pyText.includes('django') ||
    pyText.includes('psycopg') ||
    pyText.includes('alembic') ||
    pyText.includes('pymongo')
  ) {
    return true;
  }

  const goMod = readTextSafe(path.join(cwd, 'go.mod')).toLowerCase();
  if (goMod.includes('gorm.io') || goMod.includes('pgx') || goMod.includes('database/sql')) {
    return true;
  }

  const cargo = readTextSafe(path.join(cwd, 'Cargo.toml')).toLowerCase();
  if (cargo.includes('sqlx') || cargo.includes('diesel') || cargo.includes('sea-orm')) {
    return true;
  }

  return false;
}

export function detectProjectProfile(cwd) {
  const pkgPath = path.join(cwd, 'package.json');
  const pkg = fileExists(cwd, 'package.json') ? readJsonSafe(pkgPath) : null;

  let projectName = path.basename(path.resolve(cwd));
  if (pkg && typeof pkg.name === 'string' && pkg.name.trim()) {
    projectName = pkg.name.trim();
  }

  let stack = 'generic';
  let lintCmd = '<comando lint o N/A>';
  let typecheckCmd = '<comando typecheck o N/A>';
  let testCmd = '<comando tests>';
  let buildCmd = '<comando build o N/A>';

  if (pkg) {
    stack = 'node';
    const pm = detectNodePackageManager(cwd);
    const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};

    if (scripts.lint) {
      lintCmd = formatNodeScript(pm, 'lint');
    } else if (scripts.format) {
      lintCmd = formatNodeScript(pm, 'format');
    } else {
      lintCmd = 'N/A (configurar si se agrega linter)';
    }

    if (scripts.typecheck) {
      typecheckCmd = formatNodeScript(pm, 'typecheck');
    } else if (scripts['type-check']) {
      typecheckCmd = formatNodeScript(pm, 'type-check');
    } else if (scripts.check) {
      typecheckCmd = formatNodeScript(pm, 'check');
    } else if (fileExists(cwd, 'tsconfig.json')) {
      typecheckCmd = pm === 'pnpm' ? 'pnpm exec tsc --noEmit' : 'npx tsc --noEmit';
    } else {
      typecheckCmd = 'N/A';
    }

    if (scripts.test) {
      testCmd = formatNodeScript(pm, 'test');
    } else {
      testCmd = 'node --test (o configurar suite de tests)';
    }

    if (scripts.build) {
      buildCmd = formatNodeScript(pm, 'build');
    } else {
      buildCmd = 'N/A';
    }
  } else if (fileExists(cwd, 'pyproject.toml') || fileExists(cwd, 'requirements.txt')) {
    stack = 'python';
    lintCmd = 'ruff check .';
    typecheckCmd = 'mypy . (o N/A si no usa tipado estático)';
    testCmd = 'pytest';
    buildCmd = 'N/A';
  } else if (fileExists(cwd, 'go.mod')) {
    stack = 'go';
    lintCmd = 'go vet ./...';
    typecheckCmd = 'go build ./...';
    testCmd = 'go test ./...';
    buildCmd = 'go build ./...';
  } else if (fileExists(cwd, 'Cargo.toml')) {
    stack = 'rust';
    lintCmd = 'cargo clippy --all-targets';
    typecheckCmd = 'cargo check';
    testCmd = 'cargo test';
    buildCmd = 'cargo build --release';
  }

  const hasPersistence = detectPersistence(cwd, pkg);

  const devDb = hasPersistence
    ? 'Base de datos local/dev aislada (describir instancia, puerto o contenedor).'
    : 'N/A (este proyecto no gestiona base de datos).';

  const prodDb = hasPersistence
    ? 'Base de datos de producción independiente; solo migraciones versionadas tras backup verificado.'
    : 'N/A (sin base de datos de producción).';

  const seedGuard = hasPersistence
    ? 'Scripts de seed abortan si NODE_ENV/APP_ENV/ENVIRONMENT=production.'
    : 'N/A (sin scripts de seed).';

  return {
    projectName,
    stack,
    hasPersistence,
    lintCmd,
    typecheckCmd,
    testCmd,
    buildCmd,
    devDb,
    prodDb,
    seedGuard
  };
}
