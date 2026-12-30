#!/usr/bin/env node
import {
  ALL_KNOWN_FLAGS,
  COMMAND_SPECS,
  GLOBAL_ALLOWED_FLAGS,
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
import { runVerify } from '../src/commands/verify.mjs';
import { runWiki } from '../src/commands/wiki.mjs';

const SHORT_FLAG_ALIASES = {
  '-h': 'help',
  '-v': 'version',
  '-y': 'yes'
};

const COMMAND_HANDLERS = {
  'install-global': ({ flags }) => runInstallGlobal(flags),
  'uninstall-global': ({ flags }) => runUninstallGlobal(flags),
  init: ({ flags, cwd }) => runInit(flags, cwd),
  update: ({ flags, cwd }) => runUpdate(flags, cwd),
  doctor: ({ flags, cwd }) => runDoctor(flags, cwd),
  release: ({ flags, cwd }) => runRelease(flags, cwd),
  verify: ({ flags, cwd }) => runVerify(flags, cwd),
  'check-update': ({ flags, cwd }) => runCheckUpdate(flags, cwd),
  guide: ({ subcommand, flags, cwd }) => runGuide(subcommand, flags, cwd),
  status: ({ flags, cwd }) => runStatus(flags, cwd),
  ui: ({ subcommand, flags }) => runUi(subcommand, flags),
  commands: ({ flags }) => runCommands(flags),
  log: ({ flags, cwd }) => runLog(flags, cwd),
  wiki: ({ subcommand, flags, cwd, extraArg }) => runWiki(subcommand, flags, cwd, extraArg)
};

function isKnownFlagToken(token) {
  if (!token || typeof token !== 'string') return false;
  if (Object.hasOwn(SHORT_FLAG_ALIASES, token)) return true;
  if (!token.startsWith('--')) return false;

  const eqIdx = token.indexOf('=');
  const key = eqIdx !== -1 ? token.slice(2, eqIdx) : token.slice(2);
  return ALL_KNOWN_FLAGS.has(key);
}

function parseLongFlag({ token, nextToken, flags, missingValueFlags }) {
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
      return 0;
    }
    flags[key] = rawVal === 'true' ? true : rawVal === 'false' ? false : rawVal;
    return 0;
  }

  const key = token.slice(2);
  if (!VALUE_FLAGS.has(key)) {
    flags[key] = true;
    return 0;
  }
  if (nextToken === undefined || isKnownFlagToken(nextToken)) {
    missingValueFlags.push(key);
    flags[key] = undefined;
    return 0;
  }
  flags[key] = nextToken;
  return 1;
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
      i += parseLongFlag({ token, nextToken: argv[i + 1], flags, missingValueFlags });
      continue;
    }
    if (Object.hasOwn(SHORT_FLAG_ALIASES, token)) {
      flags[SHORT_FLAG_ALIASES[token]] = true;
      continue;
    }
    if (token.startsWith('-') && token.length > 1) {
      unknownShortFlags.push(token);
      continue;
    }
    positionals.push(token);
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

  const spec = COMMAND_SPECS[canonicalCommand];
  if (!spec) return null;

  const subSpec = findSubcommandSpec(spec, positionals[1]);
  const maxArgs = subSpec?.maxArgs ?? spec.maxArgs ?? 0;
  if (extras.length <= maxArgs) return null;

  const unexpected = positionals[maxArgs + 1];
  if (maxArgs === 0) {
    return `Argumento posicional inesperado "${unexpected}" para "${canonicalCommand}". Usa "swf ${canonicalCommand} --help".`;
  }

  const subName = String(positionals[1] || '').trim().toLowerCase();
  const usageHint = subSpec?.usageHint
    || (canonicalCommand === 'wiki' ? `swf wiki ${subName || '<subcomando>'} [opciones]` : spec.usageHint)
    || spec.usage;
  return `Argumento posicional inesperado "${unexpected}" para "${canonicalCommand}". Uso: ${usageHint}`;
}

function printErrorsAndExit(errors) {
  for (const err of errors) {
    console.error(err);
  }
  process.exit(1);
}

function handleNoCommand({ flags, unknownShortFlags }) {
  if (flags.version) {
    console.log(PACKAGE_VERSION);
    return 0;
  }
  if (unknownShortFlags.length > 0) {
    console.error(`Flag corto desconocido "${unknownShortFlags[0]}". Usa --help para ver las opciones.`);
    return 1;
  }
  const extraGlobalFlags = Object.keys(flags).filter((key) => !GLOBAL_ALLOWED_FLAGS.has(key));
  if (extraGlobalFlags.length > 0) {
    const suggestion = suggestClosest(extraGlobalFlags[0], ['help', 'version']);
    const hint = suggestion
      ? ` ¿Quisiste decir "--${suggestion}"?`
      : ' Usa --help o "swf commands" para ver los comandos disponibles.';
    console.error(`Flag desconocido "--${extraGlobalFlags[0]}".${hint}`);
    return 1;
  }
  console.log(formatGlobalHelp(PACKAGE_NAME, PACKAGE_VERSION, flags));
  return 0;
}

function runVersionCommand(parsed) {
  const posErr = validatePositionals('version', parsed.positionals);
  if (posErr) {
    console.error(posErr);
    return 1;
  }
  if (parsed.flags.help) {
    console.log(formatCommandHelp('version', PACKAGE_NAME, PACKAGE_VERSION));
    return 0;
  }
  const errors = validateCommandFlags(
    'version',
    parsed.flags,
    parsed.unknownShortFlags,
    parsed.missingValueFlags
  );
  if (errors.length > 0) printErrorsAndExit(errors);
  console.log(PACKAGE_VERSION);
  return 0;
}

function runHelpCommand(parsed) {
  const posErr = validatePositionals('help', parsed.positionals);
  if (posErr) {
    console.error(posErr);
    return 1;
  }
  const errors = validateCommandFlags(
    'help',
    parsed.flags,
    parsed.unknownShortFlags,
    parsed.missingValueFlags
  );
  if (errors.length > 0) printErrorsAndExit(errors);
  if (!parsed.subcommand) {
    console.log(formatGlobalHelp(PACKAGE_NAME, PACKAGE_VERSION, parsed.flags));
    return 0;
  }
  const target = resolveCommandName(parsed.subcommand);
  if (!target) {
    printUnknownCommand(parsed.subcommand);
    return 1;
  }
  console.log(formatCommandHelp(target, PACKAGE_NAME, PACKAGE_VERSION, parsed.extraArg));
  return 0;
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.command) {
    process.exit(handleNoCommand(parsed));
  }

  const canonicalCommand = resolveCommandName(parsed.command);
  if (!canonicalCommand) {
    printUnknownCommand(parsed.command);
    process.exit(1);
  }

  if (canonicalCommand === 'version') {
    process.exit(runVersionCommand(parsed));
  }
  if (canonicalCommand === 'help') {
    process.exit(runHelpCommand(parsed));
  }

  const spec = COMMAND_SPECS[canonicalCommand];
  const validSub = findSubcommandSpec(spec, parsed.subcommand) ? parsed.subcommand : null;
  if (parsed.flags.help) {
    console.log(formatCommandHelp(canonicalCommand, PACKAGE_NAME, PACKAGE_VERSION, validSub));
    process.exit(0);
  }

  const posError = validatePositionals(canonicalCommand, parsed.positionals);
  if (posError) {
    console.error(posError);
    process.exit(1);
  }

  const validationErrors = validateCommandFlags(
    canonicalCommand,
    parsed.flags,
    parsed.unknownShortFlags,
    parsed.missingValueFlags,
    validSub
  );
  if (validationErrors.length > 0) printErrorsAndExit(validationErrors);

  const handler = COMMAND_HANDLERS[canonicalCommand];
  if (!handler) {
    printUnknownCommand(parsed.command);
    process.exit(1);
  }

  const exitCode = await handler({
    subcommand: parsed.subcommand,
    extraArg: parsed.extraArg,
    flags: parsed.flags,
    cwd: process.cwd()
  });
  process.exit(exitCode);
}

main().catch((err) => {
  console.error(`Error inesperado en ${PACKAGE_NAME}:`, err?.message || err);
  process.exit(1);
});
