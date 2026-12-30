// Downloads the videos of the manifest that are not on this computer yet, from their own addresses.
//   node scripts/samples.mjs
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { download } from '../lib/download.mjs';
import { loadManifest } from '../lib/manifest.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { videos } = loadManifest(path.join(root, 'batch-manifest.json'), root);
const results = await Promise.allSettled(videos.map(async (video) => {
  if (existsSync(video.path)) return console.log(`– ${video.file}: already here`);
  if (!/^https?:/.test(video.url ?? '')) throw new Error(`${video.id}: no web address to download from`);
  const bytes = await download(video.url, video.path).catch((error) => { throw new Error(`${video.id}: ${error.message}`); });
  console.log(`✓ ${video.file}  ${(bytes / 1e6).toFixed(1)} MB`);
}));
const failed = results.filter((r) => r.status === 'rejected');
for (const { reason } of failed) console.error(`✗ ${reason.message}`);
process.exit(failed.length ? 1 : 0);
