import { apiPost } from './api.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const TOAST_DURATION_MS = 2200;
const LUMINANCE_R = 0.2126;
const LUMINANCE_G = 0.7152;
const LUMINANCE_B = 0.0722;
const DARK_LUMINANCE_THRESHOLD = 0.5;
const RGB_SCALE = 255;
const SAFE_HTTP_URL_PATTERN = /^https?:\/\//i;

export const $ = (id) => document.getElementById(id);

export function clearChildren(node) {
  if (node) node.replaceChildren();
}

export function isSafeHttpUrl(url) {
  return typeof url === 'string' && SAFE_HTTP_URL_PATTERN.test(url.trim());
}

export function syncScheme() {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--background, #f7f7f8)';
  document.documentElement.appendChild(probe);
  const computedColor = getComputedStyle(probe).color;
  probe.remove();

  const channels = (computedColor.match(/[\d.]+/g) || []).map(Number);
  if (channels.length < 3) return;
  const scale = computedColor.startsWith('color(') ? 1 : RGB_SCALE;
  const [red, green, blue] = channels.slice(0, 3).map((value) => value / scale);
  const luminance = LUMINANCE_R * red + LUMINANCE_G * green + LUMINANCE_B * blue;
  const theme = luminance < DARK_LUMINANCE_THRESHOLD ? 'dark' : 'light';
  if (document.documentElement.dataset.theme !== theme) {
    document.documentElement.dataset.theme = theme;
  }
}

let toastTimer = null;

function displayToast(message, isError) {
  const toastNode = $('toast');
  if (!toastNode) return;
  toastNode.textContent = String(message ?? '');
  toastNode.classList.toggle('err', isError);
  toastNode.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastNode.classList.add('hidden'), TOAST_DURATION_MS);
}

export function showToast(message) {
  displayToast(message, false);
}

export function showErrorToast(message) {
  displayToast(message, true);
}

function appendChildNodes(parent, children) {
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    const isText = typeof child === 'string' || typeof child === 'number';
    parent.appendChild(isText ? document.createTextNode(String(child)) : child);
  }
}

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  let pendingValue;
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'className') node.className = String(value);
    else if (key === 'textContent') node.textContent = String(value);
    else if (key === 'checked') node.checked = Boolean(value);
    else if (key === 'value') pendingValue = String(value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  appendChildNodes(node, children);
  if (pendingValue !== undefined) node.value = pendingValue;
  return node;
}

export function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'textContent') node.textContent = String(value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else {
      node.setAttribute(key, String(value));
    }
  }
  appendChildNodes(node, children);
  return node;
}

async function copyViaExecCommand(text) {
  const textarea = el('textarea', { value: text, readonly: true });
  textarea.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;';
  document.body.appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } finally {
    textarea.remove();
  }
}

export async function copyText(text, label = 'Copiado') {
  const value = String(text ?? '');
  if (!value) {
    showErrorToast('Nada que copiar');
    return false;
  }

  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(value);
      showToast(label);
      return true;
    }
  } catch {
    // Fall back to execCommand when Clipboard API is denied by the webview.
  }

  try {
    if (await copyViaExecCommand(value)) {
      showToast(label);
      return true;
    }
  } catch {
    // Fall back to the sidecar system clipboard endpoint.
  }

  try {
    await apiPost('/api/clipboard', { text: value });
    showToast(label);
    return true;
  } catch {
    showErrorToast('No se pudo copiar automáticamente');
    return false;
  }
}

export function openWorkspaceFile(uri) {
  if (!uri) return;
  if (window.sidecar?.ui?.toggleAuxPane) {
    window.sidecar.ui.toggleAuxPane({ tabType: 'fileView', uri });
    return;
  }
  void copyText(uri, 'URI copiada (abrir archivos requiere Antigravity)');
}

export function isTypingInForm() {
  const active = document.activeElement;
  return Boolean(active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName));
}

export function codeBlock(label, text, copyLabel = 'Copiado') {
  const safeText = String(text || '').trim();
  return el('div', { className: 'code-wrap' }, [
    el('div', { className: 'code-head' }, [
      el('span', { className: 'xs muted', textContent: label }),
      el('button', {
        type: 'button',
        className: 'btn btn-sm',
        textContent: 'Copiar',
        onclick: () => copyText(safeText, copyLabel)
      })
    ]),
    el('pre', { className: 'code-block', textContent: safeText })
  ]);
}

export function dotFor(status) {
  const normalized = String(status || '').toLowerCase();
  if (normalized === 'ok' || normalized === 'resolved' || normalized === 'promoted') return 'ok';
  if (normalized === 'fail' || normalized === 'danger') return 'danger';
  if (normalized === 'warn' || normalized === 'warning') return 'warn';
  if (normalized === 'active') return 'active';
  return '';
}

/**
 * Binds Left/Right arrow navigation across a horizontal tablist.
 */
export function bindArrowTabNavigation(event, { items, currentIndex, onSelect }) {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
  event.preventDefault();
  const delta = event.key === 'ArrowRight' ? 1 : -1;
  const nextIndex = (currentIndex + delta + items.length) % items.length;
  onSelect(items[nextIndex], nextIndex);
}
