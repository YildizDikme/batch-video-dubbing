import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** Documented limits: https://ai.byteplus.com/ark/region:ap-southeast-1/docs/seed-audio-1-5 */
export const LIMITS = {
  concurrency: 5,
  glossaryPairs: 20,
  termCharacters: 50,
  termWords: 5,
  seconds: [4, 360],
  fps: [12, 60],
  side: [300, 6000],
  aspect: [0.4, 2.5],
  pixels: [172800, 2086876],
  httpBytes: 200e6,
  tosBytes: 1e9,
  linkHours: 24,
};
export const LANGUAGES = new Set('zh en ja ko de fr pt-BR th id vi ms fil it ru nl pl tr sv es-ES es-MX ar pt-PT fi da no cs hu el ro hi'.split(' '));
/** Seed Audio 1.5 understands only these spoken languages in a source video. */
export const SPOKEN = new Set(['en', 'zh']);
const INCLUDES = new Set(['video_url', 'subtitles.srt', 'subtitles.jsonl', 'subtitles_source.srt', 'subtitles_source.jsonl']);
const ENHANCEMENT = new Set(['off', 'low', 'medium', 'high']);
const RATES = new Set([8000, 16000, 24000, 32000, 44100, 48000]);

export class ManifestError extends Error {
  constructor(problems) {
    super(`The manifest has ${problems.length} problem(s):\n${problems.map((p) => `  • ${p}`).join('\n')}`);
    this.problems = problems;
  }
}

const isText = (v) => typeof v === 'string' && v.trim() !== '';

/** The key is only ever sent to ModelArk: any other host in the manifest is refused. */
export function isModelArkEndpoint(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /^ark\.[a-z0-9-]+\.bytepluses\.com$/.test(url.hostname) && !url.username && !url.port;
  } catch {
    return false;
  }
}

function sourceUrl(video, manifest, problems) {
  const base = manifest.source?.baseUrl;
  const value = video.url ?? (isText(base) ? `${base.replace(/\/+$/, '')}/${encodeURIComponent(path.basename(video.file).normalize('NFC'))}` : null);
  if (value === null) return null;
  try {
    const url = new URL(value);
    if (!['https:', 'http:', 'tos:'].includes(url.protocol)) problems.push(`${video.id}: the source URL must start with https://, http:// or tos://`);
    if (/^(localhost|127\.|10\.|192\.168\.|\[?::1)/.test(url.hostname)) problems.push(`${video.id}: ${url.hostname} cannot be reached by ModelArk`);
  } catch {
    problems.push(`${video.id}: "${value}" is not a valid URL`);
  }
  return value;
}

export function parseManifest(raw, root) {
  const problems = [];
  const need = (ok, message) => ok || problems.push(message);
  const source = { language: 'en', ...raw.source };
  need(SPOKEN.has(source.language), `source.language "${source.language}" is not supported: Seed Audio 1.5 dubs videos spoken in English (en) or Chinese (zh) only`);
  need(isText(raw.model), 'model is missing');
  need(isModelArkEndpoint(raw.endpoint), 'endpoint must be an https://ark.<region>.bytepluses.com address');
  const run = { concurrency: 3, maxAttempts: 4, requestTimeoutMinutes: 20, maxCostUsd: 5, ...raw.run };
  need(Number.isInteger(run.concurrency) && run.concurrency >= 1 && run.concurrency <= LIMITS.concurrency, `run.concurrency must be 1–${LIMITS.concurrency} (documented limit of the synchronous API)`);
  need(Number.isInteger(run.maxAttempts) && run.maxAttempts >= 1 && run.maxAttempts <= 8, 'run.maxAttempts must be 1–8');
  need(run.requestTimeoutMinutes >= 10 && run.requestTimeoutMinutes <= 60, 'run.requestTimeoutMinutes must be 10–60: dubbing usually takes about 10 minutes');
  need(run.maxCostUsd > 0, 'run.maxCostUsd must be above 0');
  need(raw.pricing?.usdPerMinute > 0, 'pricing.usdPerMinute is missing');

  const output = { format: 'wav', sampleRate: 48000, watermark: false, include: [...INCLUDES], ...raw.output };
  need(['wav', 'mp3', 'pcm', 'ogg_opus'].includes(output.format), `output.format "${output.format}" is not supported`);
  need(output.format === 'ogg_opus' ? output.sampleRate === 48000 : RATES.has(output.sampleRate), `output.sampleRate ${output.sampleRate} is not supported for ${output.format}`);
  need(typeof output.watermark === 'boolean', 'output.watermark must be true or false');
  for (const item of output.include) need(INCLUDES.has(item), `output.include "${item}" is not supported for dubbing`);
  need(output.include.includes('video_url'), 'output.include must contain "video_url", otherwise only audio is returned');
  const dubbing = { dialogueEnhancement: 'off', glossary: [], ...raw.dubbing };
  need(ENHANCEMENT.has(dubbing.dialogueEnhancement), `dubbing.dialogueEnhancement "${dubbing.dialogueEnhancement}" is not supported`);

  const languages = (raw.languages ?? []).map((l) => (isText(l) ? { code: l } : l));
  need(languages.length > 0, 'languages is empty');
  need(new Set(languages.map((l) => l.code)).size === languages.length, 'languages contains a duplicate');
  for (const language of languages) {
    need(LANGUAGES.has(language.code), `language "${language.code}" is not a supported dubbing target`);
    need(language.code !== source.language, `language "${language.code}" is what the videos are already spoken in`);
    language.glossary = [...dubbing.glossary, ...(language.glossary ?? [])];
    need(language.glossary.length <= LIMITS.glossaryPairs, `${language.code}: more than ${LIMITS.glossaryPairs} glossary pairs`);
    for (const { source, target } of language.glossary) {
      for (const term of [source, target].filter((t) => t !== undefined)) {
        need(isText(term) && term.length <= LIMITS.termCharacters && term.trim().split(/\s+/).length <= LIMITS.termWords, `${language.code}: glossary term "${term}" must be 1–${LIMITS.termCharacters} characters and at most ${LIMITS.termWords} words`);
      }
      need(isText(source), `${language.code}: a glossary pair has no source`);
    }
  }

  const videos = (raw.videos ?? []).map((v) => ({ ...v }));
  need(videos.length > 0, 'videos is empty');
  need(new Set(videos.map((v) => v.id)).size === videos.length, 'videos contains a duplicate id');
  for (const video of videos) {
    need(/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(video.id ?? ''), `video id "${video.id}" may only use letters, digits, - and _`);
    if (!isText(video.file)) { problems.push(`${video.id}: file is missing`); continue; }
    need(/\.(mp4|mov)$/i.test(video.file), `${video.id}: only mp4 and mov are supported`);
    video.path = path.resolve(root, video.file);
    video.url = sourceUrl(video, raw, problems);
  }
  if (problems.length) throw new ManifestError(problems);
  return { ...raw, source, run, output, dubbing, languages, videos };
}

/** "Yeni özellik.mp4" → "Yeni-ozellik": names for results and receipts that work on every system. */
export const idFrom = (file) => path.basename(file, path.extname(file))
  .replace(/[ıİ]/g, (c) => (c === 'ı' ? 'i' : 'I')).normalize('NFKD').replace(/\p{M}/gu, '')
  .replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[-_]+|-+$/g, '').slice(0, 64);

/** One new video, or every video of a folder, with the languages and settings of the manifest. */
function fromInput(raw, input, root) {
  const found = [path.resolve(input), path.resolve(root, input), path.join(root, 'media/source', path.basename(input))].find((f) => existsSync(f));
  if (!found) throw new ManifestError([`--input ${input} was not found, neither at that path nor in media/source/`]);
  const files = statSync(found).isDirectory()
    ? readdirSync(found).filter((name) => /^[^.].*\.(mp4|mov)$/i.test(name)).sort().map((name) => path.join(found, name))
    : [found];
  if (!files.length) throw new ManifestError([`--input ${input}: there is no mp4 or mov file in this folder`]);

  const known = raw.videos ?? [];
  const taken = new Map(known.map((v) => [v.id, path.resolve(root, v.file ?? '')]));
  const problems = [];
  const videos = files.map((file) => {
    const listed = known.find((v) => isText(v.file) && path.resolve(root, v.file) === file);
    if (listed) return listed;
    const id = idFrom(file);
    if (!id) problems.push(`"${path.basename(file)}": give the file a name with letters or digits`);
    // Results and receipts are stored by id: another file under a known id would overwrite them.
    else if (taken.has(id)) problems.push(`"${path.basename(file)}": "${id}" already belongs to another file (${path.basename(taken.get(id))}); rename the new file`);
    taken.set(id, file);
    return { id, file: path.relative(root, file) };
  });
  if (problems.length) throw new ManifestError(problems);
  return { ...raw, videos };
}

export const loadManifest = (file, root, { input } = {}) => {
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new ManifestError([`${path.relative(process.cwd(), file)} could not be read: ${error.message}`]);
  }
  return parseManifest(input ? fromInput(raw, input, root) : raw, root);
};

/** Every selected video in every selected language, video by video. */
export function expandJobs(manifest, { videos, languages } = {}) {
  const pick = (wanted, known, label) => {
    const unknown = (wanted ?? []).filter((w) => !known.includes(w));
    if (unknown.length) throw new ManifestError([`${label} not in the manifest: ${unknown.join(', ')} (available: ${known.join(', ')})`]);
    return (id) => !wanted || wanted.includes(id);
  };
  const video = pick(videos, manifest.videos.map((v) => v.id), 'video');
  const language = pick(languages, manifest.languages.map((l) => l.code), 'language');
  return manifest.videos.filter((v) => video(v.id)).flatMap((v) =>
    manifest.languages.filter((l) => language(l.code)).map((l) => ({ id: `${v.id}.${l.code}`, video: v, language: l })));
}

/** The documented request body for video translation and dubbing. No prompt, no speech_rate: both are errors here. */
export function requestBody(manifest, job) {
  return {
    model: manifest.model,
    content: [{ type: 'video_url', video_url: { url: job.video.url }, role: 'dubbing_video' }],
    dubbing_config: {
      target_language: job.language.code,
      ...(job.language.glossary.length && { glossaries: job.language.glossary.map(({ source, target }) => ({ source, ...(target && { target }) })) }),
      ...(manifest.dubbing.dialogueEnhancement !== 'off' && { dialogue_enhancement: manifest.dubbing.dialogueEnhancement }),
    },
    output_format: manifest.output.format,
    audio_config: { sample_rate: manifest.output.sampleRate },
    include: manifest.output.include,
    watermark: manifest.output.watermark,
  };
}
