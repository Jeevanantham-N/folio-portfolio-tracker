// Scenario tests for the price chains: a simulated internet where chosen sources fail, and the checks say what the app must do.
// Nothing here touches the real internet or your real .env keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { addDays } from '../engine.js';
import { setFetch, setSleep, resetGates } from '../http.js';
import { resetAmfiCache } from '../providers.js';
import { runChain, compose, resetBreakers } from '../prices.js';

process.env.PRICE_NO_DOTENV = '1';
const KEYS = ['TIINGO_API_KEY', 'TWELVEDATA_API_KEY', 'FINNHUB_API_KEY', 'COINGECKO_API_KEY', 'CRYPTOCOMPARE_API_KEY'];
const clearKeys = () => KEYS.forEach((k) => delete process.env[k]);

// ---------------------------------------------------------------- a simulated internet
const ts = (iso, h = 10) => Math.floor(Date.parse(`${iso}T${String(h).padStart(2, '0')}:00:00Z`) / 1000);
const days = (from, to, f) => { const o = []; for (let d = from, i = 0; d <= to; d = addDays(d, 1), i++) o.push([d, f(i)]); return o; };
const reply = (body, status = 200) => ({ ok: status < 400, status, headers: { get: () => null }, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const ok = (body) => () => reply(body), st = (code) => () => reply({}, code);
const yahooBody = (pairs) => ({ chart: { result: [{ meta: { regularMarketPrice: pairs.at(-1)[1], regularMarketTime: ts(pairs.at(-1)[0]), gmtoffset: 0, currency: 'USD' }, timestamp: pairs.map(([d]) => ts(d, 4)), indicators: { quote: [{ close: pairs.map(([, c]) => c) }] } }], error: null } });
const nasdaqBody = (pairs) => ({ data: { symbol: 'X', tradesTable: { rows: [...pairs].reverse().map(([d, c]) => ({ date: `${d.slice(5, 7)}/${d.slice(8)}/${d.slice(0, 4)}`, close: `$${c.toFixed(2)}` })) } }, status: { rCode: 200 } });
const tiingoBody = (pairs) => pairs.map(([d, c]) => ({ date: `${d}T00:00:00.000Z`, close: c }));
const frankV1 = (pairs) => ({ rates: Object.fromEntries(pairs.map(([d, c]) => [d, { INR: c }])) });
const mfBody = (pairs) => ({ meta: { scheme_name: 'X' }, data: [...pairs].reverse().map(([d, c]) => ({ date: `${d.slice(8)}-${d.slice(5, 7)}-${d.slice(0, 4)}`, nav: c.toFixed(5) })) });

function network(routes) {
  const calls = [];
  setFetch(async (url) => {
    calls.push(String(url));
    for (const [re, h] of routes) if (re.test(url)) return typeof h === 'function' ? h(url) : reply(h);
    throw new Error(`unmocked request to ${new URL(url).hostname}`);   // a source the test did not expect to be called
  });
  return { calls, hit: (re) => calls.filter((u) => re.test(u)).length };
}
let n = 0;
async function app() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-')); process.chdir(dir);
  clearKeys(); setSleep(async () => {}); resetGates(); resetAmfiCache(); resetBreakers();
  const m = await import(`../prices.js?run=${++n}`);                    // a fresh module = a fresh price memory
  return { getPrices: m.getPrices, dir, cacheText: () => fs.readFileSync(path.join(dir, '.cache', 'prices.json'), 'utf8') };
}
const TODAY = '2026-12-08', FIRST = '2026-11-01', FROM = '2026-10-22';
const GOOGL = { id: 'GOOGL', name: 'Alphabet', class: 'US Stocks & ETFs', currency: 'USD', priceSource: 'yahoo:GOOGL' };
const run = (getPrices, assets, extra = {}) => getPrices({ assets, firstDates: Object.fromEntries(assets.map((a) => [a.id, FIRST])), today: TODAY, force: true, mode: 'live', ...extra });
const FX_OK = [/frankfurter/, ok(frankV1(days(FROM, '2026-12-05', (i) => 90 + i * 0.01)))];
const FX_NOW = [/currency-api|jsdelivr/, ok({ date: '2026-12-08', usd: { inr: 92 } })];
const usSeries = days(FROM, '2026-12-07', (i) => 300 + i * 0.5);

// ================================================================ US stocks
test('US stock, Yahoo refuses (429): Nasdaq.com gives the history and an end-of-day price; Stooq is never called; keyed sources are listed as skipped', async () => {
  const { getPrices } = await app();
  const net = network([[/yahoo\.com.*INR%3DX/, st(429)], [/yahoo\.com/, st(429)], [/api\.nasdaq\.com.*assetclass=stocks/, ok(nasdaqBody(usSeries))], FX_OK, FX_NOW]);
  const r = await run(getPrices, [GOOGL]), p = r.prices.GOOGL;
  assert.equal(p.status, 'LIVE'); assert.equal(p.eod, true);
  assert.equal(p.current, usSeries.at(-1)[1]); assert.match(p.source, /Nasdaq/);
  assert.match(p.message, /End-of-day/); assert.ok(p.message.length < 100, `message should be one short sentence: ${p.message}`);
  assert.match(p.attempts[0].error, /429/);                       // the reason is in the sources list, not in the message
  assert.equal(p.series[0].date <= addDays(FROM, 10), true, 'history reaches back to the first purchase');
  assert.equal(net.hit(/stooq/), 0);
  const names = p.attempts.map((a) => a.source + (a.skipped ? ' (skipped)' : a.ok ? ' ok' : ' failed'));
  assert.deepEqual(names, ['Yahoo Finance failed', 'Finnhub (skipped)', 'Tiingo (skipped)', 'Twelve Data (skipped)', 'Nasdaq.com ok']);
  assert.match(p.attempts[1].skipped, /FINNHUB_API_KEY/);
  assert.equal(r.fx.status, 'LIVE', 'USD/INR still works');
});

test('US stock: Yahoo\'s first door (query1) refuses but the second (query2) answers - still Yahoo, nothing else is called', async () => {
  const { getPrices } = await app();
  const net = network([[/query1\.finance\.yahoo\.com.*INR%3DX|query2\.finance\.yahoo\.com.*INR%3DX/, st(429)], [/query1\.finance\.yahoo\.com/, st(429)], [/query2\.finance\.yahoo\.com/, ok(yahooBody(usSeries))], FX_OK, FX_NOW]);
  const p = (await run(getPrices, [GOOGL])).prices.GOOGL;
  assert.equal(p.status, 'LIVE'); assert.equal(p.source, 'Yahoo Finance'); assert.equal(p.eod, false); assert.equal(p.current, usSeries.at(-1)[1]);
  assert.ok(net.hit(/query1.*chart\/GOOGL/) >= 1 && net.hit(/query2.*chart\/GOOGL/) === 1);
  assert.equal(net.hit(/nasdaq|stooq/), 0);
});

test('US stock, Yahoo refuses and free keys are set: Finnhub gives the live price, Tiingo the history, Nasdaq is not needed; keys never appear in any output', async () => {
  const { getPrices, cacheText } = await app();
  process.env.FINNHUB_API_KEY = 'FKEY999'; process.env.TIINGO_API_KEY = 'TKEY999';
  const net = network([[/yahoo\.com/, st(429)], [/finnhub\.io/, ok({ c: 318.5, d: 1.5, pc: 317, t: ts('2026-12-07', 21) })], [/api\.tiingo\.com/, ok(tiingoBody(usSeries))], FX_OK, FX_NOW]);
  const r = await run(getPrices, [GOOGL]), p = r.prices.GOOGL;
  assert.equal(p.status, 'LIVE'); assert.equal(p.eod, false); assert.equal(p.current, 318.5);
  assert.match(p.source, /Finnhub \(price\) \+ Tiingo.*\(history\)/);
  assert.equal(p.prevClose.price, 317); assert.ok(p.prevClose.date < '2026-12-07');
  assert.equal(p.series.at(-1).close, 318.5, "today's bar is the live price");
  assert.equal(net.hit(/nasdaq/), 0, 'no need for a further source once price and history are both found');
  assert.ok(!JSON.stringify(r).includes('KEY999') && !cacheText().includes('KEY999'), 'API keys must never be copied into results or the cache file');
  delete process.env.FINNHUB_API_KEY; delete process.env.TIINGO_API_KEY;
});

test('US stock, every source fails: no price (never a guess), and the message names each source and why', async () => {
  const { getPrices } = await app();
  network([[/yahoo\.com/, st(429)], [/api\.nasdaq\.com/, st(403)], [/frankfurter|currency-api|jsdelivr|er-api/, st(500)]]);
  const r = await run(getPrices, [GOOGL]), p = r.prices.GOOGL;
  assert.equal(p.status, 'NONE'); assert.equal(p.current, null); assert.equal(p.series.length, 0);
  assert.equal(p.message, 'No source answered.');
  assert.match(p.attempts.find((a) => a.source === 'Yahoo Finance').error, /429/); assert.match(p.attempts.find((a) => a.source === 'Nasdaq.com').error, /403/);
  assert.equal(r.fx.status, 'NONE'); assert.equal(r.fx.message, 'No source answered.');
});

test('the price is asked for every couple of minutes, the history only every few hours; a refresh asks for a short window only', async () => {
  const { getPrices } = await app();
  const body = yahooBody(days(FROM, '2026-12-07', (i) => 300 + i * 0.5));
  const net = network([[/yahoo\.com.*INR%3DX/, ok(yahooBody(days(FROM, '2026-12-07', () => 92)))], [/yahoo\.com/, ok(body)], FX_OK]);
  const r1 = await run(getPrices, [GOOGL], { force: false }), first = net.calls.length;
  assert.ok(first > 0 && r1.prices.GOOGL.status === 'LIVE');
  const p1 = Number(net.calls.find((u) => /chart\/GOOGL/.test(u)).match(/period1=(\d+)/)[1]);
  net.calls.length = 0;
  const r2 = await run(getPrices, [GOOGL], { force: false });
  assert.equal(net.calls.length, 0, 'inside the time limit nothing is fetched again'); assert.equal(r2.prices.GOOGL.status, 'LIVE');
  const r3 = await run(getPrices, [GOOGL], { force: true });
  const p3 = Number(net.calls.find((u) => /chart\/GOOGL/.test(u)).match(/period1=(\d+)/)[1]);
  assert.ok(p3 > p1 + 20 * 86400, 'a refresh asks Yahoo for about the last 10 days, not the whole history again');
  assert.equal(r3.prices.GOOGL.series.length, r1.prices.GOOGL.series.length, 'the saved history is kept');
});

test('a saved end-of-day price stays "end of day" (not "saved") for hours; only after 6 hours without any source does it become "saved"', async () => {
  const { getPrices } = await app();
  network([[/yahoo\.com/, st(429)], [/api\.nasdaq\.com/, ok(nasdaqBody(usSeries))], FX_OK, FX_NOW]);
  await run(getPrices, [GOOGL], { force: false });
  network([[/.*/, st(503)]]);                                              // now every source is down
  const real = Date.now; const at = (min) => { Date.now = () => real() + min * 60000; };
  try {
    at(20); let p = (await run(getPrices, [GOOGL], { force: false })).prices.GOOGL;
    assert.equal(p.status, 'LIVE'); assert.equal(p.eod, true); assert.equal(p.current, usSeries.at(-1)[1]);
    at(7 * 60); p = (await run(getPrices, [GOOGL], { force: false })).prices.GOOGL;
    assert.equal(p.status, 'CACHED'); assert.match(p.message, /last good price/); assert.equal(p.current, usSeries.at(-1)[1]);
  } finally { Date.now = real; }
});

// ================================================================ Indian ETFs and mutual funds
const AMFI = `Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date
Open Ended Schemes(Equity Scheme - Mid Cap Fund)
999001;INF000A01AA1;-;Invesco India Midcap Fund - Direct Plan - Growth;181.2300;10-Dec-2026
999002;INF000A01AB9;-;Invesco India Midcap Fund - Regular Plan - Growth;120.5000;10-Dec-2026
999003;-;INF000A01AC7;Invesco India Midcap Fund - Direct Plan - IDCW;90.1000;10-Dec-2026
999004;INF000A01AD5;-;Invesco India Large & Mid Cap Fund - Direct Plan - Growth;77.7000;10-Dec-2026
999100;INF204KB14I2;-;Nippon India ETF Nifty 50 BeES;296.0500;09-Dec-2026
`;
const navSeries = days(FROM, '2026-12-07', (i) => 280 + i * 0.3);
const NIFTY = { id: 'NIFTYBEES', name: 'Nippon India ETF Nifty BeES', class: 'Indian Stocks & ETFs', currency: 'INR', priceSource: 'yahoo:NIFTYBEES.NS', code: 'INF204KB14I2' };

test('NSE ETF, Yahoo refuses on both listings: the fund\'s official NAV (found by the ISIN in your sheet) is used and clearly marked approximate; the code is remembered', async () => {
  const { getPrices, cacheText } = await app();
  const net = network([[/yahoo\.com/, st(429)], [/NAVAll\.txt/, ok(AMFI)], [/api\.mfapi\.in\/mf\/999100/, ok(mfBody(navSeries))]]);
  const p = (await run(getPrices, [NIFTY])).prices.NIFTYBEES;
  assert.equal(p.status, 'LIVE'); assert.equal(p.approx, true); assert.match(p.source, /AMFI/);
  assert.equal(p.current, navSeries.at(-1)[1]);
  assert.match(p.message, /official NAV from AMFI, not the exchange price/); assert.match(p.message, /Found by ISIN INF204KB14I2/);
  assert.deepEqual(p.attempts.map((a) => a.source), ['Yahoo Finance (NSE)', 'Yahoo Finance (BSE listing)', 'AMFI fund NAV (approximate)']);
  assert.equal(net.hit(/mf\/search/), 0);
  assert.match(cacheText(), /"resolvedCode":"999100"/);
  const q = (await run(getPrices, [NIFTY], { force: true })).prices.NIFTYBEES;               // a refresh needs only today's NAV: one small file, no search
  assert.equal(q.current, 296.05); assert.equal(q.approx, true); assert.equal(q.series.at(-1).date, '2026-12-09');
});

test('NSE ETF: when the NSE listing works, that real exchange price is used and nothing is flagged', async () => {
  const { getPrices } = await app();
  const net = network([[/NIFTYBEES\.NS/, ok(yahooBody(days(FROM, '2026-12-07', (i) => 280 + i * 0.3)))], [/NIFTYBEES\.BO|NAVAll|mfapi/, st(500)]]);
  const p = (await run(getPrices, [NIFTY])).prices.NIFTYBEES;
  assert.equal(p.status, 'LIVE'); assert.equal(p.approx, false); assert.equal(p.eod, false); assert.equal(p.message, null);
  assert.equal(net.calls.length, 1);
});

const INVESCO = { id: 'INVESCO-MIDCAP', name: 'Invesco India Mid Cap Fund - Direct Growth', class: 'Mutual Funds', currency: 'INR', priceSource: 'amfi:(find by fund name)' };
test('mutual fund with no code: found by name in AMFI\'s own list ("Mid Cap" = "Midcap", and not the Large & Mid Cap fund), then remembered', async () => {
  const { getPrices, cacheText } = await app();
  const net = network([[/NAVAll\.txt/, ok(AMFI)], [/api\.mfapi\.in\/mf\/999001/, ok(mfBody(days(FROM, '2026-12-07', (i) => 150 + i * 0.4)))]]);
  const p = (await run(getPrices, [INVESCO])).prices['INVESCO-MIDCAP'];
  assert.equal(p.status, 'LIVE'); assert.equal(p.approx, false); assert.equal(p.current, 150 + 46 * 0.4);
  assert.match(p.message, /Matched by name to "Invesco India Midcap Fund - Direct Plan - Growth" \(AMFI code 999001\)/);
  assert.equal(net.hit(/mf\/search/), 0, 'the unreliable name-search service is not needed');
  assert.match(cacheText(), /"resolvedCode":"999001"/);
});
test('mutual fund, MFAPI down: AMFI\'s official file still gives today\'s NAV, and the missing history is stated', async () => {
  const { getPrices } = await app();
  network([[/api\.mfapi\.in/, st(500)], [/NAVAll\.txt/, ok(AMFI)]]);
  const p = (await run(getPrices, [{ ...INVESCO, code: '999001', priceSource: 'amfi:999001' }])).prices['INVESCO-MIDCAP'];
  assert.equal(p.status, 'LIVE'); assert.equal(p.current, 181.23); assert.match(p.source, /AMFI official NAV file/);
  assert.match(p.attempts.find((a) => a.source === 'MFAPI.in').error, /500/); assert.match(p.message, /No price history from any source/);
});

// ================================================================ crypto
const BTC = { id: 'BTC', name: 'Bitcoin', class: 'Crypto', currency: 'INR', priceSource: 'coingecko:bitcoin' };
const ccBody = (pairs) => ({ Response: 'Success', Data: { Data: pairs.map(([d, c]) => ({ time: ts(d, 0), close: c })) } });
const btcInr = days(FROM, TODAY, (i) => 7700000 + i * 1000);
const klines = (pairs) => pairs.map(([d, c]) => [ts(d, 0) * 1000, '1', '2', '0.5', String(c), '9']);

test('crypto, CoinGecko rate-limited: CryptoCompare supplies rupee price and history; Binance and Coinbase are not touched', async () => {
  const { getPrices } = await app();
  const net = network([[/coingecko/, st(429)], [/cryptocompare/, ok(ccBody(btcInr))], FX_OK, FX_NOW]);
  const p = (await run(getPrices, [BTC])).prices.BTC;
  assert.equal(p.status, 'LIVE'); assert.equal(p.approx, false); assert.equal(p.source, 'CryptoCompare');
  assert.equal(p.current, btcInr.at(-1)[1]); assert.ok(p.series.length > 40);
  assert.equal(net.hit(/binance|coinbase/), 0);
  assert.equal(p.message, 'CoinGecko did not answer, so CryptoCompare was used.');
});

test('crypto, the three rupee sources fail: Binance dollar prices are converted with each day\'s USD/INR and marked approximate', async () => {
  const { getPrices } = await app();
  const usd = days(FROM, TODAY, (i) => 90000 + i * 10);
  network([[/coingecko|cryptocompare|yahoo\.com/, st(429)], [/data-api\.binance\.vision/, ok(klines(usd))], FX_OK, FX_NOW]);
  const r = await run(getPrices, [BTC]), p = r.prices.BTC;
  assert.equal(p.status, 'LIVE'); assert.equal(p.approx, true); assert.match(p.source, /Binance/);
  assert.ok(Math.abs(p.current - usd.at(-1)[1] * 92) < 1e-6, 'today\'s price uses today\'s USD/INR');
  const bar = p.series.find((s) => s.date === '2026-11-10'), usdBar = usd.find(([d]) => d === '2026-11-10')[1];
  const rate = 90 + 19 * 0.01;                                              // the Frankfurter rate for that day in this simulation
  assert.ok(Math.abs(bar.close - usdBar * rate) < 1e-6, 'older days use that day\'s rate');
  assert.match(p.message, /US dollars converted with the USD\/INR rate/);
  assert.equal(r.fx.status, 'LIVE');
});

test('crypto refresh when only Coinbase answers: price = dollar spot x USD/INR, the saved history is kept', async () => {
  const { getPrices } = await app();
  network([[/coingecko/, st(429)], [/cryptocompare/, ok(ccBody(btcInr))], FX_OK, FX_NOW]);
  const first = (await run(getPrices, [BTC])).prices.BTC;
  network([[/coingecko|cryptocompare|yahoo\.com|binance/, st(451)], [/coinbase/, ok({ data: { amount: '95000.00', currency: 'USD' } })], FX_NOW]);
  const p = (await run(getPrices, [BTC], { force: true })).prices.BTC;
  assert.equal(p.status, 'LIVE'); assert.equal(p.approx, true); assert.ok(Math.abs(p.current - 95000 * 92) < 1e-6);
  assert.ok(p.series.length >= first.series.length - 1, 'history from the earlier run is kept');
});

test('crypto: a history in the wrong unit is refused (a rupee price next to a history of about 300 cannot both be right)', async () => {
  const { getPrices } = await app();
  network([[/api\.coingecko\.com\/api\/v3\/simple/, ok({ bitcoin: { inr: 7800000, inr_24h_change: 1, last_updated_at: ts('2026-12-08') } })], [/coingecko.*market_chart/, st(429)], [/cryptocompare/, st(429)],
    [/yahoo\.com/, ok(yahooBody(days(FROM, '2026-12-07', () => 300)))], [/binance|coinbase/, st(451)], FX_NOW, FX_OK]);
  const p = (await run(getPrices, [BTC])).prices.BTC;
  assert.equal(p.current, 7800000); assert.equal(p.series.length, 1);
  assert.match(p.message, /did not match the CoinGecko price, so the history was ignored/);
});

// ================================================================ USD/INR and odd cases
test('USD/INR: Frankfurter v1 gone (404) -> v2 answers; Yahoo refuses -> the daily-rate CDN gives today\'s rate', async () => {
  const { getPrices } = await app();
  const v2 = days(FROM, '2026-12-05', (i) => 90 + i * 0.01).map(([date, rate]) => ({ date, base: 'USD', quote: 'INR', rate }));
  network([[/frankfurter\.dev\/v1/, st(404)], [/frankfurter\.dev\/v2/, ok(v2)], [/yahoo\.com.*INR%3DX/, st(429)], [/yahoo\.com/, ok(yahooBody(usSeries))], FX_NOW]);
  const fx = (await run(getPrices, [GOOGL])).fx;
  assert.equal(fx.status, 'LIVE'); assert.equal(fx.current, 92); assert.equal(fx.series.length, v2.length);
  assert.match(fx.source, /currency-api.*\+ ECB|ECB.*Frankfurter/);
  assert.deepEqual(fx.attempts.filter((a) => a.ok).map((a) => a.source), ['Frankfurter (ECB)', 'currency-api']);
});

test('an unknown price_source in the sheet is reported in plain words', async () => {
  const { getPrices } = await app(); network([]);
  const p = (await run(getPrices, [{ id: 'X', name: 'X', class: 'Other', currency: 'INR', priceSource: 'bloomberg:XYZ' }])).prices.X;
  assert.equal(p.status, 'NONE'); assert.match(p.message, /Unknown price_source "bloomberg:XYZ"/);
});

// ================================================================ the chain runner itself
const src = (name, o) => ({ name, quote: false, history: false, ...o });
const bars = (from, to, base = 100) => days(from, to, (i) => base + i).map(([date, close]) => ({ date, close }));
const ctxFor = (need) => ({ from: FROM, today: TODAY, need, fromFor: () => FROM });

test('runChain: stops at the first source that gives a live price and enough history', async () => {
  let called = [];
  const mk = (name, r) => src(name, { quote: true, history: true, run: async () => { called.push(name); return r; } });
  const full = { current: 150, date: '2026-12-07', prevClose: null, series: bars(FROM, '2026-12-07') };
  const r = await runChain([mk('A', full), mk('B', full)], ctxFor({ quote: true, history: true }));
  assert.deepEqual(called, ['A']); assert.equal(r.quote.value, 150); assert.equal(r.history.covers, true);
});
test('runChain: a live price from a short source is combined with history from a later one; a history-only source is skipped when no history is needed', async () => {
  const called = [];
  const chain = [
    src('quoteOnly', { quote: true, run: async () => { called.push('quoteOnly'); return { current: 99, date: '2026-12-07' }; } }),
    src('histOnly', { history: true, run: async () => { called.push('histOnly'); return { current: 98, series: bars(FROM, '2026-12-07', 90), eod: true }; } }),
  ];
  let r = await runChain(chain, ctxFor({ quote: true, history: true }));
  assert.deepEqual(called, ['quoteOnly', 'histOnly']); assert.equal(r.quote.source, 'quoteOnly'); assert.equal(r.history.source, 'histOnly');
  called.length = 0; r = await runChain(chain, ctxFor({ quote: true, history: false }));
  assert.deepEqual(called, ['quoteOnly']);
  called.length = 0; r = await runChain(chain, ctxFor({ quote: false, history: true }));
  assert.deepEqual(called, ['histOnly'], 'quote not wanted: the quote-only source is not called');
});
test('runChain: an end-of-day price is replaced when a later source has a live one; a source needing a missing key is skipped, not failed', async () => {
  const chain = [
    src('eod', { quote: true, history: true, run: async () => ({ current: 100, date: '2026-12-07', eod: true, series: bars(FROM, '2026-12-07') }) }),
    src('keyed', { quote: true, key: 'NO_SUCH_KEY_FOR_TEST', run: async () => { throw new Error('must not run'); } }),
    src('live', { quote: true, run: async () => ({ current: 101, date: '2026-12-08' }) }),
  ];
  const r = await runChain(chain, ctxFor({ quote: true, history: true }));
  assert.equal(r.quote.source, 'live'); assert.equal(r.quote.eod, false); assert.equal(r.history.source, 'eod');
  assert.match(r.attempts[1].skipped, /NO_SUCH_KEY_FOR_TEST/); assert.equal(r.attempts[1].ok, undefined);
});
test('runChain: the longer history wins when none reaches back far enough; a history that disagrees with the price is dropped', async () => {
  const chain = [
    src('short', { history: true, run: async () => ({ current: 100, series: bars('2026-12-01', '2026-12-07'), eod: true }) }),
    src('longer', { history: true, run: async () => ({ current: 100, series: bars('2026-11-15', '2026-12-07'), eod: true }) }),
  ];
  let r = await runChain(chain, ctxFor({ quote: true, history: true }));
  assert.equal(r.history.source, 'longer'); assert.equal(r.history.covers, false);
  const wrong = [src('price', { quote: true, run: async () => ({ current: 7800000, date: '2026-12-08' }) }), src('usd', { history: true, run: async () => ({ series: bars(FROM, '2026-12-07', 300) }) })];
  r = await runChain(wrong, ctxFor({ quote: true, history: true }));
  assert.equal(r.history, null); assert.match(r.problems[0], /did not match the price price/);
});
test('compose: today\'s bar is the live price, previous close gets a date, and a price older than the history does not overwrite it', () => {
  const hist = { series: bars('2026-12-01', '2026-12-05', 100) };
  let c = compose({ value: 110, date: '2026-12-08', prevClose: { date: null, price: 104.5 } }, hist, TODAY);
  assert.equal(c.series.at(-1).date, '2026-12-08'); assert.equal(c.series.at(-1).close, 110); assert.deepEqual(c.prevClose, { date: '2026-12-05', price: 104.5 });
  c = compose({ value: 110, date: '2026-12-05', prevClose: null }, hist, TODAY);
  assert.equal(c.series.at(-1).close, 110); assert.deepEqual(c.prevClose, { date: '2026-12-04', price: 103 });
  c = compose({ value: 90, date: '2026-12-03', prevClose: null }, hist, TODAY);
  assert.equal(c.series.at(-1).close, 104, 'history already has newer bars: the older quote is not forced on top of them');
  c = compose({ value: 55, date: null, prevClose: null }, null, TODAY);
  assert.deepEqual(c.series, [{ date: TODAY, close: 55 }]); assert.equal(c.prevClose, null);
});

test('a source that keeps failing is paused after 3 failures in a row, so 10 assets do not each wait out their own timeouts; `fresh` (npm run check) ignores the pause', async () => {
  const { getPrices } = await app();
  const many = Array.from({ length: 10 }, (_, i) => ({ ...GOOGL, id: `S${i}`, priceSource: `yahoo:S${i}` }));
  const net = network([[/yahoo\.com/, st(429)], [/api\.nasdaq\.com/, ok(nasdaqBody(usSeries))], FX_OK, FX_NOW]);
  const r = await getPrices({ assets: many, firstDates: Object.fromEntries(many.map((a) => [a.id, FIRST])), today: TODAY, force: true, mode: 'live' });
  const yahooCalls = net.calls.filter((u) => /chart\/S\d/.test(u)).length;
  assert.ok(yahooCalls <= 3 * 2 * 2 + 4 * 2 * 2, `Yahoo was asked ${yahooCalls} times for 10 assets`);        // 3 failures to trip it (2 doors x 2 tries), plus the few already in flight
  assert.ok(many.every((a) => r.prices[a.id].status === 'LIVE'), 'every asset still got its price from the next source');
  assert.ok(Object.values(r.prices).some((p) => p.attempts[0].kind === 'paused'), 'later assets were told Yahoo is paused');
  assert.match(Object.values(r.prices).find((p) => p.attempts[0].kind === 'paused').attempts[0].error, /^paused for a few minutes after \d+ failures in a row \(rate limited\)$/);   // in words, never a cut-off error string
  const before = net.calls.length;
  await getPrices({ assets: [many[0]], firstDates: { S0: FIRST }, today: TODAY, force: true, fresh: true, mode: 'live' });
  assert.ok(net.calls.slice(before).some((u) => /chart\/S0/.test(u)), '`fresh` really asks Yahoo again');
});
test('a source that works resets its failure count; symbol-specific problems ("no data for this symbol") never pause a whole website', async () => {
  const { getPrices } = await app();
  const many = Array.from({ length: 6 }, (_, i) => ({ ...GOOGL, id: `T${i}`, priceSource: `yahoo:T${i}` }));
  const net = network([[/yahoo\.com/, ok({ chart: { result: null, error: { description: 'No data found, symbol may be delisted' } } })], [/api\.nasdaq\.com/, ok(nasdaqBody(usSeries))], FX_OK, FX_NOW]);
  const r = await getPrices({ assets: many, firstDates: Object.fromEntries(many.map((a) => [a.id, FIRST])), today: TODAY, force: true, mode: 'live' });
  assert.equal(net.calls.filter((u) => /chart\/T\d/.test(u)).length, 6, 'Yahoo is asked once per symbol: a wrong symbol is not a website failure');
  assert.ok(many.every((a) => r.prices[a.id].attempts[0].kind !== 'paused'));
});

test('what the page is told about each source: only name, outcome and reason; kept on later refreshes that need no request; never an address or a key', async () => {
  const { getPrices } = await app();
  process.env.FINNHUB_API_KEY = 'SECRETKEY777';
  network([[/yahoo\.com/, st(429)], [/finnhub\.io/, st(403)], [/api\.nasdaq\.com/, ok(nasdaqBody(usSeries))], FX_OK, FX_NOW]);
  const r1 = await run(getPrices, [GOOGL], { force: false });
  const p = r1.prices.GOOGL;
  assert.deepEqual(p.attempts.map((a) => Object.keys(a).sort().join()), p.attempts.map(() => 'error,kind,ms,ok,skipped,source,used'));
  assert.ok(p.attempts.filter((a) => a.ok !== null).every((a) => Number.isFinite(a.ms)), 'how long each source took is kept (npm run check prints it)');
  assert.deepEqual(p.attempts.map((a) => [a.source, a.ok]), [['Yahoo Finance', false], ['Finnhub', false], ['Tiingo', null], ['Twelve Data', null], ['Nasdaq.com', true]]);
  assert.match(p.attempts[2].skipped, /TIINGO_API_KEY/); assert.match(p.attempts[0].error, /429/); assert.ok(p.attemptsAt && !Number.isNaN(Date.parse(p.attemptsAt)));
  assert.ok(!JSON.stringify([r1.prices, r1.fx]).match(/https?:|SECRETKEY777|apikey|token=/i), 'no address, no key anywhere in what the page receives');
  assert.ok(r1.fx.attempts.length > 0 && r1.fx.attemptsAt);
  const net = network([[/.*/, st(500)]]);                                        // a second look inside the time limits: no request at all
  const r2 = await run(getPrices, [GOOGL], { force: false });
  assert.equal(net.calls.length, 0); assert.deepEqual(r2.prices.GOOGL.attempts, p.attempts); assert.equal(r2.prices.GOOGL.attemptsAt, p.attemptsAt);
  assert.deepEqual(r2.fx.attempts, r1.fx.attempts);
  delete process.env.FINNHUB_API_KEY;
});
