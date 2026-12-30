// Collects the finished videos in deliverables/<language>/. A normal run already does this at its end.
//   node scripts/deliver.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deliver } from '../lib/deliver.mjs';

const { delivered, open } = await deliver(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
for (const file of delivered) console.log(`✓ ${file}`);
for (const { job, reason } of open) console.log(`– ${job}: ${reason}`);
if (!delivered.length) console.log('Nothing to deliver yet. Run "npm run localize" first.');
