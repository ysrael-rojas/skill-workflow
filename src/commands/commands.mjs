import { COMMAND_GROUPS, COMMAND_SPECS } from '../cli-spec.mjs';
import { DEFAULT_REPO, PACKAGE_NAME, PACKAGE_VERSION } from '../constants.mjs';
import {
  createGuideTheme,
  renderBoxBanner,
  renderSectionDivider,
  shouldUseColor
} from '../ui.mjs';

const CLI_ALIASES = [PACKAGE_NAME, 'swf'];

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
        flags: spec.flags.filter((flag) => flag !== 'help'),
        examples: spec.examples
      };
    })
  }));

  return {
    version: PACKAGE_VERSION,
    aliases: CLI_ALIASES,
    groups
  };
}

function renderCommandGroup(group, theme) {
  const lines = ['', renderSectionDivider(theme, group.title.toUpperCase())];
  for (const cmd of group.commands) {
    const aliasNote = cmd.aliases.length > 0 ? theme.dim(` (alias: ${cmd.aliases.join(', ')})`) : '';
    lines.push(`  ${theme.cmd(cmd.usage)}${aliasNote}`);
    lines.push(`    ${theme.dim(cmd.description)}`);
  }
  return lines;
}

export async function runCommands(flags = {}) {
  const payload = collectCommandsData();
  if (flags.json) {
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }

  const theme = createGuideTheme(shouldUseColor(flags));
  const lines = [
    renderBoxBanner(theme, [
      `${theme.header(`COMANDOS RÁPIDOS · ${PACKAGE_NAME} (swf)`)} ${theme.dim(`v${PACKAGE_VERSION}`)}`,
      theme.dim('Agrupados por escenario · alias de commands: list, cheat')
    ])
  ];

  for (const group of payload.groups) {
    lines.push(...renderCommandGroup(group, theme));
  }

  lines.push('');
  lines.push(theme.dim('Más detalles:'));
  lines.push(`  ${theme.cmd('swf <comando> --help')}   ${theme.dim('Opciones y ejemplos de un comando')}`);
  lines.push(`  ${theme.cmd('swf help <comando>')}     ${theme.dim('Equivalente a --help por comando')}`);
  lines.push(theme.dim(`  Repositorio y docs: https://github.com/${DEFAULT_REPO}`));

  console.log(lines.join('\n'));
  return 0;
}
