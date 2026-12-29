import { createGuideTheme, shouldUseColor } from '../colors.mjs';
import {
  COMMAND_GROUPS,
  COMMAND_SPECS,
  findSubcommandSpec,
  getFlagMeta
} from './commands-spec.mjs';

const HELP_COL_WIDTH = 18;
const OPTION_COL_WIDTH = 32;
const SUBCOMMAND_COL_WIDTH = 10;

function appendOptionsSection(lines, flagList, spec, subSpec) {
  if (!Array.isArray(flagList) || flagList.length === 0) return;
  lines.push('', 'Opciones:');
  for (const flag of flagList) {
    const meta = getFlagMeta(flag, spec, subSpec);
    const label = meta.value ? `--${flag} ${meta.value}` : `--${flag}`;
    lines.push(`  ${label.padEnd(OPTION_COL_WIDTH)}${meta.desc}`);
  }
}

function appendExamplesSection(lines, examples) {
  if (!Array.isArray(examples) || examples.length === 0) return;
  lines.push('', 'Ejemplos:');
  for (const example of examples) {
    lines.push(`  ${example}`);
  }
}

export function formatGlobalHelp(packageName, packageVersion, flags = {}) {
  const theme = createGuideTheme(shouldUseColor(flags));
  const lines = [
    `${theme.header(`${packageName} v${packageVersion}`)} ${theme.dim('— Contrato universal de desarrollo de software')}`,
    '',
    theme.suggestBold('Uso:'),
    `  ${theme.cmd('skill-workflow <comando> [opciones]')}  ${theme.dim('(alias: swf)')}`
  ];

  for (const group of COMMAND_GROUPS) {
    lines.push('', theme.badge(`[${group.title.toUpperCase()}]`));
    for (const name of group.commands) {
      const spec = COMMAND_SPECS[name];
      if (!spec) continue;
      const aliasSuffix = spec.aliases.length > 0
        ? theme.dim(` (alias: ${spec.aliases.join(', ')})`)
        : '';
      lines.push(`  ${theme.cmd(spec.name.padEnd(HELP_COL_WIDTH))}${spec.short}${aliasSuffix}`);
    }
  }

  lines.push(
    '',
    theme.badge('[AYUDA Y VERSIÓN]'),
    `  ${theme.cmd('help'.padEnd(HELP_COL_WIDTH))}${COMMAND_SPECS.help.short}`,
    `  ${theme.cmd('version'.padEnd(HELP_COL_WIDTH))}${COMMAND_SPECS.version.short}`,
    '',
    theme.suggestBold('Opciones globales:'),
    `  ${theme.cmd('-h, --help'.padEnd(HELP_COL_WIDTH))}Muestra ayuda general o de un comando (swf <cmd> --help)`,
    `  ${theme.cmd('-v, --version'.padEnd(HELP_COL_WIDTH))}Muestra la versión instalada`,
    '',
    theme.suggestBold('Más ayuda:'),
    `  ${theme.cmd('swf status')}             Resumen ejecutivo y siguiente paso recomendado`,
    `  ${theme.cmd('swf commands')}           Referencia rápida agrupada por escenario`,
    `  ${theme.cmd('swf <comando> --help')}   Opciones y ejemplos de un comando específico`,
    `  ${theme.cmd('swf help <comando>')}     Equivalente a swf <comando> --help`
  );

  return lines.join('\n');
}

export function formatCommandHelp(canonicalCommand, packageName, packageVersion, subcommand = null) {
  const spec = COMMAND_SPECS[canonicalCommand];
  if (!spec) {
    return formatGlobalHelp(packageName, packageVersion);
  }

  const subSpec = findSubcommandSpec(spec, subcommand);
  if (subSpec && Array.isArray(subSpec.flags)) {
    const lines = [
      `${packageName} v${packageVersion} — ${spec.name} ${subSpec.name}`,
      '',
      subSpec.desc,
      '',
      'Uso:',
      `  ${subSpec.usage || `swf ${spec.name} ${subSpec.name} [opciones]`}`
    ];
    appendOptionsSection(lines, subSpec.flags, spec, subSpec);
    appendExamplesSection(lines, subSpec.examples);
    return lines.join('\n');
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
      lines.push(`  ${sub.name.padEnd(SUBCOMMAND_COL_WIDTH)}${sub.desc}`);
    }
  }

  appendOptionsSection(lines, spec.flags, spec, null);
  appendExamplesSection(lines, spec.examples);
  return lines.join('\n');
}
