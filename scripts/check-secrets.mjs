// Fails when the API key from .env, or something shaped like a credential, appears in a project
// file. Prints file names only, never the matching text.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadApiKey } from '../lib/env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['node_modules', '.venv', '.git', '.render']);
const BINARY = /\.(mp4|wav|png|jpe?g|pyc)$/i;
let key = null;
if (process.argv.includes('--with-key')) key = loadApiKey(root).key;
const shapes = [/Bearer\s+(?!\[redacted\]|\*+|\$|test-only)[A-Za-z0-9._-]{16,}/, /ARK_API_KEY\s*=\s*['"]?(?!your_)[A-Za-z0-9._-]{12,}/, /\bark-[A-Za-z0-9]{6,}-[A-Za-z0-9-]{8,}/];
const hits = [];
let files = 0;
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) { if (!SKIP.has(name)) walk(file); continue; }
    if (name === '.env' || BINARY.test(name)) continue;
    files++;
    const text = readFileSync(file, 'utf8');
    if ((key && text.includes(key)) || shapes.some((s) => s.test(text))) hits.push(path.relative(root, file));
  }
})(root);
console.log(hits.length ? `Possible secret in:\n${hits.map((h) => `  ${h}`).join('\n')}` : `No secret found in ${files} files${key ? ' (compared with the key in .env)' : ' (pattern check; add --with-key to compare with your own key)'}.`);
process.exit(hits.length ? 1 : 0);
