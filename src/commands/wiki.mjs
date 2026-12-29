import { suggestClosest } from '../cli-spec.mjs';
import {
  handleWikiAdd,
  handleWikiResolve,
  handleWikiReview
} from './wiki/gotchas.mjs';
import {
  handleWikiContext,
  handleWikiLint,
  handleWikiPath,
  handleWikiSearch,
  handleWikiStatus
} from './wiki/inspect.mjs';
import {
  handleWikiInit,
  handleWikiMigrate,
  handleWikiOff,
  handleWikiOn,
  handleWikiPrune
} from './wiki/lifecycle.mjs';
import { emitError } from './wiki/shared.mjs';

const WIKI_SUBCOMMANDS = {
  init: (flags, cwd) => handleWikiInit(flags, cwd),
  status: (flags, cwd) => handleWikiStatus(flags, cwd),
  context: (flags, cwd) => handleWikiContext(flags, cwd),
  lint: (flags, cwd) => handleWikiLint(flags, cwd),
  on: (flags, cwd) => handleWikiOn(flags, cwd),
  off: (flags, cwd) => handleWikiOff(flags, cwd),
  review: (flags, cwd) => handleWikiReview(flags, cwd),
  add: (flags, cwd) => handleWikiAdd(flags, cwd),
  resolve: (flags, cwd, extraArg) => handleWikiResolve(flags, cwd, extraArg),
  search: (flags, cwd, extraArg) => handleWikiSearch(flags, cwd, extraArg),
  migrate: (flags, cwd) => handleWikiMigrate(flags, cwd),
  path: (flags, cwd) => handleWikiPath(flags, cwd),
  prune: (flags) => handleWikiPrune(flags)
};

const VALID_SUBCOMMANDS = Object.keys(WIKI_SUBCOMMANDS);

export async function runWiki(subcommand, flags = {}, cwd = process.cwd(), extraArg = null) {
  const action = subcommand ? String(subcommand).trim().toLowerCase() : 'status';
  const handler = Object.hasOwn(WIKI_SUBCOMMANDS, action) ? WIKI_SUBCOMMANDS[action] : null;
  if (!handler) {
    const suggestion = suggestClosest(action, VALID_SUBCOMMANDS);
    const hint = suggestion ? ` ¿Quisiste decir "${suggestion}"?` : '';
    emitError(
      flags,
      `Subcomando desconocido para "wiki": "${subcommand}".${hint} Válidos: ${VALID_SUBCOMMANDS.join(', ')}.`
    );
    return 1;
  }
  return handler(flags, cwd, extraArg);
}
