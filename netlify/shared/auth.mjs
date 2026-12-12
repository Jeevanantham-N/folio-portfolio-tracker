// The access code. One shared code (the ACCESS_CODE setting in Netlify) opens the site; each device you sign in on is remembered for a year
// (the year restarts every time you open the site), so you type the code once per device, not every visit.
//
//   - The "stamp" kept in the browser is a signed note: v1.<issued>.<expires>.<signature>. The signature is made from the code,
//     so it cannot be forged, and changing the code signs every device out at once. The code itself is never stored or sent back.
//   - The stamp lives in an HttpOnly cookie (scripts on the page cannot read it), SameSite=Strict, Secure on https.
//   - Wrong codes are slowed down, and 8 wrong codes lock that visitor out for 15 minutes.
//   - Nothing in this file ever puts the code, or part of it, into a message.
import crypto from 'node:crypto';

export const COOKIE_NAME = 'pt_session';
export const MIN_CODE_LENGTH = 8;
export const MAX_CODE_LENGTH = 200;
export const SESSION_DAYS = 365;
export const RENEW_AFTER_DAYS = 1;
export const MAX_WRONG = 8;
export const LOCK_MS = 15 * 60 * 1000;
const DAY = 86400000;

// ---------------------------------------------------------------- the code
const clean = (s) => String(s).normalize('NFKC').trim();                         // full-width letters from a phone keyboard are the same code
/** Reads the ACCESS_CODE setting. { ok, code } or { ok:false, reason, message } - the message never repeats the code. */
export function readConfig(env = process.env) {
  if (env.ACCESS_CODE == null) return { ok: false, reason: 'missing', message: 'The access code has not been set up yet.' };
  let v = String(env.ACCESS_CODE).trim();
  if (v.length >= 2 && ((v[0] === '"' && v.at(-1) === '"') || (v[0] === "'" && v.at(-1) === "'"))) v = v.slice(1, -1).trim();     // typed with quotes in the Netlify box
  if (!v) return { ok: false, reason: 'missing', message: 'The access code has not been set up yet.' };
  const code = clean(v);
  if (code.length < MIN_CODE_LENGTH) return { ok: false, reason: 'short', message: `The access code is too short: it needs at least ${MIN_CODE_LENGTH} characters.` };
  if (code.length > MAX_CODE_LENGTH) return { ok: false, reason: 'long', message: `The access code is too long: the limit is ${MAX_CODE_LENGTH} characters.` };
  return { ok: true, code };
}
const sha = (s) => crypto.createHash('sha256').update(s).digest();
export function codeMatches(input, code) {
  if (typeof input !== 'string' || typeof code !== 'string') return false;
  return crypto.timingSafeEqual(sha(clean(input)), sha(clean(code)));            // same-length digests: no timing clue about the code
}

// ---------------------------------------------------------------- the stamp
const keyFor = (code) => sha(`portfolio-tracker/session/v1|${clean(code)}`);
const sign = (payload, code) => crypto.createHmac('sha256', keyFor(code)).update(payload).digest('base64url');
export function makeToken(code, now = Date.now()) {
  const iat = Math.floor(now / 1000), exp = iat + SESSION_DAYS * 86400, p = `v1.${iat}.${exp}`;
  return `${p}.${sign(p, code)}`;
}
/** { ok, renew } - renew = the stamp is older than a day, so hand out a fresh one (that is what makes "a year from your last visit"). */
export function verifyToken(token, code, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 200) return { ok: false, reason: 'format' };
  const m = token.match(/^v1\.(\d+)\.(\d+)\.([A-Za-z0-9_-]{43})$/);
  if (!m) return { ok: false, reason: 'format' };
  const p = `v1.${m[1]}.${m[2]}`, good = Buffer.from(sign(p, code)), given = Buffer.from(m[3]);
  if (good.length !== given.length || !crypto.timingSafeEqual(good, given)) return { ok: false, reason: 'signature' };
  const iat = Number(m[1]) * 1000, exp = Number(m[2]) * 1000;
  if (exp - iat !== SESSION_DAYS * DAY) return { ok: false, reason: 'format' };
  if (iat > now + 5 * 60000) return { ok: false, reason: 'future' };
  if (exp <= now) return { ok: false, reason: 'expired' };
  return { ok: true, renew: now - iat > RENEW_AFTER_DAYS * DAY };
}

// ---------------------------------------------------------------- the cookie
export const parseCookies = (h) => Object.fromEntries(String(h || '').split(/;\s*/).filter(Boolean).map((c) => { const i = c.indexOf('='); return i < 0 ? [c, ''] : [c.slice(0, i), c.slice(i + 1)]; }));
export const isSecure = (req) => { try { return new URL(req.url).protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https'; } catch { return false; } };
export const sessionCookie = (token, secure) => `${COOKIE_NAME}=${token}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
export const clearCookie = (secure) => `${COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;

// ---------------------------------------------------------------- answers (all of them: never cached, never open to other websites, never indexed)
export function json(body, status = 200, { cookies = [], headers = {} } = {}) {
  const h = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...headers });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(JSON.stringify(body), { status, headers: h });
}
export const setupResponse = (cfg) => json({ setup: true, reason: cfg.reason, error: cfg.message }, 503);

/** The first thing every data request does. Returns { response } to send straight back, or { ok, renewCookie } to carry on. */
export function checkAccess(req, env = process.env, now = Date.now()) {
  const cfg = readConfig(env);
  if (!cfg.ok) return { response: setupResponse(cfg) };
  const secure = isSecure(req), token = parseCookies(req.headers.get('cookie'))[COOKIE_NAME];
  if (!token) return { response: json({ locked: true, error: 'Locked' }, 401) };
  const v = verifyToken(token, cfg.code, now);
  if (!v.ok) return { response: json({ locked: true, error: 'Locked' }, 401, { cookies: [clearCookie(secure)] }) };       // a stale or forged stamp is removed from the browser
  return { ok: true, renewCookie: v.renew ? sessionCookie(makeToken(cfg.code, now), secure) : null };
}

// ---------------------------------------------------------------- guessing: slow, then lock out (per visitor address, in memory)
export function createLimiter() {
  const seen = new Map();
  return {
    retryAfter(ip, now = Date.now()) { const e = seen.get(ip); return e && e.lockedUntil > now ? Math.ceil((e.lockedUntil - now) / 1000) : 0; },
    fail(ip, now = Date.now()) {
      let e = seen.get(ip);
      if (!e || (e.lockedUntil && e.lockedUntil <= now) || now - e.first > LOCK_MS) e = { fails: 0, first: now, lockedUntil: 0 };
      e.fails++; if (e.fails >= MAX_WRONG) e.lockedUntil = now + LOCK_MS;
      seen.set(ip, e);
      if (seen.size > 5000) for (const k of seen.keys()) { seen.delete(k); if (seen.size <= 4000) break; }                  // never grow without limit
    },
    ok(ip) { seen.delete(ip); },
    size: () => seen.size,
    reset: () => seen.clear(),
  };
}
export const limiter = createLimiter();
export const clientIp = (req, context) => req.headers.get('x-nf-client-connection-ip') || context?.ip || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
export const loginDelay = () => new Promise((r) => setTimeout(r, Math.max(0, Number(process.env.LOGIN_DELAY_MS ?? 700) || 0)));

/** The sign-in request body: a small JSON object. Bigger or broken bodies are refused. */
export async function readJsonBody(req, maxBytes = 2048) {
  const err = (status, message) => Object.assign(new Error(message), { status });
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw err(413, 'too large');
  const text = await req.text();
  if (Buffer.byteLength(text) > maxBytes) throw err(413, 'too large');
  try { const j = JSON.parse(text); if (j && typeof j === 'object' && !Array.isArray(j)) return j; } catch { /* falls through */ }
  throw err(400, 'not understood');
}
