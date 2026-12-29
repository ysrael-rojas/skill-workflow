import { COMMAND_GROUPS, COMMAND_SPECS } from '../cli-spec.mjs';
import { createGuideTheme, shouldUseColor } from '../colors.mjs';
import { PACKAGE_VERSION } from '../constants.mjs';

export function collectCommandsData() {
  const groups = COMMAND_GROUPS.map((group) => ({
    id: group.id,
    title: group.title,
    commands: group.commands.map((name) => {
      const spec = COMMAND_SPECS[name];
      return {
        name: spec.name,
        aliases: spec.aliases,
        usage: spec.usage,
        description: spec.short,
        flags: spec.flags.filter((f) => f !== 'help'),
        examples: spec.examples
      };
    })
  }));

  return {
    version: PACKAGE_VERSION,
    aliases: ['skill-workflow', 'swf'],
    groups
  };
}

export async function runCommands(flags = {}) {
  const jsonOutput = Boolean(flags.json);
  const payload = collectCommandsData();
  const { groups } = payload;

  if (jsonOutput) {
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  const lines = [
    theme.border('╭──────────────────────────────────────────────────────────────────'),
    `${theme.border('│')} ${theme.header('COMANDOS RÁPIDOS · skill-workflow (swf)')} ${theme.dim(`v${PACKAGE_VERSION}`)}`,
    `${theme.border('│')} ${theme.dim('Agrupados por escenario · alias de commands: list, cheat')}`,
    theme.border('╰──────────────────────────────────────────────────────────────────')
  ];

  for (const group of groups) {
    lines.push('');
    lines.push(`${theme.border('├─')} ${theme.badge(`[${group.title.toUpperCase()}]`)}`);
    for (const cmd of group.commands) {
      const aliasNote = cmd.aliases.length > 0 ? theme.dim(` (alias: ${cmd.aliases.join(', ')})`) : '';
      lines.push(`  ${theme.cmd(cmd.usage)}${aliasNote}`);
      lines.push(`    ${theme.dim(cmd.description)}`);
    }
  }

  lines.push('');
  lines.push(theme.dim('Más detalles:'));
  lines.push(`  ${theme.cmd('swf <comando> --help')}   ${theme.dim('Opciones y ejemplos de un comando')}`);
  lines.push(`  ${theme.cmd('swf help <comando>')}     ${theme.dim('Equivalente a --help por comando')}`);
  lines.push(theme.dim('  Repositorio y docs: https://github.com/ysrael-rojas/skill-workflow'));

  console.log(lines.join('\n'));
  return 0;
}
