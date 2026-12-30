#!/usr/bin/env node
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { request } from 'undici';
import { createArkClient } from './lib/ark.mjs';
import { decide, runBatch } from './lib/batch.mjs';
import { deliver } from './lib/deliver.mjs';
import { loadApiKey } from './lib/env.mjs';
import { clock, createLog, style, table, usd } from './lib/log.mjs';
import { expandJobs, LIMITS, loadManifest, ManifestError, requestBody } from './lib/manifest.mjs';
import { inspectSource, sha256 } from './lib/media.mjs';
import { createRedactor } from './lib/redact.mjs';
import { createStore, fingerprint } from './lib/state.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const HELP = `
Dubs every video of a manifest with BytePlus ModelArk (Seed Audio 1.5).
The videos must be spoken in English or Chinese, 4 seconds to 6 minutes long and 1080p at most.

  node localize-batch.js --manifest batch-manifest.json   shows jobs and cost, asks, then sends them
  node localize-batch.js --input <video.mp4>              the same for one new video, in every language
  node localize-batch.js --input <folder>                 the same for every video in a folder; finished ones are kept
  node localize-batch.js --plan                           checks everything, never sends anything
  node localize-batch.js --check-inputs                   --plan, and are the source URLs reachable?
  node localize-batch.js --live                           sends without asking (billed)

  Without a terminal to ask in, nothing is sent unless --live is given.

  --videos a,b        only these videos            --languages tr,de   only these languages
  --manifest <file>   default: batch-manifest.json --concurrency <n>   1–${LIMITS.concurrency}
  --max-cost <usd>    refuse a run above this estimate
  --skip-blocked      leave out videos with a problem and go on with the others
  --force             dub again even if a result exists (billed again)
  --retry-unknown     resend jobs whose earlier request ended without an answer (may be billed twice)
`;

const list = (value) => value?.split(',').map((s) => s.trim()).filter(Boolean);

function options() {
  const { values } = parseArgs({
    options: {
      manifest: { type: 'string', default: path.join(root, 'batch-manifest.json') },
      input: { type: 'string' }, videos: { type: 'string' }, languages: { type: 'string' }, concurrency: { type: 'string' }, 'max-cost': { type: 'string' },
      live: { type: 'boolean', default: false }, plan: { type: 'boolean', default: false }, 'check-inputs': { type: 'boolean', default: false }, 'skip-blocked': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false }, 'retry-unknown': { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h', default: false },
    },
  });
  return values;
}

/** ModelArk fetches the video itself, so the URL must answer without cookies or a login. */
async function checkUrl(video, bytes) {
  if (!video.url) return 'no URL: set source.baseUrl in the manifest';
  if (video.url.startsWith('tos://')) return null; // only ModelArk can read it, through the bucket authorization
  try {
    const response = await request(video.url, { method: 'GET', headers: { range: 'bytes=0-1' }, headersTimeout: 15_000 });
    await response.body.dump();
    if (response.statusCode === 404) return `not uploaded yet: nothing at ${video.url}`;
    if (![200, 206].includes(response.statusCode)) return `the URL answered ${response.statusCode}`;
    const size = Number(response.headers['content-range']?.split('/')[1] ?? response.headers['content-length']);
    if (/text\/html/.test(response.headers['content-type'] ?? '')) return 'the URL returns a web page, not the video file';
    if (Number.isFinite(size) && size !== bytes) return `the uploaded file has ${size} bytes, the local master ${bytes}: upload it again`;
    return null;
  } catch (error) {
    return `not reachable (${error.code ?? error.message})`;
  }
}

/** The only way to a billed run besides --live. Anything but a clear yes means no. */
async function confirmed(question) {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await terminal.question(question)).trim());
  } finally {
    terminal.close();
  }
}

async function main() {
  const args = options();
  if (args.help) { console.log(HELP); return 0; }
  if (args.live && args.plan) throw new ManifestError(['--live and --plan exclude each other']);
  const ask = !args.live && !args.plan && !args['check-inputs'] && process.stdin.isTTY && process.stdout.isTTY;
  const manifest = loadManifest(path.resolve(args.manifest), root, { input: args.input });
  if (args.concurrency) manifest.run.concurrency = Number(args.concurrency);
  if (args['max-cost']) manifest.run.maxCostUsd = Number(args['max-cost']);
  if (!Number.isInteger(manifest.run.concurrency) || manifest.run.concurrency < 1 || manifest.run.concurrency > LIMITS.concurrency) throw new ManifestError([`--concurrency must be 1–${LIMITS.concurrency}`]);
  if (!(manifest.run.maxCostUsd > 0)) throw new ManifestError(['--max-cost must be above 0']);
  let jobs = expandJobs(manifest, { videos: list(args.videos), languages: list(args.languages) });
  const videos = [...new Set(jobs.map((j) => j.video))];

  console.log(`\n${style.bold('Batch dubbing × BytePlus ModelArk')}  ${style.dim(args.live ? 'live run' : ask ? 'asks before anything is sent' : 'plan only, nothing is sent')}`);
  console.log(`${style.dim('model')} ${manifest.model}   ${style.dim('spoken')} ${manifest.source.language}   ${style.dim('jobs')} ${jobs.length}   ${style.dim('parallel')} ${manifest.run.concurrency}\n`);

  const sources = new Map();
  const blockers = [];
  await Promise.all(videos.map(async (video) => {
    const info = await inspectSource(video);
    sources.set(video.id, { ...info, sha256: info.problems.length ? null : await sha256(video.path) });
  }));
  const store = createStore(path.join(root, '.state'));
  let plan = jobs.map((job) => {
    const source = sources.get(job.video.id);
    const choice = source.sha256 ? decide(store.read(job.id), fingerprint(source.sha256, requestBody(manifest, job)), { force: args.force, retryUnknown: args['retry-unknown'] }) : { action: 'blocked' };
    return { job, ...choice, cost: choice.action === 'generate' ? (source.seconds / 60) * manifest.pricing.usdPerMinute : 0 };
  });
  // Only videos that still have to be sent need a working address; finished ones may be offline again.
  const toSend = new Set(plan.filter((p) => p.action === 'generate').map((p) => p.job.video.id));
  const links = new Map(await Promise.all(videos.map(async (video) => [video.id, toSend.has(video.id) && (args.live || ask || args['check-inputs']) ? await checkUrl(video, sources.get(video.id).bytes) : null])));
  const blocked = new Set();
  for (const video of videos) {
    const info = sources.get(video.id);
    const problems = [...info.problems, links.get(video.id)].filter(Boolean);
    if (problems.length) blocked.add(video.id);
    blockers.push(...problems.map((p) => `${video.id}: ${p}`));
    const facts = info.video ? `${info.video.width}×${info.video.height}  ${info.seconds.toFixed(2)}s  ${(info.bytes / 1e6).toFixed(1)} MB` : '';
    console.log(`  ${problems.length ? style.red('✗') : style.green('✓')} ${video.id}  ${facts}${problems.length ? `\n      ${problems.join('\n      ')}` : ''}`);
  }
  if (blocked.size && args['skip-blocked']) {
    console.log(`\n${style.yellow('!')} ${blocked.size} video(s) left out because of the problems above.`);
    jobs = jobs.filter((j) => !blocked.has(j.video.id));
    plan = plan.filter((p) => !blocked.has(p.job.video.id));
    if (!jobs.length) throw new Error('No video is left. Nothing was sent.');
    blockers.length = 0;
  }
  const estimate = plan.reduce((sum, p) => sum + p.cost, 0);
  const verb = { generate: 'dub', skip: 'keep', download: 'download only', stop: 'needs attention', blocked: 'blocked' };
  console.log(`\n${table(plan.map((p) => [p.job.video.id, p.job.language.code, verb[p.action], p.cost ? usd(p.cost) : '–', p.note ?? '']), ['video', 'to', 'action', 'list price', ''])}`);
  console.log(`\n  Estimate at list price: ${style.bold(usd(estimate))}  ${style.dim(`(${usd(manifest.pricing.usdPerMinute)} per minute, price list checked ${manifest.pricing.checkedOn})`)}`);

  const overLimit = estimate > manifest.run.maxCostUsd ? `The estimate ${usd(estimate)} is above the limit of ${usd(manifest.run.maxCostUsd)}. Nothing was sent. If that is what you want to spend, add --max-cost ${Math.ceil(estimate)}.` : null;
  let access;
  if (ask && !blockers.length) {
    const due = plan.filter((p) => p.action === 'generate' || p.action === 'download').length;
    if (!due) {
      console.log(`\n  Nothing to send. ${style.dim('Finished jobs are kept; --force dubs them again (billed again).')}\n`);
      return plan.some((p) => p.action === 'stop') ? 1 : 0;
    }
    if (overLimit) throw new Error(overLimit);
    access = loadApiKey(root); // a missing key should show up before the question, not after it
    if (!(await confirmed(`\n  Start ${due} job(s) on BytePlus ModelArk for about ${usd(estimate)}? [y/N] `))) { console.log(style.dim('\n  Nothing was sent.\n')); return 0; }
  } else if (!args.live) {
    if (!ask) {
      const first = plan.find((p) => p.action === 'generate')?.job ?? jobs[0];
      console.log(`\n${style.dim(`Request for ${first.id}`)}\nPOST ${manifest.endpoint}\nAuthorization: Bearer ********\n${JSON.stringify(createRedactor()(requestBody(manifest, first)), null, 2)}`);
    }
    if (overLimit) console.log(`\n${style.yellow('!')} ${overLimit}`);
    if (videos.some((v) => !v.url)) console.log(`\n${style.yellow('!')} source.baseUrl is not set. Upload the videos and add their address to batch-manifest.json before a live run.`);
    const at = (text) => blockers.some((b) => b.includes(text));
    if (at('file not found')) console.log(`\n${style.yellow('!')} The sample videos are not part of the code. Get them with: npm run samples`);
    if (at('not uploaded yet')) console.log(`\n${style.yellow('!')} ModelArk downloads the videos from the internet. Upload yours to a public address of your own\n  and put it into source.baseUrl in batch-manifest.json (now: ${manifest.source.baseUrl}).`);
    if (blockers.length) console.log(`\n${style.red(`${blockers.length} problem(s) must be fixed first${videos.length > 1 ? ', or add --skip-blocked to go on with the other videos' : ''}.`)}`);
    console.log(style.dim('\nNothing was sent.\n'));
    return blockers.length ? 1 : 0;
  }
  if (blockers.length) throw new Error('The sources above must be fixed first. Nothing was sent.');
  if (overLimit) throw new Error(overLimit);

  const { key, origin, warning } = access ?? loadApiKey(root);
  const unlock = store.lock();
  const redact = createRedactor([key]);
  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const log = createLog({ dir: path.join(root, 'logs/runs'), runId, redact });
  const client = createArkClient({ endpoint: manifest.endpoint, apiKey: key, timeoutMs: manifest.run.requestTimeoutMinutes * 60_000 });
  const began = Date.now();
  let ticker;
  try {
    log.event('run.start', { model: manifest.model, endpoint: manifest.endpoint, jobs: jobs.map((j) => j.id), concurrency: manifest.run.concurrency, estimateUsd: Number(estimate.toFixed(4)) });
    log.say(`\n  ${style.dim(`API key loaded from ${origin}. One request stays open until its dubbing is finished, often under a minute for a 30-second video; BytePlus says up to about 10 minutes.`)}`);
    if (warning) log.say(`  ${style.yellow('!')} ${warning}`);
    let active = new Map();
    const report = () => active.size && log.status(`  ${style.dim(`${active.size} running · ${clock(Date.now() - began)} elapsed`)}`);
    ticker = setInterval(report, 1000);
    const results = await runBatch({ manifest, jobs, sources, client, store, log, root, force: args.force, retryUnknown: args['retry-unknown'], onChange: (map) => { active = map; if (!map.size) log.status(''); } });
    clearInterval(ticker);
    log.status('');

    const count = (status) => results.filter((r) => r.status === status).length;
    const done = results.filter((r) => r.called && r.usage);
    const billedSeconds = done.reduce((s, r) => s + r.usage.duration_ms / 1000, 0);
    const summary = {
      run: runId, startedAt: new Date(began).toISOString(), wallClockMs: Date.now() - began, concurrency: manifest.run.concurrency, model: manifest.model,
      successfulApiCalls: done.length, retries: results.reduce((s, r) => s + (r.retries?.length ?? 0), 0),
      reportedAudioSeconds: Number(billedSeconds.toFixed(3)), listPriceUsd: Number(((billedSeconds / 60) * manifest.pricing.usdPerMinute).toFixed(4)), jobs: results,
    };
    log.summary(summary);
    log.event('run.end', { ...summary, jobs: undefined });
    const bad = results.length - count('done') - count('skipped');
    log.say(`\n  ${style.bold(`${count('done')} done`)}, ${count('skipped')} kept, ${bad} open  ·  ${clock(summary.wallClockMs)} min in total  ·  ${billedSeconds.toFixed(1)}s of audio reported  ·  ${usd(summary.listPriceUsd)} at list price`);
    if (count('done')) {
      // The dubs are paid for and saved by now; a problem while copying must not look like a failed run.
      const { delivered } = await deliver(root, path.resolve(args.manifest)).catch((error) => { log.say(`  ${style.yellow('!')} deliverables/ could not be updated: ${error.message}`); return { delivered: [] }; });
      if (delivered.length) log.say(`  Videos and subtitles by language: ${style.bold('deliverables/')}`);
    }
    log.say(style.dim(`  Log: ${path.relative(process.cwd(), log.file)}\n`));
    return bad ? 1 : 0;
  } finally {
    clearInterval(ticker);
    unlock();
    await Promise.race([client.close(), sleep(1000)]);
  }
}

main().then((code) => process.exit(code), (error) => {
  console.error(`\n${style.red('Stopped:')} ${createRedactor([process.env.ARK_API_KEY])(error.message)}\n`);
  process.exit(error instanceof ManifestError ? 2 : 1);
});
