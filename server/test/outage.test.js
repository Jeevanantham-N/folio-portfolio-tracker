// The situation this project had: Yahoo Finance failing. These tests load YOUR real workbook (all assets, all transactions), simulate
// an internet where chosen websites are down, and check the whole pipeline: every asset still gets a price and a history,
// "Value over time" has no missing prices, and the totals are complete. Nothing here touches the real internet.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDays, buildPortfolio } from '../engine.js';
import { loadWorkbook } from '../data.js';
import { setFetch, setSleep, resetGates } from '../http.js';
import { resetAmfiCache } from '../providers.js';

process.env.PRICE_NO_DOTENV = '1';
for (const k of ['TIINGO_API_KEY', 'TWELVEDATA_API_KEY', 'FINNHUB_API_KEY', 'COINGECKO_API_KEY', 'CRYPTOCOMPARE_API_KEY']) delete process.env[k];
const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../data/My_Investments.xlsx');
const TODAY = '2026-12-08', LAST = '2026-12-07', START = '2024-06-01';

const ts = (iso, h = 0) => Math.floor(Date.parse(`${iso}T${String(h).padStart(2, '0')}:00:00Z`) / 1000);
const reply = (body, status = 200) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const dayList = (from, to) => { const o = []; for (let d = from; d <= to; d = addDays(d, 1)) o.push(d); return o; };
// a gentle, deterministic price path per instrument: base + slow drift + small wiggle
const price = (key, i, base) => { const h = [...key].reduce((s, c) => s + c.charCodeAt(0), 0); return Math.round((base * (1 + i * 0.0004 + Math.sin((i + h) / 9) * 0.01)) * 100) / 100; };
const BASE = { GOOGL: 300, NVDA: 180, VOO: 600, NIFTYBEES: 290, GOLDIETF: 95, SILVERBEES: 120, 118269: 250, 118955: 220, 118778: 190, 119716: 400, 999001: 160 };

function world(data, down) {
  const etfs = data.assets.filter((a) => /^IN[A-Z0-9]{10}$/.test(a.code || ''));
  const etfCode = (a) => String(999100 + etfs.indexOf(a));
  const amfi = ['Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date',
    ...etfs.map((a) => `${etfCode(a)};${a.code};-;${a.name};${price(a.id, dayList(START, LAST).length - 1, BASE[a.id])};07-Dec-2026`),
    `999001;INF000A01AA1;-;Invesco India Midcap Fund - Direct Plan - Growth;${price('999001', dayList(START, LAST).length - 1, BASE[999001])};07-Dec-2026`,
    '999002;INF000A01AB9;-;Invesco India Midcap Fund - Regular Plan - Growth;150.00;08-Dec-2026',
    '999004;INF000A01AD5;-;Invesco India Large & Mid Cap Fund - Direct Plan - Growth;90.00;08-Dec-2026'].join('\n');
  const codeToKey = Object.fromEntries([...etfs.map((a) => [etfCode(a), a.id]), ['118269', '118269'], ['118955', '118955'], ['118778', '118778'], ['119716', '119716'], ['999001', '999001']]);
  const USD = { BTC: 91000, ETH: 3300, SOL: 140 };
  const cgIds = { bitcoin: 'BTC', ethereum: 'ETH', solana: 'SOL' };
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const u = new URL(url), h = u.hostname, p = u.pathname, q = u.searchParams;
    if (down === 'all') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    if (h.endsWith('yahoo.com')) return down.has('yahoo') ? reply({}, 429) : reply({ chart: { result: null, error: { description: 'not simulated here' } } });
    if (h === 'api.nasdaq.com') {
      const sym = p.split('/')[3];
      if (down.has('nasdaq')) return reply({}, 403);
      if (sym === 'VOO' && q.get('assetclass') === 'stocks') return reply({ data: null, status: { rCode: 400, bCodeMessage: [{ errorMessage: 'Symbol not exists.' }] } });   // an ETF: only the "etf" class knows it
      const rows = dayList(q.get('fromdate'), LAST).map((d, i) => ({ d, c: price(sym, i, BASE[sym]) })).reverse().map(({ d, c }) => ({ date: `${d.slice(5, 7)}/${d.slice(8)}/${d.slice(0, 4)}`, close: `$${c.toFixed(2)}` }));
      return reply({ data: { symbol: sym, tradesTable: { rows } }, status: { rCode: 200 } });
    }
    if (/amfiindia\.com$/.test(h)) return down.has('amfi') ? reply({}, 503) : reply(amfi);
    if (h === 'api.mfapi.in') {
      const key = codeToKey[p.split('/')[2]]; if (!key || down.has('mfapi')) return reply({}, down.has('mfapi') ? 500 : 404);
      return reply({ meta: { scheme_name: 'X' }, data: dayList(START, LAST).map((d, i) => ({ date: `${d.slice(8)}-${d.slice(5, 7)}-${d.slice(0, 4)}`, nav: price(key, i, BASE[key]).toFixed(5) })).reverse() });
    }
    if (h === 'api.coingecko.com') {
      if (down.has('coingecko')) return reply({}, 429);
      if (p.endsWith('/simple/price')) return reply(Object.fromEntries(q.get('ids').split(',').map((id) => [id, { inr: USD[cgIds[id]] * 92, inr_24h_change: 1.5, last_updated_at: ts(TODAY, 6) }])));
      const sym = cgIds[p.split('/')[4]], n = Math.min(365, Number(q.get('days')));                      // the free plan: last 365 days only
      return reply({ prices: dayList(addDays(TODAY, -n), TODAY).map((d, i) => [ts(d) * 1000, USD[sym] * 92 * (1 + Math.sin(i / 7) * 0.02)]) });
    }
    if (h === 'min-api.cryptocompare.com') {
      if (down.has('cryptocompare')) return reply({}, 429);
      const sym = q.get('fsym'), n = Number(q.get('limit'));
      return reply({ Response: 'Success', Data: { Data: dayList(addDays(TODAY, -n), TODAY).map((d, i) => ({ time: ts(d), close: USD[sym] * 92 * (1 + Math.sin(i / 7) * 0.02) })) } });
    }
    if (h === 'data-api.binance.vision') {
      if (down.has('binance')) return reply({}, 451);
      const sym = q.get('symbol').replace('USDT', ''), n = Number(q.get('limit'));
      return reply(dayList(addDays(TODAY, -(n - 1)), TODAY).map((d, i) => [ts(d) * 1000, '1', '2', '0.5', String(USD[sym] * (1 + Math.sin(i / 7) * 0.02)), '9']));
    }
    if (h === 'api.frankfurter.dev') {
      if (down.has('frankfurter')) return reply({}, 500);
      const [from, to] = p.split('/')[2].split('..');
      return reply({ rates: Object.fromEntries(dayList(from, to).filter((d) => d <= LAST).map((d, i) => [d, { INR: 90 + i * 0.004 }])) });
    }
    if (/jsdelivr|currency-api/.test(h)) return reply({ date: TODAY, usd: { inr: 92 } });
    throw new Error(`unmocked request to ${h}`);
  };
  return { fn, calls };
}

async function freshApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'out-')); process.chdir(dir);
  setSleep(async () => {}); resetGates(); resetAmfiCache();
  const m = await import(`../prices.js?outage=${Math.random()}`); m.resetBreakers();
  return m.getPrices;
}
async function portfolioWith(getPrices, data, opts = {}) {
  const firstDates = {}; for (const t of data.transactions) if (!firstDates[t.asset] || t.date < firstDates[t.asset]) firstDates[t.asset] = t.date;
  const { prices, fx } = await getPrices({ assets: data.assets, firstDates, today: TODAY, force: true, mode: 'live', ...opts });
  const p = buildPortfolio({ assets: data.assets, transactions: data.transactions, dividends: data.dividends, prices, fx, today: TODAY });
  return { prices, fx, p };
}
const summary = (prices) => Object.entries(prices).map(([id, x]) => `${id}:${x.status}${x.eod ? '/eod' : ''}${x.approx ? '/approx' : ''}`).join(' ');

test('YAHOO COMPLETELY DOWN: every one of the 14 assets still gets a price and a full history, Value over time has no missing prices, totals are complete', async () => {
  const data = await loadWorkbook(FILE); assert.equal(data.assets.length, 14);
  const { fn, calls } = world(data, new Set(['yahoo'])); setFetch(fn);
  const { prices, fx, p } = await portfolioWith(await freshApp(), data);
  const bad = Object.entries(prices).filter(([, x]) => x.status !== 'LIVE'); assert.deepEqual(bad.map(([id, x]) => `${id}: ${x.message}`), [], summary(prices));
  assert.equal(fx.status, 'LIVE'); assert.ok(fx.series.length > 300, 'USD/INR history');
  assert.equal(p.total.complete, true); assert.deepEqual(p.total.missing, []);
  assert.equal(p.history.partial, false, `Value over time still has missing prices for: ${p.history.missing}`); assert.deepEqual(p.history.missing, []);
  for (const k of ['d1', 'm', 'y']) assert.equal(p.total.periods[k].complete, true, `period ${k}`);
  for (const a of p.assets) assert.ok(a.value.inr > 0 || a.quantity === 0, `${a.id} has a value`);
  // honest labels: US stocks are end of day, the three NSE ETFs are fund NAV, funds and crypto are exact
  for (const id of ['GOOGL', 'NVDA', 'VOO']) { assert.equal(prices[id].eod, true, id); assert.equal(prices[id].approx, false, id); assert.match(prices[id].source, /Nasdaq/); }
  for (const id of ['NIFTYBEES', 'GOLDIETF', 'SILVERBEES']) { assert.equal(prices[id].approx, true, id); assert.match(prices[id].message, /Found by ISIN/); }
  for (const id of ['CANARA-LARGECAP', 'HDFC-FLEXICAP', 'NIPPON-SMALLCAP', 'SBI-MIDCAP']) { assert.equal(prices[id].approx, false, id); assert.equal(prices[id].eod, false, id); }
  assert.match(prices['INVESCO-MIDCAP'].message, /Matched by name to "Invesco India Midcap Fund - Direct Plan - Growth"/);
  for (const id of ['BTC', 'ETH', 'SOL']) { assert.equal(prices[id].approx, false, id); assert.equal(prices[id].source, 'CoinGecko (price) + CryptoCompare (history)', id); }
  assert.equal(calls.filter((u) => /stooq/.test(u)).length, 0);
  for (const [id, x] of Object.entries(prices)) assert.ok(x.message == null || x.message.length <= 220, `${id}: a phone screen needs short messages, got ${x.message?.length} characters: ${x.message}`);
  assert.ok(fx.message == null || fx.message.length <= 220);
});

test('YAHOO and CryptoCompare down: crypto history still reaches back to the first purchase (July 2025) using Binance, marked approximate', async () => {
  const data = await loadWorkbook(FILE);
  const { fn } = world(data, new Set(['yahoo', 'cryptocompare'])); setFetch(fn);
  const { prices, p } = await portfolioWith(await freshApp(), data);
  for (const id of ['BTC', 'ETH', 'SOL']) { assert.equal(prices[id].status, 'LIVE', id); assert.equal(prices[id].approx, true, id); assert.match(prices[id].source, /Binance/); assert.match(prices[id].message, /US dollars converted/); }
  assert.equal(p.history.partial, false, `missing: ${p.history.missing}`); assert.equal(p.total.complete, true);
});

test('Yahoo and the two crypto history sources down: the missing early history is reported (never invented) while prices and recent figures still work', async () => {
  const data = await loadWorkbook(FILE);
  const { fn } = world(data, new Set(['yahoo', 'cryptocompare', 'binance'])); setFetch(fn);
  const { prices, p } = await portfolioWith(await freshApp(), data);
  for (const id of ['BTC', 'ETH', 'SOL']) { assert.equal(prices[id].status, 'LIVE', id); assert.equal(prices[id].approx, false, id); }
  assert.ok(p.assets.find((a) => a.id === 'SOL').value.inr > 0, 'today\'s value is there');
  assert.equal(p.history.partial, true, 'CoinGecko\'s free plan only has 365 days, so earlier days are honestly marked missing');
  assert.ok(p.history.missing.includes('SOL'));
  assert.ok(!p.history.missing.includes('GOOGL'));
});

test('internet disappears after a good run: nothing is invented and totals stay complete; saved prices keep their honest label, and after 6+ hours everything says "saved"', async () => {
  const data = await loadWorkbook(FILE);
  const getPrices = await freshApp();
  setFetch(world(data, new Set(['yahoo'])).fn);
  const first = await portfolioWith(getPrices, data); assert.equal(first.p.total.complete, true);

  setFetch(world(data, 'all').fn);                                           // the internet is gone
  const real = Date.now;
  try {
    let { prices, fx, p } = await portfolioWith(getPrices, data);
    assert.ok(Object.values(prices).every((x) => x.status === 'LIVE' || x.status === 'CACHED'), summary(prices));
    assert.ok(Object.values(prices).every((x) => x.current != null), 'every asset still has its last good price');
    for (const id of ['GOOGL', 'NVDA', 'VOO']) { assert.equal(prices[id].eod, true, id); assert.match(prices[id].message, /End-of-day price/); }       // the last close is still the latest close
    for (const x of Object.values(prices).filter((y) => y.status === 'CACHED')) assert.equal(x.message, 'Could not refresh. Showing the last good price.');
    assert.equal(fx.status, 'CACHED'); assert.equal(p.total.complete, true);
    assert.ok(Math.abs(p.total.valueInr - first.p.total.valueInr) < 1e-6, 'exactly the values of the last good run');
    assert.equal(p.history.partial, false);

    Date.now = () => real() + 7 * 3600 * 1000;                              // seven hours later, still offline
    ({ prices, fx, p } = await portfolioWith(getPrices, data));
    assert.ok(Object.values(prices).every((x) => x.status === 'CACHED'), summary(prices));
    assert.ok(Object.values(prices).every((x) => x.message === 'Could not refresh. Showing the last good price.'));
    assert.equal(p.total.complete, true); assert.ok(Math.abs(p.total.valueInr - first.p.total.valueInr) < 1e-6);
  } finally { Date.now = real; }
});

test('everything down on the very first run: no prices at all, each asset says why, and no number is made up', async () => {
  const data = await loadWorkbook(FILE);
  setFetch(world(data, 'all').fn);
  const { prices, p } = await portfolioWith(await freshApp(), data);
  assert.ok(Object.values(prices).every((x) => x.status === 'NONE' && x.current === null));
  assert.equal(p.total.complete, false); assert.equal(p.total.valueInr, 0);
  assert.equal(prices.GOOGL.message, 'No source answered.'); assert.match(prices.GOOGL.attempts[0].error, /could not find the server/);
});
