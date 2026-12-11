import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import XLSX from 'xlsx';
import fs from 'node:fs';
import os from 'node:os';
import { buildPortfolio, fifo, xirr, twr, makeLookup, addDays } from '../engine.js';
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

// ------------------------------------------------------------------ returns: time-weighted (TWR) and annualised (XIRR)
test('TWR: adding money does not change it (10% then 10% = 21%, not profit / total money in)', () => {
  const prices = { X: { current: 121, status: 'LIVE', series: series([['2026-12-01', 100], ['2026-12-02', 110], ['2026-12-03', 110], ['2026-12-04', 121]]) } };
  const p = buildPortfolio({ assets: [X], dividends: [], prices, fx: null, today: '2026-12-04',
    transactions: [tx('2026-12-01', 'BUY', 100, 10000), tx('2026-12-03', 'BUY', 100, 11000)] });
  near(p.assets[0].periods.m.pct, 0.21, 1e-9);              // 1.10 x 1.10 - 1
  near(p.total.periods.m.pct, 0.21, 1e-9);
  near(p.assets[0].periods.m.profitI, 3200);                // rupee profit is unchanged: 24,200 - 21,000
  near(p.assets[0].periods.m.simplePct, 3200 / 21000, 1e-9);// the old ratio is still available, but it is not what is shown
});

test('TWR: a sale does not look like a loss', () => {
  const prices = { X: { current: 121, status: 'LIVE', series: series([['2026-12-01', 100], ['2026-12-02', 110], ['2026-12-03', 110], ['2026-12-04', 121]]) } };
  const p = buildPortfolio({ assets: [X], dividends: [], prices, fx: null, today: '2026-12-04',
    transactions: [tx('2026-12-01', 'BUY', 100, 10000), tx('2026-12-03', 'SELL', 50, 5500)] });
  near(p.assets[0].periods.m.pct, 0.21, 1e-9);
});

test('TWR: a dividend counts as return', () => {
  const prices = { X: { current: 100, status: 'LIVE', series: series([['2026-12-01', 100], ['2026-12-02', 100], ['2026-12-03', 100]]) } };
  const p = buildPortfolio({ assets: [X], prices, fx: null, today: '2026-12-03', transactions: [tx('2026-12-01', 'BUY', 100, 10000)],
    dividends: [{ date: '2026-12-02', asset: 'X', type: 'DIVIDEND', amount: 100, tax: 0, currency: 'INR' }] });
  near(p.assets[0].periods.m.pct, 0.01, 1e-9);              // 100 on 10,000
});

test('TWR: paying slightly above the closing price on a tiny holding is not blown up (a Groww/MF-style price gap)', () => {
  const prices = { X: { current: 100, status: 'LIVE', series: series([['2026-12-01', 100], ['2026-12-02', 100]]) } };
  const p = buildPortfolio({ assets: [X], dividends: [], prices, fx: null, today: '2026-12-02',
    transactions: [tx('2026-12-01', 'BUY', 1, 100), tx('2026-12-02', 'BUY', 100, 10100)] });   // paid 101 a unit, close was 100
  near(p.assets[0].periods.m.pct, 10100 / 10200 - 1, 1e-9);                                     // about -0.98%, not -100%
});

test('TWR: helper returns null when a price is missing or nothing was held', () => {
  const dates = ['2026-12-01', '2026-12-02', '2026-12-03'], one = (rows, from) => [{ rows, from }];
  assert.equal(twr(dates, one([[1000, 1000], [null, 1000], [1100, 1000]], '2026-12-01'), '2026-12-03'), null);
  assert.equal(twr(dates, one([[0, 0], [0, 0], [0, 0]], '2026-12-01'), '2026-12-03'), null);
  near(twr(dates, one([[1000, 1000], [1100, 1000], [1210, 1000]], '2026-12-01'), '2026-12-03'), 0.21, 1e-12);
  near(twr(dates, one([[1000, 1000], [1100, 1000], [1210, 1000]], '2026-12-02'), '2026-12-03'), 0.10, 1e-12);   // only days after `from`
  near(twr(dates, one([[1000, 1000], [1100, 1000], [1210, 1000]], '2026-12-01'), '2026-12-02'), 0.10, 1e-12);   // only days up to `toDate`
});

test('24h total on a Monday: stock starts at Friday close, crypto at Sunday - total % equals total profit / total base', () => {
  const A = { id: 'A', name: 'A', class: 'Test', account: 'T', currency: 'INR' }, B = { ...A, id: 'B', name: 'B' };
  const prices = {
    A: { current: 121, status: 'LIVE', prevClose: { date: '2026-12-04', price: 110 }, series: series([['2026-12-01', 100], ['2026-12-04', 110], ['2026-12-05', 121]]) },
    B: { current: 126, status: 'LIVE', prevClose: { date: '2026-12-06', price: 120 }, series: series([['2026-12-01', 100], ['2026-12-06', 120]]) } };
  const p = buildPortfolio({ assets: [A, B], dividends: [], prices, fx: null, today: '2026-12-07',
    transactions: [{ ...tx('2026-12-01', 'BUY', 10, 1000), asset: 'A' }, { ...tx('2026-12-01', 'BUY', 10, 1000), asset: 'B' }] });
  near(p.assets[0].periods.d1.pct, 121 / 110 - 1, 1e-9);                      // 10%
  near(p.assets[1].periods.d1.pct, 126 / 120 - 1, 1e-9);                      // 5%
  near(p.total.periods.d1.profitInr, 170);                                    // 110 + 60
  near(p.total.periods.d1.pct, 170 / 2300, 1e-9);                             // 7.39%, not a chain across different windows
});

test('month total: interest on cash counts as return, and a purchase on the same day is not a gain', () => {
  const prices = { X: { current: 100, status: 'LIVE', series: series([['2026-12-01', 100], ['2026-12-05', 100]]) } };
  const p = buildPortfolio({ assets: [X], prices, fx: null, today: '2026-12-05',
    transactions: [tx('2026-12-01', 'BUY', 100, 10000), tx('2026-12-03', 'BUY', 100, 10000)],
    dividends: [{ date: '2026-12-04', asset: null, type: 'INTEREST', amount: 20, tax: 0, currency: 'INR' }] });
  near(p.total.periods.m.profitInr, 20);
  near(p.total.periods.m.pct, 20 / 20000, 1e-9);                              // 20 earned on the 20,000 held that day
});

test('USD asset: month % includes the currency move (price +10% and dollar +5% = +15.5%)', () => {
  const U = { ...X, id: 'U', currency: 'USD' };
  const prices = { U: { current: 110, status: 'LIVE', series: series([['2026-11-30', 100], ['2026-12-05', 105]]), prevClose: null } };
  const fx = { current: 94.5, series: series([['2026-11-30', 90], ['2026-12-05', 92]]) };
  const p = buildPortfolio({ assets: [U], dividends: [], prices, fx, today: '2026-12-08', transactions: [{ date: '2026-11-01', asset: 'U', type: 'BUY', quantity: 10, amount: 1000, fee: 0 }] });
  near(p.assets[0].periods.m.pct, (110 * 94.5) / (100 * 90) - 1, 1e-9);        // 1.155 - 1
  near(p.total.periods.m.pct, (110 * 94.5) / (100 * 90) - 1, 1e-9);
});

test('TWR edge cases: bought today, sold out before the period, nothing held', () => {
  const prices = { X: { current: 105, status: 'LIVE', prevClose: { date: '2026-12-07', price: 100 }, series: series([['2026-12-01', 100], ['2026-12-07', 100]]) } };
  const base = { assets: [X], dividends: [], prices, fx: null, today: '2026-12-08' };
  // bought today at 100, now 105: the day's return is 5% (money in at the start of the day)
  let p = buildPortfolio({ ...base, transactions: [tx('2026-12-08', 'BUY', 10, 1000)] });
  near(p.assets[0].periods.d1.pct, 0.05, 1e-9);
  // bought and fully sold in October: nothing was held this month or this year after that, so there is no % (not 0, not a guess)
  p = buildPortfolio({ ...base, transactions: [tx('2026-10-01', 'BUY', 10, 1000), tx('2026-10-20', 'SELL', 10, 1100)] });
  assert.equal(p.assets[0].periods.m.pct, null);
  assert.equal(p.total.periods.m.pct, null);
  // no transactions at all: nothing breaks
  p = buildPortfolio({ ...base, transactions: [] });
  assert.equal(p.total.periods.y.pct, null);
});

test('the price block sent to the page carries the end-of-day / approximate flags and the sources tried (empty list when there is none)', () => {
  const at = [{ source: 'Yahoo Finance', ok: false, skipped: null, error: 'x answered HTTP 429', kind: 'rate-limit', used: false }];
  const prices = { X: { current: 100, status: 'LIVE', eod: true, approx: false, attempts: at, attemptsAt: '2026-12-08T05:00:00.000Z', series: series([['2026-12-01', 100]]) } };
  let p = buildPortfolio({ assets: [X], dividends: [], prices, fx: null, today: '2026-12-08', transactions: [tx('2026-12-01', 'BUY', 1, 100)] }).assets[0].price;
  assert.equal(p.eod, true); assert.equal(p.approx, false); assert.deepEqual(p.attempts, at); assert.equal(p.checkedAt, '2026-12-08T05:00:00.000Z');
  p = buildPortfolio({ assets: [X], dividends: [], prices: { X: { current: 100, status: 'LIVE', series: [] } }, fx: null, today: '2026-12-08', transactions: [tx('2026-12-01', 'BUY', 1, 100)] }).assets[0].price;
  assert.deepEqual(p.attempts, []); assert.equal(p.checkedAt, null); assert.equal(p.eod, false); assert.equal(p.approx, false);
});

// A second, separate way of working out the same numbers - straight from the trades and prices, no daily history rows - checked on random data.
test('TWR: engine equals an independent calculation on 60 random portfolios (month, year, total)', () => {
  let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const today = '2026-12-10', ids = ['P', 'Q'], dayList = (from) => { const o = []; for (let d = from; d <= today; d = addDays(d, 1)) o.push(d); return o; };
  const independent = (trades, px, ref) => {      // px: date -> close. Returns the product of day factors after `ref`
    let g = 1, n = 0;
    for (const d of dayList(addDays(ref, 1))) {
      const prev = addDays(d, -1), held = (day) => trades.filter((t) => t.date <= day).reduce((q, t) => q + (t.type === 'BUY' ? t.quantity : -t.quantity), 0);
      const v0 = held(prev) * px(prev), v1 = held(d) * px(d);
      const inn = trades.filter((t) => t.date === d && t.type === 'BUY').reduce((s2, t) => s2 + t.amount + t.fee, 0);
      const out = trades.filter((t) => t.date === d && t.type === 'SELL').reduce((s2, t) => s2 + t.amount - t.fee, 0);
      if (v0 + inn <= 1) continue; g *= (v1 + out) / (v0 + inn); n++;
    }
    return n ? g - 1 : null;
  };
  let checked = 0;
  for (let run = 0; run < 60; run++) {
    const assets = ids.map((id) => ({ id, name: id, class: 'Test', account: 'T', currency: 'INR' })), prices = {}, all = [], per = {};
    for (const id of ids) {
      const start = addDays('2025-10-01', Math.floor(rnd() * 60)), closes = {}; let c = 50 + rnd() * 100;
      const ser = dayList(start).map((d) => { c *= 1 + (rnd() - 0.5) * 0.06; closes[d] = c; return { date: d, close: c }; });
      prices[id] = { current: ser[ser.length - 1].close, status: 'LIVE', series: ser };
      const trades = []; let qty = 0;
      for (let i = 0; i < 2 + Math.floor(rnd() * 8); i++) {
        const d = ser[Math.floor(rnd() * ser.length)].date, buy = qty < 1 || rnd() < 0.6, q = buy ? 1 + Math.floor(rnd() * 20) : Math.max(1, Math.floor(qty * rnd()));
        trades.push({ date: d, type: buy ? 'BUY' : 'SELL', quantity: q, amount: Math.round(q * closes[d] * (0.98 + rnd() * 0.04) * 100) / 100, fee: rnd() < 0.5 ? 0 : Math.round(rnd() * 500) / 100, asset: id });
      }
      trades.sort((p1, p2) => (p1.date < p2.date ? -1 : p1.date > p2.date ? 1 : p1.type === 'BUY' ? -1 : 1));   // buys before sells on a day, so never oversold
      qty = 0; for (const t of trades) { qty += t.type === 'BUY' ? t.quantity : -t.quantity; if (qty < 0) { t.type = 'BUY'; qty += 2 * t.quantity; } }
      per[id] = { trades, closes, first: trades[0].date }; all.push(...trades);
    }
    const p = buildPortfolio({ assets, dividends: [], prices, fx: null, today, transactions: all });
    for (const [k, ref] of [['m', '2026-11-30'], ['y', '2025-12-31']]) {
      for (const a of p.assets) {
        if (!a.periods[k].ok) continue;
        const want = independent(per[a.id].trades, (d) => (d >= today ? prices[a.id].current : per[a.id].closes[d] ?? per[a.id].closes[addDays(d, -1)] ?? 0), ref);
        if (want == null) { assert.equal(a.periods[k].pct, null); continue; }
        near(a.periods[k].pct, want, 1e-9, `run ${run} ${a.id} ${k}`); checked++;
      }
      // whole portfolio: day factors from the SUM of the two assets
      const ok = p.assets.every((a) => a.periods[k].ok); if (!ok) continue;
      let g = 1, n = 0;
      for (const d of dayList(addDays(ref, 1))) {
        let v0 = 0, v1 = 0, cf = 0; const prev = addDays(d, -1);
        for (const id of ids) {
          const t = per[id].trades, held = (day) => t.filter((x) => x.date <= day).reduce((q, x) => q + (x.type === 'BUY' ? x.quantity : -x.quantity), 0);
          const px = (day) => (day >= today ? prices[id].current : per[id].closes[day] ?? 0);
          v0 += held(prev) * (per[id].closes[prev] ?? 0); v1 += held(d) * px(d);
          cf += t.filter((x) => x.date === d).reduce((s2, x) => s2 + (x.type === 'BUY' ? x.amount + x.fee : -(x.amount - x.fee)), 0);
        }
        const base = v0 + Math.max(cf, 0); if (base <= 1) continue; g *= (v1 + Math.max(-cf, 0)) / base; n++;
      }
      if (n) { near(p.total.periods[k].pct, g - 1, 1e-9, `run ${run} total ${k}`); checked++; }
    }
  }
  assert.ok(checked > 150, `only ${checked} comparisons were made`);
});

test('portfolio XIRR includes the value held today (1,000 -> 1,100 after exactly one year = 10% a year)', () => {
  const prices = { X: { current: 110, status: 'LIVE', series: series([['2025-12-11', 100], ['2026-12-11', 110]]) } };
  const p = buildPortfolio({ assets: [X], dividends: [], prices, fx: null, today: '2026-12-11', transactions: [tx('2025-12-11', 'BUY', 10, 1000)] });
  near(p.total.xirr.rate, 0.10, 1e-6);
  near(p.assets[0].xirr.rate, 0.10, 1e-6);
});

test('portfolio XIRR with two assets equals XIRR of all their money flows plus the total value today', () => {
  const Y = { id: 'Y', name: 'Y', class: 'Test', account: 'T', currency: 'INR' };
  const prices = { X: { current: 110, status: 'LIVE', series: series([['2025-12-11', 100], ['2026-12-11', 110]]) },
                   Y: { current: 60, status: 'LIVE', series: series([['2026-06-11', 50], ['2026-12-11', 60]]) } };
  const p = buildPortfolio({ assets: [X, Y], dividends: [], prices, fx: null, today: '2026-12-11',
    transactions: [tx('2025-12-11', 'BUY', 10, 1000), { ...tx('2026-06-11', 'BUY', 20, 1000), asset: 'Y' }] });
  const expected = xirr([{ date: '2025-12-11', amount: -1000 }, { date: '2026-06-11', amount: -1000 }, { date: '2026-12-11', amount: 1100 + 1200 }]);
  near(p.total.xirr.rate, expected, 1e-9);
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
