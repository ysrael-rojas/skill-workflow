import {
  ALLOWED_ENV_EXAMPLES,
  POSIX_SECRET_PATTERN,
  SENSITIVE_EXACT_NAMES,
  SENSITIVE_EXTENSIONS,
  SENSITIVE_NAME_PATTERNS
} from './security-rules.mjs';

const CI_DEFAULTS = {
  runner: 'ubuntu-latest',
  nodeVersion: '20',
  pnpmVersion: '9',
  pythonVersion: '3.12'
};

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildSensitiveFilePatterns() {
  const exactParts = [...SENSITIVE_EXACT_NAMES].map(escapeRegex);
  const extParts = SENSITIVE_EXTENSIONS.map((ext) => `.*${escapeRegex(ext)}`);
  const namePatternParts = SENSITIVE_NAME_PATTERNS.map((pattern) => pattern.posix);
  const sensitivePattern = `(^|/)(${[...exactParts, ...extParts, ...namePatternParts, '\\.env(\\..*)?'].join('|')})$`;

  const allowedEnvSuffixes = [...ALLOWED_ENV_EXAMPLES]
    .map((name) => name.replace(/^\.env\./, ''))
    .map(escapeRegex);
  const allowedPattern = `(^|/)\\.env\\.(${allowedEnvSuffixes.join('|')})$`;

  return { sensitivePattern, allowedPattern };
}

const { sensitivePattern: SENSITIVE_FILES_ERE, allowedPattern: ALLOWED_ENV_ERE } =
  buildSensitiveFilePatterns();

const NODE_PM_SETUP_BUILDERS = {
  pnpm: () => [
    '',
    '      - name: Setup pnpm',
    '        uses: pnpm/action-setup@v4',
    '        with:',
    `          version: ${CI_DEFAULTS.pnpmVersion}`,
    '',
    '      - name: Setup Node.js',
    '        uses: actions/setup-node@v4',
    '        with:',
    `          node-version: '${CI_DEFAULTS.nodeVersion}'`,
    "          cache: 'pnpm'",
    '',
    '      - name: Install dependencies',
    '        run: pnpm install --frozen-lockfile'
  ],
  yarn: () => [
    '',
    '      - name: Setup Node.js',
    '        uses: actions/setup-node@v4',
    '        with:',
    `          node-version: '${CI_DEFAULTS.nodeVersion}'`,
    "          cache: 'yarn'",
    '',
    '      - name: Install dependencies',
    '        run: yarn install --frozen-lockfile'
  ],
  bun: () => [
    '',
    '      - name: Setup Bun',
    '        uses: oven-sh/setup-bun@v2',
    '',
    '      - name: Install dependencies',
    '        run: bun install --frozen-lockfile'
  ],
  npm: (profile) => {
    const steps = [
      '',
      '      - name: Setup Node.js',
      '        uses: actions/setup-node@v4',
      '        with:',
      `          node-version: '${CI_DEFAULTS.nodeVersion}'`
    ];
    if (profile.hasLockfile) {
      steps.push("          cache: 'npm'");
    }
    steps.push(
      '',
      '      - name: Install dependencies',
      profile.hasLockfile ? '        run: npm ci' : '        run: npm install'
    );
    return steps;
  }
};

const STACK_SETUP_BUILDERS = {
  node: (profile) => {
    const pm = profile.packageManager || 'npm';
    const builder = NODE_PM_SETUP_BUILDERS[pm] || NODE_PM_SETUP_BUILDERS.npm;
    return builder(profile);
  },
  python: (profile) => {
    const installCmd = profile.pythonDepsFile === 'requirements.txt'
      ? 'pip install -r requirements.txt'
      : 'pip install -e .';
    return [
      '',
      '      - name: Setup Python',
      '        uses: actions/setup-python@v5',
      '        with:',
      `          python-version: '${CI_DEFAULTS.pythonVersion}'`,
      '',
      '      - name: Install dependencies',
      '        run: |',
      '          python -m pip install --upgrade pip',
      `          ${installCmd}`
    ];
  },
  go: () => [
    '',
    '      - name: Setup Go',
    '        uses: actions/setup-go@v5',
    '        with:',
    "          go-version-file: 'go.mod'"
  ],
  rust: () => [
    '',
    '      - name: Setup Rust',
    '        uses: dtolnay/rust-toolchain@stable',
    '        with:',
    '          components: clippy'
  ],
  flutter: () => [
    '',
    '      - name: Setup Flutter',
    '        uses: subosito/flutter-action@v2',
    '        with:',
    "          channel: 'stable'",
    '',
    '      - name: Install dependencies',
    '        run: flutter pub get'
  ],
  android: () => [
    '',
    '      - name: Setup Java',
    '        uses: actions/setup-java@v4',
    '        with:',
    "          distribution: 'temurin'",
    "          java-version: '17'",
    '',
    '      - name: Setup Gradle',
    '        uses: gradle/actions/setup-gradle@v4'
  ]
};

function buildSetupSteps(profile) {
  const steps = [
    '      - name: Checkout repository',
    '        uses: actions/checkout@v4'
  ];
  const stackBuilder = STACK_SETUP_BUILDERS[profile.stack];
  if (stackBuilder) {
    steps.push(...stackBuilder(profile));
  }
  return steps;
}

function buildVerificationSteps(profile) {
  const commands = Array.isArray(profile.ciCommands) ? profile.ciCommands : [];
  if (commands.length === 0) {
    return [
      '',
      '      - name: Verification placeholder',
      '        run: echo "Configura tus comandos de lint, typecheck, test y build en .github/workflows/ci.yml"'
    ];
  }

  const steps = [];
  for (const cmd of commands) {
    steps.push('', `      - name: ${cmd.name}`, `        run: ${cmd.run}`);
  }
  return steps;
}

function buildSecretScanStep() {
  const safePattern = POSIX_SECRET_PATTERN.replace(/'/g, "'\\''");
  return [
    '',
    '      - name: Secret scan (tracked files & patterns)',
    '        shell: bash',
    '        run: |',
    '          set -e',
    `          bad_files=$(git ls-files | grep -iE "${SENSITIVE_FILES_ERE}" | grep -ivE "${ALLOWED_ENV_ERE}" || true)`,
    '          if [ -n "$bad_files" ]; then',
    '            echo "ERROR: Sensitive files tracked in repository:" >&2',
    '            echo "$bad_files" >&2',
    '            exit 1',
    '          fi',
    `          pattern='${safePattern}'`,
    '          if git grep -n -I -E -e "$pattern" -- . \':!.githooks/*\' \':!.github/workflows/ci.yml\'; then',
    '            echo "ERROR: Potential secret or API key detected in tracked files." >&2',
    '            exit 1',
    '          fi'
  ];
}

export function renderCiWorkflow(profile) {
  const lines = [
    'name: CI',
    '',
    'on:',
    '  push:',
    '    branches:',
    '      - dev',
    '      - main',
    "      - 'hotfix/**'",
    '  pull_request:',
    '    branches:',
    '      - dev',
    '      - main',
    '',
    'jobs:',
    '  verify:',
    `    runs-on: ${CI_DEFAULTS.runner}`,
    '    steps:',
    ...buildSetupSteps(profile),
    ...buildSecretScanStep(),
    ...buildVerificationSteps(profile)
  ];

  return `${lines.join('\n')}\n`;
}
