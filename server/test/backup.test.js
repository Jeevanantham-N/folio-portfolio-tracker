// The backup of your Google Sheet in the project folder: when it is replaced, and (more important) when it is NOT.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runBackup } from '../backup.js';
import { SheetError } from '../sheet.js';
import { loadWorkbook } from '../data.js';
import { ROOT, fixtureBytes, variant, buildBook, readBook, txRow, HEADER_ROW, col, dataRows, SHEET_LINK, SHEET_ID } from './helpers.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-test-'));
const fresh = (existing = fixtureBytes()) => { const f = path.join(dir, `b-${Math.random().toString(36).slice(2)}.xlsx`); if (existing) fs.writeFileSync(f, existing); return f; };
const run = (o) => { const logs = []; return runBackup({ link: SHEET_LINK, log: (m) => logs.push(m), ...o }).then((r) => ({ ...r, logs })); };
const serve = (bytes) => async () => ({ bytes });
const added = () => variant((b) => { b.Transactions.push(txRow('2026-12-09', 'BTC', 'BUY', 0.0001, 500, 'NEW-1')); });

test('backup: the first backup is made from the sheet; the saved file reads back with the same numbers', async () => {
  const f = fresh(null), r = await run({ backupFile: f, download: serve(added()) });
  assert.deepEqual([r.code, r.status], [0, 'updated']); assert.match(r.message, /139 transactions/); assert.match(r.message, /first backup/);
  const d = await loadWorkbook(f); assert.equal(d.transactions.length, 139); assert.equal(fs.readdirSync(dir).filter((x) => x.endsWith('.tmp')).length, 0, 'no half-written file is left behind');
});
test('backup: nothing changed in the sheet means the backup file is not touched at all (no needless commits, no needless deploys)', async () => {
  const f = fresh(); const before = fs.statSync(f).mtimeMs; await new Promise((r) => setTimeout(r, 25));
  const r = await run({ backupFile: f, download: serve(variant(() => {})) });          // same data, different bytes (the file is rewritten by the pretend Google)
  assert.deepEqual([r.code, r.status], [0, 'unchanged']); assert.equal(fs.statSync(f).mtimeMs, before); assert.ok(fs.readFileSync(f).equals(fixtureBytes()));
});
test('backup: new rows are added to the backup, and the message says how many', async () => {
  const f = fresh(), r = await run({ backupFile: f, download: serve(added()) });
  assert.deepEqual([r.code, r.status], [0, 'updated']); assert.match(r.message, /1 new, 0 changed/); assert.equal((await loadWorkbook(f)).transactions.length, 139);
  const again = await run({ backupFile: f, download: serve(added()) }); assert.equal(again.status, 'unchanged', 'running it twice changes nothing the second time');
});
test('backup: records that disappeared from the sheet are NOT accepted - the backup stays exactly as it was, and the run fails so you get an e-mail', async () => {
  const f = fresh(), before = fs.readFileSync(f), gone = variant((b) => { b.Transactions.splice(HEADER_ROW + 1 + 10, 4); });
  const r = await run({ backupFile: f, download: serve(gone) });
  assert.deepEqual([r.code, r.status], [2, 'refused']); assert.match(r.message, /Backup NOT changed/); assert.match(r.message, /missing 4 records/); assert.ok(fs.readFileSync(f).equals(before), 'the backup file is byte for byte what it was');
  const forced = await run({ backupFile: f, download: serve(gone), force: true }); assert.deepEqual([forced.code, forced.status], [0, 'updated']); assert.match(forced.message, /4 removed \(accepted\)/); assert.equal((await loadWorkbook(f)).transactions.length, 134);
});
test('backup: a broken sheet never replaces the backup - not even when forced', async () => {
  for (const [name, bytes] of [['a tab is missing', variant((b) => { delete b.Transactions; })], ['a column is renamed', variant((b) => { b.Transactions[HEADER_ROW][col(b, 'Transactions', 'amount')] = 'money'; })],
    ['emptied', buildBook({ Transactions: [[], [], [], ['date', 'asset', 'type', 'quantity', 'amount']], Dividends: [[], [], [], ['date', 'type', 'amount']], Assets: [[], [], [], ['asset']] })],
    ['mostly unreadable rows', variant((b) => { const d = col(b, 'Transactions', 'date'); dataRows(b, 'Transactions').slice(0, 40).forEach((r) => { r[d] = 'soon'; }); })]]) {
    for (const force of [false, true]) { const f = fresh(), r = await run({ backupFile: f, download: serve(bytes), force }); assert.equal(r.code, 1, `${name} (force=${force})`); assert.equal(r.status, 'refused'); assert.ok(fs.readFileSync(f).equals(fixtureBytes())); }
  }
});
test('backup: Google not reachable, a private sheet, a missing or wrong link - all fail clearly and leave the backup alone', async () => {
  const f = fresh(), keep = fs.readFileSync(f);
  for (const dl of [async () => { throw new SheetError('not-shared', 'The sheet is private: Google asked for a sign-in instead of sending it.', 'Share it.'); }, async () => { throw new SheetError('network', 'The website could not reach Google.', null); }, async () => ({ bytes: Buffer.from('not a spreadsheet') })]) {
    const r = await run({ backupFile: f, download: dl }); assert.deepEqual([r.code, r.status], [1, 'failed']); assert.match(r.message, /Could not read the Google Sheet/); assert.ok(!r.message.includes(SHEET_ID));
  }
  for (const link of [undefined, '', 'nonsense', 'https://example.com/x']) { const r = await run({ link, backupFile: f, download: async () => { throw new Error('must not be called'); } }); assert.deepEqual([r.code, r.status], [1, 'failed']); assert.match(r.message, /No usable Google Sheet link/); }
  assert.ok(fs.readFileSync(f).equals(keep));
});
test('backup --check: looks and reports, never writes', async () => {
  const f = fresh(), keep = fs.readFileSync(f); const r = await run({ backupFile: f, download: serve(added()), check: true });
  assert.deepEqual([r.code, r.status], [0, 'checked']); assert.match(r.message, /1 new, 0 changed, 0 missing/); assert.ok(fs.readFileSync(f).equals(keep));
  const lost = await run({ backupFile: f, download: serve(variant((b) => { b.Transactions.splice(HEADER_ROW + 1, 2); })), check: true }); assert.equal(lost.code, 2);
  const noBackup = await run({ backupFile: fresh(null), download: serve(added()), check: true }); assert.match(noBackup.message, /no backup yet/); assert.equal(fs.existsSync(path.join(dir, 'never')), false);
});
test('backup: if the saved copy would not read back the same, the old backup is kept (both when the file is damaged and when it is readable but different)', async () => {
  const orig = fs.writeFileSync, fewer = variant((b) => { b.Transactions.splice(HEADER_ROW + 1, 5); });
  for (const damaged of [Buffer.from('damaged on the way to the disk'), fewer]) {
    const f = fresh(), keep = fs.readFileSync(f);
    fs.writeFileSync = (p, d, ...rest) => (String(p).endsWith('.tmp') ? orig(p, damaged, ...rest) : orig(p, d, ...rest));
    try { const r = await run({ backupFile: f, download: serve(added()) }); assert.deepEqual([r.code, r.status], [1, 'failed']); assert.match(r.message, /Backup NOT changed/); } finally { fs.writeFileSync = orig; }
    assert.ok(fs.readFileSync(f).equals(keep), 'the old backup is untouched'); assert.equal(fs.readdirSync(dir).filter((x) => x.endsWith('.tmp')).length, 0, 'no leftover temporary file');
  }
});
test('the command npm run backup / npm run check:sheet: unknown options and a missing link end with a clear message and a failing exit code', () => {
  const noLink = path.join(dir, 'no-link.txt'); fs.writeFileSync(noLink, '# nothing here\n');
  const env = { ...process.env, GOOGLE_SHEET_LINK_FILE: noLink }; delete env.GOOGLE_SHEET_URL;                  // never reads your real link file
  const a = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'backup-sheet.mjs'), '--check'], { cwd: ROOT, env, encoding: 'utf8' });
  assert.equal(a.status, 1); assert.match(a.stdout, /No usable Google Sheet link/); assert.match(a.stdout, /data\/google-sheet-link\.txt/);
  const b = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'backup-sheet.mjs'), '--frce'], { cwd: ROOT, env, encoding: 'utf8' });
  assert.equal(b.status, 1); assert.match(b.stderr, /Unknown option: --frce/);
  const c = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'backup-sheet.mjs'), '--check'], { cwd: ROOT, env: { ...env, GOOGLE_SHEET_URL: 'https://example.com/nope' }, encoding: 'utf8' });
  assert.equal(c.status, 1); assert.match(c.stdout, /not a Google Sheets link/);
});
