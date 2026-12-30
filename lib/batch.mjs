import path from 'node:path';
import { createGate, pool, withRetry } from './flow.mjs';
import { download } from './download.mjs';
import { LIMITS, requestBody } from './manifest.mjs';
import { probe, sha256 } from './media.mjs';
import { clock, style } from './log.mjs';
import { fingerprint } from './state.mjs';

// Problems with the account or the setup: every other job would fail the same way.
const ACCOUNT_WIDE = new Set(['AuthenticationError', 'AccountOverdueError', 'ModelNotOpen', 'SetLimitExceeded', 'AccessDenied', 'InvalidEndpointOrModel.NotFound']);
const accountWide = (error) => error.status === 401 || ACCOUNT_WIDE.has(error.code) || error.code === 'QuotaExceeded';

export const outputPaths = (root, job, format) => {
  const at = (suffix) => path.join(root, 'media/localized', job.language.code, `${job.video.id}.${job.language.code}${suffix}`);
  return { video: at('.mp4').replace(/\.mp4$/, path.extname(job.video.file).toLowerCase()), audio: at(`.${format === 'ogg_opus' ? 'ogg' : format}`), srt: at('.srt'), jsonl: at('.jsonl'), sourceSrt: at('.source.srt'), sourceJsonl: at('.source.jsonl') };
};

export function artifacts(content, files) {
  const pick = (list, format) => list?.find((s) => s.format === format)?.url;
  return [
    ['video', content.video_url], ['audio', content.audios?.[0]?.url],
    ['srt', pick(content.subtitles, 'srt')], ['jsonl', pick(content.subtitles, 'jsonl')],
    ['sourceSrt', pick(content.subtitles_source, 'srt')], ['sourceJsonl', pick(content.subtitles_source, 'jsonl')],
  ].filter(([, url]) => url).map(([name, url]) => ({ name, url, file: files[name] }));
}

/** What an earlier run left behind decides whether this job costs money now. */
export function decide(receipt, print, { force = false, retryUnknown = false, now = Date.now() } = {}) {
  if (!receipt || force) return { action: 'generate' };
  if (receipt.fingerprint !== print) return { action: 'generate', note: 'source or settings changed' };
  if (receipt.status === 'done') return { action: 'skip', note: 'already localized' };
  if (receipt.status === 'generated') {
    const age = (now - Date.parse(receipt.generatedAt)) / 3.6e6;
    return age < LIMITS.linkHours ? { action: 'download', note: 'already generated, download only' } : { action: 'stop', note: 'the download links have expired; --force creates (and bills) a new dubbing' };
  }
  if ((receipt.status === 'sending' || receipt.status === 'unknown') && !retryUnknown) return { action: 'stop', note: 'an earlier request ended without an answer; check the billing page, then use --retry-unknown' };
  return { action: 'generate' };
}

export async function runBatch({ manifest, jobs, sources, client, store, log, root, force, retryUnknown, delay, onChange = () => {} }) {
  const gate = createGate();
  let halted = null;
  const active = new Map();
  const changed = () => onChange(active);

  const work = async (job) => {
    const source = sources.get(job.video.id);
    const body = requestBody(manifest, job);
    const print = fingerprint(source.sha256, body);
    const files = outputPaths(root, job, manifest.output.format);
    let receipt = store.read(job.id);
    const choice = decide(receipt, print, { force, retryUnknown });
    const base = { job: job.id, video: job.video.id, language: job.language.code, sourceSeconds: source.seconds };
    const label = `${job.video.id} → ${job.language.code}`;

    if (choice.action === 'skip') {
      log.event('job.skipped', { job: job.id, reason: choice.note });
      log.say(`  ${style.dim('–')} ${label}  ${style.dim(`${choice.note}, not sent again`)}`);
      return { ...base, status: 'skipped', called: false, attempts: 0 };
    }
    if (choice.action === 'stop') {
      log.event('job.stopped', { job: job.id, reason: choice.note });
      log.say(`  ${style.yellow('!')} ${label}  ${choice.note}`);
      return { ...base, status: 'needs-attention', called: false, attempts: 0, error: { message: choice.note } };
    }
    if (halted && choice.action === 'generate') return { ...base, status: 'not-started', called: false, attempts: 0, error: { message: halted } };

    const retries = [];
    let attempts = 0, requestMs = 0, called = false;
    active.set(job.id, Date.now());
    changed();
    try {
      if (choice.action === 'generate') {
        called = true;
        log.event('job.request', { job: job.id, targetLanguage: job.language.code, source: job.video.url, glossary: body.dubbing_config.glossaries ?? [] });
        log.say(`  ${style.orange('→')} ${label}  ${style.dim('request sent')}`);
        receipt = store.write(job.id, { job: job.id, video: { id: job.video.id, file: job.video.file }, status: 'sending', fingerprint: print, sentAt: new Date().toISOString() });
        const began = Date.now();
        const { value, attempts: used } = await withRetry(() => client.generate(body), {
          maxAttempts: manifest.run.maxAttempts, gate, delay,
          onRetry: ({ attempt, wait, error }) => {
            retries.push({ attempt, code: error.code, status: error.status, waitMs: wait });
            log.event('job.retry', { job: job.id, attempt, code: error.code, status: error.status, requestId: error.requestId, waitMs: wait, message: error.message });
            log.say(`  ${style.yellow('↻')} ${label}  attempt ${attempt} failed (${error.code}); next try in ${clock(wait)}`);
          },
        });
        attempts = used;
        requestMs = Date.now() - began;
        const { data, requestId } = value;
        receipt = store.write(job.id, {
          ...receipt, status: 'generated', generatedAt: new Date().toISOString(), requestMs, attempts, retries, sourceSha256: source.sha256, sourceSeconds: source.seconds,
          response: data, requestId: requestId ?? null, generationId: data.id, usage: data.usage ?? null,
        });
        log.event('job.generated', { job: job.id, generationId: data.id, requestId, model: data.model, usage: data.usage, requestMs, attempts });
      }
      // All files of a job at once; each one is finished or reported before the job goes on.
      const fetched = await Promise.allSettled(artifacts(receipt.response.content, files).map(async (item) => {
        const bytes = await download(item.url, item.file, { delay, onRetry: ({ error, wait }) => log.event('download.retry', { job: job.id, artifact: item.name, message: error.message, waitMs: wait }) });
        log.event('download.done', { job: job.id, artifact: item.name, file: path.relative(root, item.file), bytes });
      }));
      const broken = fetched.find((f) => f.status === 'rejected');
      if (broken) throw broken.reason;
      const result = await probe(files.video);
      const faults = [];
      if (!result.audio) faults.push('no audio track');
      if (Math.abs(result.seconds - source.seconds) > 0.5) faults.push(`length ${result.seconds}s instead of ${source.seconds}s`);
      if (result.video?.width !== source.video.width || result.video?.height !== source.video.height) faults.push(`size ${result.video?.width}×${result.video?.height}`);
      const usage = receipt.usage;
      store.write(job.id, { ...receipt, status: 'done', finishedAt: new Date().toISOString(), output: { file: path.relative(root, files.video), sha256: await sha256(files.video), ...result }, warnings: faults });
      log.event('job.done', { job: job.id, file: path.relative(root, files.video), seconds: result.seconds, warnings: faults });
      log.say(`  ${style.green('✓')} ${label}  ${called ? `${clock(requestMs)} min` : 'downloaded'}${usage ? `  ${style.dim(`billed audio ${(usage.duration_ms / 1000).toFixed(2)}s`)}` : ''}${faults.length ? `  ${style.yellow(faults.join(', '))}` : ''}`);
      return { ...base, status: 'done', called, attempts, retries, requestMs, usage, warnings: faults };
    } catch (error) {
      const known = store.read(job.id);
      const kept = known?.status === 'generated';
      const status = kept ? 'not-downloaded' : error.kind === 'unknown' ? 'unknown' : 'failed';
      if (!kept) store.write(job.id, { ...known, status, error: { code: error.code, message: error.message } });
      if (!kept && accountWide(error)) halted = `stopped after ${error.code}`;
      log.event('job.failed', { job: job.id, status, code: error.code, httpStatus: error.status, requestId: error.requestId, message: error.message, attempts: error.attempts });
      log.say(`  ${style.red('✗')} ${label}  ${error.message}`);
      if (kept) log.say(`    ${style.dim('The dubbing itself is safe: run the same command again within 24 hours to download it at no extra cost.')}`);
      return { ...base, status, called, attempts: error.attempts ?? attempts, retries, requestMs, usage: kept ? known.usage : undefined, error: { code: error.code, status: error.status, message: error.message, requestId: error.requestId } };
    } finally {
      active.delete(job.id);
      changed();
    }
  };
  return pool(jobs, manifest.run.concurrency, work);
}
