import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createArkClient } from '../lib/ark.mjs';
import { runBatch } from '../lib/batch.mjs';
import { createLog } from '../lib/log.mjs';
import { expandJobs, parseManifest } from '../lib/manifest.mjs';
import { inspectSource, sha256 } from '../lib/media.mjs';
import { createRedactor } from '../lib/redact.mjs';
import { createStore } from '../lib/state.mjs';

export const FAKE_KEY = 'test-only-not-a-real-key';
export const workspace = () => mkdtempSync(path.join(os.tmpdir(), 'zeyvola-test-'));

export const rawManifest = (over = {}) => ({
  model: 'dola-seed-audio-1-5-261128',
  endpoint: 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations',
  source: { baseUrl: 'https://media.example.com/masters' },
  videos: [{ id: 'clip', file: 'media/source/clip.mp4' }],
  languages: ['tr', 'de', 'es-MX'],
  dubbing: { glossary: [{ source: 'Zeyvola', target: 'Zeyvola' }] },
  pricing: { usdPerMinute: 0.6, checkedOn: '2026-12-24' },
  ...over,
});

/** A small real video: 4 s, 640×360, colour bars and a tone. Not presented as an API result anywhere. */
export function makeClip(root, name = 'clip') {
  const file = path.join(root, 'media/source', `${name}.mp4`);
  mkdirSync(path.dirname(file), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=4', '-f', 'lavfi', '-i', 'sine=440:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file]);
  return file;
}

/** Local stand-in for ModelArk. `script(n, body)` may return a response to send instead of success. */
export async function mockArk({ clip, script = () => null, holdMs = 0 }) {
  const seen = { requests: [], downloads: [], active: 0, peak: 0 };
  const server = http.createServer(async (req, res) => {
    const origin = `http://127.0.0.1:${server.address().port}`;
    if (req.method === 'GET') {
      seen.downloads.push({ url: req.url, authorization: req.headers.authorization });
      const answer = script(`GET ${req.url}`, null, seen);
      if (answer) { res.writeHead(answer.status, answer.headers); return res.end(answer.body); }
      const data = /\.mp4/.test(req.url) ? readFileSync(clip) : Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nZeyvola\n');
      res.writeHead(200, { 'content-length': data.length });
      return res.end(data);
    }
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    seen.requests.push({ body, authorization: req.headers.authorization, at: Date.now() });
    seen.peak = Math.max(seen.peak, ++seen.active);
    const n = seen.requests.length;
    if (holdMs) await new Promise((r) => setTimeout(r, holdMs));
    seen.active--;
    const answer = script(n, body, seen);
    if (answer?.destroy) return req.socket.destroy();
    if (answer) { res.writeHead(answer.status, { 'content-type': 'application/json', ...answer.headers }); return res.end(JSON.stringify(answer.json ?? {})); }
    const link = (name) => `${origin}/${name}?X-Signature=abc123`;
    res.writeHead(200, { 'content-type': 'application/json', 'x-request-id': `req-${n}` });
    return res.end(JSON.stringify({
      id: `cg-test-${n}`, model: body.model, created: 1, usage: { duration_ms: 4000, final_duration_ms: 4000 },
      content: { video_url: link('v.mp4'), audios: [{ url: link('a.wav') }], subtitles: [{ format: 'srt', url: link('t.srt') }, { format: 'jsonl', url: link('t.jsonl') }], subtitles_source: [{ format: 'srt', url: link('s.srt') }] },
    }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { seen, endpoint: `http://127.0.0.1:${server.address().port}/api`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

export async function runAgainst(mock, root, { manifest = rawManifest(), timeoutMs = 5000, runId = 'run', ...rest } = {}) {
  const parsed = parseManifest(manifest, root);
  const jobs = expandJobs(parsed);
  const sources = new Map();
  for (const video of parsed.videos) sources.set(video.id, { ...(await inspectSource(video)), sha256: await sha256(video.path) });
  const client = createArkClient({ endpoint: mock.endpoint, apiKey: FAKE_KEY, timeoutMs });
  const log = createLog({ dir: path.join(root, 'logs'), runId, redact: createRedactor([FAKE_KEY]), quiet: true });
  const store = createStore(path.join(root, '.state'));
  try {
    return { results: await runBatch({ manifest: parsed, jobs, sources, client, store, log, root, delay: () => 5, ...rest }), store, log: readFileSync(log.file, 'utf8') };
  } finally {
    await client.close();
  }
}
