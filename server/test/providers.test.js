import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { parseYahooChart, parseMfapi, parseCoinGecko, parseFrankfurterSeries, pickScheme, parseNasdaqHistorical, parseTiingo, parseTwelveSeries, parseFinnhubQuote,
  parseAmfiNavAll, pickSchemeFromAmfi, parseCoinGeckoChart, parseCryptoCompareHisto, parseBinanceKlines, parseCoinbaseSpot, parseFrankfurterV2, parseCurrencyApi, parseOpenEr, cleanSeries } from '../providers.js';
import { http, getJSON, setFetch, setSleep, resetGates, hostOf, combineErrors, HttpError } from '../http.js';
import { parseEnv } from '../env.js';

const ts = (iso, h = 10) => Math.floor(Date.parse(`${iso}T${String(h).padStart(2, '0')}:00:00Z`) / 1000);

test('Yahoo: latest price replaces today\'s bar and previous close is the bar before it', () => {
  const r = parseYahooChart({ chart: { result: [{ meta: { regularMarketPrice: 110.31, regularMarketTime: ts('2026-12-07', 10), gmtoffset: 19800, currency: 'INR' },
    timestamp: [ts('2026-12-03', 4), ts('2026-12-04', 4), ts('2026-12-07', 4)], indicators: { quote: [{ close: [108, 109.5, 110.1] }] } }], error: null } });
  assert.equal(r.current, 110.31);
  assert.deepEqual(r.prevClose, { date: '2026-12-04', price: 109.5 });
  assert.equal(r.series.at(-1).date, '2026-12-07'); assert.equal(r.series.at(-1).close, 110.31);
  assert.equal(r.series.length, 3);
});
test('Yahoo: skips empty bars and rejects an error reply', () => {
  const r = parseYahooChart({ chart: { result: [{ meta: { regularMarketPrice: 5, regularMarketTime: ts('2026-12-07'), gmtoffset: 0 }, timestamp: [ts('2026-12-05'), ts('2026-12-06')], indicators: { quote: [{ close: [null, 4] }] } }] } });
  assert.deepEqual(r.series.map((s) => s.close), [4, 5]);
  assert.throws(() => parseYahooChart({ chart: { result: null, error: { description: 'No data found, symbol may be delisted' } } }), /No data found/);
  assert.throws(() => parseYahooChart({}), /no data/);
});
test('MFAPI: dates dd-mm-yyyy, newest first, NAV as text', () => {
  const r = parseMfapi({ meta: { scheme_name: 'X Direct Growth' }, data: [{ date: '08-12-2026', nav: '75.25000' }, { date: '07-12-2026', nav: '74.9' }, { date: '01-01-2020', nav: '10' }] }, '2026-01-01');
  assert.equal(r.current, 75.25); assert.deepEqual(r.prevClose, { date: '2026-12-07', price: 74.9 }); assert.equal(r.series.length, 2);
  assert.throws(() => parseMfapi({ data: [] }), /no NAV/);
});
test('MFAPI search only accepts one clear Direct Growth match', () => {
  const list = [{ schemeCode: 1, schemeName: 'Invesco India Mid Cap Fund - Direct Plan - Growth' }, { schemeCode: 2, schemeName: 'Invesco India Mid Cap Fund - Regular Plan - Growth' },
    { schemeCode: 3, schemeName: 'Invesco India Mid Cap Fund - Direct Plan - IDCW' }];
  assert.deepEqual(pickScheme(list, 'Invesco India Mid Cap Fund - Direct Growth'), { ok: true, code: '1', name: list[0].schemeName });
  assert.equal(pickScheme([], 'Whatever Fund').ok, false);
  assert.equal(pickScheme([...list, { schemeCode: 9, schemeName: 'Invesco India Mid Cap Fund Direct Plan Growth Option' }], 'Invesco India Mid Cap Fund - Direct Growth').ok, false);
});
test('CoinGecko: price and the price 24 hours ago', () => {
  const r = parseCoinGecko({ bitcoin: { inr: 7800000, inr_24h_change: -2, last_updated_at: 1700000000 } }, ['bitcoin', 'solana']);
  assert.equal(r.bitcoin.price, 7800000); assert.ok(Math.abs(r.bitcoin.prev24h - 7800000 / 0.98) < 1e-6); assert.equal(r.solana, undefined);
  assert.throws(() => parseCoinGecko({ status: { error_code: 429 } }, ['bitcoin']), /no prices/);
});
test('Frankfurter parsing (v1 object form)', () => {
  const s = parseFrankfurterSeries({ rates: { '2026-12-05': { INR: 91.5 }, '2026-12-04': { INR: 91.2 } } });
  assert.deepEqual(s, [{ date: '2026-12-04', close: 91.2 }, { date: '2026-12-05', close: 91.5 }]);
  assert.throws(() => parseFrankfurterSeries({}), /no rates/);
});
// ------------------------------------------------ fallback behaviour with a simulated network
test('when a source fails: last good price is shown as CACHED, otherwise NONE - never a made-up price', async () => {
  process.env.PRICE_NO_DOTENV = '1'; for (const k of ['TIINGO_API_KEY', 'TWELVEDATA_API_KEY', 'FINNHUB_API_KEY', 'COINGECKO_API_KEY', 'CRYPTOCOMPARE_API_KEY']) delete process.env[k];
  setSleep(async () => {}); resetGates();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-')); process.chdir(dir);
  const { getPrices, resetBreakers } = await import('../prices.js?fresh=' + Date.now()); resetBreakers();
  const assets = [{ id: 'GOOGL', name: 'G', class: 'US Stocks & ETFs', currency: 'USD', priceSource: 'yahoo:GOOGL' }, { id: 'BTC', name: 'B', class: 'Crypto', currency: 'INR', priceSource: 'coingecko:bitcoin' }];
  const firstDates = { GOOGL: '2026-11-01', BTC: '2026-11-01' };
  const yahooBody = { chart: { result: [{ meta: { regularMarketPrice: 290, regularMarketTime: ts('2026-12-07'), gmtoffset: 0 }, timestamp: [ts('2026-12-04'), ts('2026-12-07')], indicators: { quote: [{ close: [288, 290] }] } }] } };
  const real = globalThis.fetch;
  const reply = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
  globalThis.fetch = async (url) => {
    if (/coingecko/.test(url)) return reply({ bitcoin: { inr: 7800000, inr_24h_change: 1, last_updated_at: ts('2026-12-07') } });
    if (/frankfurter/.test(url)) return reply({ rates: { '2026-12-04': { INR: 91 }, '2026-12-05': { INR: 91.5 } } });
    return reply(yahooBody);
  };
  let r = await getPrices({ assets, firstDates, today: '2026-12-08', force: true, mode: 'live' });
  assert.equal(r.prices.GOOGL.status, 'LIVE'); assert.equal(r.prices.GOOGL.current, 290);
  assert.equal(r.prices.BTC.status, 'LIVE'); assert.equal(r.prices.BTC.current, 7800000); assert.equal(r.fx.status, 'LIVE');
  globalThis.fetch = async () => { throw new Error('network down'); };
  r = await getPrices({ assets, firstDates, today: '2026-12-08', force: true, mode: 'live' });
  assert.equal(r.prices.GOOGL.status, 'CACHED'); assert.equal(r.prices.GOOGL.current, 290); assert.match(r.prices.GOOGL.message, /last good price/);
  assert.equal(r.fx.status, 'CACHED');
  fs.rmSync(path.join(dir, '.cache'), { recursive: true }); process.chdir(dir);
  const { getPrices: fresh } = await import('../prices.js?fresh2=' + Date.now());
  // brand-new process with no memory and no network
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir); 
  r = await fresh({ assets: [{ ...assets[0], id: 'NEW' }], firstDates: { NEW: '2026-11-01' }, today: '2026-12-08', force: true, mode: 'live' });
  assert.equal(r.prices.NEW.status, 'NONE'); assert.equal(r.prices.NEW.current, null); assert.equal(r.fx.status, 'NONE');
  globalThis.fetch = real; setSleep();
});

// ================================================================ new parsers: each one is checked against the reply shape its service documents,
// and each must refuse a reply of the wrong shape with a message that says what was wrong.
test('Nasdaq.com: MM/DD/YYYY dates, "$1,012.50" prices, newest first; wrong symbol gives the site\'s own message', () => {
  const ok = { data: { symbol: 'GOOGL', totalRecords: 3, tradesTable: { rows: [{ date: '12/10/2026', close: '$317.18' }, { date: '12/09/2026', close: '$315.00' }, { date: '12/08/2026', close: '$1,012.50' }] } }, status: { rCode: 200 } };
  const r = parseNasdaqHistorical(ok);
  assert.deepEqual(r.series.map((x) => [x.date, x.close]), [['2026-12-08', 1012.5], ['2026-12-09', 315], ['2026-12-10', 317.18]]);
  assert.equal(r.current, 317.18); assert.deepEqual(r.prevClose, { date: '2026-12-09', price: 315 }); assert.equal(r.eod, true);
  assert.throws(() => parseNasdaqHistorical({ data: null, status: { rCode: 400, bCodeMessage: [{ errorMessage: 'Symbol not exists.' }] } }), /Symbol not exists/);
  assert.throws(() => parseNasdaqHistorical({ data: { tradesTable: { rows: [{ date: 'x', close: 'N/A' }] } } }), /no usable prices/);
});
test('Tiingo: array of daily bars; an error comes back as {detail}', () => {
  const r = parseTiingo([{ date: '2026-12-09T00:00:00.000Z', close: 315 }, { date: '2026-12-10T00:00:00.000Z', close: 317.18 }]);
  assert.equal(r.current, 317.18); assert.equal(r.date, '2026-12-10'); assert.equal(r.series.length, 2);
  assert.throws(() => parseTiingo({ detail: 'Error: Free and Power plans are limited to 500 unique symbols per month.' }), /500 unique symbols/);
});
test('Twelve Data: newest-first strings; an error comes back with status "error"', () => {
  const r = parseTwelveSeries({ meta: { symbol: 'GOOGL' }, values: [{ datetime: '2026-12-10', close: '317.18000' }, { datetime: '2026-12-09', close: '315.00000' }], status: 'ok' });
  assert.equal(r.current, 317.18); assert.deepEqual(r.series.map((x) => x.date), ['2026-12-09', '2026-12-10']);
  assert.throws(() => parseTwelveSeries({ code: 429, message: 'You have run out of API credits for the current minute.', status: 'error' }), /run out of API credits/);
});
test('Finnhub: c = price, pc = previous close; an unknown symbol comes back as zeros', () => {
  const r = parseFinnhubQuote({ c: 317.18, d: 2, pc: 315.18, t: Date.UTC(2026, 11, 10, 21, 0, 0) / 1000 });
  assert.equal(r.current, 317.18); assert.equal(r.prevClose.price, 315.18); assert.equal(r.date, '2026-12-10');
  assert.throws(() => parseFinnhubQuote({ c: 0, d: null, dp: null, h: 0, l: 0, o: 0, pc: 0, t: 0 }), /no price for this symbol/);
  assert.throws(() => parseFinnhubQuote({ error: 'Invalid API key' }), /Invalid API key/);
});
const AMFI = `Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date

Open Ended Schemes(Equity Scheme - Mid Cap Fund)

Invesco Mutual Fund

999001;INF000A01AA1;-;Invesco India Midcap Fund - Direct Plan - Growth;181.2300;10-Dec-2026
999002;INF000A01AB9;-;Invesco India Midcap Fund - Regular Plan - Growth;120.5000;10-Dec-2026
999003;-;INF000A01AC7;Invesco India Midcap Fund - Direct Plan - IDCW;90.1000;10-Dec-2026
999004;INF000A01AD5;-;Invesco India Large & Mid Cap Fund - Direct Plan - Growth;77.7000;10-Dec-2026

Other Schemes(Other Scheme - Other ETFs)

Nippon India Mutual Fund

999100;INF204KB14I2;-;Nippon India ETF Nifty 50 BeES;296.0500;09-Dec-2026
999101;INF204KC1402;-;Nippon India Silver ETF;N.A.;09-Dec-2026
`;
test('AMFI NAV file: rows found by scheme code and by ISIN; "N.A." NAVs and headings are skipped; an HTML page is refused', () => {
  const a = parseAmfiNavAll(AMFI);
  assert.equal(a.list.length, 5);
  assert.equal(a.byCode.get('999001').nav, 181.23); assert.equal(a.byCode.get('999001').date, '2026-12-10');
  assert.equal(a.byIsin.get('INF204KB14I2').code, '999100'); assert.equal(a.byCode.get('999101'), undefined);
  assert.throws(() => parseAmfiNavAll('<html>Access denied</html>'), /no usable rows/);
});
test('fund name matching: "Mid Cap" finds AMFI\'s "Midcap" but never the "Large & Mid Cap" fund', () => {
  const a = parseAmfiNavAll(AMFI);
  assert.deepEqual(pickSchemeFromAmfi(a, 'Invesco India Mid Cap Fund - Direct Growth'), { ok: true, code: '999001', name: 'Invesco India Midcap Fund - Direct Plan - Growth' });
  assert.equal(pickSchemeFromAmfi(a, 'Invesco India Large & Mid Cap Fund - Direct Growth').code, '999004');
  assert.equal(pickSchemeFromAmfi(a, 'Some Other Fund - Direct Growth').ok, false);
  // a shorter name still finds the fund when only one fund contains it - and still refuses when two do
  assert.equal(pickSchemeFromAmfi(a, 'Invesco India Mid').code, '999001');
  assert.equal(pickSchemeFromAmfi(a, 'Invesco India').ok, false);
});
test('CoinGecko chart, CryptoCompare candles, Binance klines, Coinbase spot', () => {
  const day = (d) => Date.UTC(2026, 11, d);
  const cg = parseCoinGeckoChart({ prices: [[day(8), 7700000], [day(9), 7750000], [day(9) + 3600000, 7760000]] });
  assert.deepEqual(cg.map((x) => [x.date, x.close]), [['2026-12-08', 7700000], ['2026-12-09', 7760000]]);          // one bar a day, the later point wins
  assert.throws(() => parseCoinGeckoChart({ error: { status: { error_message: 'exceeds the allowed time range' } } }), /allowed time range/);
  const cc = parseCryptoCompareHisto({ Response: 'Success', Data: { Data: [{ time: day(8) / 1000, close: 7700000 }, { time: day(9) / 1000, close: 7800000 }, { time: day(10) / 1000, close: 0 }] } });
  assert.deepEqual(cc.map((x) => x.close), [7700000, 7800000]);                                                  // a zero close means "no data", not a price
  assert.throws(() => parseCryptoCompareHisto({ Response: 'Error', Message: 'rate limit reached' }), /rate limit reached/);
  const bn = parseBinanceKlines([[day(8), '1', '2', '0.5', '92000.50', '10'], [day(9), '1', '2', '0.5', '93000.00', '10']]);
  assert.deepEqual(bn.map((x) => x.close), [92000.5, 93000]);
  assert.throws(() => parseBinanceKlines({ code: -1121, msg: 'Invalid symbol.' }), /Invalid symbol/);
  assert.equal(parseCoinbaseSpot({ data: { amount: '92000.12', base: 'BTC', currency: 'USD' } }), 92000.12);
  assert.throws(() => parseCoinbaseSpot({ errors: [{ id: 'not_found', message: 'Not found' }] }), /Not found/);
});
test('USD/INR: Frankfurter v2 list, currency-api, open.er-api; each refuses a wrong reply', () => {
  const v2 = parseFrankfurterV2([{ date: '2026-12-09', base: 'USD', quote: 'INR', rate: 92.4 }, { date: '2026-12-08', base: 'USD', quote: 'INR', rate: 92.1 }, { date: '2026-12-08', base: 'USD', quote: 'EUR', rate: 0.9 }]);
  assert.deepEqual(v2, [{ date: '2026-12-08', close: 92.1 }, { date: '2026-12-09', close: 92.4 }]);
  assert.deepEqual(parseCurrencyApi({ date: '2026-12-10', usd: { inr: 92.44, eur: 0.85 } }), { rate: 92.44, date: '2026-12-10' });
  assert.throws(() => parseCurrencyApi({ date: '2026-12-10', usd: {} }), /no INR rate/);
  assert.equal(parseOpenEr({ result: 'success', rates: { INR: 92.5 }, time_last_update_unix: Date.UTC(2026, 11, 10) / 1000 }).rate, 92.5);
  assert.throws(() => parseOpenEr({ result: 'error', 'error-type': 'quota-reached' }), /quota-reached/);
});
test('cleanSeries: one bar per date, oldest first, no bad prices', () => {
  assert.deepEqual(cleanSeries([{ date: '2026-12-02', close: 2 }, { date: '2026-12-01', close: 1 }, { date: '2026-12-02', close: 3 }, { date: 'bad', close: 9 }, { date: '2026-12-03', close: 0 }, { date: '2026-12-04', close: NaN }]),
    [{ date: '2026-12-01', close: 1 }, { date: '2026-12-02', close: 3 }]);
});
test('.env file: comments, quotes and trailing comments; real settings are never overwritten', () => {
  assert.deepEqual(parseEnv('# my keys\nTIINGO_API_KEY=abc123\nexport FINNHUB_API_KEY = "def 456"  \nTWELVEDATA_API_KEY=ghi # work key\n\nBAD LINE\n'),
    { TIINGO_API_KEY: 'abc123', FINNHUB_API_KEY: 'def 456', TWELVEDATA_API_KEY: 'ghi' });
});

// ================================================================ the request layer: retries, politeness, honest error reasons
const reply = (body, status = 200, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
test('http: a 429 is retried after the wait the site asks for, then succeeds; the wait is honoured', async () => {
  const waits = []; setSleep(async (ms) => { waits.push(ms); }); resetGates();
  let n = 0; setFetch(async () => (++n < 3 ? reply({}, 429, { 'retry-after': '2' }) : reply({ ok: 1 })));
  assert.deepEqual(await getJSON('https://example.test/a'), { ok: 1 });
  assert.equal(n, 3); assert.deepEqual(waits.filter((w) => w >= 1000), [2000, 2000]);
  setFetch(); setSleep();
});
test('http: 404 and 403 are not retried; the error says what happened and never contains the URL (it may hold a key)', async () => {
  setSleep(async () => {}); resetGates();
  for (const [status, kind] of [[404, 'not-found'], [403, 'blocked'], [401, 'blocked']]) {
    let n = 0; setFetch(async () => { n++; return reply({}, status); });
    await assert.rejects(() => http('https://api.example.test/x?token=SECRETKEY123'), (e) => { assert.equal(e.kind, kind); assert.equal(e.status, status); assert.ok(!e.message.includes('SECRETKEY123')); assert.match(e.message, /api\.example\.test answered HTTP/); return true; });
    assert.equal(n, 1, `${status} must not be retried`);
  }
  setFetch(); setSleep();
});
test('http: network problems are named - certificate, no such server, timeout - so the check tool can advise', async () => {
  setSleep(async () => {}); resetGates();
  const boom = (code, name = 'TypeError') => async () => { const e = new TypeError('fetch failed'); e.name = name; e.cause = { code }; throw e; };
  setFetch(boom('UNABLE_TO_VERIFY_LEAF_SIGNATURE')); await assert.rejects(() => http('https://a.test/'), (e) => e.kind === 'tls' && /certificate problem/.test(e.message));
  setFetch(boom('ENOTFOUND')); await assert.rejects(() => http('https://a.test/'), (e) => e.kind === 'network' && /could not find the server/.test(e.message));
  setFetch(async () => { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e; }); await assert.rejects(() => http('https://a.test/'), (e) => e.kind === 'timeout');
  let n = 0; setFetch(async () => { n++; return boom('ECONNRESET')(); }); await assert.rejects(() => http('https://a.test/', { tries: 3 })); assert.equal(n, 3, 'a dropped connection is retried');
  let t = 0; setFetch(async () => { t++; return boom('SELF_SIGNED_CERT_IN_CHAIN')(); }); await assert.rejects(() => http('https://a.test/')); assert.equal(t, 1, 'a certificate problem is not retried');
  setFetch(); setSleep();
});
test('http: a reply that is not JSON is reported as a wrong-shape reply, not a crash', async () => {
  setFetch(async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => { throw new SyntaxError('Unexpected token <'); }, text: async () => '<html>' }));
  await assert.rejects(() => getJSON('https://a.test/'), (e) => e.kind === 'shape' && /not valid JSON/.test(e.message));
  setFetch();
});
test('http: never more than 2 requests at once to Yahoo, however many assets ask together', async () => {
  resetGates(); let live = 0, peak = 0, total = 0;
  setFetch(async () => { live++; total++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 15)); live--; return reply({}); });
  setSleep(async () => {});
  await Promise.all(Array.from({ length: 10 }, (_, i) => http(`https://query1.finance.yahoo.com/v8/finance/chart/S${i}`)));
  assert.equal(total, 10); assert.ok(peak <= 2, `peak was ${peak}`); assert.ok(peak >= 1);
  assert.equal(hostOf('https://query2.finance.yahoo.com/x'), 'query2.finance.yahoo.com');
  setFetch(); setSleep();
});
test('http: a modern browser User-Agent is sent, and a different one on each retry when asked', async () => {
  setSleep(async () => {}); resetGates(); const seen = [];
  setFetch(async (u, o) => { seen.push(o.headers['User-Agent']); return seen.length < 3 ? reply({}, 429) : reply({}); });
  await http('https://query1.finance.yahoo.com/x', { rotateUA: true, tries: 3 });
  assert.ok(seen.every((u) => /Chrome\/14\d/.test(u)), 'Chrome 14x');
  assert.equal(new Set(seen).size, 3, 'a different browser name each try');
  setFetch(); setSleep();
});

test('http: errors from several attempts are combined into one readable sentence, and the kind of the first is kept', () => {
  const a = new HttpError('query1.finance.yahoo.com answered HTTP 429', { status: 429, kind: 'rate-limit' });
  const b = new HttpError('query2.finance.yahoo.com answered HTTP 429', { status: 429, kind: 'rate-limit' });
  const c = new HttpError('query2.finance.yahoo.com: timed out', { kind: 'timeout' });
  assert.equal(combineErrors([a, b]).message, 'query1.finance.yahoo.com and query2.finance.yahoo.com answered HTTP 429');
  assert.equal(combineErrors([a, b]).kind, 'rate-limit'); assert.equal(combineErrors([a, b]).transport, true);
  assert.equal(combineErrors([a, c]).message, 'query1.finance.yahoo.com answered HTTP 429 / query2.finance.yahoo.com: timed out');
  assert.equal(combineErrors([a]).message, 'query1.finance.yahoo.com answered HTTP 429');
  assert.equal(combineErrors([new Error('Yahoo: no data for this symbol')]).transport, false, 'a wrong-shape reply is not a website failure');
});
