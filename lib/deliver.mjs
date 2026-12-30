import { constants, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { sha256 } from './media.mjs';
import { finishedJobs, scriptFile } from './results.mjs';

/** Collects the finished videos and their subtitles in deliverables/<language>/, originals included. */
export async function deliver(root, manifestFile) {
  const { jobs, manifest } = finishedJobs(root, manifestFile);
  const copy = (from, code, name) => {
    const to = path.join(root, 'deliverables', code, name);
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(from, to, constants.COPYFILE_FICLONE); // takes no extra space where the disk supports it
    return path.relative(root, to);
  };
  const spoken = manifest.source.language;
  const delivered = [], open = [];
  for (const video of manifest.videos) {
    const mine = jobs.filter((j) => j.video.id === video.id);
    const ready = mine.filter((j) => j.finished);
    open.push(...mine.filter((j) => !j.finished).map((j) => ({ job: j.id, reason: 'not dubbed yet' })));
    if (!ready.length || !existsSync(video.path)) continue;
    const hash = await sha256(video.path);
    let original = false;
    for (const job of ready) {
      if (job.receipt.sourceSha256 && job.receipt.sourceSha256 !== hash) { open.push({ job: job.id, reason: 'the source video changed after this dubbing; run the batch again' }); continue; }
      if (!original) {
        copy(video.path, spoken, path.basename(video.path));
        // Without subtitles of your own, the ones Seed Audio heard in the original are used.
        const script = [scriptFile(video, spoken), job.files.sourceSrt].find((f) => existsSync(f));
        if (script) copy(script, spoken, `${video.id}.${spoken}.srt`);
        original = true;
      }
      delivered.push(copy(job.files.video, job.language.code, path.basename(job.files.video)));
      if (existsSync(job.files.srt)) copy(job.files.srt, job.language.code, path.basename(job.files.srt));
    }
  }
  return { delivered, open };
}
