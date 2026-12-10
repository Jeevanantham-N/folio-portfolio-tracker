// One small function per data source. Each parser validates the shape it receives and throws a clear
// error if the source changed - the caller then falls back or shows "no price". Nothing is invented.
import { iso, addDays } from './engine.js';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const host = (u) => new URL(u).hostname;
async function http(url, { timeout = 9000, headers = {} } = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json,text/csv,*/*', ...headers }, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`${host(url)} answered HTTP ${r.status}`);
  return r;
}
const getJSON = async (url, o) => (await http(url, o)).json();
const getText = async (url, o) => (await http(url, o)).text();
const fin = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

// ---------------------------------------------------------------- Yahoo Finance (stocks, ETFs, crypto, INR=X)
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
  return { current, asOf: tNow ? new Date(tNow * 1000).toISOString() : null, prevClose: prev ? { date: prev.date, price: prev.close } : null, series: bars, currency: meta.currency || null };
}
export async function yahoo(symbol, fromDate) {
  const p1 = Math.floor(Date.parse(fromDate + 'T00:00:00Z') / 1000), p2 = Math.floor(Date.now() / 1000) + 86400;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${p1}&period2=${p2}&interval=1d&includePrePost=false`;
  return { ...parseYahooChart(await getJSON(url)), source: 'Yahoo Finance' };
}

// ---------------------------------------------------------------- Stooq (US end-of-day fallback)
export function parseStooqCsv(text, fromDate) {
  const lines = text.trim().split(/\r?\n/);
  if (!/^date,/i.test(lines[0] || '') || lines.length < 2) throw new Error('Stooq: no data for this symbol');
  const series = lines.slice(1).map((l) => l.split(',')).map((c) => ({ date: c[0], close: Number(c[4]) })).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.date) && s.close > 0 && s.date >= fromDate);
  if (!series.length) throw new Error('Stooq: no recent prices');
  const last = series[series.length - 1], prev = series[series.length - 2];
  return { current: last.close, asOf: last.date, prevClose: prev ? { date: prev.date, price: prev.close } : null, series };
}
export async function stooq(symbol, fromDate) {
  return { ...parseStooqCsv(await getText(`https://stooq.com/q/d/l/?s=${encodeURIComponent(symbol.toLowerCase())}.us&i=d`), fromDate), source: 'Stooq (end of day)' };
}

// ---------------------------------------------------------------- MFAPI.in (AMFI NAVs)
export function parseMfapi(json, fromDate) {
  if (!Array.isArray(json?.data) || !json.data.length) throw new Error('MFAPI: no NAV data for this scheme');
  const series = json.data.map((d) => { const m = String(d.date).match(/^(\d{2})-(\d{2})-(\d{4})$/); return m && fin(Number(d.nav)) ? { date: `${m[3]}-${m[2]}-${m[1]}`, close: Number(d.nav) } : null; })
    .filter(Boolean).filter((s) => s.date >= fromDate).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!series.length) throw new Error('MFAPI: no NAV values');
  const last = series[series.length - 1], prev = series[series.length - 2];
  return { current: last.close, asOf: last.date, prevClose: prev ? { date: prev.date, price: prev.close } : null, series, schemeName: json.meta?.scheme_name || null };
}
export async function mfapi(code, fromDate) {
  return { ...parseMfapi(await getJSON(`https://api.mfapi.in/mf/${encodeURIComponent(code)}`, { timeout: 15000 }), fromDate), source: 'MFAPI.in (AMFI NAV)' };
}
/** Finds a scheme code by fund name. Only accepts one clear Direct-Growth match, otherwise explains why not. */
export function pickScheme(list, assetName) {
  const clean = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\b(fund|direct|plan|growth|option|scheme)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const want = clean(assetName).split(' ').filter(Boolean);
  const hits = (list || []).filter((s) => { const n = s.schemeName.toLowerCase(); return /direct/.test(n) && /growth/.test(n) && !/idcw|dividend|bonus|segregated/.test(n) && want.every((w) => clean(s.schemeName).includes(w)); });
  if (hits.length === 1) return { ok: true, code: String(hits[0].schemeCode), name: hits[0].schemeName };
  return { ok: false, message: hits.length ? `Several funds match (${hits.slice(0, 4).map((h) => `${h.schemeCode} ${h.schemeName}`).join('; ')}). Put the right AMFI code in the Assets tab.` : 'No matching Direct Growth fund found. Put the AMFI code in the Assets tab.' };
}
export async function mfSearch(assetName) {
  const q = assetName.replace(/\s*-\s*/g, ' ').replace(/\b(Direct|Growth|Fund|Plan)\b/gi, '').replace(/\s+/g, ' ').trim();
  return pickScheme(await getJSON(`https://api.mfapi.in/mf/search?q=${encodeURIComponent(q)}`), assetName);
}

// ---------------------------------------------------------------- CoinGecko (live crypto price + 24h change, one call for all coins)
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
export async function coingecko(ids) {
  const headers = process.env.COINGECKO_API_KEY ? { 'x-cg-demo-api-key': process.env.COINGECKO_API_KEY } : {};
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=inr&include_24hr_change=true&include_last_updated_at=true`;
  return parseCoinGecko(await getJSON(url, { headers }), ids);
}

// ---------------------------------------------------------------- Frankfurter (ECB reference USD/INR, one value per working day)
export function parseFrankfurterSeries(json) {
  const rates = json?.rates;
  if (!rates || typeof rates !== 'object') throw new Error('Frankfurter: no rates in the response');
  const series = Object.entries(rates).map(([date, r]) => ({ date, close: fin(r?.INR) })).filter((s) => s.close).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!series.length) throw new Error('Frankfurter: no INR rates');
  return series;
}
export async function frankfurter(fromDate, toDate) {
  const url = `https://api.frankfurter.dev/v1/${fromDate}..${toDate}?base=USD&symbols=INR`;
  return parseFrankfurterSeries(await getJSON(url));
}
export { addDays };
