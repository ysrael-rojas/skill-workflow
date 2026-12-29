import readline from 'node:readline/promises';

const YES_PATTERN = /^(s|si|sí|y|yes)$/i;
const NO_PATTERN = /^(n|no)$/i;
const MAX_PROMPT_ATTEMPTS = 3;

export function isInteractive({
  flags = {},
  stdin = process.stdin,
  stdout = process.stdout,
  env = process.env
} = {}) {
  if (flags?.json) return false;
  if (env?.CI && env.CI !== '0' && String(env.CI).toLowerCase() !== 'false') {
    return false;
  }
  if (env?.SKILL_WORKFLOW_NON_INTERACTIVE === '1') return false;
  return Boolean(stdin?.isTTY && stdout?.isTTY);
}

async function readLineWithEof(rl, promptText, fallback) {
  const controller = new AbortController();
  const onClose = () => controller.abort();
  rl.once('close', onClose);
  try {
    const answer = await rl.question(promptText, { signal: controller.signal });
    return { closed: false, answer: String(answer ?? '') };
  } catch {
    return { closed: true, answer: fallback };
  } finally {
    rl.removeListener('close', onClose);
  }
}

async function runPromptLoop({
  stdin = process.stdin,
  stdout = process.stdout,
  buildPrompt,
  parseAnswer,
  defaultValue,
  eofFallback = '',
  invalidMessage,
  exhaustedMessage
}) {
  if (!stdin || stdin.destroyed || stdin.readableEnded) {
    return defaultValue;
  }

  const rl = readline.createInterface({
    input: stdin,
    output: stdout,
    terminal: Boolean(stdin?.isTTY)
  });

  try {
    for (let attempt = 0; attempt < MAX_PROMPT_ATTEMPTS; attempt += 1) {
      const promptText = buildPrompt(attempt);
      const { closed, answer } = await readLineWithEof(rl, promptText, eofFallback);
      if (closed) return defaultValue;

      const parsed = parseAnswer(answer.trim());
      if (parsed.valid) {
        return parsed.value;
      }

      if (attempt < MAX_PROMPT_ATTEMPTS - 1 && invalidMessage) {
        stdout.write(`${invalidMessage}\n`);
      }
    }
    if (exhaustedMessage) {
      stdout.write(`${exhaustedMessage}\n`);
    }
    return defaultValue;
  } finally {
    rl.close();
  }
}

export async function askConfirm(
  question,
  { defaultYes = false, stdin = process.stdin, stdout = process.stdout } = {}
) {
  const suffix = defaultYes ? '[S/n]' : '[s/N]';
  const promptText = `${question} ${suffix} `;

  return runPromptLoop({
    stdin,
    stdout,
    buildPrompt: () => promptText,
    parseAnswer: (trimmed) => {
      if (trimmed === '') return { valid: true, value: defaultYes };
      if (YES_PATTERN.test(trimmed)) return { valid: true, value: true };
      if (NO_PATTERN.test(trimmed)) return { valid: true, value: false };
      return { valid: false };
    },
    defaultValue: defaultYes,
    invalidMessage: 'Respuesta no válida. Escribe s (sí) o n (no).',
    exhaustedMessage: `Se agotaron los intentos; se tomó la opción por defecto: ${defaultYes ? 'sí' : 'no'}.`
  });
}

function normalizeChoices(choices) {
  if (!Array.isArray(choices)) return [];
  return choices.map((choice) => {
    if (choice && typeof choice === 'object') {
      return {
        value: String(choice.value),
        label: choice.label !== undefined ? String(choice.label) : String(choice.value)
      };
    }
    return {
      value: String(choice),
      label: String(choice)
    };
  });
}

function resolveChoiceAnswer(trimmed, normalized, effectiveDefault) {
  if (trimmed === '') {
    return { valid: true, value: effectiveDefault };
  }
  if (/^\d+$/.test(trimmed)) {
    const num = Number.parseInt(trimmed, 10);
    if (num >= 1 && num <= normalized.length) {
      return { valid: true, value: normalized[num - 1].value };
    }
  }
  const matchByValue = normalized.find(
    (choice) => choice.value.toLowerCase() === trimmed.toLowerCase()
  );
  if (matchByValue) {
    return { valid: true, value: matchByValue.value };
  }
  return { valid: false };
}

export async function askChoice(
  question,
  choices,
  { defaultValue, stdin = process.stdin, stdout = process.stdout } = {}
) {
  const normalized = normalizeChoices(choices);
  if (normalized.length === 0) {
    return defaultValue ?? null;
  }

  const effectiveDefault =
    defaultValue !== undefined ? String(defaultValue) : normalized[0].value;
  const defaultIdx = normalized.findIndex((choice) => choice.value === effectiveDefault);

  const lines = [question];
  normalized.forEach((choice, idx) => {
    const marker = choice.value === effectiveDefault ? ' (por defecto)' : '';
    lines.push(`  ${idx + 1}) ${choice.label}${marker}`);
  });
  const hint = defaultIdx !== -1 ? ` [${defaultIdx + 1}]` : '';
  const initialPrompt = `${lines.join('\n')}\nElige una opción (1-${normalized.length})${hint}: `;
  const retryPrompt = `Opción (1-${normalized.length})${hint}: `;

  const defaultChoice = normalized.find((choice) => choice.value === effectiveDefault);
  const defaultLabel = defaultChoice ? defaultChoice.label : effectiveDefault;

  return runPromptLoop({
    stdin,
    stdout,
    buildPrompt: (attempt) => (attempt === 0 ? initialPrompt : retryPrompt),
    parseAnswer: (trimmed) => resolveChoiceAnswer(trimmed, normalized, effectiveDefault),
    defaultValue: effectiveDefault,
    invalidMessage: `Opción no válida. Elige un número entre 1 y ${normalized.length}.`,
    exhaustedMessage: `Se agotaron los intentos; se tomó la opción por defecto: ${defaultLabel}.`
  });
}

export async function askText(
  question,
  { defaultValue = '', required = false, stdin = process.stdin, stdout = process.stdout } = {}
) {
  const fallback = String(defaultValue ?? '');
  const hint = fallback !== '' ? ` [${fallback}]` : '';
  const promptText = `${question}${hint}: `;
  const exhaustedMessage = fallback !== ''
    ? `Se agotaron los intentos; se tomó el valor por defecto: ${fallback}.`
    : 'Se agotaron los intentos; se dejó el campo vacío.';

  return runPromptLoop({
    stdin,
    stdout,
    buildPrompt: () => promptText,
    parseAnswer: (trimmed) => {
      if (trimmed !== '') return { valid: true, value: trimmed };
      if (fallback !== '') return { valid: true, value: fallback };
      if (!required) return { valid: true, value: '' };
      return { valid: false };
    },
    defaultValue: fallback,
    eofFallback: fallback,
    invalidMessage: 'Este campo es obligatorio. Escribe un valor.',
    exhaustedMessage
  });
}
