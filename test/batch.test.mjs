import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { decide } from '../lib/batch.mjs';
import { classify } from '../lib/ark.mjs';
import { deliver } from '../lib/deliver.mjs';
import { backoff } from '../lib/flow.mjs';
import { inspectSource } from '../lib/media.mjs';
import { createStore } from '../lib/state.mjs';
import { FAKE_KEY, makeClip, mockArk, rawManifest, runAgainst, workspace } from './helpers.mjs';

let clip;
const open = [];
before(() => { clip = makeClip(workspace()); });
after(() => Promise.all(open.map((m) => m.close())));
const start = async (options) => { const mock = await mockArk({ clip, ...options }); open.push(mock); return mock; };
const project = () => { const root = workspace(); makeClip(root); return root; };
const limited = { status: 429, json: { error: { code: 'ModelAccountRpmRateLimitExceeded', message: 'RPM limit' } } };

test('three languages are dubbed, saved and verified; the second run sends nothing', async () => {
  const root = project();
  const mock = await start();
  const first = await runAgainst(mock, root);
  assert.deepEqual(first.results.map((r) => r.status), ['done', 'done', 'done']);
  assert.deepEqual(readdirSync(path.join(root, 'media/localized/tr')).sort(), ['clip.tr.jsonl', 'clip.tr.mp4', 'clip.tr.source.srt', 'clip.tr.srt', 'clip.tr.wav']);
  const second = await runAgainst(mock, root, { runId: 'second' });
  assert.deepEqual(second.results.map((r) => r.status), ['skipped', 'skipped', 'skipped']);
  assert.equal(mock.seen.requests.length, 3);
});

test('the key goes to the API only: never to downloads, logs or receipts', async () => {
  const root = project();
  const mock = await start();
  const { log } = await runAgainst(mock, root);
  assert.equal(mock.seen.requests[0].authorization, `Bearer ${FAKE_KEY}`);
  assert.ok(mock.seen.downloads.length > 0 && mock.seen.downloads.every((d) => d.authorization === undefined));
  const receipts = readdirSync(path.join(root, '.state/jobs')).map((f) => readFileSync(path.join(root, '.state/jobs', f), 'utf8')).join('');
  assert.ok(!log.includes(FAKE_KEY) && !receipts.includes(FAKE_KEY));
  assert.ok(!log.includes('X-Signature'));
});

test('never more than the configured number of requests at once', async () => {
  const root = project();
  makeClip(root, 'second'); makeClip(root, 'third');
  const mock = await start({ holdMs: 60 });
  const manifest = rawManifest({ videos: ['clip', 'second', 'third'].map((id) => ({ id, file: `media/source/${id}.mp4` })), run: { concurrency: 5 } });
  const { results } = await runAgainst(mock, root, { manifest });
  assert.equal(results.filter((r) => r.status === 'done').length, 9);
  assert.equal(mock.seen.peak, 5);
});

test('rate limits and server errors are retried with the attempts recorded', async () => {
  const root = project();
  const mock = await start({ script: (n) => (n === 1 ? limited : n === 2 ? { status: 500, json: { error: { code: 'InternalServiceError', message: 'x' } } } : null) });
  const { results } = await runAgainst(mock, root, { manifest: rawManifest({ languages: ['tr'] }) });
  assert.equal(results[0].status, 'done');
  assert.equal(results[0].attempts, 3);
  assert.deepEqual(results[0].retries.map((r) => r.code), ['ModelAccountRpmRateLimitExceeded', 'InternalServiceError']);
});

test('Retry-After is respected', async () => {
  const root = project();
  const mock = await start({ script: (n) => (n === 1 ? { ...limited, headers: { 'retry-after': '1' } } : null) });
  await runAgainst(mock, root, { manifest: rawManifest({ languages: ['tr'] }) });
  assert.ok(mock.seen.requests[1].at - mock.seen.requests[0].at >= 950);
});

test('retries end after maxAttempts', async () => {
  const root = project();
  const mock = await start({ script: (n) => (typeof n === 'number' ? limited : null) });
  const { results } = await runAgainst(mock, root, { manifest: rawManifest({ languages: ['tr'], run: { maxAttempts: 3 } }) });
  assert.equal(results[0].status, 'failed');
  assert.equal(mock.seen.requests.length, 3);
});

test('a rejected input is not retried and does not stop the other jobs', async () => {
  const root = project();
  const mock = await start({ script: (n, body) => (body?.dubbing_config.target_language === 'tr' ? { status: 400, json: { error: { code: 'InputVideoSensitiveContentDetected.PrivacyInformation', message: 'may contain real person' } } } : null) });
  const { results } = await runAgainst(mock, root);
  assert.deepEqual(results.map((r) => r.status), ['failed', 'done', 'done']);
  assert.equal(mock.seen.requests.length, 3);
});

test('an account problem stops the batch instead of failing nine times', async () => {
  const root = project();
  const mock = await start({ script: (n) => (typeof n === 'number' ? { status: 403, json: { error: { code: 'AccountOverdueError', message: 'overdue' } } } : null) });
  const { results } = await runAgainst(mock, root, { manifest: rawManifest({ run: { concurrency: 1 } }) });
  assert.deepEqual(results.map((r) => r.status), ['failed', 'not-started', 'not-started']);
  assert.equal(mock.seen.requests.length, 1);
});

for (const [name, options, timeoutMs] of [
  ['a dropped connection', { script: (n) => (n === 1 ? { destroy: true } : null) }, 5000],
  ['a timeout', { holdMs: 700 }, 300],
]) {
  test(`${name} is never resent on its own: it may already be billed`, async () => {
    const root = project();
    const mock = await start(options);
    const manifest = rawManifest({ languages: ['tr'] });
    const first = await runAgainst(mock, root, { manifest, timeoutMs });
    assert.equal(first.results[0].status, 'unknown');
    const second = await runAgainst(mock, root, { manifest, timeoutMs, runId: 'second' });
    assert.equal(second.results[0].status, 'needs-attention');
    assert.equal(mock.seen.requests.length, 1);
    const third = await runAgainst(mock, root, { manifest, timeoutMs: 5000, runId: 'third', retryUnknown: true });
    assert.equal(third.results[0].status, 'done');
  });
}

test('a failed download keeps the paid result and later fetches only the files', async () => {
  const root = project();
  let broken = true;
  const mock = await start({ script: (n) => (broken && String(n).includes('/v.mp4') ? { status: 404 } : null) });
  const manifest = rawManifest({ languages: ['tr'] });
  assert.equal((await runAgainst(mock, root, { manifest })).results[0].status, 'not-downloaded');
  broken = false;
  const again = await runAgainst(mock, root, { manifest, runId: 'second' });
  assert.equal(again.results[0].status, 'done');
  assert.equal(again.results[0].called, false);
  assert.equal(mock.seen.requests.length, 1);
  assert.ok(existsSync(path.join(root, 'media/localized/tr/clip.tr.mp4')));
});

test('a receipt decides between dubbing, downloading, keeping and stopping', () => {
  const at = (hours) => new Date(Date.now() - hours * 3.6e6).toISOString();
  const is = (receipt, options) => decide(receipt && { fingerprint: 'a', ...receipt }, 'a', options).action;
  assert.equal(is(null), 'generate');
  assert.equal(is({ status: 'done' }), 'skip');
  assert.equal(is({ status: 'done' }, { force: true }), 'generate');
  assert.equal(is({ status: 'done', fingerprint: 'other' }), 'generate');
  assert.equal(is({ status: 'generated', generatedAt: at(2) }), 'download');
  assert.equal(is({ status: 'generated', generatedAt: at(25) }), 'stop');
  assert.equal(is({ status: 'sending' }), 'stop');
  assert.equal(is({ status: 'failed' }), 'generate');
});

test('error classes follow the documented codes', () => {
  assert.equal(classify(429, 'ServerOverloaded'), 'retry');
  assert.equal(classify(429, 'SetLimitExceeded'), 'fatal');
  assert.equal(classify(429, 'QuotaExceeded', 'has exhausted its free trial quota'), 'fatal');
  assert.equal(classify(500, 'InternalServiceError'), 'retry');
  assert.equal(classify(504), 'unknown');
  assert.equal(classify(401, 'AuthenticationError'), 'fatal');
});

test('backoff grows and stays under its cap', () => {
  assert.equal(backoff(1, { random: () => 1 }), 5000);
  assert.equal(backoff(3, { random: () => 0 }), 10000);
  assert.equal(backoff(20, { random: () => 1 }), 120000);
});

test('a second live run is refused while one is active; a stale lock is replaced', () => {
  const dir = path.join(workspace(), '.state');
  const store = createStore(dir);
  const unlock = store.lock();
  assert.throws(() => store.lock(), /Another live run is active/);
  unlock();
  writeFileSync(path.join(dir, 'run.lock'), '99999999');
  store.lock()();
});

test('finished videos are collected by language, also without subtitles of your own and without a manifest entry', async () => {
  const root = project();
  makeClip(root, 'extra');
  const mock = await start();
  const manifestFile = path.join(root, 'batch-manifest.json');
  writeFileSync(manifestFile, JSON.stringify(rawManifest({ languages: ['tr'] })));
  await runAgainst(mock, root, { manifest: rawManifest({ languages: ['tr'], videos: ['clip', 'extra'].map((id) => ({ id, file: `media/source/${id}.mp4` })) }) });
  const { delivered, open: left } = await deliver(root, manifestFile);
  assert.equal(delivered.length, 2);
  assert.deepEqual(left, []);
  assert.deepEqual(readdirSync(path.join(root, 'deliverables/tr')).sort(), ['clip.tr.mp4', 'clip.tr.srt', 'extra.tr.mp4', 'extra.tr.srt']);
  assert.deepEqual(readdirSync(path.join(root, 'deliverables/en')).sort(), ['clip.en.srt', 'clip.mp4', 'extra.en.srt', 'extra.mp4']);
});

test('an old dubbing is not delivered next to a source video that has changed', async () => {
  const root = project();
  const mock = await start();
  const manifestFile = path.join(root, 'batch-manifest.json');
  writeFileSync(manifestFile, JSON.stringify(rawManifest({ languages: ['tr'] })));
  await runAgainst(mock, root, { manifest: rawManifest({ languages: ['tr'] }) });
  const file = path.join(root, 'media/source/clip.mp4');
  writeFileSync(file, Buffer.concat([readFileSync(file), Buffer.from('new')]));
  const { delivered, open: left } = await deliver(root, manifestFile);
  assert.equal(delivered.length, 0);
  assert.match(left[0].reason, /changed after this dubbing/);
});

test('a damaged file is reported as a problem of that video, not as a crash', async () => {
  const root = workspace();
  const file = path.join(root, 'broken.mp4');
  writeFileSync(file, 'not a video');
  assert.match((await inspectSource({ file: 'broken.mp4', path: file })).problems[0], /cannot be read as a video/);
});
