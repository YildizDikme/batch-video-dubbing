import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const NAME = 'ARK_API_KEY';

/**
 * Reads the API key for a live run. It is returned once and handed to the API client; it is never
 * put into process.env, so child processes (ffprobe, ffmpeg) do not inherit it.
 */
export function loadApiKey(root) {
  const fromShell = process.env[NAME]?.trim();
  delete process.env[NAME];
  if (fromShell) return { key: fromShell, origin: 'environment variable' };
  for (const file of [path.join(root, '.env'), path.join(root, '..', '.env')]) {
    if (!existsSync(file)) continue;
    const line = readFileSync(file, 'utf8').split(/\r?\n/).find((l) => new RegExp(`^\\s*(export\\s+)?${NAME}\\s*=`).test(l));
    const key = line?.slice(line.indexOf('=') + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    if (!key) continue;
    const open = process.platform !== 'win32' && (statSync(file).mode & 0o077) !== 0;
    return { key, origin: path.relative(root, file), warning: open ? `${path.relative(root, file)} can be read by other users of this computer; run: chmod 600 "${file}"` : undefined };
  }
  throw new Error(`${NAME} is not set. Copy .env.example to .env and add your ModelArk API key.`);
}
