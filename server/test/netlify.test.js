// Deployment checks. They cannot talk to Netlify or GitHub, so they check everything under your control:
//   1. netlify.toml agrees with the rest of the project   2. the build step that packs your backup and the link (and when it refuses to build)
//   3. the function, called the way Netlify calls it       4. the GitHub job that backs up your sheet       5. the project files
// Works on Windows, macOS and Linux. Needs no internet (demo prices).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT, fixtureBytes, variant, SHEET_LINK, SHEET_ID, xlsxResponse } from './helpers.js';

process.env.PRICE_NO_DOTENV = '1';
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const toml = read('netlify.toml'), pkg = JSON.parse(read('package.json'));
const EMBED = path.join(ROOT, 'netlify', 'embed-workbook.mjs'), BACKUP = path.join(ROOT, 'data', 'My_Investments.xlsx'), CODE = 'maple-river-tiger-sun';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-test-'));
process.chdir(tmp);
// the function imports the backup that the Netlify build packs: make it the same way the build does (never with your real link)
const NO_LINK = path.join(tmp, 'no-link.txt'); fs.writeFileSync(NO_LINK, '# no link\n'); process.env.GOOGLE_SHEET_LINK_FILE = NO_LINK; delete process.env.GOOGLE_SHEET_URL;
assert.equal(spawnSync(process.execPath, [path.join(ROOT, 'netlify', 'embed-workbook.mjs')], { cwd: ROOT, encoding: 'utf8' }).status, 0);

// ---------------------------------------------------------------- 1. netlify.toml agrees with the project
test('toml: the publish folder is exactly where Vite writes the website; the build command builds it and then packs the backup', () => {
  assert.match(read('web/vite.config.js'), /outDir:\s*'dist'/); assert.match(read('web/vite.config.js'), /root\s*=\s*fileURLToPath\(new URL\('\.', import\.meta\.url\)\)/);
  assert.match(toml, /^\s*publish\s*=\s*"web\/dist"\s*$/m); assert.ok(pkg.scripts.build.includes('vite build'));
  assert.equal(toml.match(/^\s*command\s*=\s*"([^"]+)"/m)[1], 'npm run build && node netlify/embed-workbook.mjs'); assert.ok(fs.existsSync(EMBED));
  assert.match(toml, /^\s*functions\s*=\s*"netlify\/functions"\s*$/m); assert.deepEqual(fs.readdirSync(path.join(ROOT, 'netlify', 'functions')).sort(), ['login.mjs', 'logout.mjs', 'portfolio.mjs'], 'any other file here would be deployed as a function');
  for (const f of ['portfolio', 'login', 'logout']) { assert.match(read(`netlify/functions/${f}.mjs`), /export default async function handler\(/); assert.doesNotMatch(read(`netlify/functions/${f}.mjs`), /export const config/, 'no custom path: the redirects route the addresses'); }
});
function rules() { return [...toml.matchAll(/\[\[redirects\]\]([\s\S]*?)(?=\n\[|$)/g)].map((m) => ({ from: m[1].match(/from\s*=\s*"([^"]+)"/)[1], to: m[1].match(/to\s*=\s*"([^"]+)"/)[1], status: Number(m[1].match(/status\s*=\s*(\d+)/)[1]), force: /force\s*=\s*true/.test(m[1]) })); }
function route(url, files = []) {                                   // Netlify: top to bottom, first match wins; "force" also beats real files, otherwise a real file wins
  const p = new URL(url, 'https://site.test').pathname;
  for (const r of rules()) { const hit = r.from.endsWith('/*') ? p.startsWith(r.from.slice(0, -1)) : p === r.from; if (!hit) continue; if (!r.force && files.includes(p)) return `file ${p}`; return `${r.status} ${r.to}`; }
  return files.includes(p) ? `file ${p}` : '404';
}
test('toml: routing - the three API addresses go to their functions, every page of the app opens index.html, real files are served as files', () => {
  const files = ['/index.html', '/assets/index-abc123.js', '/assets/index-abc123.css', '/favicon.svg'];
  assert.equal(route('/api/portfolio', files), '200 /.netlify/functions/portfolio'); assert.equal(route('/api/portfolio?force=1', files), '200 /.netlify/functions/portfolio');
  assert.equal(route('/api/login', files), '200 /.netlify/functions/login'); assert.equal(route('/api/logout', files), '200 /.netlify/functions/logout');
  for (const page of ['/', '/categories', '/categories/', '/transactions', '/status', '/asset/BTC', '/asset/CANARA-LARGECAP', '/something/unknown']) assert.equal(route(page, files), '200 /index.html', page);
  assert.equal(route('/assets/index-abc123.js', files), 'file /assets/index-abc123.js');
  assert.deepEqual(rules().map((r) => [r.from, r.force]), [['/api/portfolio', true], ['/api/login', true], ['/api/logout', true], ['/*', false]], 'the catch-all comes last');
});
test('toml: every package the code imports is installed from package.json and kept as a package; Node is new enough; privacy headers are set', () => {
  const dirs = ['server', 'netlify/functions', 'netlify/shared', 'netlify', 'scripts'], files = dirs.flatMap((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => /\.m?js$/.test(f)).map((f) => `${d}/${f}`));
  const bare = new Set(); for (const f of files) for (const m of read(f).matchAll(/(?:from|import\()\s*'([^'.][^']*)'/g)) if (!m[1].startsWith('node:')) bare.add(m[1].split('/')[0]);
  assert.deepEqual([...bare].sort(), ['express', 'xlsx']); for (const b of bare) assert.ok(pkg.dependencies?.[b], `${b} must be in "dependencies"`);
  assert.deepEqual(toml.match(/external_node_modules\s*=\s*\[([^\]]*)\]/)[1].split(',').map((s) => s.trim().replace(/"/g, '')).filter(Boolean).sort(), [...bare].sort());
  assert.ok(Number(toml.match(/NODE_VERSION\s*=\s*"(\d+)"/)[1]) >= 20); assert.match(toml, /for\s*=\s*"\/\*"/); assert.match(toml, /X-Robots-Tag\s*=\s*"noindex, nofollow"/);
});

// ---------------------------------------------------------------- 2. the build step
const out = path.join(tmp, 'embed-out.mjs');
const runEmbed = (env = {}) => spawnSync(process.execPath, [EMBED], { cwd: ROOT, env: { ...process.env, WORKBOOK_EMBED_OUT: out, ...env }, encoding: 'utf8' });
const mkfile = (name, data) => { const f = path.join(tmp, name); fs.writeFileSync(f, data); return f; };
test('build step: packs your backup byte for byte, and says whether a Google link was found', async () => {
  delete process.env.GOOGLE_SHEET_URL;
  const r = runEmbed({ GOOGLE_SHEET_URL: '', GOOGLE_SHEET_LINK_FILE: mkfile('none.txt', '# nothing\n') }); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Packed the backup data\/My_Investments\.xlsx/); assert.match(r.stdout, /none set, so the site will read the backup only/);
  const m = await import(pathToFileURL(out).href + `?a=${Math.random()}`);
  assert.ok(Buffer.from(m.WORKBOOK_BASE64, 'base64').equals(fs.readFileSync(BACKUP))); assert.equal(m.WORKBOOK_NAME, 'My_Investments.xlsx'); assert.equal(m.SHEET_LINK, ''); assert.match(m.WORKBOOK_FINGERPRINT, /^[0-9a-f]{12}$/); assert.ok(!Number.isNaN(Date.parse(m.WORKBOOK_MODIFIED)));
});
test('build step: a link in data/google-sheet-link.txt is packed in; a link in the Netlify setting is checked but NOT copied into code', async () => {
  const f = mkfile('link.txt', `# my sheet\n${SHEET_LINK}\n`);
  let r = runEmbed({ GOOGLE_SHEET_URL: '', GOOGLE_SHEET_LINK_FILE: f }); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /found \(data\/google-sheet-link\.txt\) and valid/);
  assert.equal((await import(pathToFileURL(out).href + `?b=${Math.random()}`)).SHEET_LINK, SHEET_LINK);
  r = runEmbed({ GOOGLE_SHEET_URL: SHEET_LINK, GOOGLE_SHEET_LINK_FILE: mkfile('none2.txt', '') }); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /GOOGLE_SHEET_URL setting\) and valid/);
  assert.equal((await import(pathToFileURL(out).href + `?c=${Math.random()}`)).SHEET_LINK, '', 'a link kept in a setting is not written into the generated code');
  assert.ok(!fs.readFileSync(out, 'utf8').includes(SHEET_ID));
});
test('build step: STOPS the build with a plain message for a bad link, a bad or missing backup, or a second workbook copy - and never damages an earlier good file', () => {
  const keep = '// good copy from an earlier build\n'; fs.writeFileSync(out, keep);
  const none = mkfile('none3.txt', '');
  const cases = [['link: not a Google link (file)', { GOOGLE_SHEET_LINK_FILE: mkfile('l1.txt', 'https://example.com/sheet\n'), GOOGLE_SHEET_URL: '' }, /Google Sheet link in data\/google-sheet-link\.txt is not usable.*not a Google Sheets link/],
    ['link: a Docs link (file)', { GOOGLE_SHEET_LINK_FILE: mkfile('l2.txt', `https://docs.google.com/document/d/${SHEET_ID}/edit\n`), GOOGLE_SHEET_URL: '' }, /not usable.*Docs, Slides or Forms/],
    ['link: a typo in the setting', { GOOGLE_SHEET_URL: 'htps://docs.google.com/x', GOOGLE_SHEET_LINK_FILE: none }, /in the GOOGLE_SHEET_URL setting is not usable/],
    ['backup missing', { DATA_FILE: path.join(tmp, 'nope.xlsx'), GOOGLE_SHEET_LINK_FILE: none, GOOGLE_SHEET_URL: '' }, /cannot find .*BACKUP of the sheet/],
    ['backup empty', { DATA_FILE: mkfile('empty.xlsx', ''), GOOGLE_SHEET_LINK_FILE: none, GOOGLE_SHEET_URL: '' }, /is empty/],
    ['backup is a CSV saved as .xlsx', { DATA_FILE: mkfile('fake.xlsx', 'date,asset\n2026-01-01,BTC\n'), GOOGLE_SHEET_LINK_FILE: none, GOOGLE_SHEET_URL: '' }, /is not an \.xlsx file/],
    ['backup is a Git LFS pointer', { DATA_FILE: mkfile('lfs.xlsx', 'version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 29110\n'), GOOGLE_SHEET_LINK_FILE: none, GOOGLE_SHEET_URL: '' }, /is not an \.xlsx file/],
    ['backup is an old .xls', { DATA_FILE: mkfile('old.xlsx', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])), GOOGLE_SHEET_LINK_FILE: none, GOOGLE_SHEET_URL: '' }, /is not an \.xlsx file/],
    ['backup is a folder', { DATA_FILE: tmp, GOOGLE_SHEET_LINK_FILE: none, GOOGLE_SHEET_URL: '' }, /is not a file/],
    ['backup is far too big', { DATA_FILE: mkfile('big.xlsx', Buffer.concat([Buffer.from('PK'), Buffer.alloc(3.2 * 1024 * 1024)])), GOOGLE_SHEET_LINK_FILE: none, GOOGLE_SHEET_URL: '' }, /far bigger/]];
  for (const [name, env, msg] of cases) { const r = runEmbed(env); assert.equal(r.status, 1, name); assert.match(r.stderr, /Netlify build stopped:/, name); assert.match(r.stderr, msg, name); assert.equal(fs.readFileSync(out, 'utf8'), keep, `${name}: an earlier good file is left alone`); }
  const proj = fs.mkdtempSync(path.join(tmp, 'proj-')); fs.mkdirSync(path.join(proj, 'data')); fs.writeFileSync(path.join(proj, 'data', 'My_Investments.xlsx'), fixtureBytes()); fs.writeFileSync(path.join(proj, 'data', 'My_Investments (1).xlsx'), fixtureBytes());
  const twin = runEmbed({ DATA_FILE: path.join(proj, 'data', 'My_Investments.xlsx'), GOOGLE_SHEET_LINK_FILE: none, GOOGLE_SHEET_URL: '' }); assert.equal(twin.status, 1); assert.match(twin.stderr, /another workbook next to the backup \(My_Investments \(1\)\.xlsx\)/);
  assert.ok(!fs.existsSync(`${out}.tmp`), 'no half-written file left behind');
});

// ---------------------------------------------------------------- 3. the function
const GENERATED = path.join(ROOT, 'netlify', 'lib', 'workbook.generated.mjs');
test('function: signed in, it answers with your data in the same shape as the normal server; the page can tell it is the protected copy', async () => {
  const proc = spawnSync(process.execPath, ['--input-type=module', '-e', `
    process.env.PRICE_MODE = 'demo'; process.env.PRICE_NO_DOTENV = '1'; process.env.ACCESS_CODE = ${JSON.stringify(CODE)};
    const A = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'netlify/shared/auth.mjs')).href)});
    const fn = (await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'netlify/functions/portfolio.mjs')).href)})).default;
    const h = { cookie: 'pt_session=' + A.makeToken(${JSON.stringify(CODE)}) };
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => fn(new Request('https://x/api/portfolio', { headers: h }))));
    const b = await rs[0].json();
    console.log(JSON.stringify({ statuses: rs.map((r) => r.status), protectedFlag: b.protected, assets: b.assets.length, tx: b.transactions.length, cats: b.categories.length, src: b.dataSource.source, fields: ['total', 'categories', 'allocation', 'assets', 'history', 'fx', 'issues', 'statementChecks', 'generatedAt', 'today', 'dataSource', 'file'].filter((k) => !(k in b)), bad: /NaN|Infinity/.test(JSON.stringify(b)) }));`],
    { cwd: tmp, encoding: 'utf8', env: (() => { const d = fs.mkdtempSync(path.join(tmp, 'p-')); return { ...process.env, TMPDIR: d, TEMP: d, TMP: d, GOOGLE_SHEET_URL: '' }; })() });
  assert.equal(proc.status, 0, proc.stderr); const o = JSON.parse(proc.stdout.trim().split('\n').pop());
  assert.deepEqual(o, { statuses: [200, 200, 200, 200, 200], protectedFlag: true, assets: 14, tx: 138, cats: 5, src: 'file', fields: [], bad: false });
});
const childFn = (body, env = {}) => { const dir = fs.mkdtempSync(path.join(tmp, 'c-')); const bodyFile = path.join(dir, 'child.mjs'); fs.writeFileSync(bodyFile, body); const r = spawnSync(process.execPath, [bodyFile], { cwd: dir, encoding: 'utf8', timeout: 60000, env: { ...process.env, ACCESS_CODE: CODE, PRICE_NO_DOTENV: '1', LOGIN_DELAY_MS: '0', TMPDIR: dir, TEMP: dir, TMP: dir, GOOGLE_SHEET_URL: '', ...env } }); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop()); };
const importFn = `const A = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'netlify/shared/auth.mjs')).href)});
  const fn = (await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'netlify/functions/portfolio.mjs')).href)})).default;
  const ask = async (q = '') => { const r = await fn(new Request('https://x/api/portfolio' + q, { headers: { cookie: 'pt_session=' + A.makeToken(${JSON.stringify(CODE)}) } })); return { status: r.status, body: await r.json() }; };`;
test('function: if the price websites hang, the page gets a clear message in time (not a raw 502), and the next request still works', () => {
  const o = childFn(`process.env.PRICE_MODE = 'live';
    const { setFetch, setSleep } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'server/http.js')).href)}); setSleep(async () => {});
    const waiting = []; let released = false; setFetch(() => new Promise((_, rej) => { const f = () => rej(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })); released ? f() : waiting.push(f); }));
    ${importFn}
    process.env.FUNCTION_DEADLINE_MS = '400'; const t0 = Date.now(), first = await ask('?force=1'), ms = Date.now() - t0;
    released = true; waiting.splice(0).forEach((f) => f()); process.env.FUNCTION_DEADLINE_MS = '20000'; const second = await ask();
    console.log(JSON.stringify({ s1: first.status, e1: first.body.error, ms, s2: second.status, prices: [...new Set(second.body.assets.map((a) => a.price.status))] }));`);
  assert.equal(o.s1, 504); assert.match(o.e1, /taking too long/); assert.ok(o.ms < 5000); assert.equal(o.s2, 200); assert.deepEqual(o.prices, ['NONE'], 'every price source was down: the page still opens with "no price" and no invented numbers');
});
test('function: if its temporary copy of the backup disappears or is damaged, the next request puts it back', () => {
  const o = childFn(`process.env.PRICE_MODE = 'demo'; import fs from 'node:fs'; import path from 'node:path';
    ${importFn}
    const file = path.join(process.env.TMPDIR, 'portfolio-tracker', 'My_Investments.xlsx'), out = { first: (await ask()).status, exists: fs.existsSync(file) };
    fs.rmSync(file); out.afterDelete = (await ask()).status; out.restored = fs.existsSync(file);
    fs.writeFileSync(file, 'junk'); out.afterDamage = (await ask()).status; out.size = fs.statSync(file).size; console.log(JSON.stringify(out));`);
  assert.deepEqual(o, { first: 200, exists: true, afterDelete: 200, restored: true, afterDamage: 200, size: fs.statSync(BACKUP).size });
});
test('function with a Google Sheet: the live sheet is shown; if Google says no, the backup is shown with the reason; the link itself never reaches the page', () => {
  const sheet = variant((b) => { b.Transactions.push([ '2026-12-09', 'BTC', 'BUY', 0.0001, 500, 0, 'ZebPay', 'NEW-1', 'test', null, null ]); });
  const o = childFn(`process.env.PRICE_MODE = 'live';
    const { setFetch, setSleep } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'server/http.js')).href)}); setSleep(async () => {});
    let mode = 'ok'; setFetch(async (u) => { u = String(u); if (u.startsWith('https://docs.google.com/')) return mode === 'ok' ? new Response(Buffer.from(${JSON.stringify(sheet.toString('base64'))}, 'base64'), { status: 200 }) : new Response('no', { status: 403 }); throw Object.assign(new TypeError('x'), { cause: { code: 'ENOTFOUND' } }); });
    ${importFn}
    const a = await ask(); mode = 'private'; Date.now = ((o) => () => o() + 70000)(Date.now); const b = await ask('?force=1');      // a minute later
    console.log(JSON.stringify({ a: [a.status, a.body.dataSource.source, a.body.transactions.length, a.body.file.name], b: [b.status, b.body.dataSource.source, b.body.dataSource.reason?.code, b.body.transactions.length], leak: JSON.stringify([a.body, b.body]).includes(${JSON.stringify(SHEET_ID)}) }));`, { GOOGLE_SHEET_URL: SHEET_LINK });
  assert.deepEqual(o.a, [200, 'google', 139, 'Google Sheet']); assert.deepEqual(o.b.slice(0, 3), [200, 'google-cached', 'not-shared']); assert.equal(o.b[3], 139, 'the copy read a moment ago is kept'); assert.equal(o.leak, false);
});
test('function: the live sheet still works when the embedded backup is damaged (and the site says the backup could not be read)', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'dmg-')), gen = path.join(dir, 'gen.mjs');
  fs.writeFileSync(gen, `export const WORKBOOK_NAME = 'My_Investments.xlsx'; export const WORKBOOK_MODIFIED = 'not a date'; export const WORKBOOK_FINGERPRINT = 'x'; export const SHEET_LINK = ''; export const WORKBOOK_BASE64 = ${JSON.stringify(Buffer.from('this is not a spreadsheet').toString('base64'))};`);
  const src = read('netlify/functions/portfolio.mjs').replace("'../lib/workbook.generated.mjs'", JSON.stringify(pathToFileURL(gen).href)).replace("'../shared/auth.mjs'", JSON.stringify(pathToFileURL(path.join(ROOT, 'netlify/shared/auth.mjs')).href)).replace("'../../server/index.js'", JSON.stringify(pathToFileURL(path.join(ROOT, 'server/index.js')).href));
  const fnFile = path.join(dir, 'fn.mjs'); fs.writeFileSync(fnFile, src);
  const body = (link) => `process.env.PRICE_MODE = 'live';
    const { setFetch, setSleep } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'server/http.js')).href)}); setSleep(async () => {});
    setFetch(async (u) => { u = String(u); if (u.startsWith('https://docs.google.com/')) return new Response(Buffer.from(${JSON.stringify(fixtureBytes().toString('base64'))}, 'base64'), { status: 200 }); throw Object.assign(new TypeError('x'), { cause: { code: 'ENOTFOUND' } }); });
    const A = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'netlify/shared/auth.mjs')).href)}); const fn = (await import(${JSON.stringify(pathToFileURL(fnFile).href)})).default;
    const r = await fn(new Request('https://x/api/portfolio', { headers: { cookie: 'pt_session=' + A.makeToken(${JSON.stringify(CODE)}) } })), b = await r.json();
    console.log(JSON.stringify({ status: r.status, src: b.dataSource?.source, error: b.error ?? null, notice: (b.issues || []).some((i) => /Could not read/.test(i.text)) }));`;
  assert.deepEqual(childFn(body(), { GOOGLE_SHEET_URL: SHEET_LINK }), { status: 200, src: 'google', error: null, notice: true });
  const none = childFn(body(), {}); assert.equal(none.status, 500); assert.match(none.error, /Could not read My_Investments\.xlsx/, 'no link and no readable backup: a plain message, not a crash');
});

// ---------------------------------------------------------------- 4. the GitHub job that backs up your sheet
const wf = read('.github/workflows/backup-sheet.yml');
test('workflow: runs daily and on demand, may write to the repository, is serialised, uses the same script as npm run backup', () => {
  assert.match(wf, /schedule:\s*\n\s*- cron: '\d+ \d+ \* \* \*'/); assert.match(wf, /workflow_dispatch:/); assert.match(wf, /accept_removals:[\s\S]*type: boolean[\s\S]*default: false/);
  assert.match(wf, /permissions:\s*\n\s*contents: write/); assert.match(wf, /concurrency:\s*\n\s*group: backup-sheet\s*\n\s*cancel-in-progress: false/);
  assert.match(wf, /actions\/checkout@v4/); assert.match(wf, /actions\/setup-node@v4[\s\S]*node-version: 22/); assert.match(wf, /npm ci --omit=dev/);
  assert.match(wf, /GOOGLE_SHEET_URL: \$\{\{ secrets\.GOOGLE_SHEET_URL \}\}/); assert.match(wf, /run: node scripts\/backup-sheet\.mjs \$\{\{ inputs\.accept_removals && '--force' \|\| '' \}\}/);
  assert.match(wf, /ACCEPT: \$\{\{ inputs\.accept_removals \}\}/); assert.equal(pkg.scripts.backup, 'node scripts/backup-sheet.mjs'); assert.equal(pkg.scripts['check:sheet'], 'node scripts/backup-sheet.mjs --check'); assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'backup-sheet.mjs')));
});
test('workflow: the "save the backup" step commits only when the file changed, only the backup file, and only starts a Netlify deploy when it should (run for real in a throw-away git repository)', (t) => {
  const have = (c, a) => spawnSync(c, a, { encoding: 'utf8' }).status === 0;
  if (!have('git', ['--version']) || !have('bash', ['--version'])) return t.skip('git or bash is not available on this computer');
  const step = wf.match(/- name: Save the backup in GitHub\s*\n\s*env:\s*\n\s*ACCEPT: .*\n\s*run: \|\n((?:\s{10}.*\n?)+)/)[1].replace(/^ {10}/gm, '').replace(/git push/, 'true');   // there is no remote here; everything before the push is real
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-')), sh = (cmd, env = {}) => spawnSync('bash', ['-c', cmd], { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: path.join(repo, '.gitconfig-none'), GIT_CONFIG_SYSTEM: '/dev/null', ...env } });
  const day = (dow) => `date() { if [ "$1" = "-u" ]; then echo ${dow}; else command date "$@"; fi; }\n`;       // pretend it is that day of the week
  assert.equal(sh('git init -q -b main && git config commit.gpgsign false && mkdir -p data && echo one > data/My_Investments.xlsx && echo keep > other.txt && git add -A && git -c user.name=t -c user.email=t@t commit -q -m first').status, 0);
  let r = sh(day(3) + step, { ACCEPT: 'false' }); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Nothing to save/); assert.equal(sh('git log --oneline | wc -l').stdout.trim(), '1');
  const msgs = [];
  for (const [i, [dow, accept]] of [[3, 'false'], [3, ''], [7, 'false'], [3, 'true']].entries()) {
    sh(`echo v${i} > data/My_Investments.xlsx && echo edited${i} > other.txt`); r = sh(day(dow) + step, { ACCEPT: accept }); assert.equal(r.status, 0, r.stderr); msgs.push(sh('git log -1 --format=%s').stdout.trim());
    assert.equal(sh('git show --stat --format= HEAD').stdout.trim().split('\n').length, 2, 'only the backup file is in the commit'); sh('git checkout -- other.txt');
  }
  assert.deepEqual(msgs, ['Back up Google Sheet [skip netlify]', 'Back up Google Sheet [skip netlify]', 'Back up Google Sheet', 'Back up Google Sheet'], 'weekday: no deploy; Sunday: a deploy; removals accepted: a deploy');
  assert.equal(sh('git log --oneline | wc -l').stdout.trim(), '5');
});

// ---------------------------------------------------------------- 5. the project files
test('project files: what must be committed exists, what must not be committed is ignored, and the guide tells the right .gitignore lines', () => {
  for (const f of ['netlify.toml', 'netlify/embed-workbook.mjs', 'netlify/shared/auth.mjs', 'netlify/functions/portfolio.mjs', 'netlify/functions/login.mjs', 'netlify/functions/logout.mjs', '.github/workflows/backup-sheet.yml', 'data/My_Investments.xlsx', 'data/google-sheet-link.txt', 'scripts/backup-sheet.mjs', '.env.example', '.gitignore', 'package-lock.json', 'NETLIFY.md', 'GOOGLE-SHEET.md', 'README.md']) assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} is missing`);
  const ignored = read('.gitignore').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  for (const need of ['node_modules/', 'web/dist/', 'netlify/lib/', '.cache/', '.env']) assert.ok(ignored.includes(need), `${need} must be git-ignored`);
  const hides = (rel, pat) => (pat.startsWith('!') ? false : pat.endsWith('/') ? rel.startsWith(pat) || rel.includes(`/${pat}`) : pat.includes('*') ? new RegExp(`^${pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(rel.split('/').pop()) : rel.split('/').pop() === pat);
  const walk = (d, rel = '') => fs.readdirSync(path.join(d, rel), { withFileTypes: true }).flatMap((e) => (['node_modules', '.git', '.cache', 'netlify/lib', 'web/dist', 'scratch'].includes(path.posix.join(rel, e.name)) ? [] : e.isDirectory() ? walk(d, path.posix.join(rel, e.name)) : [path.posix.join(rel, e.name)]));
  for (const f of walk(ROOT)) if (f !== '.env.example') for (const pat of ignored) assert.ok(!hides(f, pat), `${f} would be hidden by "${pat}" and the deploy would break`);
  assert.ok(fs.existsSync(path.join(ROOT, 'netlify', 'lib', 'workbook.generated.mjs')) ? fs.readdirSync(path.join(ROOT, 'netlify', 'lib')).every((f) => f === 'workbook.generated.mjs') : true);
  const guide = read('NETLIFY.md'); for (const w of ['ACCESS_CODE', 'GOOGLE_SHEET_URL', 'data/google-sheet-link.txt', 'GOOGLE-SHEET.md']) assert.ok(guide.includes(w), `NETLIFY.md should mention ${w}`);
  assert.ok(read('data/google-sheet-link.txt').startsWith('#'), 'the link file starts with instructions');
  const env = read('.env.example'); for (const k of ['GOOGLE_SHEET_URL', 'ACCESS_CODE', 'TIINGO_API_KEY', 'SHEET_ALLOW_REMOVALS']) assert.ok(env.includes(k));
});
