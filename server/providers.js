// One small function per data source. Each parser checks the shape of what it receives and throws a clear
// error if the source changed - the caller then tries the next source or shows "no price". Nothing is invented.
//
// Free sources used (all free; the ones marked KEY need a free key you paste into .env - see .env.example):
//   US stocks/ETFs  : Yahoo Finance | Tiingo (KEY) | Twelve Data (KEY) | Nasdaq.com | Finnhub (KEY, price only)
//   Indian ETFs     : Yahoo Finance (NSE, then BSE listing) | AMFI official fund NAV (approximate)
//   Indian MFs      : MFAPI.in | AMFI official NAV file
//   Crypto (in INR) : CoinGecko | CryptoCompare | Yahoo Finance | Binance public data (USDT x USD/INR) | Coinbase (USD x USD/INR)
//   USD/INR         : Frankfurter (ECB) | Yahoo Finance | fawazahmed0 currency-api | open.er-api.com | Twelve Data (KEY)
// Stooq was removed: since March 2026 it needs a captcha key and it announced it will stop serving data on 1 Jan 2027.
import { iso, addDays } from './engine.js';
import { getJSON, getText, combineErrors, HttpError } from './http.js';

const fin = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const num = (v) => fin(typeof v === 'string' ? Number(v.replace(/[$,\s]/g, '')) : v);
const env = (name) => (process.env[name] || '').trim() || null;
const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const utcDate = (ms) => iso(new Date(ms));
const dateIn = (tz, ms) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(ms));

/** Oldest first, one bar per date (the last one wins), only real prices. */
export function cleanSeries(series) {
  const m = new Map();
  for (const s of series || []) if (s && DATE.test(s.date) && fin(s.close)) m.set(s.date, { date: s.date, close: s.close });
  return [...m.values()].sort(byDate);
}
/** Turns a clean daily series into the common result shape. `eod` = end-of-day close, not a live quote. */
function fromSeries(series, extra = {}) {
  const s = cleanSeries(series);
  if (!s.length) throw new Error(`${extra.label || 'Source'}: no prices in the reply`);
  const last = s[s.length - 1], prev = s[s.length - 2];
  const { label, ...rest } = extra;
  return { current: last.close, date: last.date, asOf: last.date, prevClose: prev ? { date: prev.date, price: prev.close } : null, series: s, ...rest };
}

// ================================================================ Yahoo Finance (stocks, ETFs, crypto, INR=X)
export function parseYahooChart(json) {
  const r = json?.chart?.result?.[0];
  if (!r) throw new Error(`Yahoo: ${json?.chart?.error?.description || 'no data for this symbol'}`);
  const meta = r.meta || {}, off = meta.gmtoffset || 0;
  const ts = r.timestamp || [], closes = r.indicators?.quote?.[0]?.close || [];
  const series = [];
  ts.forEach((t, i) => { const c = fin(closes[i]); if (c != null) series.push({ date: iso(new Date((t + off) * 1000)), close: c }); });
  const lastClose = series.length ? series[series.length - 1].close : null;
  const current = fin(meta.regularMarketPrice) ?? lastClose;
  if (current == null) throw new Error('Yahoo: no price in the response');
  const tNow = meta.regularMarketTime || ts[ts.length - 1];
  const lastDate = tNow ? iso(new Date((tNow + off) * 1000)) : series[series.length - 1]?.date;
  // make sure the final bar is the latest price, then take the bar before it as "previous close"
  const bars = series.filter((s) => s.date < lastDate);
  bars.push({ date: lastDate, close: current });
  const prev = bars.length > 1 ? bars[bars.length - 2] : null;
  return { current, date: lastDate, asOf: tNow ? new Date(tNow * 1000).toISOString() : null, prevClose: prev ? { date: prev.date, price: prev.close } : null, series: bars, currency: meta.currency || null };
}
const YAHOO_HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
const YAHOO_HEADERS = { Accept: 'application/json,text/plain,*/*', Referer: 'https://finance.yahoo.com/', Origin: 'https://finance.yahoo.com' };
export async function yahoo(symbol, fromDate) {
  const p1 = Math.floor(Date.parse(fromDate + 'T00:00:00Z') / 1000), p2 = Math.floor(Date.now() / 1000) + 86400;
  const errors = [];
  for (const host of YAHOO_HOSTS) {                       // query1 and query2 are two doors to the same service; one may answer when the other refuses
    try {
      const url = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${p1}&period2=${p2}&interval=1d&includePrePost=false`;
      return { ...parseYahooChart(await getJSON(url, { headers: YAHOO_HEADERS, rotateUA: true, tries: 2 })), source: 'Yahoo Finance' };
    } catch (e) {
      errors.push(e);
      if (!e.transport) break;                              // "no data for this symbol": the other door will say the same
    }
  }
  throw combineErrors(errors);
}

// ================================================================ Nasdaq.com (US stocks and ETFs, end of day, no key)
export function parseNasdaqHistorical(json) {
  const rows = json?.data?.tradesTable?.rows;
  if (!Array.isArray(rows) || !rows.length) {
    const why = json?.status?.bCodeMessage?.[0]?.errorMessage || json?.message;
    throw new Error(`Nasdaq: ${why || 'no price rows for this symbol'}`);
  }
  const series = rows.map((r) => {
    const m = String(r?.date).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);       // MM/DD/YYYY
    const c = num(r?.close);                                               // "$317.18"
    return m && c ? { date: `${m[3]}-${m[1]}-${m[2]}`, close: c } : null;
  }).filter(Boolean);
  if (!series.length) throw new Error('Nasdaq: no usable prices in the reply');
  return fromSeries(series, { eod: true, label: 'Nasdaq' });
}
export async function nasdaq(symbol, fromDate, today) {
  const errors = [];
  for (const cls of ['stocks', 'etf']) {                  // the site needs to be told which kind it is
    try {
      const url = `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/historical?assetclass=${cls}&fromdate=${fromDate}&todate=${today}&limit=9999`;
      const headers = { Accept: 'application/json, text/plain, */*', Origin: 'https://www.nasdaq.com', Referer: 'https://www.nasdaq.com/' };
      return { ...parseNasdaqHistorical(await getJSON(url, { headers, tries: 2 })), source: 'Nasdaq.com (end of day)' };
    } catch (e) { errors.push(e); if (e.transport) break; }
  }
  throw combineErrors(errors);
}

// ================================================================ Tiingo (US stocks/ETFs, end of day, free key)
export function parseTiingo(json) {
  if (!Array.isArray(json)) throw new Error(`Tiingo: ${json?.detail || 'unexpected reply'}`);
  return fromSeries(json.map((r) => ({ date: String(r?.date).slice(0, 10), close: fin(r?.close) })), { eod: true, label: 'Tiingo' });
}
export async function tiingo(symbol, fromDate) {
  const token = env('TIINGO_API_KEY');
  const url = `https://api.tiingo.com/tiingo/daily/${encodeURIComponent(symbol.toLowerCase().replace(/[.]/g, '-'))}/prices?startDate=${fromDate}&token=${encodeURIComponent(token)}`;
  return { ...parseTiingo(await getJSON(url, { tries: 2 })), source: 'Tiingo (end of day)' };
}

// ================================================================ Twelve Data (US stocks and USD/INR, end of day, free key: 800 calls a day)
export function parseTwelveSeries(json) {
  if (json?.status === 'error' || !Array.isArray(json?.values)) throw new Error(`Twelve Data: ${json?.message || 'unexpected reply'}`);
  return fromSeries(json.values.map((v) => ({ date: String(v?.datetime).slice(0, 10), close: num(v?.close) })), { eod: true, label: 'Twelve Data' });
}
export async function twelveData(symbol, fromDate) {
  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}&interval=1day&start_date=${fromDate}&outputsize=5000&order=ASC&apikey=${encodeURIComponent(env('TWELVEDATA_API_KEY'))}`;
  return { ...parseTwelveSeries(await getJSON(url, { tries: 2 })), source: 'Twelve Data (end of day)' };
}

// ================================================================ Finnhub (US stocks, live price only, free key: 60 calls a minute)
export function parseFinnhubQuote(json) {
  const c = fin(json?.c);
  if (c == null) throw new Error(json?.error ? `Finnhub: ${json.error}` : 'Finnhub: no price for this symbol (the free plan covers US stocks only)');
  const t = Number(json.t) > 0 ? Number(json.t) * 1000 : null, pc = fin(json.pc);
  return { current: c, date: t ? dateIn('America/New_York', t) : null, asOf: t ? new Date(t).toISOString() : null, prevClose: pc ? { date: null, price: pc } : null };
}
export async function finnhubQuote(symbol) {
  const url = `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(env('FINNHUB_API_KEY'))}`;
  return { ...parseFinnhubQuote(await getJSON(url, { tries: 2 })), source: 'Finnhub' };
}

// ================================================================ AMFI official NAV file + MFAPI.in (Indian mutual funds and ETF NAVs)
/** AMFI's daily file: Scheme Code;ISIN payout/growth;ISIN reinvest;Scheme Name;NAV;DD-Mon-YYYY (category headings and blank lines in between). */
export function parseAmfiNavAll(text) {
  const MON = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
  const list = [], byCode = new Map(), byIsin = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const c = line.split(';');
    if (c.length < 6 || !/^\d+$/.test(c[0].trim())) continue;
    const nav = num(c[4].trim()), m = c[5].trim().match(/^(\d{2})-([A-Za-z]{3})-(\d{4})$/);
    if (!nav || !m || !MON[m[2].toLowerCase()]) continue;
    const row = { code: c[0].trim(), isin: [c[1], c[2]].map((s) => s.trim()).filter((s) => /^IN[A-Z0-9]{10}$/.test(s)), name: c[3].trim(), nav, date: `${m[3]}-${MON[m[2].toLowerCase()]}-${m[1]}` };
    list.push(row); byCode.set(row.code, row); for (const i of row.isin) byIsin.set(i, row);
  }
  if (!list.length) throw new Error('AMFI: the NAV file had no usable rows');
  return { list, byCode, byIsin };
}
let amfiCache = null, amfiInflight = null;
/** The whole AMFI NAV file (about 2 MB). Fetched at most once every 30 minutes. */
export async function amfiNavAll() {
  if (amfiCache && Date.now() - amfiCache.at < 30 * 60 * 1000) return amfiCache.data;
  if (!amfiInflight) {
    amfiInflight = (async () => {
      const errors = [];
      for (const host of ['www.amfiindia.com', 'portal.amfiindia.com']) {
        try { const data = parseAmfiNavAll(await getText(`https://${host}/spages/NAVAll.txt`, { timeout: 20000, tries: 2 })); amfiCache = { at: Date.now(), data }; return data; }
        catch (e) { errors.push(e); }
      }
      throw combineErrors(errors);
    })().finally(() => { amfiInflight = null; });
  }
  return amfiInflight;
}
export const resetAmfiCache = () => { amfiCache = null; amfiInflight = null; };

export function parseMfapi(json, fromDate) {
  if (!Array.isArray(json?.data) || !json.data.length) throw new Error('MFAPI: no NAV data for this scheme');
  const series = json.data.map((d) => { const m = String(d.date).match(/^(\d{2})-(\d{2})-(\d{4})$/); return m && fin(Number(d.nav)) ? { date: `${m[3]}-${m[2]}-${m[1]}`, close: Number(d.nav) } : null; })
    .filter(Boolean).filter((s) => s.date >= fromDate).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!series.length) throw new Error('MFAPI: no NAV values');
  const last = series[series.length - 1], prev = series[series.length - 2];
  return { current: last.close, date: last.date, asOf: last.date, prevClose: prev ? { date: prev.date, price: prev.close } : null, series, schemeName: json.meta?.scheme_name || null };
}
export async function mfapi(code, fromDate) {
  return { ...parseMfapi(await getJSON(`https://api.mfapi.in/mf/${encodeURIComponent(code)}`, { timeout: 15000, tries: 2 }), fromDate), source: 'MFAPI.in (AMFI NAV)' };
}
/**
 * Finds a scheme by fund name. Only accepts one clear Direct-Growth match, otherwise explains why not.
 * Names are compared without spaces, so "Mid Cap" matches AMFI's "Midcap" but "Large & Mid Cap" is a different fund.
 */
export function pickScheme(list, assetName) {
  const clean = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\b(fund|direct|plan|growth|option|scheme)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const compact = (s) => clean(s).replace(/ /g, ''), want = compact(assetName);
  const hits = want ? (list || []).filter((s) => { const n = s.schemeName.toLowerCase(); return /direct/.test(n) && /growth/.test(n) && !/idcw|dividend|bonus|segregated/.test(n) && compact(s.schemeName).includes(want); }) : [];
  const exact = hits.filter((s) => compact(s.schemeName) === want);
  const one = hits.length === 1 ? hits[0] : exact.length === 1 ? exact[0] : null;
  if (one) return { ok: true, code: String(one.schemeCode), name: one.schemeName };
  return { ok: false, message: hits.length ? `Several funds match (${hits.slice(0, 4).map((h) => `${h.schemeCode} ${h.schemeName}`).join('; ')}). Put the right AMFI code in the Assets tab.` : 'No matching Direct Growth fund found. Put the AMFI code in the Assets tab.' };
}
/** Same rule, but searching AMFI's own full list (no search service needed, and "Mid Cap" matches "Midcap"). */
export function pickSchemeFromAmfi(all, assetName) {
  return pickScheme(all.list.map((r) => ({ schemeCode: r.code, schemeName: r.name })), assetName);
}
export async function mfSearch(assetName) {
  const q = assetName.replace(/\s*-\s*/g, ' ').replace(/\b(Direct|Growth|Fund|Plan)\b/gi, '').replace(/\s+/g, ' ').trim();
  return pickScheme(await getJSON(`https://api.mfapi.in/mf/search?q=${encodeURIComponent(q)}`), assetName);
}

// ================================================================ Crypto
export function parseCoinGecko(json, ids) {
  const out = {};
  for (const id of ids) {
    const row = json?.[id], price = fin(row?.inr);
    if (price == null) continue;
    const chg = typeof row.inr_24h_change === 'number' ? row.inr_24h_change : null;
    out[id] = { price, prev24h: chg != null && chg > -99 ? price / (1 + chg / 100) : null, updatedAt: row.last_updated_at ? new Date(row.last_updated_at * 1000).toISOString() : null };
  }
  if (!Object.keys(out).length) throw new Error('CoinGecko: no prices in the response');
  return out;
}
const cgHeaders = () => (env('COINGECKO_API_KEY') ? { 'x-cg-demo-api-key': env('COINGECKO_API_KEY') } : {});
export async function coingecko(ids) {
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=inr&include_24hr_change=true&include_last_updated_at=true`;
  return parseCoinGecko(await getJSON(url, { headers: cgHeaders(), tries: 2 }), ids);
}
/** CoinGecko's free plans only give the last 365 days of history. */
export function parseCoinGeckoChart(json) {
  if (!Array.isArray(json?.prices) || !json.prices.length) throw new Error(`CoinGecko: ${json?.error?.status?.error_message || json?.status?.error_message || 'no price history in the response'}`);
  return cleanSeries(json.prices.map((p) => ({ date: utcDate(p?.[0]), close: fin(p?.[1]) })));
}
export async function coingeckoChart(id, fromDate, today) {
  const days = Math.min(365, Math.max(2, Math.round((Date.parse(today) - Date.parse(fromDate)) / 86400000) + 2));
  const url = `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}/market_chart?vs_currency=inr&days=${days}&interval=daily`;
  return parseCoinGeckoChart(await getJSON(url, { headers: cgHeaders(), tries: 2 }));
}

/** CryptoCompare daily candles in INR. The last candle is today's, still moving, so its close is the live price. */
export function parseCryptoCompareHisto(json) {
  if (json?.Response === 'Error' || !Array.isArray(json?.Data?.Data)) throw new Error(`CryptoCompare: ${json?.Message || 'unexpected reply'}`);
  const series = cleanSeries(json.Data.Data.map((c) => ({ date: utcDate(Number(c?.time) * 1000), close: fin(c?.close) })));
  if (!series.length) throw new Error('CryptoCompare: no prices for this coin in INR');
  return series;
}
export async function cryptocompare(sym, fromDate, today, needHistory) {
  const days = needHistory ? Math.min(2000, Math.max(2, Math.round((Date.parse(today) - Date.parse(fromDate)) / 86400000) + 2)) : 2;
  const headers = env('CRYPTOCOMPARE_API_KEY') ? { authorization: `Apikey ${env('CRYPTOCOMPARE_API_KEY')}` } : {};
  const series = parseCryptoCompareHisto(await getJSON(`https://min-api.cryptocompare.com/data/v2/histoday?fsym=${encodeURIComponent(sym)}&tsym=INR&limit=${days}`, { headers, tries: 2 }));
  return { ...fromSeries(series, { label: 'CryptoCompare' }), date: utcDate(Date.now()), asOf: new Date().toISOString(), source: 'CryptoCompare' };
}

/** Binance public market data (no key, works from India). Prices are in USDT, so they are converted with USD/INR by the caller. */
export function parseBinanceKlines(json) {
  if (!Array.isArray(json) || !json.length || !Array.isArray(json[0])) throw new Error(`Binance: ${json?.msg || 'unexpected reply'}`);
  const series = cleanSeries(json.map((k) => ({ date: utcDate(Number(k[0])), close: fin(Number(k[4])) })));
  if (!series.length) throw new Error('Binance: no prices in the reply');
  return series;
}
export async function binanceUsd(sym, fromDate, today, needHistory) {
  const days = needHistory ? Math.min(1000, Math.max(2, Math.round((Date.parse(today) - Date.parse(fromDate)) / 86400000) + 2)) : 2;
  return parseBinanceKlines(await getJSON(`https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(sym)}USDT&interval=1d&limit=${days}`, { tries: 2 }));
}
export function parseCoinbaseSpot(json) {
  const p = fin(Number(json?.data?.amount));
  if (p == null) throw new Error(`Coinbase: ${json?.errors?.[0]?.message || 'no price in the reply'}`);
  return p;
}
export async function coinbaseSpotUsd(sym) {
  return parseCoinbaseSpot(await getJSON(`https://api.coinbase.com/v2/prices/${encodeURIComponent(sym)}-USD/spot`, { tries: 2 }));
}

// ================================================================ USD/INR
/** Frankfurter v1: { rates: { "2026-12-04": { INR: 91.2 } } } */
export function parseFrankfurterSeries(json) {
  const rates = json?.rates;
  if (!rates || typeof rates !== 'object') throw new Error('Frankfurter: no rates in the response');
  const series = Object.entries(rates).map(([date, r]) => ({ date, close: fin(r?.INR) })).filter((s) => s.close).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!series.length) throw new Error('Frankfurter: no INR rates');
  return series;
}
/** Frankfurter v2: [ { date, base, quote, rate } ] */
export function parseFrankfurterV2(json) {
  if (!Array.isArray(json)) throw new Error('Frankfurter v2: unexpected reply');
  const series = cleanSeries(json.filter((r) => r?.quote === 'INR').map((r) => ({ date: r.date, close: fin(r.rate) })));
  if (!series.length) throw new Error('Frankfurter v2: no INR rates');
  return series;
}
export async function frankfurter(fromDate, toDate) {
  const errors = [];
  try { return parseFrankfurterSeries(await getJSON(`https://api.frankfurter.dev/v1/${fromDate}..${toDate}?base=USD&symbols=INR`, { tries: 2 })); } catch (e) { errors.push(e); }
  try { return parseFrankfurterV2(await getJSON(`https://api.frankfurter.dev/v2/rates?from=${fromDate}&to=${toDate}&base=USD&quotes=INR`, { tries: 2 })); } catch (e) { errors.push(e); }
  throw combineErrors(errors);
}
/** fawazahmed0 free currency API (served from a CDN): { date, usd: { inr } } */
export function parseCurrencyApi(json) {
  const rate = fin(json?.usd?.inr);
  if (rate == null) throw new Error('currency-api: no INR rate in the reply');
  return { rate, date: DATE.test(json?.date) ? json.date : null };
}
export async function currencyApi() {
  const errors = [];
  for (const url of ['https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json', 'https://latest.currency-api.pages.dev/v1/currencies/usd.json']) {
    try { return parseCurrencyApi(await getJSON(url, { tries: 2 })); } catch (e) { errors.push(e); }
  }
  throw combineErrors(errors);
}
/** open.er-api.com: { result: "success", rates: { INR }, time_last_update_unix } */
export function parseOpenEr(json) {
  const rate = fin(json?.rates?.INR);
  if (json?.result !== 'success' || rate == null) throw new Error(`open.er-api: ${json?.['error-type'] || 'no INR rate in the reply'}`);
  return { rate, date: json.time_last_update_unix ? utcDate(Number(json.time_last_update_unix) * 1000) : null };
}
export async function openEr() { return parseOpenEr(await getJSON('https://open.er-api.com/v6/latest/USD', { tries: 2 })); }

export { addDays, HttpError };
