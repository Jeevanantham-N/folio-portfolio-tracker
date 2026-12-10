import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';
import fs from 'node:fs';
import os from 'node:os';
import { buildPortfolio, fifo, xirr, makeLookup } from '../engine.js';
import { loadWorkbook } from '../data.js';

const near = (a, b, tol = 0.011, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../data/My_Investments.xlsx');

// ------------------------------------------------------------------ hand-checkable cases
const X = { id: 'X', name: 'X', class: 'Test', account: 'T', currency: 'INR' };
const tx = (date, type, quantity, amount, fee = 0, extra = {}) => ({ date, asset: 'X', type, quantity, amount, fee, ...extra });
const series = (pairs) => pairs.map(([date, close]) => ({ date, close }));

test('overall + month + year + 24h profit (INR asset, hand calculated)', () => {
  const prices = { X: { current: 140, status: 'LIVE', prevClose: { date: '2026-12-05', price: 135 },
    series: series([['2026-01-10', 100], ['2026-10-31', 120], ['2026-12-04', 130], ['2026-12-05', 135]]) } };
  const base = { assets: [X], dividends: [], prices, fx: null, today: '2026-12-08' };
  let p = buildPortfolio({ ...base, transactions: [tx('2026-01-10', 'BUY', 10, 1000)] });
  const a = p.assets[0];
  near(a.profit.inr, 400);                // 10 x 140 - 1000
  near(a.periods.m.profitI, 200);         // 1400 - 10 x 120 (last price on or before 30 Nov was 120)
  near(a.periods.y.profitI, 400);         // not held on 31 Dec: whole profit is "this year"
  near(a.periods.d1.profitI, 50);         // 10 x (140 - 135)
  // a second purchase inside the month: paid 625 + 5 fee on 3 Dec
  p = buildPortfolio({ ...base, transactions: [tx('2026-01-10', 'BUY', 10, 1000), tx('2026-12-03', 'BUY', 5, 625, 5)] });
  near(p.assets[0].profit.inr, 470);      // 15 x 140 - 1000 - 630
  near(p.assets[0].periods.m.profitI, 270); // 2100 - 1200 - 630
  near(p.total.profitInr, 470);
});

test('sales and dividends are money received, fees are money paid', () => {
  const prices = { X: { current: 50, status: 'LIVE', series: [] } };
  const p = buildPortfolio({ assets: [X], prices, fx: null, today: '2026-12-08',
    transactions: [tx('2026-01-01', 'BUY', 10, 1000, 10), tx('2026-06-01', 'SELL', 4, 600, 6)],
    dividends: [{ date: '2026-07-01', asset: 'X', type: 'DIVIDEND', amount: 20, tax: 5, currency: 'INR' }] });
  const a = p.assets[0];
  assert.equal(a.quantity, 6);
  // value 300 + received 600 + dividends 15 - paid 1016  = -101
  near(a.profit.inr, -101);
  near(a.breakdown.realised, 600 - 400);    // fees excluded
  near(a.breakdown.unrealised, 300 - 600);
});

test('USD asset: rupee profit includes currency movement', () => {
  const U = { ...X, id: 'U', currency: 'USD' };
  const prices = { U: { current: 140, status: 'LIVE', series: series([['2026-10-31', 120]]), prevClose: null } };
  const fx = { current: 92, series: series([['2025-12-31', 85], ['2026-01-10', 86], ['2026-10-31', 90]]) };
  const p = buildPortfolio({ assets: [U], dividends: [], prices, fx, today: '2026-12-08', transactions: [{ date: '2026-01-10', asset: 'U', type: 'BUY', quantity: 10, amount: 1000, fee: 0 }] });
  const a = p.assets[0];
  near(a.value.inr, 128800);
  near(a.profit.inr, 128800 - 86000);           // cost at that day's rate (86), value at today's (92)
  near(a.periods.m.profitI, 128800 - 108000);   // start value 10 x 120 x 90
  near(a.profit.native, 400);
  assert.equal(a.inrEstimated, true);
});

test('exact rupees typed in inr_amount override the estimated rate', () => {
  const U = { ...X, id: 'U', currency: 'USD' };
  const fx = { current: 92, series: series([['2026-01-10', 86]]) };
  const p = buildPortfolio({ assets: [U], dividends: [], prices: { U: { current: 100, status: 'LIVE', series: [] } }, fx, today: '2026-12-08',
    transactions: [{ date: '2026-01-10', asset: 'U', type: 'BUY', quantity: 10, amount: 1000, fee: 0, inrAmount: 86500 }] });
  near(p.assets[0].paid.inr, 86500);
  near(p.assets[0].profit.inr, 92000 - 86500);
});

test('missing price: value is null and the asset is listed, never guessed', () => {
  const p = buildPortfolio({ assets: [X], dividends: [], prices: {}, fx: null, today: '2026-12-08', transactions: [tx('2026-01-10', 'BUY', 10, 1000)] });
  assert.equal(p.assets[0].value.inr, null);
  assert.equal(p.assets[0].profit.inr, null);
  assert.deepEqual(p.total.missing, ['X']);
  assert.equal(p.total.complete, false);
});

test('FIFO matches same-day buys first (Groww rule)', () => {
  const r = fifo([tx('2025-01-01', 'BUY', 10, 100), tx('2025-06-01', 'BUY', 10, 200), tx('2025-06-01', 'SELL', 10, 300)]);
  near(r.realised[0].gain, 100);
  near(r.open[0].cost, 100);
  assert.equal(r.open[0].date, '2025-01-01');
});

test('selling more than held is reported', () => {
  const r = fifo([tx('2025-01-01', 'BUY', 1, 100), tx('2025-02-01', 'SELL', 3, 300)]);
  assert.equal(r.problems.length, 1);
});

test('XIRR and lookups', () => {
  near(xirr([{ date: '2025-01-01', amount: -100 }, { date: '2026-01-01', amount: 110 }]), 0.1, 1e-6);
  assert.equal(xirr([{ date: '2025-01-01', amount: -100 }]), null);
  const f = makeLookup(series([['2026-01-02', 1], ['2026-01-05', 2]]));
  assert.equal(f('2026-01-01'), null); assert.equal(f('2026-01-04'), 1); assert.equal(f('2026-01-05'), 2); assert.equal(f('2026-02-01'), 2);
});

test('history: value minus money-in equals profit on every day', () => {
  const prices = { X: { current: 140, status: 'LIVE', series: series([['2026-11-01', 100], ['2026-11-03', 120]]) } };
  const p = buildPortfolio({ assets: [X], dividends: [], prices, fx: null, today: '2026-11-05', transactions: [tx('2026-11-01', 'BUY', 10, 1000), tx('2026-11-04', 'SELL', 5, 650, 5)] });
  const pts = p.history.points;
  near(pts[0].v - pts[0].m, 0);                 // day of purchase
  near(pts.find((x) => x.d === '2026-11-03').v - pts.find((x) => x.d === '2026-11-03').m, 200);
  const last = pts[pts.length - 1];
  near(last.v - last.m, p.total.profitInr);     // chart always agrees with the headline profit
});

// ------------------------------------------------------------------ duplicate + bad row protection
test('duplicate refs and bad rows are skipped and reported', async () => {
  const wb = XLSX.utils.book_new();
  const ser = (iso) => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['asset', 'name', 'class', 'account', 'currency'], ['A', 'A', 'c', 'x', 'INR']]), 'Assets');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['date', 'asset', 'type', 'quantity', 'amount', 'fee', 'account', 'ref'],
    [ser('2026-01-01'), 'A', 'BUY', 1, 100, 0, 'x', 'R1'], [ser('2026-01-01'), 'A', 'BUY', 1, 100, 0, 'x', 'R1'],   // same ref again
    [ser('2026-01-02'), 'ZZZ', 'BUY', 1, 100, 0, 'x', 'R2'], [ser('2026-01-03'), 'A', 'BUYY', 1, 100, 0, 'x', 'R3'], [ser('2026-01-04'), 'A', 'SELL', 0, 100, 0, 'x', 'R4']]), 'Transactions');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['date', 'asset', 'type', 'amount', 'tax', 'currency']]), 'Dividends');
  const f = path.join(os.tmpdir(), `t-${Date.now()}.xlsx`); XLSX.writeFile(wb, f);
  const r = await loadWorkbook(f); fs.unlinkSync(f);
  assert.equal(r.transactions.length, 1);
  assert.equal(r.issues.length, 4);
});

// ------------------------------------------------------------------ YOUR REAL DATA, against totals verified from the documents
const PRICES = { // last prices seen in the documents - used only so the maths can be checked
  GOOGL: 287.75, NVDA: 130.87, VOO: 662.89, NIFTYBEES: 295.10, GOLDIETF: 110.31, SILVERBEES: 150.47,
  'CANARA-LARGECAP': 75.25, 'HDFC-FLEXICAP': 2345.84, 'INVESCO-MIDCAP': 229.17, 'NIPPON-SMALLCAP': 200.95, 'SBI-MIDCAP': 263.09,
  BTC: 9703817.46, ETH: 331720.27, SOL: 14564.637256,
};
test('real data: totals match the verified figures', async () => {
  const d = await loadWorkbook(FILE);
  assert.equal(d.issues.length, 0, JSON.stringify(d.issues));
  assert.equal(d.transactions.length, 138);
  assert.equal(d.dividends.length, 10);
  assert.equal(d.assets.length, 14);
  const prices = Object.fromEntries(Object.entries(PRICES).map(([k, v]) => [k, { current: v, status: 'LIVE', series: [] }]));
  const p = buildPortfolio({ assets: d.assets, transactions: d.transactions, dividends: d.dividends, prices, fx: { current: 92.5699, series: [] }, today: '2026-12-08' });
  const by = (acc, f) => p.assets.filter((x) => x.account === acc).reduce((s, x) => s + f(x), 0);
  near(by('Vested', (x) => x.profit.native), -35.39, 0.011, 'Vested profit (USD, assets only)');
  near(by('Groww Stocks', (x) => x.profit.native), 26232.64, 0.011, 'Groww stocks profit');
  near(by('Groww MF', (x) => x.profit.native), 4491.78, 0.011, 'Groww MF profit');
  near(by('ZebPay', (x) => x.paid.native), 22130.98, 0.011, 'ZebPay money paid');
  // Groww's own capital-gains reports: realised 32,298.22 and unrealised -5,357.08 (both before charges)
  near(by('Groww Stocks', (x) => x.breakdown.realised), 32298.22, 0.011, 'Groww realised');
  near(by('Groww Stocks', (x) => x.breakdown.unrealised), -5357.08, 0.011, 'Groww unrealised');
  // holdings equal the broker statements
  const q = Object.fromEntries(p.assets.map((x) => [x.id, x.quantity]));
  near(q.GOOGL, 0.26968852, 1e-8); near(q.NVDA, 0.41893836, 1e-8); near(q.VOO, 0.07882925, 1e-8);
  near(q.GOLDIETF, 505, 1e-9); near(q.NIFTYBEES, 12, 1e-9); near(q.SILVERBEES, 11, 1e-9);
  near(q.BTC, 0.00061288, 1e-9); near(q.ETH, 0.028753, 1e-9); near(q.SOL, 0.263139, 1e-9);
  // whole portfolio, rupees: rupee value of USD assets uses the rate; interest is the 0.02 USD
  const inr = p.assets.reduce((s, x) => s + x.profit.native * (x.currency === 'USD' ? 92.5699 : 1), 0) + 0.02 * 92.5699;
  near(p.total.profitInr, inr, 0.5);
  assert.equal(p.total.complete, true);
});
