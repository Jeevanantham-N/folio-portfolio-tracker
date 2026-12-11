// Which sources to try, in which order, for each kind of asset. prices.js runs a list top to bottom and stops as soon as it
// has both a price and enough history. A source can give a live price (quote), history, or both.
//
//   Each source:  { name, quote: bool, history: bool, key?: 'ENV_NAME', run(ctx) -> result }
//   result:       { current, date, asOf, prevClose: {date, price}, series: [{date, close}], source, eod, approx, message }
//     eod    = the price is an end-of-day close, so a live price from another source is still preferred
//     approx = the number is a close stand-in (for example a fund NAV in place of an exchange price) and the UI says so
//   ctx:          { from, today, need: {quote, history}, fromFor(), asset, fx(), cg(), remembered }
import * as P from './providers.js';
import { addDays, makeLookup } from './engine.js';
import { combineErrors } from './http.js';

const ISIN = /^IN[A-Z0-9]{10}$/;
const NAV_NOTE = "Using the fund's official NAV from AMFI, not the exchange price. Usually within a fraction of a percent; more for thinly traded ETFs such as silver.";

export const splitSource = (s) => { const m = String(s || '').match(/^([a-z]+):(.*)$/i); return m ? [m[1].toLowerCase(), m[2].trim()] : [null, null]; };

const yahooSrc = (symbol, name = 'Yahoo Finance') => ({
  name, group: 'yahoo', quote: true, history: true,
  run: async (c) => ({ ...(await P.yahoo(symbol, c.fromFor())), source: name }),
});

// ---------------------------------------------------------------- US stocks and ETFs
export function usChain(symbol) {
  return [
    yahooSrc(symbol),
    { name: 'Finnhub', quote: true, history: false, key: 'FINNHUB_API_KEY', run: () => P.finnhubQuote(symbol) },
    { name: 'Tiingo', quote: false, history: true, key: 'TIINGO_API_KEY', run: (c) => P.tiingo(symbol, c.fromFor()) },
    { name: 'Twelve Data', quote: false, history: true, key: 'TWELVEDATA_API_KEY', run: (c) => P.twelveData(symbol, c.fromFor()) },
    { name: 'Nasdaq.com', quote: false, history: true, run: (c) => P.nasdaq(symbol, c.fromFor(), c.today) },
  ];
}

// ---------------------------------------------------------------- Indian mutual funds and fund-NAV look-ups (shared)
/** Works out the AMFI scheme code: from the code you typed, an ISIN, a remembered earlier match, or the fund name. */
export async function resolveScheme({ code, isin, name, remembered }) {
  const direct = [code, remembered].find((x) => x && /^\d+$/.test(x));
  if (direct) return { code: direct, note: null };
  const errors = [];
  try {
    const all = await P.amfiNavAll();
    if (isin) { const row = all.byIsin.get(isin); if (row) return { code: row.code, note: `Found by ISIN ${isin} (AMFI code ${row.code}).` }; errors.push(new Error(`ISIN ${isin} is not in the AMFI NAV file`)); }
    if (name) { const p = P.pickSchemeFromAmfi(all, name); if (p.ok) return { code: p.code, note: `Matched by name to "${p.name}" (AMFI code ${p.code}). Put this code in the Assets tab to make it permanent.` }; errors.push(new Error(p.message)); }
  } catch (e) { errors.push(e); }
  if (name) {
    try { const p = await P.mfSearch(name); if (p.ok) return { code: p.code, note: `Matched by name to "${p.name}" (AMFI code ${p.code}). Put this code in the Assets tab to make it permanent.` }; errors.push(new Error(p.message)); }
    catch (e) { errors.push(e); }
  }
  throw combineErrors(errors.length ? errors : [new Error('No AMFI code, ISIN or fund name to look the scheme up with')]);
}
const amfiRow = async (code) => {
  const row = (await P.amfiNavAll()).byCode.get(String(code));
  if (!row) throw new Error(`AMFI: scheme ${code} is not in today's NAV file`);
  return row;
};

export function mfChain(a, remembered) {
  const spec = { code: a.code && /^\d+$/.test(a.code) ? a.code : splitSource(a.priceSource)[1], isin: ISIN.test(a.code || '') ? a.code : null, name: a.name, remembered };
  return [
    { name: 'MFAPI.in', quote: true, history: true, run: async (c) => { const s = await resolveScheme(spec); return { ...(await P.mfapi(s.code, c.fromFor())), message: s.note, resolvedCode: s.code }; } },
    { name: 'AMFI official NAV file', quote: true, history: false, run: async () => {
      const s = await resolveScheme(spec), row = await amfiRow(s.code);
      return { current: row.nav, date: row.date, asOf: row.date, prevClose: null, source: 'AMFI official NAV file', message: s.note, resolvedCode: s.code };
    } },
  ];
}

// ---------------------------------------------------------------- Indian exchange-traded funds (NSE) - Yahoo, then the BSE listing, then the fund NAV
export function inEtfChain(a, base, remembered) {
  const spec = { code: null, isin: ISIN.test(a.code || '') ? a.code : null, name: a.name, remembered };
  return [
    yahooSrc(`${base}.NS`, 'Yahoo Finance (NSE)'),
    yahooSrc(`${base}.BO`, 'Yahoo Finance (BSE listing)'),
    { name: 'AMFI fund NAV (approximate)', quote: true, history: true, run: async (c) => {
      const s = await resolveScheme(spec);
      const r = c.need.history ? await P.mfapi(s.code, c.fromFor()) : await (async () => { const row = await amfiRow(s.code); return { current: row.nav, date: row.date, asOf: row.date, prevClose: null }; })();
      return { ...r, source: 'AMFI fund NAV (not the exchange price)', approx: true, message: `${NAV_NOTE}${s.note ? ' ' + s.note : ''}`, resolvedCode: s.code };
    } },
  ];
}

// ---------------------------------------------------------------- Crypto, priced in rupees
/** USD prices -> rupees, each day with that day's USD/INR rate (the last known rate for days without one). */
export function usdSeriesToInr(series, fx) {
  if (!(fx?.current > 0)) throw new Error('needs the USD/INR rate, which is not available right now');
  const look = fx.series?.length ? makeLookup(fx.series) : null, first = fx.series?.[0]?.close ?? fx.current;
  return series.map((s) => ({ date: s.date, close: s.close * ((look && look(s.date)) ?? first) }));
}
const DERIVED_NOTE = "Price is in US dollars converted with the USD/INR rate, so it can differ slightly from the rupee price on your exchange.";

export function cryptoChain(a, cgId) {
  const sym = a.id.toUpperCase();
  return [
    { name: 'CoinGecko', quote: true, history: true, run: async (c) => {
      let cur = null, series = null, err = null;
      try { cur = (await c.cg())[cgId]; if (!cur) err = new Error('CoinGecko: no price for this coin'); } catch (e) { err = e; }
      if (c.need.history) { try { series = await P.coingeckoChart(cgId, c.from, c.today); } catch (e) { err = err || e; } }
      if (!cur && !series) throw err;
      return { current: cur?.price ?? null, date: c.today, asOf: cur?.updatedAt || new Date().toISOString(),
               prevClose: cur?.prev24h ? { date: addDays(c.today, -1), price: cur.prev24h } : null, series, source: 'CoinGecko' };
    } },
    { name: 'CryptoCompare', quote: true, history: true, run: async (c) => ({ ...(await P.cryptocompare(sym, c.from, c.today, c.need.history)), date: c.today }) },
    yahooSrc(`${sym}-INR`),
    { name: 'Binance (USDT converted to INR)', quote: true, history: true, run: async (c) => {
      const usd = await P.binanceUsd(sym, c.from, c.today, c.need.history), fx = await c.fx();
      const inr = usdSeriesToInr(usd, fx), last = usd[usd.length - 1];
      return { current: last.close * fx.current, date: c.today, asOf: new Date().toISOString(), prevClose: usd.length > 1 ? { date: usd[usd.length - 2].date, price: inr[inr.length - 2].close } : null,
               series: inr, source: 'Binance (USDT converted to INR)', approx: true, message: DERIVED_NOTE };
    } },
    { name: 'Coinbase (USD converted to INR)', quote: true, history: false, run: async (c) => {
      const usd = await P.coinbaseSpotUsd(sym), fx = await c.fx();
      if (!(fx?.current > 0)) throw new Error('needs the USD/INR rate, which is not available right now');
      return { current: usd * fx.current, date: c.today, asOf: new Date().toISOString(), prevClose: null, source: 'Coinbase (USD converted to INR)', approx: true, message: DERIVED_NOTE };
    } },
  ];
}

// ---------------------------------------------------------------- USD/INR
export function fxChain() {
  return [
    { name: 'Frankfurter (ECB)', quote: false, history: true, run: async (c) => {
      const s = await P.frankfurter(c.from, c.today), last = s[s.length - 1], prev = s[s.length - 2];
      return { current: last.close, date: last.date, asOf: last.date, prevClose: prev ? { date: prev.date, price: prev.close } : null, series: s, eod: true, source: 'ECB daily rates via Frankfurter' };
    } },
    yahooSrc('INR=X', 'Yahoo Finance'),
    { name: 'currency-api', quote: true, history: false, run: async () => { const r = await P.currencyApi(); return { current: r.rate, date: r.date, asOf: r.date, prevClose: null, source: 'currency-api (daily rate)' }; } },
    { name: 'open.er-api.com', quote: true, history: false, run: async () => { const r = await P.openEr(); return { current: r.rate, date: r.date, asOf: r.date, prevClose: null, source: 'open.er-api.com (daily rate)' }; } },
    { name: 'Twelve Data', quote: false, history: true, key: 'TWELVEDATA_API_KEY', run: (c) => P.twelveData('USD/INR', c.fromFor()) },
  ];
}

// ---------------------------------------------------------------- which list for which asset
export function chainFor(a, remembered) {
  const [prov, key] = splitSource(a.priceSource);
  if (prov === 'yahoo') {
    if (/\.(NS|BO)$/i.test(key)) return { kind: 'in-etf', chain: inEtfChain(a, key.replace(/\.(NS|BO)$/i, ''), remembered), ttl: 120 };
    if (a.currency === 'USD' || /^US\b/i.test(a.class || '')) return { kind: 'us', chain: usChain(key), ttl: 120 };
    return { kind: 'yahoo', chain: [yahooSrc(key)], ttl: 120 };
  }
  if (prov === 'amfi') return { kind: 'mf', chain: mfChain(a, remembered), ttl: 1800 };
  if (prov === 'coingecko') return { kind: 'crypto', chain: cryptoChain(a, key), ttl: 120 };
  return { kind: 'unknown', chain: [], ttl: 120, error: `Unknown price_source "${a.priceSource}" in the Assets tab` };
}
