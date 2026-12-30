// Builds review/index.html: synchronized players, transcripts, measurements and a listening form.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { finishedJobs, languageName, scriptFile } from '../lib/results.mjs';
import { parseSrt } from '../lib/subtitles.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const json = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
const srt = (file) => (existsSync(file) ? parseSrt(readFileSync(file, 'utf8')) : []);
const { manifest, jobs } = finishedJobs(root);
const verification = json(path.join(root, 'reports/verification.json'));
const summary = json(path.join(root, 'reports/summary.json'));
const spoken = manifest.source.language;
// Your own subtitles if there are any, otherwise what Seed Audio heard in the original.
const originalCues = (video) => { const own = srt(scriptFile(video, spoken)); return own.length ? own : srt(jobs.find((j) => j.video.id === video.id && j.finished)?.files.sourceSrt ?? ''); };
const link = (file) => path.relative(path.join(root, 'review'), file).split(path.sep).map(encodeURIComponent).join('/');
const videos = manifest.videos.filter((v) => existsSync(v.path)).map((video) => ({
  id: video.id,
  versions: [
    { code: spoken, name: `${languageName(spoken)} (original)`, src: link(video.path), cues: originalCues(video), checks: [] },
    ...jobs.filter((j) => j.video.id === video.id).map((j) => ({ code: j.language.code, name: languageName(j.language.code), src: j.finished ? link(j.files.video) : null, cues: j.finished ? srt(j.files.srt) : [], checks: verification?.results.find((r) => r.job === j.id)?.checks ?? [] })),
  ],
}));
const template = readFileSync(path.join(root, 'scripts/review-template.html'), 'utf8');
const data = JSON.stringify({ videos, summary, model: manifest.model }).replaceAll('<', '\\u003c');
mkdirSync(path.join(root, 'review'), { recursive: true });
writeFileSync(path.join(root, 'review/index.html'), template.replace('/*DATA*/null', () => data));
console.log(`→ review/index.html  (${jobs.filter((j) => j.finished).length} of ${jobs.length} localizations available)`);
