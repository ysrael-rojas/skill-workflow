/**
 * Checks whether a value is a non-null, non-array plain object.
 */
export function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/**
 * Deduplicates truthy entries while preserving insertion order.
 */
export function deduplicate(items) {
  if (!Array.isArray(items)) return [];
  return [...new Set(items.filter(Boolean))];
}

/**
 * Emits a structured JSON error payload or stderr message and returns exit code 1.
 */
export function emitCommandError(message, { json = false, extra = null } = {}) {
  if (json) {
    const payload = isPlainObject(extra)
      ? { ok: false, error: message, ...extra }
      : { ok: false, error: message };
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.error(message);
  }
  return 1;
}
