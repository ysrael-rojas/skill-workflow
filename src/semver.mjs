function parseSemver(version) {
  const cleaned = String(version || '0.0.0')
    .trim()
    .replace(/^v/i, '')
    .split('+')[0];

  const dashIdx = cleaned.indexOf('-');
  const coreStr = dashIdx === -1 ? cleaned : cleaned.slice(0, dashIdx);
  const preStr = dashIdx === -1 ? '' : cleaned.slice(dashIdx + 1);

  const coreParts = coreStr
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);

  return {
    major: coreParts[0] || 0,
    minor: coreParts[1] || 0,
    patch: coreParts[2] || 0,
    prerelease: preStr ? preStr.split('.') : []
  };
}

function compareCore(left, right) {
  const fields = ['major', 'minor', 'patch'];
  for (const field of fields) {
    if (left[field] !== right[field]) {
      return left[field] > right[field] ? 1 : -1;
    }
  }
  return 0;
}

function comparePrerelease(leftPre, rightPre) {
  if (leftPre.length === 0 && rightPre.length === 0) return 0;
  if (leftPre.length === 0) return 1;
  if (rightPre.length === 0) return -1;

  const minLen = Math.min(leftPre.length, rightPre.length);
  for (let i = 0; i < minLen; i += 1) {
    const leftId = leftPre[i];
    const rightId = rightPre[i];
    if (leftId === rightId) continue;

    const leftIsNum = /^\d+$/.test(leftId);
    const rightIsNum = /^\d+$/.test(rightId);

    if (leftIsNum && rightIsNum) {
      return Number(leftId) > Number(rightId) ? 1 : -1;
    }
    if (leftIsNum !== rightIsNum) {
      return leftIsNum ? -1 : 1;
    }
    return leftId < rightId ? -1 : 1;
  }

  if (leftPre.length === rightPre.length) return 0;
  return leftPre.length > rightPre.length ? 1 : -1;
}

/**
 * Compares two SemVer 2.0.0 versions including prerelease precedence.
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemver(a, b) {
  const parsedA = parseSemver(a);
  const parsedB = parseSemver(b);

  const coreDiff = compareCore(parsedA, parsedB);
  if (coreDiff !== 0) {
    return coreDiff;
  }

  return comparePrerelease(parsedA.prerelease, parsedB.prerelease);
}
