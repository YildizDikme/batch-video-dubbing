import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const paint = (code) => (text) => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${code}m${text}\x1b[0m` : String(text));
export const style = { bold: paint('1'), dim: paint('2'), green: paint('32'), red: paint('31'), yellow: paint('33'), orange: paint('38;5;208') };

export const clock = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const usd = (value) => `$${value.toFixed(2)}`;

export function table(rows, head) {
  const all = [head, ...rows].map((r) => r.map(String));
  const width = head.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  const line = (r) => `  ${r.map((c, i) => c.padEnd(width[i])).join('   ')}`.trimEnd();
  return [style.dim(line(all[0])), ...all.slice(1).map(line)].join('\n');
}

/** JSON Lines for machines, short lines for people. Both go through the redactor. */
export function createLog({ dir, runId, redact, quiet = false }) {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${runId}.jsonl`);
  const live = process.stdout.isTTY && !quiet;
  let status = '';
  const clear = () => live && status && process.stdout.write('\r\x1b[2K');
  const say = (text = '') => {
    if (quiet) return;
    clear();
    process.stdout.write(`${redact(text)}\n`);
    if (live && status) process.stdout.write(status);
  };
  return {
    file, say,
    event(type, fields = {}) { appendFileSync(file, `${JSON.stringify(redact({ time: new Date().toISOString(), run: runId, type, ...fields }))}\n`); },
    status(text) { if (!live) return; clear(); status = text; process.stdout.write(status); },
    summary(data) { writeFileSync(path.join(dir, `${runId}.summary.json`), `${JSON.stringify(redact(data), null, 2)}\n`); },
  };
}
