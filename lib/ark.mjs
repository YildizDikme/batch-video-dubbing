import { Agent, request } from 'undici';

/** `kind` decides what the batch does next: retry, fail, or stop and ask (unknown outcome). */
export class ArkError extends Error {
  constructor(message, { kind, code, status, requestId, retryAfterMs } = {}) {
    super(message);
    this.name = 'ArkError';
    Object.assign(this, { kind, code, status, requestId, retryAfterMs });
  }
}

// 429 codes that waiting a few seconds cannot fix (error-codes page).
const PERMANENT_429 = new Set(['SetLimitExceeded']);
// The connection was never established, so the request cannot have been billed.
const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN']);

const retryAfter = (value) => {
  if (!value) return undefined;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
};

export function classify(status, code = '', message = '') {
  if (status === 429) {
    const exhausted = code === 'QuotaExceeded' && !/queued|exceeded the quota/i.test(message);
    return PERMANENT_429.has(code) || exhausted ? 'fatal' : 'retry';
  }
  if (status === 408 || status === 504) return 'unknown'; // a gateway gave up; the model may still have finished
  if (status >= 500) return 'retry';
  return 'fatal';
}

/**
 * Client for the synchronous Content Generation API. One POST stays open until the dubbing is
 * finished (about 10 minutes according to the tutorial): there is no task ID and nothing to poll.
 * Node's built-in fetch gives up after 5 minutes without response headers, hence the own Agent.
 */
export function createArkClient({ endpoint, apiKey, timeoutMs }) {
  const dispatcher = new Agent({
    connect: { timeout: 15_000, keepAlive: true, keepAliveInitialDelay: 30_000 },
    headersTimeout: 0, bodyTimeout: 120_000, pipelining: 1, // the one clock for the whole wait is the signal below
  });
  return {
    async generate(body) {
      let response, text;
      try {
        response = await request(endpoint, {
          method: 'POST', dispatcher, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
          headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        });
        text = await response.body.text();
      } catch (error) {
        const code = [error.code, error.cause?.code].find((c) => typeof c === 'string') ?? error.name;
        if (NOT_SENT.has(code)) throw new ArkError(`Could not connect to ModelArk (${code})`, { kind: 'retry', code });
        throw new ArkError(`The connection ended before ModelArk answered (${code}). The dubbing may still have been produced and billed.`, { kind: 'unknown', code });
      }
      const requestId = Object.entries(response.headers).find(([name]) => /request-id$/i.test(name))?.[1];
      let data = null;
      try { data = JSON.parse(text); } catch { /* handled below */ }
      const status = response.statusCode;
      const failure = data?.error;
      if (status !== 200 || failure) {
        const code = failure?.code ?? `HTTP_${status}`;
        const message = failure?.message ?? (text.slice(0, 300) || 'empty response');
        throw new ArkError(`${code}: ${message}`, { kind: status === 200 ? 'fatal' : classify(status, code, message), code, status, requestId, retryAfterMs: retryAfter(response.headers['retry-after']) });
      }
      if (!data?.content?.video_url) throw new ArkError('ModelArk answered 200 without content.video_url', { kind: 'unknown', code: 'IncompleteResponse', status, requestId });
      return { data, requestId };
    },
    close: () => dispatcher.close(),
  };
}
