#!/usr/bin/env node
import {
  VALUE_FLAGS,
  formatCommandHelp,
  formatGlobalHelp,
  getAllCommandTokens,
  resolveCommandName,
  suggestClosest,
  validateCommandFlags
} from '../src/cli-spec.mjs';
import { PACKAGE_NAME, PACKAGE_VERSION } from '../src/constants.mjs';
import { runCheckUpdate } from '../src/commands/check-update.mjs';
import { runCommands } from '../src/commands/commands.mjs';
import { runDoctor } from '../src/commands/doctor.mjs';
import { runGuide } from '../src/commands/guide.mjs';
import { runInit } from '../src/commands/init.mjs';
import { runInstallGlobal } from '../src/commands/install-global.mjs';
import { runLog } from '../src/commands/log.mjs';
import { runRelease } from '../src/commands/release.mjs';
import { runStatus } from '../src/commands/status.mjs';
import { runUninstallGlobal } from '../src/commands/uninstall-global.mjs';
import { runUpdate } from '../src/commands/update.mjs';
import { runWiki } from '../src/commands/wiki.mjs';

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  const unknownShortFlags = [];
  const missingValueFlags = [];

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
        if (VALUE_FLAGS.has(key)) {
          const next = argv[i + 1];
          if (next === undefined || next.startsWith('-')) {
            missingValueFlags.push(key);
            flags[key] = undefined;
          } else {
            flags[key] = next;
            i += 1;
          }
        } else {
          flags[key] = true;
        }
      }
    } else if (token === '-h') {
      flags.help = true;
    } else if (token === '-v') {
      flags.version = true;
    } else if (token.startsWith('-') && token.length > 1) {
      unknownShortFlags.push(token);
    } else {
      positionals.push(token);
    }
  }

  return {
    command: positionals[0] || null,
    subcommand: positionals[1] || null,
    positionals,
    flags,
    unknownShortFlags,
    missingValueFlags
  };
}

function printUnknownCommand(rawCommand) {
  const suggestion = suggestClosest(rawCommand, getAllCommandTokens());
  const hint = suggestion
    ? ` ¿Quisiste decir "${suggestion}"?`
    : ' Usa --help o "swf commands" para ver los comandos disponibles.';
  console.error(`Comando desconocido: "${rawCommand}".${hint}`);
}

async function main() {
  const {
    command,
    subcommand,
    flags,
    unknownShortFlags,
    missingValueFlags
  } = parseArgs(process.argv.slice(2));

  if (flags.version || command === 'version') {
    console.log(PACKAGE_VERSION);
    process.exit(0);
  }

  if (!command) {
    if (unknownShortFlags.length > 0) {
      console.error(`Flag corto desconocido "${unknownShortFlags[0]}". Usa --help para ver las opciones.`);
      process.exit(1);
    }
    const extraGlobalFlags = Object.keys(flags).filter((key) => key !== 'help' && key !== 'version');
    if (extraGlobalFlags.length > 0) {
      const suggestion = suggestClosest(extraGlobalFlags[0], ['help', 'version']);
      const hint = suggestion
        ? ` ¿Quisiste decir "--${suggestion}"?`
        : ' Usa --help o "swf commands" para ver los comandos disponibles.';
      console.error(`Flag desconocido "--${extraGlobalFlags[0]}".${hint}`);
      process.exit(1);
    }
    console.log(formatGlobalHelp(PACKAGE_NAME, PACKAGE_VERSION));
    process.exit(0);
  }

  if (command === 'help') {
    if (!subcommand) {
      console.log(formatGlobalHelp(PACKAGE_NAME, PACKAGE_VERSION));
      process.exit(0);
    }
    const target = resolveCommandName(subcommand);
    if (!target) {
      printUnknownCommand(subcommand);
      process.exit(1);
    }
    console.log(formatCommandHelp(target, PACKAGE_NAME, PACKAGE_VERSION));
    process.exit(0);
  }

  const canonicalCommand = resolveCommandName(command);
  if (!canonicalCommand) {
    printUnknownCommand(command);
    process.exit(1);
  }

  if (flags.help) {
    console.log(formatCommandHelp(canonicalCommand, PACKAGE_NAME, PACKAGE_VERSION));
    process.exit(0);
  }

  const validationErrors = validateCommandFlags(
    canonicalCommand,
    flags,
    unknownShortFlags,
    missingValueFlags
  );
  if (validationErrors.length > 0) {
    for (const err of validationErrors) {
      console.error(err);
    }
    process.exit(1);
  }

  let exitCode = 0;
  switch (canonicalCommand) {
    case 'install-global':
      exitCode = await runInstallGlobal(flags);
      break;
    case 'uninstall-global':
      exitCode = await runUninstallGlobal(flags);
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
    case 'release':
      exitCode = await runRelease(flags, process.cwd());
      break;
    case 'check-update':
      exitCode = await runCheckUpdate(flags, process.cwd());
      break;
    case 'guide':
      exitCode = await runGuide(subcommand, flags, process.cwd());
      break;
    case 'status':
      exitCode = await runStatus(flags, process.cwd());
      break;
    case 'commands':
      exitCode = await runCommands(flags);
      break;
    case 'log':
      exitCode = await runLog(flags, process.cwd());
      break;
    case 'wiki':
      exitCode = await runWiki(subcommand, flags, process.cwd());
      break;
    default:
      printUnknownCommand(command);
      exitCode = 1;
  }

  process.exit(exitCode);
}

main().catch((err) => {
  console.error(`Error inesperado en ${PACKAGE_NAME}:`, err?.message || err);
  process.exit(1);
});
