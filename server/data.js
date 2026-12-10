// Reads My_Investments.xlsx (Transactions, Dividends, Assets, Notes) and validates every row.
// Bad rows are skipped AND reported - never silently dropped, never counted twice.
import XLSX from 'xlsx';
import fs from 'node:fs';
import { iso } from './engine.js';

const plain = (v) => {
  if (v == null) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if ('result' in v) return plain(v.result);
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('text' in v) return v.text;
    return null;
  }
  return v;
};
const str = (v) => { v = plain(v); return v == null || v === '' ? null : String(v).trim(); };
const num = (v) => {
  v = plain(v);
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[, ₹$]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};
export function parseDate(v) {
  v = plain(v);
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? NaN : iso(v);
  if (typeof v === 'number') return v > 20000 && v < 90000 ? iso(new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000)) : NaN;   // Excel date serial
  const s = String(v).trim();
  let m;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return NaN;
};

function readTable(ws, firstHeader) {
  if (!ws) return { rows: [], headers: [] };
  const ref = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : { s: { r: 0 } };
  const grid = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: true });
  const rowNo = (i) => i + 1 + ref.s.r;                       // real Excel row number
  let hi = grid.findIndex((r, i) => i < 12 && String(r[0] ?? '').trim().toLowerCase() === firstHeader);
  if (hi < 0) return { rows: [], headers: [], error: `Could not find a header row starting with "${firstHeader}"` };
  const headers = [];
  for (const h of grid[hi]) { const t = str(h); if (!t) break; headers.push(t); }
  const rows = []; let blank = 0;
  for (let i = hi + 1; i < grid.length && blank < 5; i++) {
    const obj = { _row: rowNo(i) }; let any = false;
    headers.forEach((h, c) => { const v = grid[i][c] ?? null; obj[h] = v; if (v != null && v !== '') any = true; });
    if (!any) { blank++; continue; }
    blank = 0; rows.push(obj);
  }
  return { rows, headers };
}

export async function loadWorkbook(file) {
  const issues = [];
  const stat = fs.statSync(file);
  const wb = XLSX.read(fs.readFileSync(file), { type: 'buffer', cellDates: false });
  const sheet = (n) => { const k = wb.SheetNames.find((x) => x.toLowerCase() === n); return k ? wb.Sheets[k] : null; };
  const T = readTable(sheet('transactions'), 'date'), D = readTable(sheet('dividends'), 'date');
  const A = readTable(sheet('assets'), 'asset'), N = readTable(sheet('notes'), 'status');
  for (const [n, t] of [['Transactions', T], ['Dividends', D], ['Assets', A]]) if (t.error) issues.push({ level: 'error', sheet: n, text: `${n}: ${t.error}` });

  // ---- Assets
  const assets = [], ids = new Set();
  for (const r of A.rows) {
    const id = str(r.asset);
    if (!id) continue;
    if (ids.has(id)) { issues.push({ level: 'error', sheet: 'Assets', row: r._row, text: `Assets row ${r._row}: "${id}" is listed twice` }); continue; }
    ids.add(id);
    const sq = num(r.statement_qty), sd = parseDate(r.statement_date);
    assets.push({ id, name: str(r.name) || id, class: str(r.class) || 'Other', account: str(r.account) || '', currency: (str(r.currency) || 'INR').toUpperCase(),
                  priceSource: str(r.price_source), code: str(r.code), statementQty: Number.isFinite(sq) ? sq : null, statementDate: sd && !Number.isNaN(sd) ? sd : null });
  }

  // ---- Transactions
  const transactions = [], seenRef = new Map();
  const today = iso(new Date());
  for (const r of T.rows) {
    const where = `Transactions row ${r._row}`;
    const date = parseDate(r.date), asset = str(r.asset), type = (str(r.type) || '').toUpperCase();
    const qty = num(r.quantity), amount = num(r.amount), fee = num(r.fee), inr = num(r.inr_amount), ref = str(r.ref);
    const bad = (t) => issues.push({ level: 'error', sheet: 'Transactions', row: r._row, text: `${where}: ${t} - row skipped` });
    if (date == null || Number.isNaN(date)) { bad('date is missing or not a date'); continue; }
    if (!asset) { bad('asset is empty'); continue; }
    if (!ids.has(asset)) { bad(`asset "${asset}" is not in the Assets tab`); continue; }
    if (!['BUY', 'SELL', 'COIN_FEE'].includes(type)) { bad(`type "${type}" must be BUY, SELL or COIN_FEE`); continue; }
    if (!(qty > 0)) { bad('quantity must be a number above 0'); continue; }
    if (type !== 'COIN_FEE' && !(amount >= 0)) { bad('amount must be a number (the money paid or received)'); continue; }
    if (fee != null && !(fee >= 0)) { bad('fee must be a number, or empty'); continue; }
    if (inr != null && !(inr >= 0)) { bad('inr_amount must be a number, or empty'); continue; }
    if (ref) {
      if (seenRef.has(ref)) { issues.push({ level: 'warn', sheet: 'Transactions', row: r._row, text: `${where}: ref "${ref}" already used in row ${seenRef.get(ref)} - duplicate ignored (not counted twice)` }); continue; }
      seenRef.set(ref, r._row);
    }
    if (date > today) issues.push({ level: 'warn', sheet: 'Transactions', row: r._row, text: `${where}: date ${date} is in the future` });
    transactions.push({ date, asset, type, quantity: qty, amount: type === 'COIN_FEE' ? (amount ?? 0) : amount, fee: fee ?? 0, account: str(r.account), ref, inrAmount: inr, source: str(r.source), notes: str(r.notes), row: r._row });
  }

  // ---- Dividends / interest
  const dividends = [], seenD = new Map();
  for (const r of D.rows) {
    const where = `Dividends row ${r._row}`;
    const date = parseDate(r.date), asset = str(r.asset), type = (str(r.type) || '').toUpperCase(), amount = num(r.amount), tax = num(r.tax), ref = str(r.ref);
    const bad = (t) => issues.push({ level: 'error', sheet: 'Dividends', row: r._row, text: `${where}: ${t} - row skipped` });
    if (date == null || Number.isNaN(date)) { bad('date is missing or not a date'); continue; }
    if (!['DIVIDEND', 'INTEREST'].includes(type)) { bad(`type "${type}" must be DIVIDEND or INTEREST`); continue; }
    if (type === 'DIVIDEND' && (!asset || !ids.has(asset))) { bad(`dividend needs an asset from the Assets tab`); continue; }
    if (!(amount >= 0)) { bad('amount must be a number'); continue; }
    if (ref) {
      if (seenD.has(ref)) { issues.push({ level: 'warn', sheet: 'Dividends', row: r._row, text: `${where}: ref "${ref}" already used in row ${seenD.get(ref)} - duplicate ignored` }); continue; }
      seenD.set(ref, r._row);
    }
    dividends.push({ date, asset: type === 'INTEREST' ? null : asset, type, amount, tax: tax ?? 0, currency: (str(r.currency) || 'INR').toUpperCase(), ref, notes: str(r.notes), source: str(r.source) });
  }

  const notes = N.rows.map((r) => ({ status: str(r.status), area: str(r.area), what: str(r.what), todo: str(r['what to do']) })).filter((n) => n.what);
  return { assets, transactions, dividends, notes, issues, meta: { file, modified: stat.mtime.toISOString(), size: stat.size } };
}
