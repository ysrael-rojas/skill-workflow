import { FLAG_DESCRIPTIONS } from './flags.mjs';

export const COMMAND_SPECS = {
  'install-global': {
    name: 'install-global',
    aliases: [],
    minArgs: 0,
    maxArgs: 0,
    usage: 'swf install-global [opciones]',
    short: 'Instala Capa A global, Skill y hook SessionStart.',
    summary: 'Instala la Capa A global (always_on), la Skill en Antigravity/multi-agente y el hook automático SessionStart de verificación de actualizaciones.',
    flags: [
      'repo',
      'home',
      'dry-run',
      'with-claude',
      'with-wiki',
      'no-wiki',
      'with-ui',
      'no-ui',
      'no-hook',
      'no-hooks',
      'color',
      'no-color',
      'json',
      'help'
    ],
    flagDescriptions: {
      'no-hooks': { value: null, desc: 'Alias de --no-hook: no registra el hook SessionStart.' }
    },
    examples: [
      'swf install-global',
      'swf install-global --with-claude --with-wiki',
      'swf install-global --dry-run --no-hook'
    ]
  },
  'uninstall-global': {
    name: 'uninstall-global',
    aliases: [],
    minArgs: 0,
    maxArgs: 0,
    usage: 'swf uninstall-global [opciones]',
    short: 'Revierte de forma segura la instalación global.',
    summary: 'Elimina únicamente el bloque marcado de Capa A en AGENTS.md/CLAUDE.md, la entrada skill-workflow-update-check en hooks.json, las skills globales y ~/.skill-workflow/ (preservando wikis/).',
    flags: ['home', 'dry-run', 'color', 'no-color', 'json', 'help'],
    examples: [
      'swf uninstall-global --dry-run',
      'swf uninstall-global',
      'swf uninstall-global --json'
    ]
  },
  init: {
    name: 'init',
    aliases: [],
    minArgs: 0,
    maxArgs: 0,
    usage: 'swf init [opciones]',
    short: 'Inicializa el contrato en el proyecto actual.',
    summary: 'Prepara rama dev, genera AGENTS.md autodetectado, docs/registro-cambios.md, .githooks/ y verifica estado de Git y GitHub.',
    flags: [
      'repo',
      'home',
      'dry-run',
      'force',
      'yes',
      'init-git',
      'with-claude',
      'with-github',
      'with-env',
      'with-guide',
      'with-wiki',
      'no-wiki',
      'wiki-mode',
      'no-hooks',
      'color',
      'no-color',
      'json',
      'help'
    ],
    examples: [
      'swf init --init-git --with-github',
      'swf init --with-guide --with-claude',
      'swf init --dry-run --yes'
    ]
  },
  update: {
    name: 'update',
    aliases: [],
    minArgs: 0,
    maxArgs: 0,
    usage: 'swf update [opciones]',
    short: 'Actualiza Capa A local y hooks sin tocar tu perfil.',
    summary: 'Actualiza .agents/rules/contract.md, .githooks/ y plantillas de GitHub adoptadas SIN tocar AGENTS.md, docs/registro-cambios.md, .env.prod.example, ci.yml ni gitGuide.',
    flags: ['repo', 'home', 'dry-run', 'color', 'no-color', 'json', 'help'],
    examples: [
      'swf update',
      'swf update --dry-run',
      'swf update --repo ysrael-rojas/skill-workflow'
    ]
  },
  status: {
    name: 'status',
    aliases: [],
    minArgs: 0,
    maxArgs: 0,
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
    minArgs: 0,
    maxArgs: 1,
    usageHint: 'swf guide [subcomando] [opciones]',
    usage: 'swf guide [on|off|status|commit|push|pr] [opciones]',
    short: 'Ayuda guiada de commit, push y PR (consola y web).',
    summary: 'Muestra comandos listos para copiar con paleta ANSI única para commit, push y PR (gh + GitHub Web). Es 100% solo lectura sobre el historial Git.',
    subcommands: [
      {
        name: 'on',
        desc: 'Activa gitGuide: true en .agents/skill-workflow.json.',
        usage: 'swf guide on [opciones]',
        flags: ['dry-run', 'repo', 'color', 'no-color', 'json', 'help'],
        examples: ['swf guide on']
      },
      {
        name: 'off',
        desc: 'Desactiva gitGuide: false (valor por defecto).',
        usage: 'swf guide off [opciones]',
        flags: ['dry-run', 'repo', 'color', 'no-color', 'json', 'help'],
        examples: ['swf guide off']
      },
      {
        name: 'status',
        desc: 'Muestra si el modo automático está activo o apagado.',
        usage: 'swf guide status [opciones]',
        flags: ['color', 'no-color', 'json', 'help'],
        examples: ['swf guide status']
      },
      {
        name: 'commit',
        desc: 'Recomienda mensaje Conventional Commit y comandos git add/commit.',
        usage: 'swf guide commit [opciones]',
        flags: ['shell', 'type', 'scope', 'msg', 'color', 'no-color', 'json', 'repo', 'help'],
        examples: ['swf guide commit --type feat --scope cli']
      },
      {
        name: 'push',
        desc: 'Muestra comando de push o sincronización con upstream.',
        usage: 'swf guide push [opciones]',
        flags: ['shell', 'color', 'no-color', 'json', 'repo', 'help'],
        examples: ['swf guide push']
      },
      {
        name: 'pr',
        desc: 'Genera título, cuerpo Markdown, comando gh pr create y pasos Web.',
        usage: 'swf guide pr [opciones]',
        flags: ['shell', 'base', 'type', 'scope', 'msg', 'color', 'no-color', 'json', 'repo', 'help'],
        examples: ['swf guide pr --base main --shell bash']
      }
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
    minArgs: 0,
    maxArgs: 0,
    usage: 'swf log --asked "<texto>" --done "<texto>" [opciones]',
    short: 'Registra un micro-cambio en docs/registro-cambios.md.',
    summary: 'Agrega una fila escapada de forma segura en docs/registro-cambios.md autodetectando fecha, rama actual y archivos modificados en Git. En TTY interactivo pregunta los campos faltantes. Bloquea si estás en main/master sin --ref.',
    flags: ['asked', 'done', 'files', 'ref', 'date', 'dry-run', 'color', 'no-color', 'json', 'help'],
    examples: [
      'swf log --asked "Corregir typo en README" --done "Actualizado README.md y verificado"',
      'swf log --asked "Ajustar copy" --done "Editado src/app.mjs" --files "src/app.mjs"',
      'swf log --asked "Fix menor" --done "Probado" --dry-run --json'
    ]
  },
  wiki: {
    name: 'wiki',
    aliases: [],
    minArgs: 0,
    maxArgs: 1,
    usageHint: 'swf wiki <subcomando> [opciones]',
    usage: 'swf wiki [subcomando] [opciones]',
    short: 'Gestiona la memoria persistente (LLM Wiki) del proyecto.',
    summary: 'Inicializa, consulta, busca, agrega/resuelve gotchas, migra, poda el registro y audita la LLM Wiki del proyecto (modo repo o external).',
    flagDescriptions: {
      force: { value: null, desc: 'Sobrescribe archivos existentes en init o migrate.' },
      type: { value: '<gotcha|contradiction|friction>', desc: 'Tipo de entrada de gotcha (gotcha, contradiction o friction).' }
    },
    subcommands: [
      {
        name: 'init',
        desc: 'Inicializa la wiki del proyecto en modo repo (docs/wiki/) o external.',
        usage: 'swf wiki init [--mode repo|external] [opciones]',
        flags: ['mode', 'force', 'dry-run', 'home', 'color', 'no-color', 'json', 'help'],
        flagDescriptions: {
          force: { value: null, desc: 'Sobrescribe plantillas base existentes de la wiki.' }
        },
        examples: ['swf wiki init --mode repo', 'swf wiki init --mode external']
      },
      {
        name: 'status',
        desc: 'Muestra estado, modo, ruta, páginas y tamaño de index.md.',
        usage: 'swf wiki status [opciones]',
        flags: ['home', 'color', 'no-color', 'json', 'help'],
        examples: ['swf wiki status', 'swf wiki status --json']
      },
      {
        name: 'context',
        desc: 'Emite el bloque compacto de contexto de la wiki para hosts sin hook.',
        usage: 'swf wiki context [opciones]',
        flags: ['home', 'json', 'help'],
        examples: ['swf wiki context', 'swf wiki context --json']
      },
      {
        name: 'lint',
        desc: 'Audita estructura, enlaces internos, staleness, tamaño y secretos.',
        usage: 'swf wiki lint [opciones]',
        flags: ['home', 'color', 'no-color', 'json', 'help'],
        examples: ['swf wiki lint', 'swf wiki lint --json']
      },
      {
        name: 'on',
        desc: 'Activa la wiki en este proyecto (y bloque AGENTS.md si es modo repo).',
        usage: 'swf wiki on [opciones]',
        flags: ['dry-run', 'home', 'color', 'no-color', 'json', 'help'],
        examples: ['swf wiki on']
      },
      {
        name: 'off',
        desc: 'Desactiva la wiki en este proyecto (y quita bloque AGENTS.md si es repo).',
        usage: 'swf wiki off [opciones]',
        flags: ['dry-run', 'home', 'color', 'no-color', 'json', 'help'],
        examples: ['swf wiki off']
      },
      {
        name: 'review',
        desc: 'Lista gotchas/contradicciones/fricciones y genera prompt Nivel 1.',
        usage: 'swf wiki review [opciones]',
        flags: ['type', 'all', 'home', 'color', 'no-color', 'json', 'help'],
        flagDescriptions: {
          type: { value: '<gotcha|contradiction|friction>', desc: 'Filtra por tipo (gotcha, contradiction o friction).' }
        },
        examples: ['swf wiki review', 'swf wiki review --type gotcha --all']
      },
      {
        name: 'add',
        desc: 'Agrega una nueva entrada [G-NNN] en gotchas.md y registra en log.md.',
        usage: 'swf wiki add --title "<título>" --detail "<detalle>" [opciones]',
        flags: ['title', 'type', 'detail', 'sources', 'dry-run', 'home', 'color', 'no-color', 'json', 'help'],
        flagDescriptions: {
          type: { value: '<gotcha|contradiction|friction>', desc: 'Tipo de entrada (por defecto: gotcha).' }
        },
        examples: [
          'swf wiki add --title "Timeout CI" --type gotcha --detail "Subir timeout a 10m."',
          'swf wiki add --title "Regla duplicada" --type contradiction --detail "README difiere de package.json" --sources "README.md,package.json"'
        ]
      },
      {
        name: 'resolve',
        maxArgs: 2,
        usageHint: 'swf wiki resolve <G-NNN>',
        desc: 'Marca un gotcha activo [G-NNN] como resolved o promoted.',
        usage: 'swf wiki resolve <G-NNN> [opciones]',
        flags: ['id', 'status', 'note', 'dry-run', 'home', 'color', 'no-color', 'json', 'help'],
        examples: [
          'swf wiki resolve G-001 --note "Corregido en PR #12"',
          'swf wiki resolve --id G-002 --status promoted --note "Movido a AGENTS.md"'
        ]
      },
      {
        name: 'search',
        maxArgs: 2,
        usageHint: 'swf wiki search <query>',
        desc: 'Busca texto en todos los archivos Markdown de la wiki.',
        usage: 'swf wiki search <query> [opciones]',
        flags: ['query', 'home', 'color', 'no-color', 'json', 'help'],
        examples: ['swf wiki search "timeout"', 'swf wiki search --query "arquitectura" --json']
      },
      {
        name: 'migrate',
        desc: 'Migra la wiki entre modo repo (docs/wiki/) y external.',
        usage: 'swf wiki migrate --to <repo|external> [opciones]',
        flags: ['to', 'force', 'dry-run', 'home', 'color', 'no-color', 'json', 'help'],
        flagDescriptions: {
          force: { value: null, desc: 'Sobrescribe archivos existentes en el directorio destino.' }
        },
        examples: ['swf wiki migrate --to external', 'swf wiki migrate --to repo --dry-run']
      },
      {
        name: 'path',
        desc: 'Imprime la ruta real del directorio de la wiki del proyecto.',
        usage: 'swf wiki path [opciones]',
        flags: ['home', 'json', 'help'],
        examples: ['swf wiki path', 'swf wiki path --json']
      },
      {
        name: 'prune',
        desc: 'Elimina entradas huérfanas en registry.json cuyos proyectos ya no existen.',
        usage: 'swf wiki prune [opciones]',
        flags: ['dry-run', 'home', 'color', 'no-color', 'json', 'help'],
        examples: ['swf wiki prune --dry-run', 'swf wiki prune']
      }
    ],
    flags: [
      'mode',
      'to',
      'type',
      'title',
      'detail',
      'sources',
      'id',
      'status',
      'note',
      'query',
      'all',
      'force',
      'dry-run',
      'home',
      'color',
      'no-color',
      'json',
      'help'
    ],
    examples: [
      'swf wiki init --mode repo',
      'swf wiki add --title "Gotcha CI" --detail "Detalle breve"',
      'swf wiki resolve G-001 --status resolved',
      'swf wiki search "arquitectura"',
      'swf wiki lint --json'
    ]
  },
  commands: {
    name: 'commands',
    aliases: ['list', 'cheat'],
    minArgs: 0,
    maxArgs: 0,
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
    minArgs: 0,
    maxArgs: 0,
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
    minArgs: 0,
    maxArgs: 0,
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
  verify: {
    name: 'verify',
    aliases: [],
    minArgs: 0,
    maxArgs: 0,
    usage: 'swf verify [opciones]',
    short: 'Ejecuta quality gate mecánico, análisis de diff y tier de riesgo.',
    summary: 'Ejecuta los comandos declarados en manifest.verify o AGENTS.md (lint, typecheck, test, build), analiza el git diff contra falsos positivos/secretos, clasifica el Tier 0/1/2 desde la rama base y guarda evidencia en .git/swf-verify-last.json.',
    flags: ['diff-only', 'base', 'timeout', 'no-cache', 'color', 'no-color', 'json', 'help'],
    examples: [
      'swf verify',
      'swf verify --diff-only',
      'swf verify --base main --json'
    ]
  },
  'check-update': {
    name: 'check-update',
    aliases: [],
    minArgs: 0,
    maxArgs: 0,
    usage: 'swf check-update [opciones]',
    short: 'Compara versión del CLI, global, proyecto y GitHub.',
    summary: 'Consulta (solo lectura) si existe una versión más nueva de skill-workflow en tu instalación global, en el proyecto o en GitHub.',
    flags: ['force-refresh', 'online', 'repo', 'home', 'color', 'no-color', 'json', 'help'],
    examples: [
      'swf check-update',
      'swf check-update --force-refresh',
      'swf check-update --json'
    ]
  },
  ui: {
    name: 'ui',
    aliases: [],
    minArgs: 0,
    maxArgs: 1,
    usageHint: 'swf ui [install|uninstall|status] [opciones]',
    usage: 'swf ui [install|uninstall|status] [opciones]',
    short: 'Gestiona el panel UI interactivo exclusivo de Antigravity.',
    summary: 'Instala, desinstala o consulta el estado del plugin Sidecar UI de skill-workflow en ~/.gemini/config/plugins/skill-workflow/ (exclusivo para Antigravity; habilita el pill clicable sidecar://skill-workflow/swf_panel/).',
    flags: ['home', 'dry-run', 'force', 'color', 'no-color', 'json', 'help'],
    subcommands: [
      {
        name: 'install',
        usage: 'swf ui install [opciones]',
        desc: 'Instala o actualiza el plugin UI interactivo exclusivo para Antigravity.',
        flags: ['home', 'dry-run', 'force', 'color', 'no-color', 'json', 'help'],
        examples: ['swf ui install', 'swf ui install --dry-run']
      },
      {
        name: 'uninstall',
        usage: 'swf ui uninstall [opciones]',
        desc: 'Elimina el plugin UI de Antigravity sin tocar skills ni wikis.',
        flags: ['home', 'dry-run', 'color', 'no-color', 'json', 'help'],
        examples: ['swf ui uninstall', 'swf ui uninstall --dry-run']
      },
      {
        name: 'status',
        usage: 'swf ui status [opciones]',
        desc: 'Muestra si el plugin UI de Antigravity está instalado y actualizado.',
        flags: ['home', 'color', 'no-color', 'json', 'help'],
        examples: ['swf ui status', 'swf ui status --json']
      }
    ],
    examples: [
      'swf ui status',
      'swf ui install',
      'swf ui uninstall'
    ]
  },
  help: {
    name: 'help',
    aliases: [],
    minArgs: 0,
    maxArgs: 2,
    usageHint: 'swf help [comando] [subcomando]',
    usage: 'swf help [comando] [subcomando]',
    short: 'Muestra ayuda general o de un comando específico.',
    summary: 'Muestra la ayuda general del CLI o la ayuda contextual de un comando/subcomando concreto.',
    flags: ['help'],
    examples: [
      'swf help',
      'swf help init',
      'swf help wiki review'
    ]
  },
  version: {
    name: 'version',
    aliases: [],
    minArgs: 0,
    maxArgs: 0,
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
    commands: ['install-global', 'uninstall-global', 'ui']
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
    commands: ['verify', 'doctor', 'release', 'check-update']
  }
];

export const ALIAS_MAP = new Map();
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

export function findSubcommandSpec(spec, subcommand) {
  if (!spec || !Array.isArray(spec.subcommands) || !subcommand) return null;
  const normalized = String(subcommand).trim().toLowerCase();
  return spec.subcommands.find((sub) => sub.name === normalized) || null;
}

export function getFlagMeta(flag, spec, subSpec = null) {
  return (
    subSpec?.flagDescriptions?.[flag] ||
    spec?.flagDescriptions?.[flag] ||
    FLAG_DESCRIPTIONS[flag] || { value: null, desc: '' }
  );
}

export function levenshtein(a, b) {
  const left = String(a ?? '');
  const right = String(b ?? '');
  const leftLen = left.length;
  const rightLen = right.length;
  if (leftLen === 0) return rightLen;
  if (rightLen === 0) return leftLen;

  const dp = Array.from({ length: leftLen + 1 }, () => new Array(rightLen + 1).fill(0));
  for (let i = 0; i <= leftLen; i += 1) dp[i][0] = i;
  for (let j = 0; j <= rightLen; j += 1) dp[0][j] = j;

  for (let i = 1; i <= leftLen; i += 1) {
    for (let j = 1; j <= rightLen; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[leftLen][rightLen];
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
  missingValueFlags = [],
  subcommand = null
) {
  const spec = COMMAND_SPECS[canonicalCommand];
  if (!spec) {
    return [`Comando desconocido: "${canonicalCommand}".`];
  }

  const subSpec = findSubcommandSpec(spec, subcommand);
  const allowedList = subSpec && Array.isArray(subSpec.flags) ? subSpec.flags : spec.flags;
  const targetLabel = subSpec ? `${canonicalCommand} ${subSpec.name}` : canonicalCommand;
  const allowed = new Set(allowedList);
  const missingSet = new Set(missingValueFlags);
  const errors = [];

  for (const shortFlag of unknownShortFlags) {
    errors.push(
      `Flag corto desconocido "${shortFlag}" para "${targetLabel}". Usa "swf ${targetLabel} --help".`
    );
  }

  for (const missingFlag of missingSet) {
    const meta = getFlagMeta(missingFlag, spec, subSpec);
    const valueHint = meta?.value ? ` ${meta.value}` : ' <valor>';
    errors.push(
      `El flag "--${missingFlag}" requiere un valor (ej. --${missingFlag}${valueHint}).`
    );
  }

  for (const key of Object.keys(flags)) {
    if (missingSet.has(key) || allowed.has(key)) continue;
    const suggestion = suggestClosest(key, allowedList);
    const hint = suggestion
      ? ` ¿Quisiste decir "--${suggestion}"?`
      : ` Usa "swf ${targetLabel} --help" para ver opciones válidas.`;
    errors.push(`Flag desconocido "--${key}" para "${targetLabel}".${hint}`);
  }

  return errors;
}
