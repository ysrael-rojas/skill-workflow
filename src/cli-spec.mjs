export const VALUE_FLAGS = new Set([
  'home',
  'repo',
  'base',
  'type',
  'scope',
  'msg',
  'shell',
  'asked',
  'done',
  'files',
  'ref',
  'date',
  'wiki-mode',
  'mode'
]);

const FLAG_DESCRIPTIONS = {
  repo: { value: '<owner/repo>', desc: 'Repositorio GitHub origen (ej. miusuario/skill-workflow).' },
  home: { value: '<dir>', desc: 'Directorio HOME alternativo (útil para pruebas).' },
  'dry-run': { value: null, desc: 'Simula los cambios sin escribir ni borrar archivos.' },
  force: { value: null, desc: 'Sobrescribe plantillas existentes en init.' },
  'init-git': { value: null, desc: 'Inicializa Git con rama "main" si la carpeta no es repo.' },
  'with-claude': { value: null, desc: 'Genera o actualiza también configuración para Claude Code.' },
  'with-github': { value: null, desc: 'Agrega plantilla de PR, protect-main-source y ci.yml por stack.' },
  'with-env': { value: null, desc: 'Genera .env.prod.example aunque no se detecte BD.' },
  'with-guide': { value: null, desc: 'Activa el modo guía Git/PR automático desde init (por defecto apagado).' },
  'with-wiki': { value: null, desc: 'Activa/instala el módulo opcional de memoria persistente (LLM Wiki).' },
  'no-wiki': { value: null, desc: 'Omite o desactiva la instalación del módulo opcional LLM Wiki.' },
  'wiki-mode': { value: '<repo|external>', desc: 'Modo de almacenamiento de la wiki en init (repo en docs/wiki/ o external).' },
  mode: { value: '<repo|external>', desc: 'Modo de almacenamiento de la wiki (repo en docs/wiki/ o external).' },
  all: { value: null, desc: 'Incluye ítems resueltos y promovidos en swf wiki review.' },
  'no-hooks': { value: null, desc: 'No crea ni configura .githooks/ en init.' },
  'no-hook': { value: null, desc: 'No registra el hook SessionStart en install-global.' },
  'force-refresh': { value: null, desc: 'Fuerza consulta en vivo a GitHub ignorando caché.' },
  online: { value: null, desc: 'Fuerza consulta en vivo a GitHub.' },
  release: { value: null, desc: 'Ejecuta el checklist pre-release (atajo de "swf release --check").' },
  check: { value: null, desc: 'Verifica el checklist pre-release sin modificar nada.' },
  'run-tests': { value: null, desc: 'Ejecuta la suite de tests (npm test) durante el chequeo pre-release.' },
  shell: { value: '<ps|bash>', desc: 'Sintaxis de comandos generados (autodetección por SO).' },
  base: { value: '<rama>', desc: 'Rama destino del Pull Request (ej. main o dev).' },
  type: { value: '<tipo>', desc: 'Tipo Conventional Commit (feat, fix, docs, test, ci, chore, refactor).' },
  scope: { value: '<alcance>', desc: 'Alcance opcional del commit (ej. cli, auth).' },
  msg: { value: '<mensaje>', desc: 'Mensaje personalizado del commit.' },
  asked: { value: '<texto>', desc: 'Qué se pidió implementar (obligatorio en log).' },
  done: { value: '<texto>', desc: 'Qué se hizo realmente y verificación (obligatorio en log).' },
  files: { value: '<lista>', desc: 'Archivos modificados separados por coma (opcional; se autodetectan).' },
  ref: { value: '<rama>', desc: 'Rama o referencia legible para la fila (opcional; usa rama actual).' },
  date: { value: '<YYYY-MM-DD HH:mm>', desc: 'Fecha/hora personalizada para la fila (opcional).' },
  color: { value: null, desc: 'Fuerza colores ANSI en terminal.' },
  'no-color': { value: null, desc: 'Desactiva colores ANSI en terminal.' },
  json: { value: null, desc: 'Salida estructurada en JSON (sin colores).' },
  help: { value: null, desc: 'Muestra esta ayuda.' },
  version: { value: null, desc: 'Muestra la versión instalada.' }
};

export const COMMAND_SPECS = {
  'install-global': {
    name: 'install-global',
    aliases: [],
    usage: 'swf install-global [opciones]',
    short: 'Instala Capa A global, Skill y hook SessionStart.',
    summary: 'Instala la Capa A global (always_on), la Skill en Antigravity/multi-agente y el hook automático SessionStart de verificación de actualizaciones.',
    flags: ['repo', 'home', 'dry-run', 'with-claude', 'with-wiki', 'no-wiki', 'no-hook', 'help'],
    examples: [
      'swf install-global',
      'swf install-global --with-claude',
      'swf install-global --dry-run --no-hook'
    ]
  },
  'uninstall-global': {
    name: 'uninstall-global',
    aliases: [],
    usage: 'swf uninstall-global [opciones]',
    short: 'Revierte de forma segura la instalación global.',
    summary: 'Elimina únicamente el bloque marcado de Capa A en AGENTS.md/CLAUDE.md, la entrada skill-workflow-update-check en hooks.json, las skills globales y ~/.skill-workflow/.',
    flags: ['home', 'dry-run', 'json', 'help'],
    examples: [
      'swf uninstall-global --dry-run',
      'swf uninstall-global',
      'swf uninstall-global --json'
    ]
  },
  init: {
    name: 'init',
    aliases: [],
    usage: 'swf init [opciones]',
    short: 'Inicializa el contrato en el proyecto actual.',
    summary: 'Prepara rama dev, genera AGENTS.md autodetectado, docs/registro-cambios.md, .githooks/ y verifica estado de Git y GitHub.',
    flags: [
      'repo',
      'home',
      'dry-run',
      'force',
      'init-git',
      'with-claude',
      'with-github',
      'with-env',
      'with-guide',
      'with-wiki',
      'no-wiki',
      'wiki-mode',
      'no-hooks',
      'help'
    ],
    examples: [
      'swf init --init-git --with-github',
      'swf init --with-guide --with-claude',
      'swf init --dry-run'
    ]
  },
  update: {
    name: 'update',
    aliases: [],
    usage: 'swf update [opciones]',
    short: 'Actualiza Capa A local y hooks sin tocar tu perfil.',
    summary: 'Actualiza .agents/rules/contract.md, .githooks/ y plantillas de GitHub adoptadas SIN tocar AGENTS.md, docs/registro-cambios.md, .env.prod.example, ci.yml ni gitGuide.',
    flags: ['repo', 'home', 'dry-run', 'help'],
    examples: [
      'swf update',
      'swf update --dry-run',
      'swf update --repo ysrael-rojas/skill-workflow'
    ]
  },
  status: {
    name: 'status',
    aliases: [],
    usage: 'swf status [opciones]',
    short: 'Resumen ejecutivo de rama, sync, cambios, seguridad y siguiente paso.',
    summary: 'Muestra en una pantalla el estado de la rama activa, alineación dev/main, archivos modificados/sensibles, hooks, .gitignore y el siguiente comando recomendado.',
    flags: ['color', 'no-color', 'json', 'home', 'help'],
    examples: [
      'swf status',
      'swf status --no-color',
      'swf status --json'
    ]
  },
  guide: {
    name: 'guide',
    aliases: [],
    usage: 'swf guide [on|off|status|commit|push|pr] [opciones]',
    short: 'Ayuda guiada de commit, push y PR (consola y web).',
    summary: 'Muestra comandos listos para copiar con paleta ANSI única para commit, push y PR (gh + GitHub Web). Es 100% solo lectura sobre el historial Git.',
    subcommands: [
      { name: 'on', desc: 'Activa gitGuide: true en .agents/skill-workflow.json.' },
      { name: 'off', desc: 'Desactiva gitGuide: false (valor por defecto).' },
      { name: 'status', desc: 'Muestra si el modo automático está activo o apagado.' },
      { name: 'commit', desc: 'Recomienda mensaje Conventional Commit y comandos git add/commit.' },
      { name: 'push', desc: 'Muestra comando de push o sincronización con upstream.' },
      { name: 'pr', desc: 'Genera título, cuerpo Markdown, comando gh pr create y pasos Web.' }
    ],
    flags: ['shell', 'base', 'type', 'scope', 'msg', 'color', 'no-color', 'json', 'dry-run', 'repo', 'help'],
    examples: [
      'swf guide',
      'swf guide commit --type feat --scope cli',
      'swf guide pr --base main --shell bash'
    ]
  },
  log: {
    name: 'log',
    aliases: [],
    usage: 'swf log --asked "<texto>" --done "<texto>" [opciones]',
    short: 'Registra un micro-cambio en docs/registro-cambios.md.',
    summary: 'Agrega una fila escapada de forma segura en docs/registro-cambios.md autodetectando fecha, rama actual y archivos modificados en Git. Bloquea si estás en main/master sin --ref.',
    flags: ['asked', 'done', 'files', 'ref', 'date', 'dry-run', 'json', 'help'],
    examples: [
      'swf log --asked "Corregir typo en README" --done "Actualizado README.md y verificado"',
      'swf log --asked "Ajustar copy" --done "Editado src/app.mjs" --files "src/app.mjs"',
      'swf log --asked "Fix menor" --done "Probado" --dry-run --json'
    ]
  },
  wiki: {
    name: 'wiki',
    aliases: [],
    usage: 'swf wiki [init|status|context|lint|on|off|review] [opciones]',
    short: 'Gestiona la memoria persistente (LLM Wiki) del proyecto.',
    summary: 'Inicializa, consulta, inyecta contexto compacto, audita (lint), activa/desactiva y revisa gotchas/contradicciones de la LLM Wiki del proyecto (modo repo o external).',
    subcommands: [
      { name: 'init', desc: 'Inicializa la wiki del proyecto en modo repo (docs/wiki/) o external.' },
      { name: 'status', desc: 'Muestra estado, modo, ruta, páginas y tamaño de index.md.' },
      { name: 'context', desc: 'Emite el bloque compacto de contexto de la wiki para hosts sin hook.' },
      { name: 'lint', desc: 'Audita estructura, enlaces internos, staleness, tamaño y secretos.' },
      { name: 'on', desc: 'Activa la wiki en este proyecto (y bloque AGENTS.md si es modo repo).' },
      { name: 'off', desc: 'Desactiva la wiki en este proyecto (y quita bloque AGENTS.md si es repo).' },
      { name: 'review', desc: 'Lista gotchas/contradicciones/fricciones y genera prompt Nivel 1.' }
    ],
    flags: ['mode', 'type', 'all', 'force', 'dry-run', 'home', 'color', 'no-color', 'json', 'help'],
    examples: [
      'swf wiki init --mode repo',
      'swf wiki init --mode external',
      'swf wiki lint --json',
      'swf wiki review --type gotcha'
    ]
  },
  commands: {
    name: 'commands',
    aliases: ['list', 'cheat'],
    usage: 'swf commands [opciones]',
    short: 'Referencia rápida de comandos agrupada por escenario.',
    summary: 'Muestra una hoja de referencia rápida de todos los comandos agrupados por escenario de uso.',
    flags: ['color', 'no-color', 'json', 'help'],
    examples: [
      'swf commands',
      'swf list --no-color',
      'swf cheat --json'
    ]
  },
  doctor: {
    name: 'doctor',
    aliases: [],
    usage: 'swf doctor [opciones]',
    short: 'Audita Git, rama dev, hooks, Capa A/B y versiones.',
    summary: 'Diagnostica el estado del repositorio y sugiere comandos copiables para corregir cualquier WARN o FAIL. Con --release ejecuta el checklist pre-release.',
    flags: ['online', 'json', 'home', 'repo', 'color', 'no-color', 'release', 'run-tests', 'help'],
    examples: [
      'swf doctor',
      'swf doctor --online',
      'swf doctor --release --run-tests'
    ]
  },
  release: {
    name: 'release',
    aliases: [],
    usage: 'swf release [--check] [opciones]',
    short: 'Ejecuta verificación pre-release antes de PR a main.',
    summary: 'Automatiza el checklist de promoción (dev/hotfix, árbol limpio, remoto GitHub, sin secretos trackeados, AGENTS.md completo, sincronización de versiones y tests opcionales).',
    flags: ['check', 'run-tests', 'online', 'json', 'home', 'repo', 'color', 'no-color', 'help'],
    examples: [
      'swf release --check',
      'swf release --check --run-tests',
      'swf release --check --json'
    ]
  },
  'check-update': {
    name: 'check-update',
    aliases: [],
    usage: 'swf check-update [opciones]',
    short: 'Compara versión del CLI, global, proyecto y GitHub.',
    summary: 'Consulta (solo lectura) si existe una versión más nueva de skill-workflow en tu instalación global, en el proyecto o en GitHub.',
    flags: ['force-refresh', 'online', 'repo', 'home', 'json', 'help'],
    examples: [
      'swf check-update',
      'swf check-update --force-refresh',
      'swf check-update --json'
    ]
  },
  help: {
    name: 'help',
    aliases: [],
    usage: 'swf help [comando]',
    short: 'Muestra ayuda general o de un comando específico.',
    summary: 'Muestra la ayuda general del CLI o la ayuda contextual de un comando concreto.',
    flags: ['help'],
    examples: [
      'swf help',
      'swf help init',
      'swf help guide'
    ]
  },
  version: {
    name: 'version',
    aliases: [],
    usage: 'swf version',
    short: 'Muestra la versión instalada.',
    summary: 'Imprime la versión actual del paquete skill-workflow.',
    flags: ['version', 'help'],
    examples: [
      'swf version',
      'swf -v'
    ]
  }
};

export const COMMAND_GROUPS = [
  {
    id: 'setup',
    title: 'Instalación y desinstalación',
    commands: ['install-global', 'uninstall-global']
  },
  {
    id: 'project',
    title: 'Proyecto (Capa A + Capa B)',
    commands: ['init', 'update']
  },
  {
    id: 'daily',
    title: 'Día a día (Git, micro-cambios y PR)',
    commands: ['status', 'guide', 'log', 'commands']
  },
  {
    id: 'memory',
    title: 'Memoria persistente (LLM Wiki)',
    commands: ['wiki']
  },
  {
    id: 'quality',
    title: 'Diagnóstico, pre-release y versiones',
    commands: ['doctor', 'release', 'check-update']
  }
];

const ALIAS_MAP = new Map();
for (const spec of Object.values(COMMAND_SPECS)) {
  ALIAS_MAP.set(spec.name, spec.name);
  for (const alias of spec.aliases) {
    ALIAS_MAP.set(alias, spec.name);
  }
}

export function getAllCommandTokens() {
  return [...ALIAS_MAP.keys()];
}

export function resolveCommandName(input) {
  if (!input || typeof input !== 'string') return null;
  const key = input.trim().toLowerCase();
  return ALIAS_MAP.get(key) || null;
}

export function levenshtein(a, b) {
  const s = String(a ?? '');
  const t = String(b ?? '');
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

export function suggestClosest(input, candidates, maxDistance = 3) {
  if (!input || !Array.isArray(candidates) || candidates.length === 0) return null;
  const target = String(input).toLowerCase();
  let best = null;
  let bestDist = Infinity;

  for (const candidate of candidates) {
    const dist = levenshtein(target, String(candidate).toLowerCase());
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }

  return bestDist > 0 && bestDist <= maxDistance ? best : null;
}

export function validateCommandFlags(
  canonicalCommand,
  flags = {},
  unknownShortFlags = [],
  missingValueFlags = []
) {
  const spec = COMMAND_SPECS[canonicalCommand];
  if (!spec) {
    return [`Comando desconocido: "${canonicalCommand}".`];
  }

  const allowed = new Set(spec.flags);
  const errors = [];

  for (const shortFlag of unknownShortFlags) {
    errors.push(
      `Flag corto desconocido "${shortFlag}" para "${canonicalCommand}". Usa "swf ${canonicalCommand} --help".`
    );
  }

  for (const missingFlag of missingValueFlags) {
    const meta = FLAG_DESCRIPTIONS[missingFlag];
    const valueHint = meta?.value ? ` ${meta.value}` : ' <valor>';
    errors.push(
      `El flag "--${missingFlag}" requiere un valor (ej. --${missingFlag}${valueHint}).`
    );
  }

  for (const key of Object.keys(flags)) {
    if (missingValueFlags.includes(key)) continue;
    if (!allowed.has(key)) {
      const suggestion = suggestClosest(key, spec.flags);
      const hint = suggestion
        ? ` ¿Quisiste decir "--${suggestion}"?`
        : ` Usa "swf ${canonicalCommand} --help" para ver opciones válidas.`;
      errors.push(`Flag desconocido "--${key}" para "${canonicalCommand}".${hint}`);
    }
  }

  return errors;
}

export function formatGlobalHelp(packageName, packageVersion) {
  const lines = [
    `${packageName} v${packageVersion} — Contrato universal de desarrollo de software`,
    '',
    'Uso:',
    '  skill-workflow <comando> [opciones]  (alias: swf)',
    '',
    'Comandos:'
  ];

  const cmdOrder = [
    'install-global',
    'uninstall-global',
    'init',
    'update',
    'status',
    'guide',
    'log',
    'wiki',
    'commands',
    'doctor',
    'release',
    'check-update',
    'help',
    'version'
  ];

  const width = 18;
  for (const name of cmdOrder) {
    const spec = COMMAND_SPECS[name];
    const label = spec.aliases.length > 0 ? `${spec.name}` : spec.name;
    const aliasSuffix = spec.aliases.length > 0 ? ` (alias: ${spec.aliases.join(', ')})` : '';
    lines.push(`  ${label.padEnd(width)}${spec.short}${aliasSuffix}`);
  }

  lines.push(
    '',
    'Opciones globales:',
    '  -h, --help        Muestra ayuda general o de un comando (swf <cmd> --help)',
    '  -v, --version     Muestra la versión instalada',
    '',
    'Más ayuda:',
    '  swf <comando> --help   Muestra opciones y ejemplos de un comando específico',
    '  swf help <comando>     Equivalente a swf <comando> --help',
    '  swf commands           Referencia rápida agrupada por escenario'
  );

  return lines.join('\n');
}

export function formatCommandHelp(canonicalCommand, packageName, packageVersion) {
  const spec = COMMAND_SPECS[canonicalCommand];
  if (!spec) {
    return formatGlobalHelp(packageName, packageVersion);
  }

  const lines = [
    `${packageName} v${packageVersion} — ${spec.name}`,
    '',
    spec.summary,
    '',
    'Uso:',
    `  ${spec.usage}`
  ];

  if (spec.aliases.length > 0) {
    lines.push('', `Alias: ${spec.aliases.join(', ')}`);
  }

  if (spec.subcommands && spec.subcommands.length > 0) {
    lines.push('', 'Subcomandos:');
    for (const sub of spec.subcommands) {
      lines.push(`  ${sub.name.padEnd(10)}${sub.desc}`);
    }
  }

  if (spec.flags.length > 0) {
    lines.push('', 'Opciones:');
    for (const flag of spec.flags) {
      const meta = FLAG_DESCRIPTIONS[flag] || { value: null, desc: '' };
      const label = meta.value ? `--${flag} ${meta.value}` : `--${flag}`;
      lines.push(`  ${label.padEnd(28)}${meta.desc}`);
    }
  }

  if (spec.examples && spec.examples.length > 0) {
    lines.push('', 'Ejemplos:');
    for (const example of spec.examples) {
      lines.push(`  ${example}`);
    }
  }

  return lines.join('\n');
}
