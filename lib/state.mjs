import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import path from 'node:path';

/**
 * One JSON receipt per job. It is written before the request is sent and again as soon as the
 * response arrives, so an interrupted run never pays twice for the same dubbing by accident.
 */
export function createStore(dir) {
  const jobs = path.join(dir, 'jobs');
  mkdirSync(jobs, { recursive: true, mode: 0o700 });
  const file = (id) => path.join(jobs, `${id}.json`);
  return {
    read(id) {
      try { return JSON.parse(readFileSync(file(id), 'utf8')); } catch (error) { if (error.code === 'ENOENT') return null; throw new Error(`${file(id)} is damaged: ${error.message}`); }
    },
    write(id, receipt) {
      writeFileSync(`${file(id)}.tmp`, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
      renameSync(`${file(id)}.tmp`, file(id));
      return receipt;
    },
    lock() {
      const lock = path.join(dir, 'run.lock');
      for (let attempt = 0; ; attempt++) {
        try {
          const handle = openSync(lock, 'wx');
          writeSync(handle, String(process.pid));
          closeSync(handle);
          return () => rmSync(lock, { force: true });
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          const pid = Number(readFileSync(lock, 'utf8'));
          let alive = true;
          try { process.kill(pid, 0); } catch (e) { alive = e.code === 'EPERM'; }
          if (alive || attempt > 0) throw new Error(`Another live run is active (process ${pid}). Two runs at once could pay twice for the same job.`);
          rmSync(lock, { force: true });
        }
      }
    },
  };
}

/** Changes when the source, language, glossary or output settings change: then a new dubbing is due. */
export const fingerprint = (sourceHash, body) => {
  const { content: _content, ...settings } = body;
  return createHash('sha256').update(JSON.stringify([sourceHash, settings])).digest('hex').slice(0, 16);
};
