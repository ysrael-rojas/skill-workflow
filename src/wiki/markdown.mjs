import { normalizeLf } from '../templates.mjs';

const HTML_COMMENT_REGEX = /<!--[\s\S]*?-->/g;
const INLINE_COMMENT_REGEX = /<!--.*?-->/g;
const FENCE_OPEN_REGEX = /^\s*(`{3,}|~{3,})/;

/**
 * Removes all HTML comments (single-line and multi-line) from markdown text.
 */
export function stripHtmlComments(text) {
  return String(text ?? '').replace(HTML_COMMENT_REGEX, '');
}

/**
 * Replaces fenced code block lines with empty lines to preserve line numbers.
 */
export function stripFencedCodeBlocks(text) {
  const lines = normalizeLf(text).split('\n');
  const out = [];
  let fence = null;

  for (const line of lines) {
    if (!fence) {
      const open = line.match(FENCE_OPEN_REGEX);
      if (open) {
        fence = open[1];
        out.push('');
        continue;
      }
      out.push(line);
      continue;
    }

    const closeRegex = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
    if (closeRegex.test(line)) {
      fence = null;
    }
    out.push('');
  }

  return out.join('\n');
}

function advanceCommentState(rawLine, state) {
  let line = rawLine;

  if (state.inComment) {
    const endIdx = line.indexOf('-->');
    if (endIdx === -1) {
      return null;
    }
    state.inComment = false;
    line = line.slice(endIdx + 3);
  }

  const withoutInline = line.replace(INLINE_COMMENT_REGEX, '');
  const openIdx = withoutInline.indexOf('<!--');
  if (openIdx === -1) {
    return withoutInline;
  }

  state.inComment = true;
  const beforeComment = withoutInline.slice(0, openIdx);
  return beforeComment.trim() ? beforeComment : null;
}

/**
 * Iterates markdown lines outside fenced code blocks and HTML comments
 * (both single-line and multi-line). Stops early when visitor returns false.
 */
export function iterateVisibleMarkdownLines(lines, visitor, options = {}) {
  const start = options.start ?? 0;
  const end = options.end ?? lines.length;
  const state = { fence: null, inComment: false };

  for (let i = start; i < end; i += 1) {
    const rawLine = lines[i];

    // Check active fence before HTML comments so comment markers inside code are ignored.
    if (state.fence) {
      const closeRegex = new RegExp(`^\\s*${state.fence[0]}{${state.fence.length},}\\s*$`);
      if (closeRegex.test(rawLine)) {
        state.fence = null;
      }
      continue;
    }

    const visible = advanceCommentState(rawLine, state);
    if (visible === null) {
      continue;
    }

    const open = visible.match(FENCE_OPEN_REGEX);
    if (open) {
      state.fence = open[1];
      continue;
    }

    if (visitor(visible, i) === false) {
      return;
    }
  }
}
