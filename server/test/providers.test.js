import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { parseYahooChart, parseMfapi, parseCoinGecko, parseFrankfurterSeries, parseStooqCsv, pickScheme } from '../providers.js';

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
test('Frankfurter and Stooq parsing', () => {
  const s = parseFrankfurterSeries({ rates: { '2026-12-05': { INR: 91.5 }, '2026-12-04': { INR: 91.2 } } });
  assert.deepEqual(s, [{ date: '2026-12-04', close: 91.2 }, { date: '2026-12-05', close: 91.5 }]);
  const st = parseStooqCsv('Date,Open,High,Low,Close,Volume\n2026-12-03,1,2,1,100,5\n2026-12-04,1,2,1,102,5\n', '2026-12-01');
  assert.equal(st.current, 102); assert.deepEqual(st.prevClose, { date: '2026-12-03', price: 100 });
  assert.throws(() => parseStooqCsv('No data', '2026-12-01'), /no data/);
});

// ------------------------------------------------ fallback behaviour with a simulated network
test('when a source fails: last good price is shown as CACHED, otherwise NONE - never a made-up price', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-')); process.chdir(dir);
  const { getPrices } = await import('../prices.js?fresh=' + Date.now());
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
  globalThis.fetch = real;
});
