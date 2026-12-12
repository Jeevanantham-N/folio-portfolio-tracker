// The "By category" figures. Every category is worked out by the same function as the portfolio total (groupTotals), so these tests check:
//   1. the numbers are right (by hand, and again by an independent calculation on random portfolios),
//   2. the categories add up to the total (cash interest is the one thing that is in no category),
//   3. every awkward situation gives an honest answer (a missing price, a sold-out category, no holdings, nothing paid ...), never NaN or a guess.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPortfolio, addDays, CATEGORY_ORDER } from '../engine.js';
import { loadWorkbook } from '../data.js';
import { demoPrices, demoFx } from '../demo.js';
import { FIXTURE } from './helpers.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(a != null && Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
const series = (pairs) => pairs.map(([date, close]) => ({ date, close }));
const mk = (id, cls, cur = 'INR') => ({ id, name: id, class: cls, account: 'T', currency: cur });
const tx = (asset, date, type, quantity, amount, fee = 0) => ({ date, asset, type, quantity, amount, fee });
const cat = (p, name) => p.categories.find((c) => c.class === name);
const TODAY = '2026-12-08';

// ---------------------------------------------------------------- a small portfolio, every number worked out by hand
const C = mk('C', 'Crypto'), D = mk('D', 'Crypto'), M = mk('M', 'Mutual Funds');
const HAND = {
  assets: [C, M, D], today: TODAY, fx: null,
  transactions: [tx('C', '2026-01-10', 'BUY', 10, 1000), tx('D', '2026-12-01', 'BUY', 5, 1000), tx('M', '2026-06-01', 'BUY', 100, 5000), tx('M', '2026-12-03', 'SELL', 20, 1100)],
  dividends: [{ date: '2026-12-04', asset: null, type: 'INTEREST', amount: 20, tax: 0, currency: 'INR' }],      // cash interest: belongs to no category
  prices: {
    C: { current: 140, status: 'LIVE', prevClose: { date: '2026-12-05', price: 135 }, series: series([['2026-01-10', 100], ['2026-10-31', 120], ['2026-12-04', 130], ['2026-12-05', 135]]) },
    D: { current: 210, status: 'LIVE', prevClose: { date: '2026-12-05', price: 205 }, series: series([['2026-12-01', 200], ['2026-12-05', 205]]) },
    M: { current: 56, status: 'LIVE', prevClose: { date: '2026-12-05', price: 54 }, series: series([['2026-06-01', 50], ['2026-11-30', 55], ['2026-12-05', 54]]) },
  },
};
test('by hand: Crypto (two assets) - value, overall, 24 hours, month and year', () => {
  const c = cat(buildPortfolio(HAND), 'Crypto');
  assert.deepEqual(c.assets, ['C', 'D']); assert.equal(c.holdings, 2); assert.equal(c.complete, true); assert.deepEqual(c.missing, []);
  near(c.valueInr, 2450); near(c.paidInr, 2000); near(c.profitInr, 450); near(c.pct, 450 / 2000);
  near(c.periods.d1.profitInr, 75); near(c.periods.d1.pct, 75 / 2375);                                      // 50 on 1,350 and 25 on 1,025: one period, so profit / start value
  near(c.periods.m.profitInr, 250); near(c.periods.m.pct, 250 / 2200);
  near(c.periods.y.profitInr, 450); near(c.periods.y.pct, 1.2 * (2450 / 2200) - 1);                        // time-weighted: x1.2 until 30 Nov, then x1.1136 once D was added
});
test('by hand: Mutual Funds - a sale is money received, not a loss', () => {
  const m = cat(buildPortfolio(HAND), 'Mutual Funds');
  assert.equal(m.holdings, 1); near(m.valueInr, 4480); near(m.paidInr, 5000); near(m.receivedInr, 1100); near(m.profitInr, 580); near(m.pct, 580 / 5000);
  near(m.periods.d1.profitInr, 160); near(m.periods.d1.pct, 160 / 4320); near(m.periods.m.profitInr, 80); near(m.periods.m.pct, 4480 / 4400 - 1); near(m.periods.y.profitInr, 580); near(m.periods.y.pct, 0.12);
});
test('by hand: the categories add up to the total, cash interest is the only difference, and shares add to 100%; categories come in your order', () => {
  const p = buildPortfolio(HAND), cats = p.categories, t = p.total;
  assert.deepEqual(cats.map((c) => c.class), ['Mutual Funds', 'Crypto']);
  near(t.interestInr, 20); near(t.valueInr, 6930); near(t.profitInr, 450 + 580 + 20);
  near(cats.reduce((s, c) => s + c.valueInr, 0), t.valueInr); near(cats.reduce((s, c) => s + c.paidInr, 0), t.paidInr); near(cats.reduce((s, c) => s + c.profitInr, 0) + t.interestInr, t.profitInr);
  near(cats.reduce((s, c) => s + c.periods.d1.profitInr, 0), t.periods.d1.profitInr); near(cats.reduce((s, c) => s + c.periods.m.profitInr, 0) + 20, t.periods.m.profitInr); near(cats.reduce((s, c) => s + c.periods.y.profitInr, 0) + 20, t.periods.y.profitInr);
  near(cats.reduce((s, c) => s + c.share, 0), 1); near(cat(p, 'Crypto').share, 2450 / 6930); for (const c of cats) assert.equal(c.interestInr, 0);
});
test('your real workbook: five categories in your order, every asset in exactly one, and they add up to the Overview', async () => {
  const d = await loadWorkbook(FIXTURE), first = {}; for (const t of d.transactions) if (!first[t.asset] || t.date < first[t.asset]) first[t.asset] = t.date;
  const p = buildPortfolio({ assets: d.assets, transactions: d.transactions, dividends: d.dividends, prices: demoPrices(d.assets, first, '2026-12-11'), fx: demoFx('2026-12-11'), today: '2026-12-11' });
  assert.deepEqual(p.categories.map((c) => c.class), CATEGORY_ORDER); assert.deepEqual(p.categories.map((c) => c.assets.length), [3, 1, 2, 5, 3]); assert.deepEqual(p.categories.map((c) => c.holdings), [3, 1, 2, 5, 3]);
  assert.deepEqual(p.categories.flatMap((c) => c.assets).sort(), d.assets.map((a) => a.id).sort());
  const t = p.total, S = (f) => p.categories.reduce((s, c) => s + f(c), 0);
  near(S((c) => c.valueInr), t.valueInr, 1e-6); near(S((c) => c.paidInr), t.paidInr, 1e-6); near(S((c) => c.profitInr) + t.interestInr, t.profitInr, 1e-6); near(S((c) => c.share), 1, 1e-9);
  assert.ok(t.interestInr > 0, 'your workbook has 0.02 USD of cash interest, which is in no category');
  for (const c of p.categories) { assert.equal(c.complete, true); for (const k of ['d1', 'm', 'y']) assert.equal(typeof c.periods[k].pct, 'number', `${c.class} ${k}`); }
});

// ---------------------------------------------------------------- awkward situations (negative cases)
const base = { today: TODAY, fx: null, dividends: [] };
test('one price missing: only its category is incomplete, its figures leave that asset out, other categories are untouched', () => {
  const prices = { ...HAND.prices }; delete prices.D;
  const p = buildPortfolio({ ...HAND, prices }), c = cat(p, 'Crypto'), m = cat(p, 'Mutual Funds');
  assert.equal(c.complete, false); assert.deepEqual(c.missing, ['D']); near(c.valueInr, 1400); near(c.profitInr, 400);
  for (const k of ['d1', 'm', 'y']) { assert.equal(c.periods[k].complete, false, k); assert.equal(c.periods[k].pct, null, k); assert.deepEqual(c.periods[k].missing, ['D']); }
  assert.equal(c.pct, 400 / 1000); assert.equal(m.complete, true); near(m.profitInr, 580); assert.equal(typeof m.periods.m.pct, 'number'); assert.deepEqual(p.total.missing, ['D']);
});
test('no price for ANY asset in a category / for any asset at all: it says so, no zeros dressed up as results, no division by zero', () => {
  let p = buildPortfolio({ ...HAND, prices: { M: HAND.prices.M } }), c = cat(p, 'Crypto');
  assert.deepEqual(c.missing, ['C', 'D']); assert.equal(c.valueInr, 0); for (const k of ['d1', 'm', 'y']) { assert.equal(c.periods[k].pct, null, k); assert.equal(c.periods[k].missing.length, 2, k); } assert.equal(c.share, 0);
  p = buildPortfolio({ ...HAND, prices: {} });
  for (const c2 of p.categories) { assert.equal(c2.complete, false); assert.equal(c2.share, null); for (const k of ['d1', 'm', 'y']) assert.equal(c2.periods[k].pct, null); }
  assert.ok(!JSON.stringify(p.categories).match(/NaN|Infinity/));
});
test('a category you sold out of completely: 0 holdings, value 0, the profit stays in Overall, no 24-hour percentage', () => {
  const prices = { S: { current: 90, status: 'LIVE', prevClose: { date: '2026-12-05', price: 90 }, series: series([['2026-03-01', 70], ['2026-09-01', 80], ['2026-12-05', 90]]) } };
  const c = cat(buildPortfolio({ ...base, assets: [mk('S', 'Gold & Silver')], prices, transactions: [tx('S', '2026-03-01', 'BUY', 10, 700), tx('S', '2026-09-01', 'SELL', 10, 800)] }), 'Gold & Silver');
  assert.equal(c.holdings, 0); assert.equal(c.valueInr, 0); near(c.profitInr, 100); near(c.pct, 100 / 700); assert.equal(c.complete, true); near(c.periods.d1.profitInr, 0); assert.equal(c.periods.d1.pct, null); assert.equal(c.periods.m.pct, null); near(c.periods.y.profitInr, 100); assert.equal(c.share, null);
});
test('an asset with no transactions, no assets at all, nothing paid yet and selling more than held: no crash, no NaN', () => {
  const z = cat(buildPortfolio({ ...base, assets: [mk('Z', 'Crypto'), mk('Y', 'Mutual Funds')], prices: {}, transactions: [tx('Y', '2026-06-01', 'BUY', 1, 10)] }), 'Crypto'); assert.equal(z.holdings, 0); assert.equal(z.paidInr, 0); assert.equal(z.pct, null);
  assert.ok(!JSON.stringify(buildPortfolio({ ...base, assets: [mk('Z', 'Crypto')], prices: {}, transactions: [] }).categories).match(/NaN|Infinity/));
  const none = buildPortfolio({ ...base, assets: [], prices: {}, transactions: [] }); assert.deepEqual(none.categories, []); assert.equal(none.total.valueInr, 0);
  const zero = cat(buildPortfolio({ ...base, assets: [mk('Q', 'Crypto')], prices: { Q: { current: 5, status: 'LIVE', series: [] } }, transactions: [], dividends: [{ date: '2026-12-01', asset: 'Q', type: 'DIVIDEND', amount: 10, tax: 0, currency: 'INR' }] }), 'Crypto'); assert.equal(zero.pct, null); near(zero.profitInr, 10);
  const prices = { S: { current: 90, status: 'LIVE', prevClose: { date: '2026-12-05', price: 90 }, series: series([['2026-03-01', 70], ['2026-12-05', 90]]) } };
  const over = buildPortfolio({ ...base, assets: [mk('S', 'Gold & Silver')], prices, transactions: [tx('S', '2026-03-01', 'BUY', 5, 350), tx('S', '2026-06-01', 'SELL', 8, 700)] });
  assert.ok(over.warnings.some((w) => w.level === 'error' && /S:/.test(w.text)), 'the oversell is reported'); assert.ok(!JSON.stringify(over.categories).match(/NaN|Infinity|undefined/));
});
test('US dollar assets: the currency move is included; with no USD/INR rate the category is incomplete (never converted with a made-up rate)', () => {
  const prices = { U: { current: 110, status: 'LIVE', prevClose: null, series: series([['2026-11-30', 100], ['2026-12-05', 105]]) } };
  const fx = { current: 94.5, series: series([['2026-11-30', 90], ['2026-12-05', 92]]) };
  near(cat(buildPortfolio({ ...base, fx, assets: [mk('U', 'US Stocks & ETFs', 'USD')], prices, transactions: [tx('U', '2026-11-01', 'BUY', 10, 1000)] }), 'US Stocks & ETFs').periods.m.pct, (110 * 94.5) / (100 * 90) - 1);
  const c = cat(buildPortfolio({ ...base, assets: [mk('U', 'US Stocks & ETFs', 'USD')], prices, transactions: [tx('U', '2026-10-01', 'BUY', 1, 90)] }), 'US Stocks & ETFs'); assert.equal(c.complete, false); assert.deepEqual(c.missing, ['U']); assert.equal(c.pct, null);
});
test('a class you invented comes after the five, A to Z; the five keep your order whatever order the Assets tab lists them in; one category equals the whole portfolio', () => {
  const names = ['Crypto', 'Zebra Fund', 'Mutual Funds', 'Apple Bonds', 'US Stocks & ETFs', 'Gold & Silver', 'Indian Stocks & ETFs', 'Other'];
  assert.deepEqual(buildPortfolio({ ...base, assets: names.map((n, i) => mk('A' + i, n)), prices: {}, transactions: [] }).categories.map((c) => c.class), [...CATEGORY_ORDER, 'Apple Bonds', 'Other', 'Zebra Fund']);
  const p = buildPortfolio({ ...HAND, assets: [C, D], dividends: [] }), c = p.categories[0]; assert.equal(p.categories.length, 1);
  for (const f of ['valueInr', 'paidInr', 'receivedInr', 'dividendsInr', 'profitInr', 'pct', 'complete']) assert.deepEqual(c[f], p.total[f], f); for (const k of ['d1', 'm', 'y']) assert.deepEqual(c.periods[k], p.total.periods[k], k);
});
test('compute(): the server hands the categories to the website, and they add up to the Overview', async () => {
  process.env.PRICE_MODE = 'demo'; process.env.PRICE_NO_DOTENV = '1'; process.env.DATA_FILE = FIXTURE;
  const { compute } = await import('../index.js'); const r = await compute(true);
  assert.deepEqual(r.categories.map((c) => c.class), CATEGORY_ORDER); assert.ok(r.categories.every((c) => Array.isArray(c.assets) && c.periods?.d1 && c.periods?.m && c.periods?.y && 'valueInr' in c && 'pct' in c));
  near(r.categories.reduce((s, c) => s + c.valueInr, 0), r.total.valueInr, 1e-6); assert.ok(!JSON.stringify(r.categories).match(/NaN|Infinity|undefined/));
});

// ---------------------------------------------------------------- random portfolios
function random(seed, { usd = true, gaps = true, interest = true } = {}) {
  let s = seed; const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  const today = addDays('2026-03-01', Math.floor(rnd() * 300)), days = (from) => { const o = []; for (let d = from; d <= today; d = addDays(d, 1)) o.push(d); return o; };
  const CL = ['US Stocks & ETFs', 'Crypto', 'Mutual Funds', 'Indian Stocks & ETFs', 'Gold & Silver', 'Odd Class'];
  const assets = [], transactions = [], dividends = [], prices = {}, closes = {};
  for (let i = 0, n = 1 + Math.floor(rnd() * 5); i < n; i++) {
    const id = 'A' + i, isUsd = usd && rnd() < 0.3; assets.push(mk(id, CL[Math.floor(rnd() * CL.length)], isUsd ? 'USD' : 'INR'));
    const start = addDays('2025-06-01', Math.floor(rnd() * 250)); let c = 20 + rnd() * 200, q = 0;
    const ser = days(addDays(start, -10)).map((d) => { c *= 1 + (rnd() - 0.5) * 0.05; return { date: d, close: c }; }); closes[id] = ser;
    if (!gaps || rnd() < 0.85) prices[id] = { current: ser.at(-1).close, status: 'LIVE', series: ser, prevClose: { date: ser.at(-2).date, price: ser.at(-2).close } };
    const tr = Array.from({ length: Math.floor(rnd() * 8) }, () => ({ date: ser[10 + Math.floor(rnd() * (ser.length - 10))].date, buy: rnd() < 0.65 }));
    tr.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.buy ? -1 : 1));
    for (const t of tr) { const buy = t.buy || q < 1, u = buy ? 1 + Math.floor(rnd() * 15) : Math.max(1, Math.min(q, Math.floor(q * rnd() + 1))); q += buy ? u : -u; transactions.push(tx(id, t.date, buy ? 'BUY' : 'SELL', u, Math.round(u * (20 + rnd() * 200) * 100) / 100, rnd() < 0.5 ? 0 : Math.round(rnd() * 300) / 100)); }
    if (tr.length && rnd() < 0.3) { const from = tr[0].date, span = Math.round((Date.parse(today) - Date.parse(from)) / 86400000); dividends.push({ date: addDays(from, Math.floor(rnd() * (span + 1))), asset: id, type: 'DIVIDEND', amount: Math.round(rnd() * 500) / 100, tax: 0, currency: isUsd ? 'USD' : 'INR' }); }
  }
  if (interest && rnd() < 0.5) dividends.push({ date: addDays(today, -Math.floor(rnd() * 60)), asset: null, type: 'INTEREST', amount: Math.round(rnd() * 300) / 100, tax: 0, currency: 'INR' });
  const fx = usd ? { current: 90 + rnd() * 3, series: days(addDays(today, -400)).map((d, i) => ({ date: d, close: 85 + i * 0.01 })) } : null;
  return { assets, transactions, dividends, prices, fx, today, closes };
}
test('300 random portfolios (USD assets, missing prices, interest, sold-out holdings): the categories always add up to the total', () => {
  for (let run = 0; run < 300; run++) {
    const { closes, ...input } = random(1000 + run), p = buildPortfolio(input), t = p.total, S = (f) => p.categories.reduce((a, c) => a + f(c), 0);
    near(S((c) => c.valueInr), t.valueInr, 1e-6, `run ${run} value`); near(S((c) => c.paidInr), t.paidInr, 1e-6, `run ${run} paid`); near(S((c) => c.profitInr) + t.interestInr, t.profitInr, 1e-6, `run ${run} profit`);
    const ref = { d1: addDays(input.today, -1), m: addDays(input.today.slice(0, 7) + '-01', -1), y: addDays(input.today.slice(0, 4) + '-01-01', -1) };
    for (const k of ['d1', 'm', 'y']) {
      const after = input.dividends.filter((d) => !d.asset && d.date > ref[k]).reduce((a, d) => a + (d.amount - d.tax), 0);
      near(S((c) => c.periods[k].profitInr) + after, t.periods[k].profitInr, 1e-6, `run ${run} ${k}`);
      assert.deepEqual([...new Set(p.categories.flatMap((c) => c.periods[k].missing))].sort(), [...t.periods[k].missing].sort()); assert.equal(p.categories.every((c) => c.periods[k].complete), t.periods[k].complete);
    }
    assert.deepEqual(p.categories.flatMap((c) => c.assets).sort(), input.assets.map((a) => a.id).sort()); assert.deepEqual([...new Set(p.categories.flatMap((c) => c.missing))].sort(), [...t.missing].sort());
    assert.ok(!JSON.stringify(p.categories).match(/NaN|Infinity|undefined/), `run ${run}`); if (t.complete && t.valueInr > 0) near(S((c) => c.share), 1, 1e-9, `run ${run} shares`);
  }
});
test('250 random portfolios: every category percentage equals an independent recalculation from the trades and prices', () => {
  let compared = 0;
  for (let run = 0; run < 250; run++) {
    const { closes, ...input } = random(5000 + run, { usd: false, gaps: false, interest: false }), p = buildPortfolio(input), today = input.today;
    const held = (id, d) => input.transactions.filter((t) => t.asset === id && t.date <= d).reduce((q, t) => q + (t.type === 'BUY' ? t.quantity : -t.quantity), 0);
    const look = (id, d) => { if (d >= today) return input.prices[id].current; let v = null; for (const b of closes[id]) { if (b.date <= d) v = b.close; else break; } return v; };
    const worth = (id, d) => { const q = held(id, d); return q > 1e-9 ? q * look(id, d) : 0; };
    for (const c of p.categories) {
      for (const k of ['m', 'y']) {
        const ref = k === 'm' ? addDays(today.slice(0, 7) + '-01', -1) : addDays(today.slice(0, 4) + '-01-01', -1); let g = 1, n = 0;
        for (let d = addDays(ref, 1); d <= today; d = addDays(d, 1)) {
          const prev = addDays(d, -1); let v0 = 0, v1 = 0, cf = 0;
          for (const id of c.assets) { v0 += worth(id, prev); v1 += worth(id, d); for (const t of input.transactions) if (t.asset === id && t.date === d) cf += t.type === 'BUY' ? t.amount + t.fee : -(t.amount - t.fee); for (const dv of input.dividends) if (dv.asset === id && dv.date === d) cf -= dv.amount - dv.tax; }
          const b = v0 + Math.max(cf, 0); if (b <= 1) continue; g *= (v1 + Math.max(-cf, 0)) / b; n++;
        }
        if (n === 0) assert.equal(c.periods[k].pct, null, `run ${run} ${c.class} ${k}`); else near(c.periods[k].pct, g - 1, 1e-9, `run ${run} ${c.class} ${k}`); compared++;
      }
      let profit = 0, baseSum = 0;                                                       // 24 hours: profit / (value at the start + money added), each asset from its own previous close
      for (const id of c.assets) {
        const pc = input.prices[id].prevClose, vs = held(id, pc.date) * pc.price, after = input.transactions.filter((t) => t.asset === id && t.date > pc.date);
        const paid = after.reduce((a, t) => a + (t.type === 'BUY' ? t.amount + t.fee : t.fee), 0), recv = after.reduce((a, t) => a + (t.type === 'SELL' ? t.amount : 0), 0), dv = input.dividends.filter((x) => x.asset === id && x.date > pc.date).reduce((a, x) => a + x.amount - x.tax, 0);
        profit += worth(id, today) - vs + recv + dv - paid; baseSum += vs + paid;
      }
      if (baseSum > 1e-9) near(c.periods.d1.pct, profit / baseSum, 1e-9, `run ${run} ${c.class} d1`); else assert.equal(c.periods.d1.pct, null); compared++;
    }
  }
  assert.ok(compared > 800, `only ${compared} comparisons`);
});
