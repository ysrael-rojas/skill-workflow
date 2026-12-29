#!/usr/bin/env node
import {
  ALL_KNOWN_FLAGS,
  COMMAND_SPECS,
  VALUE_FLAGS,
  findSubcommandSpec,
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
import { runUi } from '../src/commands/ui.mjs';
import { runUninstallGlobal } from '../src/commands/uninstall-global.mjs';
import { runUpdate } from '../src/commands/update.mjs';
import { runWiki } from '../src/commands/wiki.mjs';

function isKnownFlagToken(token) {
  if (!token || typeof token !== 'string') return false;
  if (token === '-h' || token === '-v' || token === '-y') return true;
  if (token.startsWith('--')) {
    const eqIdx = token.indexOf('=');
    const key = eqIdx !== -1 ? token.slice(2, eqIdx) : token.slice(2);
    return ALL_KNOWN_FLAGS.has(key);
  }
  return false;
}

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
        const rawVal = token.slice(eqIdx + 1);
        if (VALUE_FLAGS.has(key)) {
          if (rawVal === '') {
            missingValueFlags.push(key);
            flags[key] = undefined;
          } else {
            flags[key] = rawVal;
          }
        } else if (rawVal === 'true') {
          flags[key] = true;
        } else if (rawVal === 'false') {
          flags[key] = false;
        } else {
          flags[key] = rawVal;
        }
      } else {
        const key = token.slice(2);
        if (VALUE_FLAGS.has(key)) {
          const next = argv[i + 1];
          if (next === undefined || isKnownFlagToken(next)) {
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
    } else if (token === '-y') {
      flags.yes = true;
    } else if (token.startsWith('-') && token.length > 1) {
      unknownShortFlags.push(token);
    } else {
      positionals.push(token);
    }
  }

  return {
    command: positionals[0] || null,
    subcommand: positionals[1] || null,
    extraArg: positionals[2] || null,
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

function validatePositionals(canonicalCommand, positionals) {
  const extras = positionals.slice(1);
  if (extras.length === 0) return null;

  if (canonicalCommand === 'help') {
    if (positionals.length > 3) {
      return `Argumento posicional inesperado "${positionals[3]}" para "help". Uso: swf help [comando] [subcomando]`;
    }
    return null;
  }

  if (canonicalCommand === 'guide') {
    if (positionals.length > 2) {
      return `Argumento posicional inesperado "${positionals[2]}" para "guide". Uso: swf guide [subcomando] [opciones]`;
    }
    return null;
  }

  if (canonicalCommand === 'ui') {
    if (positionals.length > 2) {
      return `Argumento posicional inesperado "${positionals[2]}" para "ui". Uso: swf ui [install|uninstall|status] [opciones]`;
    }
    return null;
  }

  if (canonicalCommand === 'wiki') {
    const sub = String(positionals[1] || '').trim().toLowerCase();
    if (positionals.length === 2) return null;
    if (positionals.length === 3 && (sub === 'resolve' || sub === 'search')) {
      return null;
    }
    const unexpected = positionals.length > 3 ? positionals[3] : positionals[2];
    const hint = sub === 'resolve'
      ? 'swf wiki resolve <G-NNN>'
      : sub === 'search'
        ? 'swf wiki search <query>'
        : `swf wiki ${sub || '<subcomando>'} [opciones]`;
    return `Argumento posicional inesperado "${unexpected}" para "wiki". Uso: ${hint}`;
  }

  return `Argumento posicional inesperado "${extras[0]}" para "${canonicalCommand}". Usa "swf ${canonicalCommand} --help".`;
}

async function main() {
  const {
    command,
    subcommand,
    extraArg,
    positionals,
    flags,
    unknownShortFlags,
    missingValueFlags
  } = parseArgs(process.argv.slice(2));

  if (!command) {
    if (flags.version) {
      console.log(PACKAGE_VERSION);
      process.exit(0);
    }
    if (unknownShortFlags.length > 0) {
      console.error(`Flag corto desconocido "${unknownShortFlags[0]}". Usa --help para ver las opciones.`);
      process.exit(1);
    }
    const allowedGlobal = new Set(['help', 'version', 'color', 'no-color']);
    const extraGlobalFlags = Object.keys(flags).filter((key) => !allowedGlobal.has(key));
    if (extraGlobalFlags.length > 0) {
      const suggestion = suggestClosest(extraGlobalFlags[0], ['help', 'version']);
      const hint = suggestion
        ? ` ¿Quisiste decir "--${suggestion}"?`
        : ' Usa --help o "swf commands" para ver los comandos disponibles.';
      console.error(`Flag desconocido "--${extraGlobalFlags[0]}".${hint}`);
      process.exit(1);
    }
    console.log(formatGlobalHelp(PACKAGE_NAME, PACKAGE_VERSION, flags));
    process.exit(0);
  }

  if (command === 'version') {
    const posErr = validatePositionals('version', positionals);
    if (posErr) {
      console.error(posErr);
      process.exit(1);
    }
    if (flags.help) {
      console.log(formatCommandHelp('version', PACKAGE_NAME, PACKAGE_VERSION));
      process.exit(0);
    }
    const versionErrors = validateCommandFlags('version', flags, unknownShortFlags, missingValueFlags);
    if (versionErrors.length > 0) {
      for (const err of versionErrors) console.error(err);
      process.exit(1);
    }
    console.log(PACKAGE_VERSION);
    process.exit(0);
  }

  if (command === 'help') {
    const posErr = validatePositionals('help', positionals);
    if (posErr) {
      console.error(posErr);
      process.exit(1);
    }
    if (!subcommand) {
      console.log(formatGlobalHelp(PACKAGE_NAME, PACKAGE_VERSION, flags));
      process.exit(0);
    }
    const target = resolveCommandName(subcommand);
    if (!target) {
      printUnknownCommand(subcommand);
      process.exit(1);
    }
    console.log(formatCommandHelp(target, PACKAGE_NAME, PACKAGE_VERSION, extraArg));
    process.exit(0);
  }

  const canonicalCommand = resolveCommandName(command);
  if (!canonicalCommand) {
    printUnknownCommand(command);
    process.exit(1);
  }

  if (flags.help) {
    const spec = COMMAND_SPECS[canonicalCommand];
    const validSub = findSubcommandSpec(spec, subcommand) ? subcommand : null;
    console.log(formatCommandHelp(canonicalCommand, PACKAGE_NAME, PACKAGE_VERSION, validSub));
    process.exit(0);
  }

  const posError = validatePositionals(canonicalCommand, positionals);
  if (posError) {
    console.error(posError);
    process.exit(1);
  }

  const spec = COMMAND_SPECS[canonicalCommand];
  const validSubForFlags = findSubcommandSpec(spec, subcommand) ? subcommand : null;
  const validationErrors = validateCommandFlags(
    canonicalCommand,
    flags,
    unknownShortFlags,
    missingValueFlags,
    validSubForFlags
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
    case 'ui':
      exitCode = await runUi(subcommand, flags);
      break;
    case 'commands':
      exitCode = await runCommands(flags);
      break;
    case 'log':
      exitCode = await runLog(flags, process.cwd());
      break;
    case 'wiki':
      exitCode = await runWiki(subcommand, flags, process.cwd(), extraArg);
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
