// Shared by the tests: your real workbook as a frozen fixture, and a way to make changed copies of it (the kind of damage an AI assistant can do).
import XLSX from 'xlsx';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.join(HERE, '..', '..');
export const FIXTURE = path.join(HERE, 'fixtures', 'My_Investments.xlsx');
export const fixtureBytes = () => fs.readFileSync(FIXTURE);

/** { SheetName: [[row], [row], ...] } for every tab. */
export function readBook(bytes) {
  const wb = XLSX.read(bytes, { type: 'buffer' });
  return Object.fromEntries(wb.SheetNames.map((n) => [n, XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: true })]));
}
export function buildBook(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [n, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), n);
  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}
/** A copy of the fixture, changed by fn(book). fn may change the book in place or return a new one. */
export function variant(fn) { const b = readBook(fixtureBytes()); return buildBook(fn(b) || b); }

export const HEADER_ROW = 3;                                     // the header is row 4 of Transactions, Dividends and Assets
export const header = (b, tab) => b[tab][HEADER_ROW].filter((x) => x != null).map((x) => String(x));
export const col = (b, tab, name) => header(b, tab).indexOf(name);
export const dataRows = (b, tab) => b[tab].slice(HEADER_ROW + 1);
/** A transaction row in the fixture's column order: date, asset, type, quantity, amount, fee, account, ref, source, inr_amount, notes */
export const txRow = (date, asset, type, quantity, amount, ref, extra = {}) => [date, asset, type, quantity, amount, extra.fee ?? 0, extra.account ?? 'Test', ref, 'test', extra.inr ?? null, extra.notes ?? null];

// answers a pretend Google can give
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const xlsxResponse = (bytes, status = 200, headers = {}) => new Response(bytes, { status, headers: { 'content-type': XLSX_TYPE, ...headers } });
export const htmlResponse = (text, status = 200) => new Response(text, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
export const SIGN_IN_PAGE = '<!doctype html><html><head><title>Sign in - Google Accounts</title></head><body><a href="https://accounts.google.com/ServiceLogin?service=wise">Sign in</a></body></html>';
export const SHEET_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd';
export const SHEET_LINK = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit?usp=sharing`;
export const EXPORT_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=xlsx`;
