/** Removes the key, bearer tokens and signed query strings from anything that is printed or logged. */
export function createRedactor(secrets = []) {
  const known = secrets.filter((s) => typeof s === 'string' && s.length >= 6);
  const text = (value) => {
    let out = value;
    for (const secret of known) out = out.split(secret).join('[redacted]');
    return out
      .replace(/Bearer\s+[^\s"',}]+/gi, 'Bearer [redacted]')
      .replace(/(https?:\/\/[^\s"'?]+)\?[^\s"']+/g, '$1?[signature removed]');
  };
  const deep = (value) => {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(deep);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deep(v)]));
    return value;
  };
  return deep;
}
