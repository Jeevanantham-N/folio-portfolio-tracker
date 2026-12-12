// POST /api/logout  ->  signs THIS device out (removes its cookie). Other devices stay signed in.
import { clearCookie, isSecure, json } from '../shared/auth.mjs';

export default async function handler(req) {
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405, { headers: { allow: 'POST' } });
  return json({ ok: true }, 200, { cookies: [clearCookie(isSecure(req))] });
}
