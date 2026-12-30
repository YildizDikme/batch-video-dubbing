/** Minimal SRT reader for the review and verification tools. */
export function parseSrt(text) {
  const seconds = (s) => { const [h, m, rest] = s.trim().replace(',', '.').split(':'); return Number(h) * 3600 + Number(m) * 60 + Number(rest); };
  return text.replace(/^\uFEFF/, '').split(/\r?\n\r?\n/).map((block) => {
    const lines = block.split(/\r?\n/).filter((l) => l.trim());
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) return null;
    const [start, end] = lines[at].split('-->').map(seconds);
    return { start, end, text: lines.slice(at + 1).join(' ').trim() };
  }).filter(Boolean);
}

const words = (text) => text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}' ]/gu, ' ').split(/\s+/).filter(Boolean);

/** Share of words that differ between the script and what the model heard (word error rate). */
export function wordErrorRate(reference, heard) {
  const a = words(reference), b = words(heard);
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return a.length ? row[b.length] / a.length : 0;
}
