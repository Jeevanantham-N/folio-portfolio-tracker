// The access code: the shared code (netlify/shared/auth.mjs) and the three functions that use it (portfolio, login, logout).
// No internet and no Netlify needed. It checks what is under your control: the right code opens the site, nothing else does, you are not asked
// again on a device you already signed in, every failure is clear and safe, and a visitor who is not signed in causes no work at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.js';

const CODE = 'maple-river-tiger-sun';
const priv = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-test-'));
Object.assign(process.env, { PRICE_MODE: 'demo', PRICE_NO_DOTENV: '1', ACCESS_CODE: CODE, LOGIN_DELAY_MS: '0', TMPDIR: priv, TEMP: priv, TMP: priv });
delete process.env.GOOGLE_SHEET_URL; delete process.env.DATA_FILE;
process.chdir(priv);
const noLink = path.join(priv, 'no-link.txt'); fs.writeFileSync(noLink, '# no link\n'); process.env.GOOGLE_SHEET_LINK_FILE = noLink;      // these tests never read your real link
const embed = spawnSync(process.execPath, [path.join(ROOT, 'netlify', 'embed-workbook.mjs')], { cwd: ROOT, encoding: 'utf8' });     // exactly what the Netlify build does
assert.equal(embed.status, 0, embed.stderr);

const A = await import(pathToFileURL(path.join(ROOT, 'netlify/shared/auth.mjs')).href);
const portfolio = (await import(pathToFileURL(path.join(ROOT, 'netlify/functions/portfolio.mjs')).href)).default;
const login = (await import(pathToFileURL(path.join(ROOT, 'netlify/functions/login.mjs')).href)).default;
const logout = (await import(pathToFileURL(path.join(ROOT, 'netlify/functions/logout.mjs')).href)).default;

const url = (p, https = true) => `${https ? 'https' : 'http'}://site.test${p}`;
const get = (p = '/api/portfolio', headers = {}, method = 'GET') => portfolio(new Request(url(p), { method, headers }));
const post = (fn, body, headers = {}, p = '/api/login') => fn(new Request(url(p), { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }));
const cookieOf = (res) => { const c = res.headers.getSetCookie().find((x) => x.startsWith(`${A.COOKIE_NAME}=`)); return c ? c.split(';')[0] : null; };
const rawCookie = (res) => res.headers.getSetCookie().find((x) => x.startsWith(`${A.COOKIE_NAME}=`)) || null;
const withCookie = (token) => ({ cookie: `${A.COOKIE_NAME}=${token}` });
const ip = (() => { let n = 0; return () => ({ 'x-nf-client-connection-ip': `203.0.113.${++n}` }); })();      // every test is its own visitor, so the guess limit never crosses tests
const DAY = 86400000, good = () => A.makeToken(CODE);

// ================================================================ the code
test('code settings: missing, blank, too short, too long, quoted, padded - and a message never repeats the code', () => {
  const r = (v) => A.readConfig({ ACCESS_CODE: v });
  for (const v of [undefined, '', '   ', null, '""', "''", '" "']) { const c = r(v); assert.equal(c.ok, false, String(v)); assert.equal(c.reason, 'missing'); }
  assert.equal(r('1234567').reason, 'short'); assert.equal(r('12345678').ok, true); assert.equal(r('x'.repeat(201)).reason, 'long'); assert.equal(r('x'.repeat(200)).ok, true);
  assert.equal(r('  maple-river-tiger-sun  ').code, CODE); assert.equal(r('"maple-river-tiger-sun"').code, CODE); assert.equal(r("'maple-river-tiger-sun'").code, CODE);
  assert.equal(r('"maple-river').code, '"maple-river', 'only a matching pair of quotes is removed');
  assert.ok(!JSON.stringify([r('q7!zk-w'), r('x'.repeat(240))]).includes('q7!zk'), 'a message never repeats the code');
});
test('code check: only the exact code opens; spaces and full-width characters are forgiven; nothing else', () => {
  const m = (x) => A.codeMatches(x, CODE);
  assert.equal(m(CODE), true); assert.equal(m(`  ${CODE} `), true); assert.equal(m(`${CODE}\n`), true); assert.equal(m('ｍａｐｌｅ－ｒｉｖｅｒ－ｔｉｇｅｒ－ｓｕｎ'), true);
  for (const bad of ['', ' ', 'Maple-river-tiger-sun', 'maple-river-tiger-su', 'maple-river-tiger-sun!', 'maple river tiger sun', 'x'.repeat(100000), undefined, null, 12345678, [CODE], { code: CODE }, true]) assert.equal(m(bad), false, String(bad).slice(0, 30));
});

// ================================================================ the sign-in stamp
test('stamp: genuine ones are accepted, and carry nothing readable; forged, changed, expired and other-code ones are not', () => {
  const T0 = 1_800_000_000_000, t = A.makeToken(CODE, T0);
  assert.match(t, /^v1\.\d+\.\d+\.[A-Za-z0-9_-]{43}$/); assert.ok(!t.includes('maple') && !t.includes(CODE));
  assert.deepEqual(A.verifyToken(t, CODE, T0 + 1000), { ok: true, renew: false });
  assert.notEqual(A.makeToken(CODE, T0), A.makeToken(`${CODE}x`, T0), 'a different code makes a different stamp');
  assert.equal(A.verifyToken(t, `${CODE}x`, T0 + 1000).ok, false, 'a stamp made with another code is refused: changing the code signs everyone out');
  const [v, iat, exp, sig] = t.split('.');
  for (const bad of [`${v}.${Number(iat) + 1}.${exp}.${sig}`, `${v}.${iat}.${Number(exp) + DAY / 1000}.${sig}`, `${v}.${iat}.${exp}.${sig.slice(0, -1)}${sig.at(-1) === 'A' ? 'B' : 'A'}`, `${v}.${iat}.${exp}.`, `x1.${iat}.${exp}.${sig}`, '', 'junk', 'v1...', t + 'x', `${t}.extra`, ' ' + t, null, undefined, 12345, {}, [t]])
    assert.equal(A.verifyToken(bad, CODE, T0 + 1000).ok, false, String(bad).slice(0, 40));
});
test('stamp ages: fresh is quiet, 3 days old is renewed, 300 days old still opens, over a year old asks again', () => {
  const T0 = 1_800_000_000_000, t = A.makeToken(CODE, T0);
  assert.deepEqual(A.verifyToken(t, CODE, T0 + DAY / 2), { ok: true, renew: false });
  assert.deepEqual(A.verifyToken(t, CODE, T0 + 3 * DAY), { ok: true, renew: true });
  assert.deepEqual(A.verifyToken(t, CODE, T0 + 300 * DAY), { ok: true, renew: true });
  assert.deepEqual(A.verifyToken(t, CODE, T0 + 364 * DAY), { ok: true, renew: true });
  assert.equal(A.verifyToken(t, CODE, T0 + 366 * DAY).ok, false); assert.equal(A.verifyToken(t, CODE, T0 + 366 * DAY).reason, 'expired');
  assert.equal(A.verifyToken(A.makeToken(CODE, T0 + 10 * 60000), CODE, T0).ok, false, 'a stamp from the future is refused');
});

// ================================================================ signing in
test('login: the right code signs this device in for a year - cookie is HttpOnly, SameSite=Strict, Secure on https only, and carries no secrets', async () => {
  const r = await post(login, { code: CODE }, ip()), c = rawCookie(r);
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true });
  assert.match(c, /^pt_session=v1\.\d+\.\d+\.[A-Za-z0-9_-]{43};/); assert.match(c, /Max-Age=31536000/); assert.match(c, /Path=\//); assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Strict/); assert.match(c, /Secure/);
  assert.ok(!c.includes(CODE), 'the code is not in the cookie');
  const plain = rawCookie(await login(new Request(url('/api/login', false), { method: 'POST', headers: { 'content-type': 'application/json', ...ip() }, body: JSON.stringify({ code: CODE }) })));
  assert.ok(!/Secure/.test(plain) && /HttpOnly/.test(plain), 'plain http (testing on your own computer) gets no Secure flag');
  const behindProxy = rawCookie(await login(new Request(url('/api/login', false), { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https', ...ip() }, body: JSON.stringify({ code: CODE }) })));
  assert.match(behindProxy, /Secure/);
  assert.equal(cookieOf(await post(login, { code: `  ${CODE}  ` }, ip())) !== null, true, 'spaces around the code are forgiven');
});
test('login: a wrong, empty or odd code is refused plainly, gets no cookie, and never reveals how close it was', async () => {
  for (const [body, status, msg] of [[{ code: 'wrong-code-here' }, 401, /not right/], [{ code: CODE.slice(0, -1) }, 401, /not right/], [{ code: '' }, 400, /Enter the access code/], [{ code: '   ' }, 400, /Enter/], [{}, 400, /Enter/], [{ code: 12345678 }, 400, /Enter/], [{ code: [CODE] }, 400, /Enter/], [{ code: { a: CODE } }, 400, /Enter/], [{ code: null }, 400, /Enter/], [{ code: true }, 400, /Enter/]]) {
    const r = await post(login, body, ip()), j = await r.json(); assert.equal(r.status, status, JSON.stringify(body)); assert.match(j.error, msg); assert.equal(rawCookie(r), null); assert.ok(!JSON.stringify(j).includes(CODE));
  }
  for (const [raw, status] of [['{', 400], ['', 400], ['not json', 400], ['[]', 400], ['"just a string"', 400], ['null', 400], [JSON.stringify({ code: 'x'.repeat(5000) }), 413]]) { const r = await post(login, raw, ip()); assert.equal(r.status, status, raw.slice(0, 20)); assert.equal(rawCookie(r), null); }
  const huge = await login(new Request(url('/api/login'), { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': '999999', ...ip() }, body: '{}' })); assert.equal(huge.status, 413);
  for (const m of ['GET', 'PUT', 'DELETE', 'PATCH']) { const r = await login(new Request(url('/api/login'), { method: m, headers: ip() })); assert.equal(r.status, 405); assert.equal(r.headers.get('allow'), 'POST'); }
});
test('login: 8 wrong codes lock that visitor out for 15 minutes (even the right code is refused); other visitors are not affected; the lock lifts', async () => {
  const me = ip();
  for (let i = 1; i <= 7; i++) assert.equal((await post(login, { code: `wrong-${i}-wrong` }, me)).status, 401);
  const eighth = await post(login, { code: 'wrong-8-wrong' }, me); assert.equal(eighth.status, 429); assert.match((await eighth.json()).error, /Too many wrong codes\. Please wait 15 minutes/); assert.ok(Number(eighth.headers.get('retry-after')) > 800);
  const right = await post(login, { code: CODE }, me); assert.equal(right.status, 429); assert.equal(rawCookie(right), null, 'locked out: no cookie, even for the right code');
  assert.equal((await post(login, { code: CODE }, ip())).status, 200, 'another visitor is not affected');
  const real = Date.now; Date.now = () => real() + 16 * 60000;
  try { assert.equal((await post(login, { code: CODE }, me)).status, 200, '15 minutes later the right code works again'); } finally { Date.now = real; }
  const you = ip(); for (let i = 0; i < 5; i++) await post(login, { code: `wrong-${i}-wrong` }, you); assert.equal((await post(login, { code: CODE }, you)).status, 200); for (let i = 0; i < 7; i++) assert.equal((await post(login, { code: `again-${i}-wrong` }, you)).status, 401, 'a right code resets the count');
});
test('login and the site when the code is not set up, or cannot be used: nothing opens, and the answer says what to do', async () => {
  const saved = process.env.ACCESS_CODE;
  try {
    for (const v of [undefined, '', '   ', 'q7zk-w9', 'x'.repeat(250)]) {
      if (v === undefined) delete process.env.ACCESS_CODE; else process.env.ACCESS_CODE = v;
      const a = await get('/api/portfolio', { ...withCookie('v1.1.2.' + 'A'.repeat(43)), ...ip() }), b = await post(login, { code: v || 'anything-at-all' }, ip());
      for (const r of [a, b]) { assert.equal(r.status, 503); const j = await r.json(); assert.equal(j.setup, true); assert.ok(['missing', 'short', 'long'].includes(j.reason)); if (v && v.trim().length >= 5) assert.ok(!JSON.stringify(j).includes(v), 'the code is not repeated'); }
    }
  } finally { process.env.ACCESS_CODE = saved; }
});

// ================================================================ the data
test('data: no stamp, a junk stamp, a forged stamp, an expired stamp or a stamp from the old code all get "locked" and no data; a forged one is removed from the browser', async () => {
  const T0 = Date.now();
  for (const [name, headers, clears] of [['none', {}, false], ['junk', withCookie('junk'), true], ['forged', withCookie(`v1.${Math.floor(T0 / 1000)}.${Math.floor(T0 / 1000) + 31536000}.${'A'.repeat(43)}`), true], ['old code', withCookie(A.makeToken('an-older-code-123')), true], ['expired', withCookie(A.makeToken(CODE, T0 - 400 * DAY)), true], ['empty value', { cookie: `${A.COOKIE_NAME}=` }, false], ['other cookies only', { cookie: 'a=1; b=2' }, false]]) {
    const r = await get('/api/portfolio', { ...headers, ...ip() }), j = await r.json();
    assert.equal(r.status, 401, name); assert.deepEqual(j, { locked: true, error: 'Locked' }, name); assert.ok(!('assets' in j));
    assert.equal(/Max-Age=0/.test(rawCookie(r) || ''), clears, `${name}: bad stamp removed`);
  }
});
test('data: a signed-in device gets the portfolio (with the categories and where the numbers came from); a stamp older than a day is renewed quietly', async () => {
  const r = await get('/api/portfolio', { ...withCookie(good()), ...ip() }), j = await r.json();
  assert.equal(r.status, 200); assert.equal(j.protected, true); assert.equal(j.assets.length, 14); assert.equal(j.categories.length, 5); assert.equal(j.dataSource.source, 'file'); assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(rawCookie(r), null, 'a fresh stamp is not re-sent every time');
  const old = await get('/api/portfolio', { ...withCookie(A.makeToken(CODE, Date.now() - 3 * DAY)), ...ip() }); assert.equal(old.status, 200);
  const renewed = rawCookie(old); assert.match(renewed, /^pt_session=v1\./); assert.match(renewed, /Max-Age=31536000/); assert.equal(A.verifyToken(renewed.split(';')[0].split('=')[1], CODE).renew, false);
  const head = await get('/api/portfolio', { ...withCookie(good()), ...ip() }, 'HEAD'); assert.equal(head.status, 200); assert.equal((await head.text()).length, 0);
  assert.equal((await get('/api/portfolio', ip(), 'HEAD')).status, 401, 'HEAD without a stamp is locked too');
  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) { const x = await portfolio(new Request(url('/api/portfolio'), { method: m, headers: { ...withCookie(good()), ...ip() }, body: '{}' })); assert.equal(x.status, 405); assert.equal(x.headers.get('allow'), 'GET, HEAD'); }
  assert.equal((await get('/api/portfolio?force=1', { ...withCookie(good()), ...ip() })).status, 200);
});
test('changing the code signs every device out at once; signing out removes this device\'s stamp', async () => {
  const stamp = good(); assert.equal((await get('/api/portfolio', { ...withCookie(stamp), ...ip() })).status, 200);
  const saved = process.env.ACCESS_CODE; process.env.ACCESS_CODE = 'a-brand-new-code-2027';
  try { assert.equal((await get('/api/portfolio', { ...withCookie(stamp), ...ip() })).status, 401); assert.equal((await post(login, { code: CODE }, ip())).status, 401, 'the old code no longer works'); assert.equal((await post(login, { code: 'a-brand-new-code-2027' }, ip())).status, 200); } finally { process.env.ACCESS_CODE = saved; }
  const out = await post(logout, '', {}, '/api/logout'); assert.equal(out.status, 200); assert.match(rawCookie(out), /Max-Age=0/); assert.match(rawCookie(out), /HttpOnly/); assert.match(rawCookie(out), /Secure/);
  assert.equal((await logout(new Request(url('/api/logout'), { method: 'GET' }))).status, 405, 'a link or an image cannot sign you out');
});

// ================================================================ nothing leaks
test('across every kind of answer: the code and its internals never appear, nothing is cacheable, nothing is open to other websites, nothing is indexed', async () => {
  const answers = [], add = async (r) => answers.push({ status: r.status, headers: [...r.headers.entries()].concat(r.headers.getSetCookie().map((c) => ['set-cookie', c])), body: await r.text() });
  await add(await get('/api/portfolio', ip())); await add(await get('/api/portfolio', { ...withCookie(good()), ...ip() })); await add(await get('/api/portfolio', { cookie: 'pt_session=junk', ...ip() }));
  await add(await post(login, { code: 'wrong-wrong-wrong' }, ip())); await add(await post(login, { code: CODE }, ip())); await add(await post(login, '{', ip())); await add(await post(logout, '', {}, '/api/logout'));
  await add(await get('/api/portfolio', ip(), 'HEAD')); await add(await portfolio(new Request(url('/api/portfolio'), { method: 'POST' })));
  const saved = process.env.ACCESS_CODE; process.env.ACCESS_CODE = '';
  try { await add(await get('/api/portfolio', ip())); await add(await post(login, { code: CODE }, ip())); } finally { process.env.ACCESS_CODE = saved; }
  const key = A.makeToken(CODE).split('.').pop();
  for (const a of answers) {
    const text = JSON.stringify(a); assert.ok(!text.includes(CODE) && !text.includes('maple-river'), 'the code never appears'); assert.ok(!text.includes(key) || a.status === 200, 'no signing material');
    const h = Object.fromEntries(a.headers); assert.equal(h['cache-control'], 'no-store'); assert.ok(!('access-control-allow-origin' in h), 'no cross-site access'); assert.match(h['x-robots-tag'], /noindex/);
  }
  assert.ok(answers.length >= 11);
});
test('a code that cannot be used (too short, too long) is never repeated back in any answer, however the site is asked', async () => {
  const saved = process.env.ACCESS_CODE;
  try {
    for (const secret of ['q7!zk-w', 'long-secret-'.repeat(20)]) {
      process.env.ACCESS_CODE = secret; const out = [];
      for (const r of [await get('/api/portfolio', ip()), await get('/api/portfolio', ip(), 'HEAD'), await post(login, { code: secret }, ip()), await post(login, { code: 'something-else' }, ip()), await post(login, '{', ip()), await get('/api/portfolio', { cookie: 'pt_session=junk', ...ip() })]) out.push(JSON.stringify({ s: r.status, h: [...r.headers.entries()], c: r.headers.getSetCookie(), b: await r.text() }));
      for (const a of out) assert.ok(!a.includes(secret) && !a.includes(secret.slice(0, 6)), `an answer repeats the code: ${a.slice(0, 140)}`);
      assert.equal((await get('/api/portfolio', ip())).status, 503); assert.equal((await post(login, { code: secret }, ip())).status, 503);
    }
  } finally { process.env.ACCESS_CODE = saved; }
});

// ================================================================ a visitor who is not signed in causes no work at all (a separate process: nothing earlier can have warmed anything up)
test('locked requests start nothing: the backup is not unpacked, the server code is not loaded, Google and the price websites are not asked - until you are signed in', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'locked-')), script = `
    import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
    const R = ${JSON.stringify(ROOT)}, calls = []; globalThis.fetch = async (u) => { calls.push(String(u)); throw new TypeError('offline'); };
    const A = await import(pathToFileURL(path.join(R, 'netlify/shared/auth.mjs')).href);
    const portfolio = (await import(pathToFileURL(path.join(R, 'netlify/functions/portfolio.mjs')).href)).default;
    const unpacked = () => fs.existsSync(path.join(process.env.TMPDIR, 'portfolio-tracker', 'My_Investments.xlsx'));
    const ask = (h = {}, m = 'GET') => portfolio(new Request('https://site.test/api/portfolio?force=1', { method: m, headers: h }));
    const locked = [await ask(), await ask({ cookie: 'pt_session=junk' }), await ask({}, 'HEAD'), await ask({ cookie: 'pt_session=' + A.makeToken('another-code-123') })];
    const before = { statuses: locked.map((r) => r.status), dataFile: process.env.DATA_FILE ?? null, hosted: process.env.PORTFOLIO_HOSTED ?? null, unpacked: unpacked(), fetches: calls.length };
    const ok = await ask({ cookie: 'pt_session=' + A.makeToken(${JSON.stringify(CODE)}) });
    const after = { status: ok.status, dataFile: !!process.env.DATA_FILE, hosted: process.env.PORTFOLIO_HOSTED, unpacked: unpacked() };
    console.log(JSON.stringify({ before, after }));`;
  const env = { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir, GOOGLE_SHEET_URL: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd/edit' }; delete env.DATA_FILE; delete env.PORTFOLIO_HOSTED;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, encoding: 'utf8', timeout: 60000, env });
  assert.equal(r.status, 0, r.stderr); const { before, after } = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(before, { statuses: [401, 401, 401, 401], dataFile: null, hosted: null, unpacked: false, fetches: 0 });
  assert.deepEqual(after, { status: 200, dataFile: true, hosted: '1', unpacked: true });
});
