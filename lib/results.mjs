import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { outputPaths } from './batch.mjs';
import { expandJobs, loadManifest } from './manifest.mjs';

/** Videos that were dubbed with --input have no entry in the manifest; their receipts name the file. */
function videosFromReceipts(root, known) {
  const dir = path.join(root, '.state/jobs');
  if (!existsSync(dir)) return [];
  const found = new Map();
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const { video } = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
    if (!video?.file || known.has(video.id)) continue;
    const file = path.resolve(root, video.file);
    if (existsSync(file)) found.set(video.id, { ...video, path: file });
  }
  return [...found.values()];
}

/** Every job with its receipt: the only source for checks, reports, the review page and deliverables. */
export function finishedJobs(root, manifestFile = path.join(root, 'batch-manifest.json')) {
  const listed = loadManifest(manifestFile, root);
  const manifest = { ...listed, videos: [...listed.videos, ...videosFromReceipts(root, new Set(listed.videos.map((v) => v.id)))] };
  const jobs = expandJobs(manifest).map((job) => {
    const file = path.join(root, '.state/jobs', `${job.id}.json`);
    const receipt = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
    const files = outputPaths(root, job, manifest.output.format);
    return { ...job, receipt, files, finished: receipt?.status === 'done' && existsSync(files.video) };
  });
  return { manifest, jobs };
}

/** Your own subtitles next to the video ("clip.en.srt"), if there are any. */
export const scriptFile = (video, language) => video.path.replace(/\.[^.]+$/, `.${language}.srt`);

export const languageName = (code) => {
  const name = new Intl.DisplayNames([code], { type: 'language' }).of(code);
  return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
};

export function runSummaries(root) {
  const dir = path.join(root, 'logs/runs');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.summary.json')).sort().map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')));
}
