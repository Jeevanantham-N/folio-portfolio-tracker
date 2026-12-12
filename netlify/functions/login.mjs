// POST /api/login  { "code": "..." }  ->  signs this device in (sets the cookie) or says why not.
import { readConfig, codeMatches, makeToken, sessionCookie, isSecure, json, setupResponse, limiter, clientIp, loginDelay, readJsonBody } from '../shared/auth.mjs';

const lockedOut = (s) => json({ error: 'Too many wrong codes. Please wait 15 minutes and try again.', retryAfter: s }, 429, { headers: { 'retry-after': String(s) } });

export default async function handler(req, context) {
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405, { headers: { allow: 'POST' } });
  const cfg = readConfig();
  if (!cfg.ok) return setupResponse(cfg);
  const ip = clientIp(req, context), now = Date.now();
  const wait = limiter.retryAfter(ip, now);
  if (wait) return lockedOut(wait);                                   // while locked out even the right code is refused
  let body;
  try { body = await readJsonBody(req); } catch (e) { return json({ error: e.status === 413 ? 'That request is too large.' : 'That request was not understood.' }, e.status || 400); }
  if (typeof body.code !== 'string' || !body.code.trim()) return json({ error: 'Enter the access code.' }, 400);
  if (codeMatches(body.code, cfg.code)) { limiter.ok(ip); return json({ ok: true }, 200, { cookies: [sessionCookie(makeToken(cfg.code, now), isSecure(req))] }); }
  limiter.fail(ip, now);
  await loginDelay();                                                 // a wrong code costs the guesser a moment
  const after = limiter.retryAfter(ip, Date.now());
  return after ? lockedOut(after) : json({ error: 'That code is not right. Check it and try again.' }, 401);
}
