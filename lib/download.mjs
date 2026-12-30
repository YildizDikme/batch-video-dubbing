import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Agent, interceptors, request } from 'undici';
import { withRetry } from './flow.mjs';

const dispatcher = new Agent({ connect: { timeout: 15_000 }, headersTimeout: 60_000, bodyTimeout: 60_000 }).compose(interceptors.redirect({ maxRedirections: 3 }));

/** Downloads one artifact. No API key is attached: the links are already signed. */
export async function download(url, file, { maxAttempts = 5, onRetry, delay } = {}) {
  await mkdir(path.dirname(file), { recursive: true });
  const part = `${file}.part`;
  const { value } = await withRetry(async () => {
    const retry = (message, status) => Object.assign(new Error(message), { kind: 'retry', status });
    try {
      const response = await request(url, { dispatcher });
      if (response.statusCode !== 200) {
        await response.body.dump();
        if (response.statusCode >= 500 || response.statusCode === 429) throw retry(`download answered ${response.statusCode}`);
        throw Object.assign(new Error(`download answered ${response.statusCode}: the link may have expired (24 hours, 100 downloads)`), { kind: 'fatal', status: response.statusCode });
      }
      await pipeline(response.body, createWriteStream(part));
      const { size } = await stat(part);
      const expected = Number(response.headers['content-length'] ?? size);
      if (size === 0 || size !== expected) throw retry(`incomplete download (${size} of ${expected} bytes)`);
      await rename(part, file);
      return size;
    } catch (error) {
      await rm(part, { force: true });
      throw error.kind ? error : retry(error.code ?? error.message);
    }
  }, { maxAttempts, onRetry, delay });
  return value;
}
