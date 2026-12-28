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

/**
 * Compares two SemVer 2.0.0 versions including prerelease precedence.
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);

  const coreDiff =
    pa.major !== pb.major
      ? pa.major - pb.major
      : pa.minor !== pb.minor
        ? pa.minor - pb.minor
        : pa.patch - pb.patch;

  if (coreDiff !== 0) {
    return coreDiff > 0 ? 1 : -1;
  }

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;

  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const minLen = Math.min(aPre.length, bPre.length);
  for (let i = 0; i < minLen; i += 1) {
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === bi) continue;

    const aIsNum = /^\d+$/.test(ai);
    const bIsNum = /^\d+$/.test(bi);

    if (aIsNum && bIsNum) {
      const diff = Number(ai) - Number(bi);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (aIsNum !== bIsNum) {
      return aIsNum ? -1 : 1;
    } else {
      return ai < bi ? -1 : 1;
    }
  }

  if (aPre.length === bPre.length) return 0;
  return aPre.length > bPre.length ? 1 : -1;
}
