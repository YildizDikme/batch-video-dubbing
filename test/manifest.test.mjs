import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { expandJobs, idFrom, isModelArkEndpoint, loadManifest, ManifestError, parseManifest, requestBody } from '../lib/manifest.mjs';
import { createRedactor } from '../lib/redact.mjs';
import { rawManifest, workspace } from './helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = (over) => { try { parseManifest(rawManifest(over), root); return []; } catch (e) { assert(e instanceof ManifestError); return e.problems; } };

test('the shipped manifest is valid and expands to nine jobs', () => {
  const manifest = loadManifest(path.join(root, 'batch-manifest.json'), root);
  const jobs = expandJobs(manifest);
  assert.equal(jobs.length, 9);
  assert.deepEqual([...new Set(jobs.map((j) => j.language.code))], ['tr', 'de', 'es-MX']);
  for (const job of jobs) assert.ok(job.language.glossary.some((g) => g.source === 'Zeyvola' && g.target === 'Zeyvola'));
});

test('--input runs one new video in every language with the settings of the manifest', () => {
  const dir = workspace();
  const file = path.join(dir, 'manifest.json');
  writeFileSync(file, JSON.stringify(rawManifest()));
  mkdirSync(path.join(dir, 'media/source'), { recursive: true });
  for (const name of ['clip.mp4', '04_new.mp4']) writeFileSync(path.join(dir, 'media/source', name), '');
  const jobs = expandJobs(loadManifest(file, dir, { input: '04_new.mp4' }));
  assert.deepEqual(jobs.map((j) => j.id), ['04_new.tr', '04_new.de', '04_new.es-MX']);
  assert.equal(jobs[0].video.url, 'https://media.example.com/masters/04_new.mp4');
  assert.deepEqual(jobs[0].language.glossary, [{ source: 'Zeyvola', target: 'Zeyvola' }]);
  assert.equal(expandJobs(loadManifest(file, dir, { input: 'clip.mp4' })).length, 3);
  assert.throws(() => loadManifest(file, dir, { input: 'missing.mp4' }), /was not found/);
  writeFileSync(path.join(dir, 'clip.mp4'), '');
  assert.throws(() => loadManifest(file, dir, { input: path.join(dir, 'clip.mp4') }), /already belongs to another file/);
});

test('--input with a folder takes every video in it and gives them safe names', () => {
  const dir = workspace();
  const file = path.join(dir, 'manifest.json');
  writeFileSync(file, JSON.stringify(rawManifest()));
  mkdirSync(path.join(dir, 'media/source'), { recursive: true });
  const folder = path.join(dir, 'media/source');
  assert.throws(() => loadManifest(file, dir, { input: folder }), /no mp4 or mov/);
  for (const name of ['clip.mp4', 'Yeni özellik ışığı.mp4', 'tour.MOV', 'notes.txt', '.hidden.mp4']) writeFileSync(path.join(dir, 'media/source', name), '');
  const { videos } = loadManifest(file, dir, { input: folder });
  assert.deepEqual(videos.map((v) => v.id).sort(), ['Yeni-ozellik-isigi', 'clip', 'tour']);
  assert.equal(videos.find((v) => v.id.startsWith('Yeni')).url, `https://media.example.com/masters/${encodeURIComponent('Yeni özellik ışığı.mp4'.normalize('NFC'))}`);
  writeFileSync(path.join(dir, 'media/source', 'tour.mp4'), '');
  assert.throws(() => loadManifest(file, dir, { input: folder }), /"tour" already belongs to another file/);
});

test('names that are already safe stay as they are', () => {
  for (const name of ['01_product_intro', 'clip', 'a-b_c9']) assert.equal(idFrom(`${name}.mp4`), name);
  assert.equal(idFrom('şğüçöıİ.mp4'), 'sgucoiI');
  assert.equal(idFrom('視頻.mp4'), '');
});

test('only English and Chinese speech is accepted, and never the language the videos already have', () => {
  assert.match(problems({ source: { language: 'tr', baseUrl: 'https://media.example.com' } }).join('\n'), /English \(en\) or Chinese \(zh\) only/);
  assert.match(problems({ languages: ['en', 'tr'] }).join('\n'), /"en" is what the videos are already spoken in/);
  assert.deepEqual(problems({ source: { language: 'zh', baseUrl: 'https://media.example.com' }, languages: ['en'] }), []);
});

test('the request body has exactly the documented dubbing fields', () => {
  const manifest = parseManifest(rawManifest(), root);
  const body = requestBody(manifest, expandJobs(manifest, { languages: ['es-MX'] })[0]);
  assert.deepEqual(body, {
    model: 'dola-seed-audio-1-5-261128',
    content: [{ type: 'video_url', video_url: { url: 'https://media.example.com/masters/clip.mp4' }, role: 'dubbing_video' }],
    dubbing_config: { target_language: 'es-MX', glossaries: [{ source: 'Zeyvola', target: 'Zeyvola' }] },
    output_format: 'wav', audio_config: { sample_rate: 48000 },
    include: ['video_url', 'subtitles.srt', 'subtitles.jsonl', 'subtitles_source.srt', 'subtitles_source.jsonl'], watermark: false,
  });
});

test('concurrency above the documented limit of five is refused', () => {
  assert.match(problems({ run: { concurrency: 6 } })[0], /1–5/);
  assert.deepEqual(problems({ run: { concurrency: 5 } }), []);
});

test('invalid languages, glossaries, outputs and URLs are reported together', () => {
  const found = problems({
    languages: ['tr', 'xx'], source: { baseUrl: 'http://localhost:8000' }, output: { include: ['subtitles.srt'] },
    dubbing: { glossary: [{ source: 'one two three four five six' }] },
  }).join('\n');
  for (const expected of [/"xx" is not a supported/, /cannot be reached/, /must contain "video_url"/, /at most 5 words/]) assert.match(found, expected);
});

test('the key can only be sent to a ModelArk host', () => {
  assert.ok(isModelArkEndpoint('https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations'));
  for (const bad of ['http://ark.ap-southeast.bytepluses.com/x', 'https://ark.ap-southeast.bytepluses.com.evil.io/x', 'https://evil.io', 'https://user:pw@ark.ap-southeast.bytepluses.com/', 'nonsense']) assert.equal(isModelArkEndpoint(bad), false, bad);
});

test('unknown filters are refused instead of silently running nothing', () => {
  assert.throws(() => expandJobs(parseManifest(rawManifest(), root), { videos: ['nope'] }), /not in the manifest: nope/);
});

test('keys, bearer tokens and signed links are removed from logs', () => {
  const redact = createRedactor(['super-secret-value']);
  const out = JSON.stringify(redact({ a: 'key super-secret-value', b: ['Authorization: Bearer abc.def'], c: 'https://x.io/v.mp4?X-Sig=1&b=2' }));
  assert.ok(!/super-secret|abc\.def|X-Sig/.test(out), out);
  assert.match(out, /https:\/\/x\.io\/v\.mp4\?\[signature removed\]/);
});
