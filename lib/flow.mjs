import { setTimeout as sleep } from 'node:timers/promises';

/** Exponential backoff with full jitter; a server-sent Retry-After always wins. */
export const backoff = (attempt, { baseMs = 5_000, capMs = 120_000, random = Math.random } = {}) => {
  const ceiling = Math.min(capMs, baseMs * 2 ** (attempt - 1));
  return Math.round(ceiling / 2 + (random() * ceiling) / 2);
};

/** Runs `work` over `items`, never more than `limit` at once. Results keep the order of the items. */
export async function pool(items, limit, work) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index], index);
    }
  }));
  return results;
}

/** When one request is rate limited, all workers wait: they share the same account limit. */
export function createGate() {
  let openAt = 0;
  return {
    hold: (ms) => { openAt = Math.max(openAt, Date.now() + ms); },
    async pass() { while (Date.now() < openAt) await sleep(openAt - Date.now()); },
  };
}

export async function withRetry(work, { maxAttempts, onRetry = () => {}, delay = backoff, gate }) {
  for (let attempt = 1; ; attempt++) {
    await gate?.pass();
    try {
      return { value: await work(attempt), attempts: attempt };
    } catch (error) {
      error.attempts = attempt;
      if (error.kind !== 'retry' || attempt >= maxAttempts) throw error;
      const wait = error.retryAfterMs ?? delay(attempt);
      if (error.status === 429) gate?.hold(wait);
      onRetry({ attempt, wait, error });
      await sleep(wait);
    }
  }
}
