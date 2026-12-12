// Reading your numbers from a Google Sheet.
//   parseSheetLink  - turns whatever you pasted into the one download address we are willing to call (always rebuilt by us, never the pasted text)
//   downloadSheet   - fetches the sheet as an .xlsx file: size-capped, and every way Google can say no is turned into a plain sentence
//   compare / judge - is the downloaded sheet safe to use, compared with your backup? (it is NOT when records have disappeared)
// The link and the sheet's id never appear in any message this file produces.
import { http } from './http.js';

const ID = /^[A-Za-z0-9_-]{20,}$/;
const MAX_BYTES = 8 * 1024 * 1024;

export class SheetError extends Error {
  constructor(code, message, hint = null) { super(message); this.name = 'SheetError'; this.code = code; this.hint = hint; }
}
const reasonOf = (e) => (e instanceof SheetError ? { code: e.code, message: e.message, hint: e.hint }
  : { code: 'unreadable', message: String(e?.message || e).replace(/https?:\/\/\S+/g, '').slice(0, 220), hint: 'Open the sheet in Google Sheets and check that the Transactions, Dividends and Assets tabs are still there.' });
export { reasonOf };

// ---------------------------------------------------------------- the link
/** Accepts the address from the browser (edit / view / share links), a "published to the web" address, or just the id. */
export function parseSheetLink(input) {
  const bad = (code, message) => ({ ok: false, code, message });
  if (input == null) return bad('missing', 'No Google Sheet link has been set.');
  const line = String(input).split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  if (!line) return bad('missing', 'No Google Sheet link has been set.');
  const text = line.replace(/^["'<]+|["'>]+$/g, '').trim();
  if (text.length > 2000) return bad('too-long', 'The Google Sheet link is far too long to be a real link.');
  if (ID.test(text)) return { ok: true, kind: 'sheet', id: text, exportUrl: `https://docs.google.com/spreadsheets/d/${text}/export?format=xlsx` };
  let u;
  try { u = new URL(/^docs\.google\.com\//i.test(text) ? `https://${text}` : text); } catch { return bad('not-a-link', 'That is not a web address. Paste the link from your browser\'s address bar while the Google Sheet is open.'); }
  if (u.protocol !== 'https:') return bad('not-https', 'The link must start with https://');
  if (u.username || u.password || u.port) return bad('not-google', 'That is not a Google Sheets link.');
  if (u.hostname.toLowerCase() !== 'docs.google.com') {
    if (/^drive\.google\.com$/i.test(u.hostname)) return bad('drive-link', 'That is a Google Drive file link. Open the sheet in Google Sheets and copy the address from the browser instead.');
    return bad('not-google', 'That is not a Google Sheets link (it should start with https://docs.google.com/spreadsheets/).');
  }
  let m;
  if ((m = u.pathname.match(/^\/spreadsheets\/d\/e\/([A-Za-z0-9_-]{20,})(?:\/|$)/))) return { ok: true, kind: 'published', id: m[1], exportUrl: `https://docs.google.com/spreadsheets/d/e/${m[1]}/pub?output=xlsx` };
  if ((m = u.pathname.match(/^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)(?:\/|$)/))) {
    if (!ID.test(m[1])) return bad('not-a-sheet', 'The sheet id in that link looks incomplete. Copy the whole address from the browser.');
    return { ok: true, kind: 'sheet', id: m[1], exportUrl: `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=xlsx` };
  }
  if (/^\/(document|presentation|forms|drawings)\//.test(u.pathname)) return bad('not-a-sheet', 'That is a Google Docs, Slides or Forms link, not a Google Sheet.');
  return bad('not-a-sheet', 'That link does not point to a Google Sheet. It should look like https://docs.google.com/spreadsheets/d/…/edit');
}

// ---------------------------------------------------------------- the download
const SHARE_HINT = 'In Google Sheets choose Share, then General access: "Anyone with the link", role Viewer.';
function fromHttp(e) {
  switch (e?.kind) {
    case 'blocked': return new SheetError('not-shared', 'Google would not let the website read the sheet.', SHARE_HINT);
    case 'not-found': return new SheetError('not-found', 'Google says this sheet does not exist (a wrong link, or the sheet was deleted).', 'Check the link, and that the sheet is still in your Google Drive.');
    case 'rate-limit': return new SheetError('rate-limit', 'Google asked the website to slow down.', 'It will try again by itself in a minute.');
    case 'timeout': return new SheetError('timeout', 'Google took too long to send the sheet.', 'It will try again by itself.');
    case 'network': case 'tls': return new SheetError('network', 'The website could not reach Google.', 'It will try again by itself.');
    default: return new SheetError('google-error', 'Google could not provide the sheet right now.', 'It will try again by itself.');
  }
}
async function readCapped(res, max) {
  const declared = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > max) throw new SheetError('too-big', 'The sheet is far larger than a portfolio sheet should be.', 'Check that the link points to the right sheet.');
  if (res.body?.getReader) {
    const reader = res.body.getReader(), parts = []; let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) { try { await reader.cancel(); } catch { /* already closed */ } throw new SheetError('too-big', 'The sheet is far larger than a portfolio sheet should be.', 'Check that the link points to the right sheet.'); }
      parts.push(Buffer.from(value));
    }
    return Buffer.concat(parts);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > max) throw new SheetError('too-big', 'The sheet is far larger than a portfolio sheet should be.', 'Check that the link points to the right sheet.');
  return buf;
}
/** Downloads the sheet as .xlsx bytes. Throws SheetError (with a plain sentence and a hint) for every way it can go wrong. */
export async function downloadSheet(exportUrl, { maxBytes = MAX_BYTES, timeout = 25000, tries = 2 } = {}) {
  let res;
  try { res = await http(exportUrl, { timeout, tries, headers: { Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,*/*;q=0.5' } }); }
  catch (e) { throw fromHttp(e); }
  const bytes = await readCapped(res, maxBytes);
  if (bytes.length === 0) throw new SheetError('empty', 'Google sent an empty file.', 'It will try again by itself.');
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) {                       // an .xlsx is a zip file and starts with "PK"; a sign-in page is HTML
    const head = bytes.subarray(0, 4000).toString('utf8');
    if (/accounts\.google\.com|ServiceLogin|Sign in|identifier/i.test(head)) throw new SheetError('not-shared', 'The sheet is private: Google asked for a sign-in instead of sending it.', SHARE_HINT);
    throw new SheetError('not-xlsx', 'Google answered with something that is not a spreadsheet.', 'Check that the link points to a Google Sheet.');
  }
  return { bytes };
}

// ---------------------------------------------------------------- comparing with the backup
const s2 = (v) => (v == null ? '' : String(v));
const TX = { key: (t) => (t.ref ? `ref:${t.ref}` : `row:${t.date}|${t.asset}|${t.type}|${t.quantity}|${t.amount}`), fields: ['date', 'asset', 'type', 'quantity', 'amount', 'fee', 'inrAmount'], label: (t) => `${t.date} ${t.type} ${t.asset}` };
const DV = { key: (d) => (d.ref ? `ref:${d.ref}` : `row:${d.date}|${d.asset}|${d.type}|${d.amount}`), fields: ['date', 'asset', 'type', 'amount', 'tax', 'currency'], label: (d) => `${d.date} ${d.type.toLowerCase()}${d.asset ? ` ${d.asset}` : ''}` };
const AS = { key: (a) => a.id, fields: ['name', 'class', 'account', 'currency', 'priceSource', 'code'], label: (a) => `asset ${a.id}` };
const canon = (o, fields) => fields.map((f) => s2(o[f])).join('|');
function diffKind(listNow, listThen, k) {
  const then = new Map(listThen.map((x) => [k.key(x), x])), now = new Map(listNow.map((x) => [k.key(x), x]));
  const added = [], missing = [], changed = [];
  for (const [key, x] of now) { const y = then.get(key); if (!y) added.push(k.label(x)); else if (canon(x, k.fields) !== canon(y, k.fields)) changed.push(`${k.label(x)} (${k.fields.filter((f) => s2(x[f]) !== s2(y[f])).join(', ')})`); }
  for (const [key, y] of then) if (!now.has(key)) missing.push(k.label(y));
  return { added, missing, changed };
}
/** What changed between the sheet and the backup: records added, records MISSING (the dangerous one) and records edited. */
export function compare(live, backup) {
  const parts = { transactions: diffKind(live.transactions, backup.transactions, TX), dividends: diffKind(live.dividends, backup.dividends, DV), assets: diffKind(live.assets, backup.assets, AS) };
  const sum = (f) => Object.fromEntries(Object.entries(parts).map(([n, p]) => [n, p[f].length]));
  const total = (f) => Object.values(parts).reduce((s, p) => s + p[f].length, 0);
  const first = (f, n = 5) => Object.values(parts).flatMap((p) => p[f]).slice(0, n);
  return { added: sum('added'), missing: sum('missing'), changed: sum('changed'), addedTotal: total('added'), missingTotal: total('missing'), changedTotal: total('changed'),
    missingExamples: first('missing'), changedExamples: first('changed'), identical: total('added') + total('missing') + total('changed') === 0 };
}
export const summary = (d) => ({ transactions: d.transactions.length, dividends: d.dividends.length, assets: d.assets.length });

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
/**
 * Is this downloaded sheet safe to show? { ok, code, message, hint, details, compare, warnings }.
 * Refused when: a tab or column is missing, it is empty, too many rows cannot be read, or records that are in your backup have disappeared.
 */
export function judge(live, backup, { allowRemovals = false } = {}) {
  const cmp = backup ? compare(live, backup) : null;
  const refuse = (code, message, hint, details = []) => ({ ok: false, code, message, hint, details, compare: cmp, warnings: [] });
  const structure = live.issues.find((i) => i.kind === 'structure');
  if (structure) return refuse('structure', `The sheet no longer has the expected layout. ${structure.text}.`, 'Gemini may have renamed or deleted a tab or a column header. Use Google Sheets "Version history" to go back to the last good version.');
  if (live.assets.length === 0 || live.transactions.length === 0) return refuse('empty', `The sheet has ${live.transactions.length === 0 ? 'no transactions' : 'no assets'} that can be read.`, 'Check the sheet, or restore an earlier version from File, Version history.');
  const rowErrors = live.issues.filter((i) => i.level === 'error' && i.row != null).length, rows = live.transactions.length + rowErrors;
  if (rowErrors > Math.max(5, Math.ceil(rows * 0.1))) return refuse('unreadable-rows', `${plural(rowErrors, 'row')} in the sheet cannot be read (wrong dates, types or numbers).`, 'Open the Status page for the list of rows, or restore an earlier version of the sheet.', live.issues.filter((i) => i.level === 'error').slice(0, 5).map((i) => i.text));
  if (cmp && cmp.missingTotal > 0 && !allowRemovals) {
    return refuse('lost-data', `The sheet is missing ${plural(cmp.missingTotal, 'record')} that your backup has (${cmp.missingExamples.slice(0, 3).join('; ')}${cmp.missingTotal > 3 ? '; …' : ''}).`,
      'Restore them from Google Sheets "Version history". If you removed them on purpose, refresh the backup and accept the removal (see GOOGLE-SHEET.md).', cmp.missingExamples);
  }
  const warnings = [];
  if (rowErrors) warnings.push(`${plural(rowErrors, 'row')} in the sheet could not be read and were skipped.`);
  if (cmp?.changedTotal) warnings.push(`${plural(cmp.changedTotal, 'record')} differ from your backup: ${cmp.changedExamples.slice(0, 2).join('; ')}${cmp.changedTotal > 2 ? '; …' : ''}.`);
  return { ok: true, code: 'ok', message: null, hint: null, details: [], compare: cmp, warnings };
}
