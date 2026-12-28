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
  if (!stdin?.isTTY || !stdout?.isTTY) return false;
  return true;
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

export async function askConfirm(
  question,
  { defaultYes = false, stdin = process.stdin, stdout = process.stdout } = {}
) {
  if (!stdin || stdin.destroyed || stdin.readableEnded) {
    return defaultYes;
  }

  const suffix = defaultYes ? '[S/n]' : '[s/N]';
  const rl = readline.createInterface({
    input: stdin,
    output: stdout,
    terminal: Boolean(stdin?.isTTY)
  });

  try {
    for (let attempt = 0; attempt < MAX_PROMPT_ATTEMPTS; attempt += 1) {
      const { closed, answer } = await readLineWithEof(rl, `${question} ${suffix} `, '');
      if (closed) return defaultYes;

      const trimmed = answer.trim();
      if (trimmed === '') return defaultYes;
      if (YES_PATTERN.test(trimmed)) return true;
      if (NO_PATTERN.test(trimmed)) return false;

      if (attempt < MAX_PROMPT_ATTEMPTS - 1) {
        stdout.write('Respuesta no válida. Escribe s (sí) o n (no).\n');
      }
    }
    stdout.write(`Se agotaron los intentos; se tomó la opción por defecto: ${defaultYes ? 'sí' : 'no'}.\n`);
    return defaultYes;
  } finally {
    rl.close();
  }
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
  const defaultIdx = normalized.findIndex((c) => c.value === effectiveDefault);

  const lines = [question];
  normalized.forEach((choice, idx) => {
    const marker = choice.value === effectiveDefault ? ' (por defecto)' : '';
    lines.push(`  ${idx + 1}) ${choice.label}${marker}`);
  });
  const hint = defaultIdx !== -1 ? ` [${defaultIdx + 1}]` : '';
  const promptText = `${lines.join('\n')}\nElige una opción (1-${normalized.length})${hint}: `;

  if (!stdin || stdin.destroyed || stdin.readableEnded) {
    return effectiveDefault;
  }

  const rl = readline.createInterface({
    input: stdin,
    output: stdout,
    terminal: Boolean(stdin?.isTTY)
  });

  try {
    for (let attempt = 0; attempt < MAX_PROMPT_ATTEMPTS; attempt += 1) {
      const prompt = attempt === 0 ? promptText : `Opción (1-${normalized.length})${hint}: `;
      const { closed, answer } = await readLineWithEof(rl, prompt, '');
      if (closed) return effectiveDefault;

      const trimmed = answer.trim();
      if (trimmed === '') return effectiveDefault;

      if (/^\d+$/.test(trimmed)) {
        const num = Number.parseInt(trimmed, 10);
        if (num >= 1 && num <= normalized.length) {
          return normalized[num - 1].value;
        }
      }

      const matchByValue = normalized.find(
        (c) => c.value.toLowerCase() === trimmed.toLowerCase()
      );
      if (matchByValue) {
        return matchByValue.value;
      }

      if (attempt < MAX_PROMPT_ATTEMPTS - 1) {
        stdout.write(`Opción no válida. Elige un número entre 1 y ${normalized.length}.\n`);
      }
    }
    const defaultChoice = normalized.find((c) => c.value === effectiveDefault);
    const defaultLabel = defaultChoice ? defaultChoice.label : effectiveDefault;
    stdout.write(`Se agotaron los intentos; se tomó la opción por defecto: ${defaultLabel}.\n`);
    return effectiveDefault;
  } finally {
    rl.close();
  }
}

export async function askText(
  question,
  { defaultValue = '', required = false, stdin = process.stdin, stdout = process.stdout } = {}
) {
  const fallback = String(defaultValue ?? '');
  if (!stdin || stdin.destroyed || stdin.readableEnded) {
    return fallback;
  }

  const hint = fallback !== '' ? ` [${fallback}]` : '';
  const promptText = `${question}${hint}: `;

  const rl = readline.createInterface({
    input: stdin,
    output: stdout,
    terminal: Boolean(stdin?.isTTY)
  });

  try {
    for (let attempt = 0; attempt < MAX_PROMPT_ATTEMPTS; attempt += 1) {
      const { closed, answer } = await readLineWithEof(rl, promptText, fallback);
      if (closed) return fallback;

      const trimmed = answer.trim();
      if (trimmed !== '') return trimmed;
      if (fallback !== '') return fallback;
      if (!required) return '';

      if (attempt < MAX_PROMPT_ATTEMPTS - 1) {
        stdout.write('Este campo es obligatorio. Escribe un valor.\n');
      }
    }
    if (fallback !== '') {
      stdout.write(`Se agotaron los intentos; se tomó el valor por defecto: ${fallback}.\n`);
    } else {
      stdout.write('Se agotaron los intentos; se dejó el campo vacío.\n');
    }
    return fallback;
  } finally {
    rl.close();
  }
}
