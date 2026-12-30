// Measures every finished localization and writes reports/verification.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLocalization } from '../lib/checks.mjs';
import { pool } from '../lib/flow.mjs';
import { style } from '../lib/log.mjs';
import { finishedJobs, scriptFile } from '../lib/results.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { jobs, manifest } = finishedJobs(root);
const ready = jobs.filter((j) => j.finished);
if (!ready.length) {
  console.error('No finished localization yet. Run "npm run localize" first.');
  process.exit(1);
}
const mark = { pass: style.green('pass  '), review: style.yellow('review'), fail: style.red('fail  '), listen: style.dim('listen') };
const results = await pool(ready, 3, async (job) => ({ job: job.id, video: job.video.id, language: job.language.code, ...(await checkLocalization({ original: job.video.path, scriptSrt: scriptFile(job.video, manifest.source.language), files: job.files, language: job.language.code, glossary: job.language.glossary })) }));
for (const result of results) {
  console.log(`\n${style.bold(`${result.video} → ${result.language}`)}`);
  for (const check of result.checks) console.log(`  ${mark[check.result]}  ${check.label.padEnd(27)} ${style.dim(check.detail)}`);
}
mkdirSync(path.join(root, 'reports'), { recursive: true });
writeFileSync(path.join(root, 'reports/verification.json'), `${JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2)}\n`);
const failed = results.flatMap((r) => r.checks).filter((c) => c.result === 'fail').length;
console.log(`\n${ready.length} of ${jobs.length} localizations checked, ${failed} failed check(s). "listen" items need a person who speaks the language.\n→ reports/verification.json`);
process.exit(failed ? 1 : 0);
