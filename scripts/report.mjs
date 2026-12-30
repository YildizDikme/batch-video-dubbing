// Turns run logs and receipts into reports/summary.md and summary.json. Only measured values:
// anything that has not been measured is printed as "not measured yet".
//   node scripts/report.mjs [--billed-usd 2.71 --billed-note "Billing Center, 25 Dec 2026"]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { clock, usd } from '../lib/log.mjs';
import { probe } from '../lib/media.mjs';
import { finishedJobs, runSummaries } from '../lib/results.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { 'billed-usd': { type: 'string' }, 'billed-note': { type: 'string' } } });
const out = path.join(root, 'reports');
mkdirSync(out, { recursive: true });
const billingFile = path.join(out, 'billing.json');
if (values['billed-usd'] !== undefined) {
  const amount = Number(values['billed-usd']);
  if (!(amount >= 0) || !values['billed-note']) throw new Error('Give the amount from the billing page and where you read it: --billed-usd 2.71 --billed-note "Billing Center, 25 Dec 2026"');
  writeFileSync(billingFile, `${JSON.stringify({ usd: amount, note: values['billed-note'], enteredAt: new Date().toISOString() }, null, 2)}\n`);
}
const billing = existsSync(billingFile) ? JSON.parse(readFileSync(billingFile, 'utf8')) : null;
const { manifest, jobs } = finishedJobs(root);
const runs = runSummaries(root);
const generated = jobs.filter((j) => j.receipt?.usage);
const calls = runs.reduce((s, r) => s + r.successfulApiCalls, 0);
const reported = runs.reduce((s, r) => s + r.reportedAudioSeconds, 0);
const errors = runs.flatMap((r) => r.jobs.flatMap((j) => [...(j.retries ?? []).map((x) => ({ job: j.job, code: x.code, retried: true })), ...(j.error && j.called ? [{ job: j.job, code: j.error.code ?? j.error.message, retried: false }] : [])]));
const masters = await Promise.all(manifest.videos.filter((v) => existsSync(v.path)).map(async (v) => ({ id: v.id, seconds: (await probe(v.path)).seconds })));
const waits = generated.map((j) => j.receipt.requestMs).filter(Boolean).sort((a, b) => a - b);
const none = 'not measured yet';
const summary = {
  createdAt: new Date().toISOString(), model: manifest.model, masters, successfulApiCalls: calls, finishedLocalizations: jobs.filter((j) => j.finished).length, plannedLocalizations: jobs.length,
  runs: runs.map(({ run, wallClockMs, concurrency, successfulApiCalls, retries }) => ({ run, wallClockMs, concurrency, successfulApiCalls, retries })),
  requestMs: waits.length ? { shortest: waits[0], longest: waits.at(-1), mean: Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) } : null,
  reportedAudioSeconds: calls ? reported : null, listPriceUsd: calls ? Number(((reported / 60) * manifest.pricing.usdPerMinute).toFixed(4)) : null, billed: billing, errors,
};
writeFileSync(path.join(out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
const rows = [
  ['Source videos', masters.map((m) => `${m.id} (${m.seconds.toFixed(1)} s)`).join(', ') || none],
  ['Finished localizations', `${summary.finishedLocalizations} of ${summary.plannedLocalizations}`],
  ['Successful API calls', calls || none],
  ['Processing time per run', runs.filter((r) => r.successfulApiCalls).map((r) => `${clock(r.wallClockMs)} min for ${r.successfulApiCalls} call(s), ${r.concurrency} parallel`).join('; ') || none],
  ['Wait per request', summary.requestMs ? `${clock(summary.requestMs.shortest)}–${clock(summary.requestMs.longest)} min, mean ${clock(summary.requestMs.mean)}` : none],
  ['Audio reported by the API', calls ? `${reported.toFixed(2)} s (usage.duration_ms)` : none],
  ['Cost at list price', calls ? `${usd(summary.listPriceUsd)} (${usd(manifest.pricing.usdPerMinute)} per minute, checked ${manifest.pricing.checkedOn})` : none],
  ['Cost on the bill', billing ? `${usd(billing.usd)} (${billing.note})` : 'not entered yet'],
  ['Errors and retries', calls || errors.length ? (errors.length ? errors.map((e) => `${e.job}: ${e.code}${e.retried ? ' (retried)' : ''}`).join('; ') : 'none') : none],
];
writeFileSync(path.join(out, 'summary.md'), `# Localization run summary\n\n| | |\n|---|---|\n${rows.map(([a, b]) => `| ${a} | ${b} |`).join('\n')}\n\nOnly measured values. Time saved compared with manual work was not measured.\n`);
console.log(`\n${rows.map(([a, b]) => `  ${a.padEnd(28)}${b}`).join('\n')}\n\n→ reports/summary.md, reports/summary.json\n`);
