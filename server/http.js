// The one place every web request goes through. It adds three things the old code did not have:
//   1. A current browser User-Agent and normal browser headers (Yahoo answers "429 Too Many Requests" to old or bare ones).
//   2. Politeness: at most a few requests at a time to the same website, with a small gap between them, so 14 assets do not
//      hit Yahoo in one burst. If a site still says 429 / 5xx / network error, wait a little and try again (honouring Retry-After).
//   3. Errors that say WHY it failed (rate limit, blocked, no internet, certificate, timeout, wrong shape) so `npm run check` can tell you what to fix.
// Nothing here ever prints a full URL (some URLs carry your free API key).

// Keep this list fresh: if a site starts refusing every request, a newer Chrome version number is the first thing to try.
// You can also force one with HTTP_USER_AGENT=... in .env
export const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36',
];

export const hostOf = (url) => { try { return new URL(url).hostname; } catch { return 'unknown host'; } };

export class HttpError extends Error {
  constructor(message, { status = null, code = null, kind = 'other', retryable = false, retryAfterMs = null } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status; this.code = code; this.kind = kind; this.retryable = retryable; this.retryAfterMs = retryAfterMs;
    this.transport = true;               // true = the request itself failed (not "the reply had the wrong shape")
  }
}

const TLS_CODES = /^(UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|CERT_[A-Z_]+|ERR_TLS_[A-Z_]+|UNABLE_TO_GET_ISSUER_CERT[A-Z_]*)$/;

function classify(e, host) {
  const cause = e?.cause || {}, code = cause.code || e?.code || null;
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT')
    return new HttpError(`${host}: timed out`, { code: code || 'TIMEOUT', kind: 'timeout', retryable: true });
  if (code && TLS_CODES.test(code))
    return new HttpError(`${host}: certificate problem (${code})`, { code, kind: 'tls', retryable: false });
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN')
    return new HttpError(`${host}: could not find the server (${code})`, { code, kind: 'network', retryable: code === 'EAI_AGAIN' });
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EPIPE' || code === 'UND_ERR_SOCKET')
    return new HttpError(`${host}: connection ${code === 'ECONNREFUSED' ? 'refused' : 'dropped'} (${code})`, { code, kind: 'network', retryable: true });
  const msg = cause.message || e?.message || 'request failed';
  return new HttpError(`${host}: ${msg}`, { code, kind: 'network', retryable: true });
}

// ---------------------------------------------------------------- politeness: concurrency + spacing per website
const LIMITS = {
  default: { max: 4, gap: 0 },
  'yahoo.com': { max: 2, gap: 350 },
  'coingecko.com': { max: 1, gap: 1300 },        // keyless is only ~5-15 calls a minute
  'twelvedata.com': { max: 1, gap: 7600 },       // free plan: 8 a minute
  'finnhub.io': { max: 2, gap: 1100 },           // free plan: 60 a minute
  'nasdaq.com': { max: 2, gap: 300 },
  'cryptocompare.com': { max: 1, gap: 700 },
};
const gateKey = (host) => Object.keys(LIMITS).find((k) => k !== 'default' && (host === k || host.endsWith('.' + k))) || host;
const gates = new Map();
let sleepFn = (ms) => new Promise((r) => setTimeout(r, ms));
let fetchFn = null;
/** Tests only: replace the waiting function / the fetch function. */
export const setSleep = (fn) => { sleepFn = fn || ((ms) => new Promise((r) => setTimeout(r, ms))); };
export const setFetch = (fn) => { fetchFn = fn || null; };
export const resetGates = () => gates.clear();

async function limited(host, fn) {
  const key = gateKey(host), cfg = LIMITS[key] || LIMITS.default;
  let g = gates.get(key); if (!g) gates.set(key, (g = { active: 0, q: [], nextAt: 0 }));
  await new Promise((res) => { if (g.active < cfg.max) { g.active++; res(); } else g.q.push(() => { g.active++; res(); }); });
  try {
    const start = Math.max(Date.now(), g.nextAt); g.nextAt = start + cfg.gap;
    const wait = start - Date.now(); if (wait > 0) await sleepFn(wait);
    return await fn();
  } finally { g.active--; const next = g.q.shift(); if (next) next(); }
}

const backoff = (i, hinted) => Math.min(hinted ?? (600 * 2 ** i + Math.floor(Math.random() * 300)), 10000);

/**
 * GET a URL. Returns the Response. Throws HttpError.
 * options: timeout (ms), headers, tries (default 3), rotateUA (try a different browser name on each retry)
 */
export async function http(url, { timeout = 9000, headers = {}, tries = 3, rotateUA = false } = {}) {
  const host = hostOf(url);
  const fixedUA = (process.env.HTTP_USER_AGENT || '').trim();
  let last;
  for (let i = 0; i < tries; i++) {
    const ua = fixedUA || USER_AGENTS[rotateUA ? i % USER_AGENTS.length : 0];
    try {
      return await limited(host, async () => {
        let r;
        try {
          r = await (fetchFn || globalThis.fetch)(url, {
            headers: { 'User-Agent': ua, Accept: 'application/json,text/csv,text/plain,*/*', 'Accept-Language': 'en-US,en;q=0.9', ...headers },
            signal: AbortSignal.timeout(timeout),
          });
        } catch (e) { throw classify(e, host); }
        if (!r.ok) {
          const ra = Number(r.headers?.get?.('retry-after'));
          const s = r.status;
          throw new HttpError(`${host} answered HTTP ${s}`, {
            status: s, kind: s === 429 ? 'rate-limit' : s === 401 || s === 403 ? 'blocked' : s === 404 ? 'not-found' : s >= 500 ? 'server' : 'other',
            retryable: s === 429 || s >= 500, retryAfterMs: Number.isFinite(ra) && ra > 0 ? ra * 1000 : null,
          });
        }
        return r;
      });
    } catch (e) {
      last = e;
      if (!(e instanceof HttpError) || !e.retryable || i === tries - 1) break;
      await sleepFn(backoff(i, e.retryAfterMs));
    }
  }
  throw last;
}

export const getJSON = async (url, o) => {
  const r = await http(url, o);
  try { return await r.json(); } catch { throw new HttpError(`${hostOf(url)}: reply was not valid JSON`, { kind: 'shape' }); }
};
export const getText = async (url, o) => (await http(url, o)).text();

/** Several attempts at the same data failed: one error that lists them all. */
export function combineErrors(errors) {
  // the same HTTP answer from several doors of one service ("query1 and query2 answered HTTP 429") reads better as one sentence
  const sameStatus = errors.length > 1 && errors[0].status && errors.every((e) => e.status === errors[0].status && e.name === 'HttpError');
  const hosts = [...new Set(errors.map((e) => e.message.split(' ')[0]))];
  const msgs = sameStatus ? [`${hosts.join(' and ')} answered HTTP ${errors[0].status}`] : [...new Set(errors.map((e) => e.message))];
  const err = new Error(msgs.join(' / '));
  err.status = sameStatus ? errors[0].status : null;
  err.kind = errors[0]?.kind || 'other';
  err.transport = errors.every((e) => e.transport);
  return err;
}

/** Short, human sentence for an error (what `npm run check` prints). */
export function describeError(e) {
  const m = String(e?.message || e);
  if (e?.kind === 'rate-limit') return `${m} (rate limited - too many requests)`;
  if (e?.kind === 'blocked') return `${m} (refused - blocked or needs a key)`;
  return m;
}
