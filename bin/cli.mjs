#!/usr/bin/env node
import { PACKAGE_NAME, PACKAGE_VERSION } from '../src/constants.mjs';
import { runCheckUpdate } from '../src/commands/check-update.mjs';
import { runDoctor } from '../src/commands/doctor.mjs';
import { runInit } from '../src/commands/init.mjs';
import { runInstallGlobal } from '../src/commands/install-global.mjs';
import { runUpdate } from '../src/commands/update.mjs';

const VALUE_FLAGS = new Set(['home', 'repo']);

function parseArgs(argv) {
  const positionals = [];
  const flags = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) {
        const key = token.slice(2, eqIdx);
        flags[key] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        if (VALUE_FLAGS.has(key) && i + 1 < argv.length && !argv[i + 1].startsWith('-')) {
          flags[key] = argv[i + 1];
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else if (token === '-h') {
      flags.help = true;
    } else if (token === '-v') {
      flags.version = true;
    } else {
      positionals.push(token);
    }
  }

  return {
    command: positionals[0] || null,
    flags
  };
}

function printHelp() {
  console.log(`${PACKAGE_NAME} v${PACKAGE_VERSION} — Contrato universal de desarrollo de software

Uso:
  skill-workflow <comando> [opciones]  (alias: swf)

Comandos:
  install-global   Instala la Capa A global (always_on), la Skill y el hook
                   automático SessionStart de verificación de actualizaciones.
  init             Inicializa el proyecto actual (dev, AGENTS.md autodetectado,
                   docs/registro-cambios.md, .githooks/ y chequeo Git/GitHub).
  update           Actualiza la Capa A y hooks gestionados del proyecto SIN tocar
                   AGENTS.md, docs/registro-cambios.md ni .env.prod.example.
  doctor           Verifica estado de Git, rama dev, remoto GitHub, hooks y versiones.
  check-update     Compara versión del proyecto, global y GitHub.
  help             Muestra esta ayuda.
  version          Muestra la versión instalada.

Opciones frecuentes:
  --repo <owner/repo>   Repositorio GitHub origen (ej. miusuario/skill-workflow)
  --home <dir>          Directorio HOME alternativo (útil para pruebas)
  --dry-run             Simula cambios sin escribir archivos
  --force               Sobrescribe plantillas existentes en init
  --init-git            Inicializa Git con rama "main" si la carpeta no es repo
  --with-claude         Genera/actualiza también configuración para Claude Code
  --with-github         Agrega plantilla de PR, protect-main-source y ci.yml por stack
  --with-env            Genera .env.prod.example aunque no se detecte BD
  --no-hooks            No crea ni configura .githooks/ en init
  --no-hook             No registra hook SessionStart en install-global
  --force-refresh       Fuerza consulta en vivo a GitHub en check-update
  --online              Fuerza consulta en vivo a GitHub en doctor
  --json                Salida en JSON (en doctor y check-update)
`);
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));

  if (flags.version || command === 'version') {
    console.log(PACKAGE_VERSION);
    process.exit(0);
  }

  if (flags.help || !command || command === 'help') {
    printHelp();
    process.exit(0);
  }

  let exitCode = 0;
  switch (command) {
    case 'install-global':
      exitCode = await runInstallGlobal(flags);
      break;
    case 'init':
      exitCode = await runInit(flags, process.cwd());
      break;
    case 'update':
      exitCode = await runUpdate(flags, process.cwd());
      break;
    case 'doctor':
      exitCode = await runDoctor(flags, process.cwd());
      break;
    case 'check-update':
      exitCode = await runCheckUpdate(flags, process.cwd());
      break;
    default:
      console.error(`Comando desconocido: "${command}". Usa --help para ver los comandos disponibles.`);
      exitCode = 1;
  }

  process.exit(exitCode);
}

main().catch((err) => {
  console.error(`Error inesperado en ${PACKAGE_NAME}:`, err?.message || err);
  process.exit(1);
});
