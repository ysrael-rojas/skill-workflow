import { spawnSync } from 'node:child_process';

const MAX_CLIPBOARD_BYTES = 256 * 1024;
const CLIPBOARD_TIMEOUT_MS = 5000;

function getClipboardAttempts() {
  if (process.platform === 'win32') {
    return [
      [
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; $t = [Console]::In.ReadToEnd(); Set-Clipboard -Value $t'
        ]
      ],
      ['clip.exe', []]
    ];
  }
  if (process.platform === 'darwin') {
    return [['pbcopy', []]];
  }
  return [
    ['wl-copy', []],
    ['xclip', ['-selection', 'clipboard']],
    ['xsel', ['--clipboard', '--input']]
  ];
}

export function copyTextToSystemClipboard(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return { ok: false, status: 400, error: 'El texto a copiar no puede estar vacío.' };
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_CLIPBOARD_BYTES) {
    return { ok: false, status: 400, error: 'El texto a copiar excede el límite de 256 KB.' };
  }

  let lastErrorDetail = '';
  for (const [cmd, args] of getClipboardAttempts()) {
    try {
      const result = spawnSync(cmd, args, {
        input: text,
        encoding: 'utf8',
        timeout: CLIPBOARD_TIMEOUT_MS,
        windowsHide: true,
        stdio: ['pipe', 'ignore', 'pipe']
      });
      if (result.status === 0 && !result.error) {
        return { ok: true };
      }
      lastErrorDetail = result.error?.message || String(result.stderr || '').trim() || `${cmd} salió con código ${result.status}`;
    } catch (err) {
      lastErrorDetail = err?.message || String(err);
    }
  }

  const detailSuffix = lastErrorDetail ? ` (${lastErrorDetail})` : '';
  return {
    ok: false,
    status: 500,
    error: `No se encontró una utilidad del sistema para escribir en el portapapeles.${detailSuffix}`
  };
}
