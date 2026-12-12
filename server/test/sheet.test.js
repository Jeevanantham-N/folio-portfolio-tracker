// Reading your numbers from a Google Sheet, with data/My_Investments.xlsx as the backup.
// Nothing here touches the internet: Google is pretended, so every failure can be made to happen on purpose.
//   1. the link          2. the download        3. the loader (edits an AI assistant can make)
//   4. safe or not?      5. which data is used, and when Google is (not) asked again
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseSheetLink, downloadSheet, compare, judge, summary, SheetError } from '../sheet.js';
import { parseWorkbook, parseDate } from '../data.js';
import { createDataSource } from '../source.js';
import { readSheetLink } from '../google-sheet-link.js';
import { setFetch, setSleep, resetGates } from '../http.js';
import { ROOT, FIXTURE, fixtureBytes, variant, readBook, buildBook, header, col, dataRows, txRow, xlsxResponse, htmlResponse, SIGN_IN_PAGE, SHEET_ID, SHEET_LINK, EXPORT_URL, HEADER_ROW } from './helpers.js';

process.env.PRICE_NO_DOTENV = '1';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sheet-test-'));
process.chdir(tmp);
const BASE = parseWorkbook(fixtureBytes());                              // your real workbook: 138 transactions, 10 dividends, 14 assets

// ================================================================ 1. the link
test('link: every way of pasting the address of a sheet works, and the download address is always rebuilt by us', () => {
  const ok = [SHEET_LINK, `${SHEET_LINK}#gid=0`, `https://docs.google.com/spreadsheets/d/${SHEET_ID}/`, `https://docs.google.com/spreadsheets/d/${SHEET_ID}`, `https://docs.google.com/spreadsheets/d/${SHEET_ID}/view`,
    `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit?gid=123#gid=123`, `https://docs.google.com/spreadsheets/u/1/d/${SHEET_ID}/edit`, `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=xlsx`,
    `https://docs.google.com/spreadsheets/d/${SHEET_ID}/htmlview`, `docs.google.com/spreadsheets/d/${SHEET_ID}/edit`, SHEET_ID, `  ${SHEET_LINK}  `, `"${SHEET_LINK}"`, `<${SHEET_LINK}>`,
    `# my sheet\n\n${SHEET_LINK}\nhttps://evil.example/second-line-is-ignored`, `${SHEET_LINK}\r\n`, `\uFEFF${SHEET_LINK}`.replace('\uFEFF', '')];
  for (const t of ok) { const p = parseSheetLink(t); assert.equal(p.ok, true, t); assert.equal(p.id, SHEET_ID); assert.equal(p.exportUrl, EXPORT_URL, t); }
  const pub = parseSheetLink('https://docs.google.com/spreadsheets/d/e/2PACX-1vSabcdefghijklmnopqrstuvwxyz0123456789/pubhtml');
  assert.deepEqual([pub.ok, pub.kind, pub.exportUrl], [true, 'published', 'https://docs.google.com/spreadsheets/d/e/2PACX-1vSabcdefghijklmnopqrstuvwxyz0123456789/pub?output=xlsx']);
});
test('link: wrong, empty and hostile input is refused with a plain sentence (and nothing is guessed)', () => {
  const cases = [[undefined, 'missing'], [null, 'missing'], ['', 'missing'], ['   \n  ', 'missing'], ['# only a comment', 'missing'], ['hello world', 'not-a-link'], ['not a link at all', 'not-a-link'],
    [`http://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`, 'not-https'], [`ftp://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`, 'not-https'], [`javascript:alert(1)`, 'not-https'],
    [`https://docs.google.com.evil.example/spreadsheets/d/${SHEET_ID}/edit`, 'not-google'], [`https://evil.example/docs.google.com/spreadsheets/d/${SHEET_ID}`, 'not-google'],
    [`https://docs.google.com@evil.example/spreadsheets/d/${SHEET_ID}/edit`, 'not-google'], [`https://user:pw@docs.google.com/spreadsheets/d/${SHEET_ID}/edit`, 'not-google'],
    [`https://docs.google.com:8443/spreadsheets/d/${SHEET_ID}/edit`, 'not-google'], [`https://127.0.0.1/spreadsheets/d/${SHEET_ID}`, 'not-google'], [`https://localhost/spreadsheets/d/${SHEET_ID}`, 'not-google'],
    [`https://drive.google.com/file/d/${SHEET_ID}/view`, 'drive-link'], [`https://docs.google.com/document/d/${SHEET_ID}/edit`, 'not-a-sheet'], [`https://docs.google.com/forms/d/${SHEET_ID}/edit`, 'not-a-sheet'],
    ['https://docs.google.com/spreadsheets/', 'not-a-sheet'], ['https://docs.google.com/spreadsheets/d/short/edit', 'not-a-sheet'], ['https://docs.google.com/', 'not-a-sheet'],
    [`https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=xlsx&x=${'a'.repeat(2100)}`, 'too-long']];
  for (const [input, code] of cases) { const p = parseSheetLink(input); assert.equal(p.ok, false, String(input).slice(0, 60)); assert.equal(p.code, code, String(input).slice(0, 60)); assert.ok(p.message.length > 10 && p.message.length < 220); assert.ok(!p.message.includes(SHEET_ID)); }
  const sneaky = parseSheetLink(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit?format=csv&redirect=https://evil.example`);
  assert.equal(sneaky.exportUrl, EXPORT_URL, 'whatever is after the id in the pasted link is dropped');
});
test('link: found in the GOOGLE_SHEET_URL setting first, then in data/google-sheet-link.txt (comments and blank lines skipped)', () => {
  const f = path.join(tmp, 'link.txt'); fs.writeFileSync(f, `\uFEFF# comment\n\n  ${SHEET_LINK}  \nsecond line\n`);
  assert.deepEqual(readSheetLink({ env: {}, file: f }), { text: SHEET_LINK, from: 'file' });
  assert.deepEqual(readSheetLink({ env: { GOOGLE_SHEET_URL: ' https://docs.google.com/spreadsheets/d/x ' }, file: f }), { text: 'https://docs.google.com/spreadsheets/d/x', from: 'setting' });
  assert.deepEqual(readSheetLink({ env: { GOOGLE_SHEET_URL: '   ' }, file: f }).from, 'file', 'an empty setting is the same as no setting');
  fs.writeFileSync(f, '# nothing but comments\n#\n'); assert.deepEqual(readSheetLink({ env: {}, file: f }), { text: null, from: null });
  assert.deepEqual(readSheetLink({ env: {}, file: path.join(tmp, 'does-not-exist.txt') }), { text: null, from: null });
  assert.ok(fs.readFileSync(path.join(ROOT, 'data', 'google-sheet-link.txt'), 'utf8').startsWith('#'), 'the link file starts with instructions (put your link on a line of its own below them)');
  const other = path.join(tmp, 'other-link.txt'); fs.writeFileSync(other, `${SHEET_LINK}\n`);
  assert.deepEqual(readSheetLink({ env: { GOOGLE_SHEET_LINK_FILE: other } }), { text: SHEET_LINK, from: 'file' }, 'GOOGLE_SHEET_LINK_FILE points at another file');
});

// ================================================================ 2. the download
const net = (handler) => { const calls = []; setFetch(async (url, opts) => { calls.push({ url: String(url), opts }); return handler(String(url), calls.length); }); return calls; };
const quiet = () => { setSleep(async () => {}); resetGates(); };
const failing = (fn, code) => assert.rejects(fn, (e) => { assert.ok(e instanceof SheetError, `expected a SheetError, got ${e?.name}: ${e?.message}`); assert.equal(e.code, code, e.message); assert.ok(!e.message.includes(SHEET_ID) && !(e.hint || '').includes(SHEET_ID), 'the sheet id must never appear in a message'); assert.ok(e.message.length < 200); return true; });
test('download: a shared sheet comes back as .xlsx bytes (asked politely: one address, a browser name, nothing else)', async () => {
  quiet(); const calls = net(() => xlsxResponse(fixtureBytes()));
  const { bytes } = await downloadSheet(EXPORT_URL);
  assert.ok(bytes.equals(fixtureBytes())); assert.equal(calls.length, 1); assert.equal(calls[0].url, EXPORT_URL);
  assert.match(calls[0].opts.headers['User-Agent'], /Mozilla/);
  assert.ok(!('Authorization' in calls[0].opts.headers) && !('Cookie' in calls[0].opts.headers), 'no credentials are ever sent');
  setFetch();
});
test('download: every way Google can say no becomes a plain sentence with what to do about it', async () => {
  quiet();
  const cases = [['private sheet (HTTP 403)', () => htmlResponse('Forbidden', 403), 'not-shared'], ['private sheet (HTTP 401)', () => htmlResponse('x', 401), 'not-shared'],
    ['private sheet (a sign-in page with HTTP 200)', () => htmlResponse(SIGN_IN_PAGE), 'not-shared'], ['wrong link or deleted (404)', () => htmlResponse('Not found', 404), 'not-found'],
    ['too many requests (429)', () => htmlResponse('slow down', 429), 'rate-limit'], ['Google is broken (500)', () => htmlResponse('oops', 500), 'google-error'], ['Google is broken (503)', () => htmlResponse('oops', 503), 'google-error'],
    ['an HTML page that is not a sign-in page', () => htmlResponse('<html><body>Hello</body></html>'), 'not-xlsx'], ['plain text', () => new Response('just text'), 'not-xlsx'],
    ['an empty file', () => new Response(new Uint8Array(0), { status: 200 }), 'empty'], ['a CSV instead of a spreadsheet', () => new Response('date,asset\n2026-01-01,BTC\n'), 'not-xlsx'],
    ['the file is declared far too big', () => xlsxResponse(fixtureBytes(), 200, { 'content-length': String(50 * 1024 * 1024) }), 'too-big'],
    ['the file turns out far too big while downloading', () => new Response(new ReadableStream({ start(c) { c.enqueue(Buffer.concat([Buffer.from('PK'), Buffer.alloc(9 * 1024 * 1024)])); c.close(); } }), { status: 200 }), 'too-big'],
    ['no internet from the server', () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); }, 'network'],
    ['a company proxy breaks the certificate', () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'SELF_SIGNED_CERT_IN_CHAIN' } }); }, 'network'],
    ['Google does not answer in time', () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); }, 'timeout']];
  for (const [name, h, code] of cases) { net(h); await failing(() => downloadSheet(EXPORT_URL), code); }
  setFetch();
});
test('download: a rate limit or a hiccup is retried once; a refusal (403/404) is not retried at all', async () => {
  quiet();
  let c = net((u, n) => (n === 1 ? htmlResponse('slow', 429) : xlsxResponse(fixtureBytes()))); assert.ok((await downloadSheet(EXPORT_URL)).bytes.length > 1000); assert.equal(c.length, 2);
  c = net((u, n) => (n === 1 ? htmlResponse('oops', 503) : xlsxResponse(fixtureBytes()))); await downloadSheet(EXPORT_URL); assert.equal(c.length, 2);
  c = net(() => htmlResponse('no', 403)); await failing(() => downloadSheet(EXPORT_URL), 'not-shared'); assert.equal(c.length, 1);
  c = net(() => htmlResponse('gone', 404)); await failing(() => downloadSheet(EXPORT_URL), 'not-found'); assert.equal(c.length, 1);
  setFetch();
});

// ================================================================ 3. the loader: edits an AI assistant can make
const load = (bytes) => parseWorkbook(bytes);
const errorsOf = (d) => d.issues.filter((i) => i.level === 'error');
test('loader: your workbook read from bytes gives the same 138 / 10 / 14 as from the file, with no problems', () => {
  assert.deepEqual(summary(BASE), { transactions: 138, dividends: 10, assets: 14 }); assert.equal(BASE.issues.length, 0); assert.equal(BASE.meta.size, fixtureBytes().length);
  for (const junk of ['<html>not a sheet</html>', 'date,asset\n2026-01-01,BTC\n', 'just words', '']) assert.throws(() => parseWorkbook(Buffer.from(junk), { requireZip: true }), /not a readable spreadsheet/, `downloaded bytes must be an .xlsx: ${junk.slice(0, 20)}`);
});
test('loader: header names in other capitals or with spaces still work; a renamed or deleted column is reported, never guessed', () => {
  const caps = load(variant((b) => { const h = b.Transactions[HEADER_ROW]; b.Transactions[HEADER_ROW] = h.map((x) => (x ? x[0].toUpperCase() + x.slice(1) : x)).map((x) => (x === 'Inr_amount' ? 'INR Amount' : x)); b.Assets[HEADER_ROW] = b.Assets[HEADER_ROW].map((x) => (x === 'price_source' ? 'Price Source' : x)); }));
  assert.deepEqual(summary(caps), summary(BASE)); assert.equal(caps.issues.length, 0); assert.equal(caps.assets[0].priceSource, BASE.assets[0].priceSource);
  const noCol = load(variant((b) => { const i = col(b, 'Transactions', 'quantity'); b.Transactions[HEADER_ROW][i] = 'units'; }));
  assert.equal(noCol.transactions.length, 0); assert.ok(noCol.issues.some((i) => i.kind === 'structure' && /"quantity"/.test(i.text)), JSON.stringify(noCol.issues[0]));
  const noTab = load(variant((b) => { delete b.Transactions; })); assert.ok(noTab.issues.some((i) => i.kind === 'structure' && /"Transactions" tab is missing/.test(i.text)));
  const noAssets = load(variant((b) => { delete b.Assets; })); assert.ok(noAssets.issues.some((i) => i.kind === 'structure'));
  const renamed = load(variant((b) => { b.Trades = b.Transactions; delete b.Transactions; })); assert.equal(renamed.transactions.length, 0); assert.ok(renamed.issues.some((i) => i.kind === 'structure'));
  const noDiv = load(variant((b) => { delete b.Dividends; })); assert.equal(noDiv.dividends.length, 0); assert.equal(noDiv.issues.filter((i) => i.kind === 'structure').length, 0, 'a missing Dividends tab alone is not a structure problem (the backup check catches the lost rows)');
  const upper = load(variant((b) => { b.TRANSACTIONS = b.Transactions; delete b.Transactions; })); assert.equal(upper.transactions.length, 138, 'tab names are matched ignoring capitals');
});
test('dates: real dates, serial numbers and the usual text forms are read; impossible or month-first dates are refused, never guessed', () => {
  const good = { '2026-12-31': '2026-12-31', '2026-1-5': '2026-01-05', '2026-12-31T10:00:00Z': '2026-12-31', '31/12/2026': '2026-12-31', '5.3.2025': '2025-03-05', '31-Dec-2026': '2026-12-31', '7 March 2025': '2025-03-07', '7 Mar 2025': '2025-03-07', ' 07-Mar-2025 ': '2025-03-07', 46022: '2025-12-31', 46022.75: '2025-12-31', '29/02/2028': '2028-02-29' };
  for (const [i, o] of Object.entries(good)) assert.equal(parseDate(/^\d+(\.\d+)?$/.test(i) ? Number(i) : i), o, i);
  for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '31/04/2026', '29/02/2027', '12/31/2026', '13/13/2026', '32/01/2026', 'garbage', '2026', 'Dec 2026', 5, 99999999, -3, '7 Smarch 2025', NaN]) assert.ok(Number.isNaN(parseDate(bad)), String(bad));
  for (const empty of [null, undefined, '']) assert.equal(parseDate(empty), null);
  const mixed = load(variant((b) => { const d = col(b, 'Transactions', 'date'); dataRows(b, 'Transactions')[0][d] = '12/31/2026'; dataRows(b, 'Transactions')[1][d] = '2026-02-30'; dataRows(b, 'Transactions')[2][d] = '7 March 2025'; }));
  assert.equal(mixed.transactions.length, 136); assert.equal(errorsOf(mixed).length, 2); assert.ok(errorsOf(mixed).every((e) => /date is missing or not a date/.test(e.text) && e.row > 4));
});
test('loader: other things Gemini does - extra blank rows, a duplicated row, text numbers, a stray row of notes, lower-case types', () => {
  const d = load(variant((b) => {
    const t = b.Transactions; const rows = dataRows(b, 'Transactions');
    rows.push(rows[0].slice());                                                      // the same row (same ref) pasted twice
    rows.push(txRow('2026-12-09', 'BTC', 'buy', '0.0001', '₹ 1,000.50', 'GEM-1'));  // lower case type, numbers typed as text with a rupee sign and a comma
    rows.push(txRow(null, null, null, null, null, null, {}));                        // an empty looking row
    rows.push([null, null, null, null, null, null, null, null, null, null, 'a stray note typed under the table']);
    t.length = HEADER_ROW + 1; for (const r of rows) t.push(r);
  }));
  assert.equal(d.transactions.length, 139); assert.ok(d.issues.some((i) => i.level === 'warn' && /already used in row/.test(i.text)), 'the duplicate is ignored and reported');
  const added = d.transactions.find((t) => t.ref === 'GEM-1'); assert.deepEqual([added.type, added.quantity, added.amount], ['BUY', 0.0001, 1000.5]);
});

// ================================================================ 4. safe or not?
const judged = (fn, o) => judge(load(variant(fn)), BASE, o);
test('judge: your own sheet, a sheet with new rows and a sheet with edited values are all safe', () => {
  assert.equal(judge(BASE, BASE).ok, true); assert.equal(judge(BASE, BASE).compare.identical, true);
  const more = judged((b) => { dataRows(b, 'Transactions'); b.Transactions.push(txRow('2026-12-09', 'BTC', 'BUY', 0.0001, 500, 'NEW-1')); b.Transactions.push(txRow('2026-12-09', 'ETH', 'BUY', 0.001, 300, 'NEW-2')); });
  assert.equal(more.ok, true); assert.deepEqual([more.compare.addedTotal, more.compare.missingTotal, more.compare.changedTotal], [2, 0, 0]);
  const edited = judged((b) => { const r = dataRows(b, 'Transactions')[10]; r[col(b, 'Transactions', 'amount')] += 1; });
  assert.equal(edited.ok, true); assert.equal(edited.compare.changedTotal, 1); assert.match(edited.compare.changedExamples[0], /\(amount\)/); assert.match(edited.warnings.join(' '), /differ from your backup/);
});
test('judge: records that disappeared are NOT safe - the sheet is refused and the message says which ones', () => {
  const lost = judged((b) => { b.Transactions.splice(HEADER_ROW + 1 + 20, 3); });
  assert.deepEqual([lost.ok, lost.code], [false, 'lost-data']); assert.equal(lost.compare.missingTotal, 3); assert.equal(lost.compare.missingExamples.length, 3);
  assert.match(lost.message, /missing 3 records that your backup has/); assert.match(lost.hint, /Version history/);
  const lostDiv = judged((b) => { b.Dividends.splice(HEADER_ROW + 1, 2); }); assert.equal(lostDiv.code, 'lost-data'); assert.equal(lostDiv.compare.missing.dividends, 2);
  const lostAsset = judged((b) => { const i = col(b, 'Assets', 'asset'); b.Assets.splice(HEADER_ROW + 1 + 2, 1); }); assert.equal(lostAsset.code === 'lost-data' || lostAsset.code === 'unreadable-rows', true);
  assert.equal(judged((b) => { delete b.Dividends; }).code, 'lost-data', 'a deleted Dividends tab is caught by the backup check');
  assert.equal(judged((b) => { const r = dataRows(b, 'Transactions'); r.splice(0, r.length - 1); b.Transactions.length = HEADER_ROW + 1; b.Transactions.push(r[0]); }).code, 'lost-data', 'a sheet reduced to a single row');
  const ok = judged((b) => { b.Transactions.splice(HEADER_ROW + 1 + 20, 3); }, { allowRemovals: true }); assert.equal(ok.ok, true, 'removals you accepted on purpose are allowed');
  assert.ok(!JSON.stringify(lost).includes(SHEET_ID));
});
test('judge: a broken layout, an empty sheet or too many unreadable rows are refused', () => {
  const noTab = judged((b) => { delete b.Transactions; }); assert.deepEqual([noTab.ok, noTab.code], [false, 'structure']); assert.match(noTab.message, /no longer has the expected layout/);
  assert.equal(judged((b) => { b.Transactions[HEADER_ROW][col(b, 'Transactions', 'amount')] = 'money'; }).code, 'structure');
  const empty = judge(load(buildBook({ Transactions: [[], [], [], ['date', 'asset', 'type', 'quantity', 'amount']], Dividends: [[], [], [], ['date', 'type', 'amount']], Assets: [[], [], [], ['asset']] })), BASE); assert.equal(empty.code, 'empty');
  const noBackup = judge(load(buildBook({ Transactions: [[], [], [], ['date', 'asset', 'type', 'quantity', 'amount']], Dividends: [[], [], [], ['date', 'type', 'amount']], Assets: [[], [], [], ['asset']] })), null); assert.equal(noBackup.code, 'empty', 'with no backup to compare, an empty sheet is still refused');
  const wiped = judge(load(buildBook({ Transactions: [], Dividends: [], Assets: [] })), BASE); assert.equal(wiped.code, 'structure', 'tabs wiped completely (headers too) is a layout problem');
  const messy = judged((b) => { const d = col(b, 'Transactions', 'date'); dataRows(b, 'Transactions').slice(30, 60).forEach((r) => { r[d] = 'sometime in May'; }); });
  assert.equal(messy.code, 'unreadable-rows'); assert.match(messy.message, /30 rows in the sheet cannot be read/);
  const few = judged((b) => { const d = col(b, 'Transactions', 'date'); dataRows(b, 'Transactions').slice(30, 33).forEach((r) => { r[d] = 'sometime in May'; }); });
  assert.equal(few.ok, false, '3 unreadable rows also remove records the backup has'); const fewOk = judged((b) => { const d = col(b, 'Transactions', 'date'); dataRows(b, 'Transactions').slice(30, 33).forEach((r) => { r[d] = 'sometime in May'; }); }, { allowRemovals: true });
  assert.equal(fewOk.ok, true); assert.match(fewOk.warnings.join(' '), /3 rows in the sheet could not be read and were skipped/);
});
test('compare: new, missing and changed records are counted per kind; rows without a ref are matched by their values', () => {
  const noRef = load(variant((b) => { const r = dataRows(b, 'Transactions'), i = col(b, 'Transactions', 'ref'); r[5][i] = null; }));
  const c1 = compare(noRef, BASE); assert.equal(c1.missing.transactions, 1); assert.equal(c1.added.transactions, 1, 'the same trade without its ref looks like one removed and one added, so it is flagged for a look');
  const a = load(variant((b) => { b.Transactions.push(txRow('2026-12-09', 'BTC', 'BUY', 0.0001, 500, null)); })), c2 = compare(a, BASE); assert.equal(c2.added.transactions, 1); assert.equal(c2.missingTotal, 0);
  const same = compare(BASE, BASE); assert.deepEqual([same.addedTotal, same.missingTotal, same.changedTotal, same.identical], [0, 0, 0, true]);
});

// ================================================================ 5. which data is used, and when Google is (not) asked again
const BAD_LINK = 'https://example.com/not-google';
function makeSource(o = {}) {
  const t = { now: 1_800_000_000_000 }, files = { backup: path.join(tmp, `backup-${Math.random().toString(36).slice(2)}.xlsx`) };
  fs.writeFileSync(files.backup, o.backupBytes ?? fixtureBytes());
  const calls = []; let next = async () => ({ bytes: fixtureBytes() });
  const download = async (url) => { calls.push(url); await Promise.resolve(); return next(url); };
  const src = createDataSource({ link: 'link' in o ? o.link : SHEET_LINK, backupFile: files.backup, download, now: () => t.now, ...o.opts });
  return { src, t, calls, files, set: (fn) => { next = fn; }, tick: (ms) => { t.now += ms; } };
}
const withSheet = (fn) => async () => ({ bytes: variant(fn) });
test('source: the sheet is used when it is safe; Google is asked once a minute at most, and a refresh at most every 5 seconds', async () => {
  const s = makeSource(); let r = await s.src.get();
  assert.equal(r.info.source, 'google'); assert.equal(r.info.reason, null); assert.equal(r.data.transactions.length, 138); assert.equal(s.calls.length, 1); assert.equal(s.calls[0], EXPORT_URL);
  assert.deepEqual([r.info.sheetReadAt, r.info.compare.identical, r.info.backup.transactions], [new Date(s.t.now).toISOString(), true, 138]);
  s.tick(30_000); await s.src.get(); assert.equal(s.calls.length, 1, 'inside the minute: no new download');
  s.tick(2_000); await s.src.get({ force: true }); assert.equal(s.calls.length, 2, 'pressing refresh looks again (the last look was 32 seconds ago)');
  s.tick(2_000); await s.src.get({ force: true }); assert.equal(s.calls.length, 2, 'pressing refresh again within 5 seconds of the last look does nothing');
  s.tick(5_000); await s.src.get({ force: true }); assert.equal(s.calls.length, 3, 'refresh after 5 seconds looks again');
  s.tick(61_000); await s.src.get(); assert.equal(s.calls.length, 4, 'after a minute it looks again by itself');
  s.set(withSheet((b) => { b.Transactions.push(txRow('2026-12-09', 'BTC', 'BUY', 0.0001, 500, 'NEW-1')); })); s.tick(61_000); r = await s.src.get();
  assert.equal(r.data.transactions.length, 139); assert.equal(r.info.compare.added.transactions, 1); assert.equal(r.info.source, 'google');
});
test('source: five requests at the same moment share one download', async () => {
  const s = makeSource(); const rs = await Promise.all([1, 2, 3, 4, 5].map(() => s.src.get({ force: true })));
  assert.equal(s.calls.length, 1); assert.ok(rs.every((r) => r.info.source === 'google' && r.data === rs[0].data));
});
test('source: Google cannot be reached - the last good copy is kept (and says so); with none, the backup is used', async () => {
  const s = makeSource(); s.set(async () => { throw new SheetError('network', 'The website could not reach Google.', 'It will try again by itself.'); });
  let r = await s.src.get(); assert.equal(r.info.source, 'backup'); assert.equal(r.info.reason.code, 'network'); assert.equal(r.data.transactions.length, 138); assert.equal(r.info.sheetReadAt, null);
  s.tick(5_000); await s.src.get(); assert.equal(s.calls.length, 1, 'a failed attempt is not repeated for 15 seconds, so a broken sheet is not hammered');
  s.tick(11_000); s.set(withSheet((b) => { b.Transactions.push(txRow('2026-12-09', 'BTC', 'BUY', 0.0001, 500, 'NEW-1')); })); r = await s.src.get(); assert.equal(r.info.source, 'google'); assert.equal(r.data.transactions.length, 139);
  s.tick(61_000); s.set(async () => { throw new SheetError('timeout', 'Google took too long to send the sheet.', null); }); r = await s.src.get();
  assert.equal(r.info.source, 'google-cached'); assert.equal(r.data.transactions.length, 139, 'the newer copy is kept, not thrown away for the older backup'); assert.equal(r.info.reason.code, 'timeout'); assert.ok(r.info.sheetReadAt);
});
test('source: private sheet, wrong link and unreadable downloads all fall back to the backup with the reason', async () => {
  for (const [dl, code] of [[async () => { throw new SheetError('not-shared', 'The sheet is private.', 'Share it.'); }, 'not-shared'], [async () => ({ bytes: Buffer.from('PK-but-not-really-a-zip') }), 'unreadable'], [async () => ({ bytes: Buffer.from('<html>hi</html>') }), 'unreadable'], [async () => ({ bytes: Buffer.from('date,asset\n2026-01-01,BTC\n') }), 'unreadable'], [async () => { throw new Error(`boom ${EXPORT_URL}`); }, 'unreadable']]) {
    const s = makeSource(); s.set(dl); const r = await s.src.get(); assert.equal(r.info.source, 'backup', code); assert.equal(r.info.reason.code, code); assert.equal(r.data.transactions.length, 138);
    assert.ok(!JSON.stringify(r.info).includes(SHEET_ID), 'the id never appears in what the page is told');
  }
  for (const link of [BAD_LINK, 'nonsense', `https://docs.google.com/document/d/${SHEET_ID}/edit`]) { const s = makeSource({ link }); const r = await s.src.get(); assert.equal(r.info.source, 'backup'); assert.equal(r.info.linkSet, true); assert.ok(r.info.reason.message); assert.equal(s.calls.length, 0, 'a bad link is never fetched'); }
});
test('source: a sheet that lost records is refused (backup used) - and a copy that was good a minute ago is kept instead of the older backup', async () => {
  const s = makeSource({ backupBytes: variant((b) => { b.Transactions.push(txRow('2026-12-01', 'BTC', 'BUY', 0.0001, 500, 'ONLY-IN-BACKUP')); }) }); s.set(withSheet(() => {}));
  let r = await s.src.get(); assert.equal(r.info.source, 'backup'); assert.equal(r.info.reason.code, 'lost-data'); assert.equal(r.data.transactions.length, 139, 'nothing is lost: the backup is shown'); assert.match(r.info.reason.message, /missing 1 record/); assert.equal(r.info.compare.missingTotal, 1);
  const t = makeSource(); await t.src.get(); t.tick(61_000); t.set(withSheet((b) => { b.Transactions.splice(HEADER_ROW + 1, 40); })); r = await t.src.get();
  assert.equal(r.info.source, 'google-cached'); assert.equal(r.info.reason.code, 'lost-data'); assert.equal(r.data.transactions.length, 138, 'the last good copy, with all 138 records');
  t.tick(61_000); t.set(withSheet(() => {})); r = await t.src.get(); assert.equal(r.info.source, 'google'); assert.equal(r.info.reason, null, 'once the sheet is fixed the notice goes away by itself');
  const allow = makeSource({ opts: { allowRemovals: true } }); allow.set(withSheet((b) => { b.Transactions.splice(HEADER_ROW + 1, 40); })); r = await allow.src.get(); assert.equal(r.info.source, 'google'); assert.equal(r.data.transactions.length, 98);
});
test('source: no link means the file, exactly as before - and the file problems are reported as before', async () => {
  const s = makeSource({ link: null }); let r = await s.src.get(); assert.deepEqual([r.info.source, r.info.linkSet, r.info.reason], ['file', false, null]); assert.equal(s.calls.length, 0);
  fs.writeFileSync(s.files.backup, 'this is not a workbook'); r = await s.src.get(); assert.match(r.info.notice, /Could not read .* - showing the last version that could be read/); assert.equal(r.data.transactions.length, 138);
  const fresh = makeSource({ link: null }); fs.writeFileSync(fresh.files.backup, 'garbage'); await assert.rejects(() => fresh.src.get(), /Could not read/);
  const gone = makeSource({ link: null }); fs.unlinkSync(gone.files.backup); await assert.rejects(() => gone.src.get(), /Could not read/);
  const both = makeSource(); both.set(async () => { throw new SheetError('network', 'The website could not reach Google.', null); }); fs.unlinkSync(both.files.backup); await assert.rejects(() => both.src.get(), /could not reach Google/);
});

// ================================================================ the real thing: compute() with your real workbook, in its own process
function realCompute(link, handlerSource, extraEnv = {}) {
  const script = `
    process.env.PRICE_MODE ||= 'live'; process.env.PRICE_NO_DOTENV = '1';
    const { setFetch, setSleep } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'server/http.js')).href)}); setSleep(async () => {});
    const sheetCalls = []; const handle = ${handlerSource};
    setFetch(async (url) => { const u = String(url); if (u.startsWith('https://docs.google.com/')) { sheetCalls.push(u); return handle(u); } throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); });
    const m = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'server/index.js')).href)});
    const r = await m.compute(true), r2 = await m.compute(false);
    console.log(JSON.stringify({ file: r.file, src: r.dataSource.source, reason: r.dataSource.reason?.code ?? null, tx: r.transactions.length, cats: r.categories.length, issues: r.issues.map((i) => i.text).slice(0, 3), calls: sheetCalls.length, again: r2.dataSource.source, hasLink: JSON.stringify(r).includes(${JSON.stringify(SHEET_ID)}) }));`;
  const noLinkFile = path.join(tmp, 'empty-link.txt'); fs.writeFileSync(noLinkFile, '# nothing\n');
  const env = { ...process.env, DATA_FILE: FIXTURE, GOOGLE_SHEET_LINK_FILE: noLinkFile, ...extraEnv }; if (link) env.GOOGLE_SHEET_URL = link; else delete env.GOOGLE_SHEET_URL;      // never your real link file
  const scriptFile = path.join(tmp, `child-${process.hrtime.bigint()}.mjs`); fs.writeFileSync(scriptFile, script);      // a file, not a command-line argument: the embedded workbook is far too long for one (Linux ~128 KB, Windows ~32 KB)
  const r = spawnSync(process.execPath, [scriptFile], { cwd: tmp, env, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
}
test('compute(): with a link set the website shows the sheet; without one, the file; Google is asked once; the link never reaches the page', () => {
  const extra = variant((b) => { b.Transactions.push(txRow('2026-12-09', 'BTC', 'BUY', 0.0001, 500, 'NEW-1')); });
  const withSheet = realCompute(SHEET_LINK, `(u) => new Response(Buffer.from(${JSON.stringify(extra.toString('base64'))}, 'base64'), { status: 200 })`);
  assert.deepEqual([withSheet.src, withSheet.file.name, withSheet.tx, withSheet.cats, withSheet.calls, withSheet.again, withSheet.hasLink], ['google', 'Google Sheet', 139, 5, 1, 'google', false]);
  const sheetDown = realCompute(SHEET_LINK, `(u) => new Response('no', { status: 403 })`);
  assert.deepEqual([sheetDown.src, sheetDown.reason, sheetDown.file.name, sheetDown.tx], ['backup', 'not-shared', 'My_Investments.xlsx', 138]);
  const noLink = realCompute(null, `(u) => { throw new Error('must not be called'); }`); assert.deepEqual([noLink.src, noLink.calls, noLink.tx], ['file', 0, 138]);
  const demo = realCompute(SHEET_LINK, `(u) => { throw new Error('must not be called'); }`, { PRICE_MODE: 'demo' }); assert.equal(demo.calls, 0, 'demo mode never talks to Google');
});
