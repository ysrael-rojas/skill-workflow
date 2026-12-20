function buildSetupSteps(profile) {
  const steps = [
    '      - name: Checkout repository',
    '        uses: actions/checkout@v4'
  ];

  if (profile.stack === 'node') {
    const pm = profile.packageManager || 'npm';
    if (pm === 'pnpm') {
      steps.push(
        '',
        '      - name: Setup pnpm',
        '        uses: pnpm/action-setup@v4',
        '        with:',
        '          version: 9',
        '',
        '      - name: Setup Node.js',
        '        uses: actions/setup-node@v4',
        '        with:',
        "          node-version: '20'",
        "          cache: 'pnpm'",
        '',
        '      - name: Install dependencies',
        '        run: pnpm install --frozen-lockfile'
      );
    } else if (pm === 'yarn') {
      steps.push(
        '',
        '      - name: Setup Node.js',
        '        uses: actions/setup-node@v4',
        '        with:',
        "          node-version: '20'",
        "          cache: 'yarn'",
        '',
        '      - name: Install dependencies',
        '        run: yarn install --frozen-lockfile'
      );
    } else if (pm === 'bun') {
      steps.push(
        '',
        '      - name: Setup Bun',
        '        uses: oven-sh/setup-bun@v2',
        '',
        '      - name: Install dependencies',
        '        run: bun install --frozen-lockfile'
      );
    } else {
      steps.push(
        '',
        '      - name: Setup Node.js',
        '        uses: actions/setup-node@v4',
        '        with:',
        "          node-version: '20'"
      );
      if (profile.hasLockfile) {
        steps.push("          cache: 'npm'");
      }
      steps.push(
        '',
        '      - name: Install dependencies',
        profile.hasLockfile ? '        run: npm ci' : '        run: npm install'
      );
    }
  } else if (profile.stack === 'python') {
    const installCmd =
      profile.pythonDepsFile === 'requirements.txt'
        ? 'pip install -r requirements.txt'
        : 'pip install -e .';
    steps.push(
      '',
      '      - name: Setup Python',
      '        uses: actions/setup-python@v5',
      '        with:',
      "          python-version: '3.12'",
      '',
      '      - name: Install dependencies',
      '        run: |',
      '          python -m pip install --upgrade pip',
      `          ${installCmd}`
    );
  } else if (profile.stack === 'go') {
    steps.push(
      '',
      '      - name: Setup Go',
      '        uses: actions/setup-go@v5',
      '        with:',
      "          go-version-file: 'go.mod'"
    );
  } else if (profile.stack === 'rust') {
    steps.push(
      '',
      '      - name: Setup Rust',
      '        uses: dtolnay/rust-toolchain@stable',
      '        with:',
      '          components: clippy'
    );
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
  return [
    '',
    '      - name: Secret scan (tracked files & patterns)',
    '        shell: bash',
    '        run: |',
    '          set -e',
    '          bad_files=$(git ls-files | grep -iE "(^|/)(credentials\\.json|secrets\\.json|id_rsa|id_ed25519|.*\\.pem|.*\\.key|\\.env(\\..*)?)$" | grep -ivE "(^|/)\\.env\\.(example|prod\\.example|sample|template)$" || true)',
    '          if [ -n "$bad_files" ]; then',
    '            echo "ERROR: Sensitive files tracked in repository:" >&2',
    '            echo "$bad_files" >&2',
    '            exit 1',
    '          fi',
    "          pattern='-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|sk_live_[0-9A-Za-z]{24,}'",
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
    '    runs-on: ubuntu-latest',
    '    steps:',
    ...buildSetupSteps(profile),
    ...buildSecretScanStep(),
    ...buildVerificationSteps(profile)
  ];

  return `${lines.join('\n')}\n`;
}
