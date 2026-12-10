// Gets prices for every asset, tries fallbacks, remembers the last good answer, and reports honestly:
//   LIVE   = fetched just now      CACHED = could not refresh, showing the last good price (with its age)
//   NONE   = no price at all       DEMO   = made-up demo data (PRICE_MODE=demo only)
import fs from 'node:fs';
import path from 'node:path';
import { iso, addDays } from './engine.js';
import * as P from './providers.js';
import { demoPrices, demoFx } from './demo.js';

const TTL = { yahoo: 120, amfi: 1800, coingecko: 120, fx: 900 };           // seconds before we ask again
const CACHE_FILE = path.join(process.cwd(), '.cache', 'prices.json');
let cache = { assets: {}, fx: null };
try { cache = { assets: {}, fx: null, ...JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) }; } catch { /* first run */ }
const save = () => { try { fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true }); fs.writeFileSync(CACHE_FILE, JSON.stringify(cache)); } catch { /* read-only disk: fine */ } };

const splitSource = (s) => { const m = String(s || '').match(/^([a-z]+):(.*)$/i); return m ? [m[1].toLowerCase(), m[2].trim()] : [null, null]; };
const ageSec = (t) => (Date.now() - Date.parse(t)) / 1000;

async function fetchOne(a, from, cg) {
  const [prov, key] = splitSource(a.priceSource);
  const errors = [];
  const attempt = async (label, fn) => { try { return await fn(); } catch (e) { errors.push(`${label}: ${e.message}`); return null; } };
  if (prov === 'yahoo') {
    let r = await attempt('Yahoo', () => P.yahoo(key, from));
    if (!r && a.class === 'US Stocks & ETFs') r = await attempt('Stooq', () => P.stooq(key, from));
    if (r) return { ...r, message: errors.length ? `Used backup source (${errors.join('; ')})` : null };
  } else if (prov === 'amfi') {
    let code = [a.code, key].find((c) => c && /^\d+$/.test(c)) || null, note = null;
    if (!code) {
      const s = await attempt('Fund search', () => P.mfSearch(a.name));
      if (s?.ok) { code = s.code; note = `Matched by name to "${s.name}" (code ${s.code}). Put this code in the Assets tab to make it permanent.`; }
      else if (s) errors.push(s.message);
    }
    if (code) { const r = await attempt('MFAPI', () => P.mfapi(code, from)); if (r) return { ...r, message: note }; }
  } else if (prov === 'coingecko') {
    const hist = await attempt('Yahoo history', () => P.yahoo(`${a.id}-INR`, from));
    const c = cg?.[key];
    if (c) {
      const todayUtc = iso(new Date());
      return { current: c.price, asOf: c.updatedAt || new Date().toISOString(),
               prevClose: c.prev24h ? { date: addDays(todayUtc, -1), price: c.prev24h } : (hist?.prevClose ?? null),
               series: hist ? [...hist.series.filter((s) => s.date < todayUtc), { date: todayUtc, close: c.price }] : [],
               source: hist ? 'CoinGecko (price) + Yahoo (history)' : 'CoinGecko',
               message: hist ? null : 'No price history available, so month and year figures are unavailable.' };
    }
    if (hist) return { ...hist, message: 'CoinGecko was unavailable; used Yahoo.' };
  } else errors.push(`Unknown price_source "${a.priceSource}" in the Assets tab`);
  throw new Error(errors.join(' | ') || 'no price source');
}

async function fetchFx(from, today) {
  const errors = []; let series = null, y = null;
  try { series = await P.frankfurter(addDays(from, -10), today); } catch (e) { errors.push(e.message); }
  try { y = await P.yahoo('INR=X', addDays(from, -10)); } catch (e) { errors.push(e.message); }
  if (!series && y) series = y.series;
  if (!series && !y) throw new Error(errors.join(' | '));
  const current = y?.current ?? series[series.length - 1].close;
  return { current, asOf: y?.asOf ?? series[series.length - 1].date, series, source: y ? 'Yahoo Finance (live) + ECB daily rates' : 'ECB daily rates via Frankfurter', message: errors.length ? errors.join(' | ') : null };
}

let inflight = null;
export function getPrices(args) {
  if (!inflight) inflight = run(args).finally(() => { inflight = null; });
  return inflight;
}

async function run({ assets, firstDates, today, force = false, mode = 'live' }) {
  if (mode === 'demo') return { prices: demoPrices(assets, firstDates, today), fx: demoFx(today) };
  const now = Date.now(), prices = {};
  // CoinGecko: one call for all coins that are due
  const coins = assets.filter((a) => splitSource(a.priceSource)[0] === 'coingecko');
  const dueCoin = coins.filter((a) => force || !cache.assets[a.id] || cache.assets[a.id].src !== a.priceSource || now - cache.assets[a.id].fetchedAt > TTL.coingecko * 1000);
  let cg = null, cgErr = null;
  if (dueCoin.length) { try { cg = await P.coingecko([...new Set(coins.map((a) => splitSource(a.priceSource)[1]))]); } catch (e) { cgErr = e.message; } }

  const queue = [...assets];
  const worker = async () => {
    while (queue.length) {
      const a = queue.shift(), [prov] = splitSource(a.priceSource), ent = cache.assets[a.id];
      const from = addDays(firstDates[a.id] || addDays(today, -400), -10);
      const fresh = ent && ent.src === a.priceSource && !force && now - ent.fetchedAt < (TTL[prov] || 120) * 1000;
      if (fresh) { prices[a.id] = { ...ent.data, status: 'LIVE' }; continue; }
      try {
        const data = await fetchOne(a, from, cg);
        cache.assets[a.id] = { fetchedAt: Date.now(), src: a.priceSource, data };
        prices[a.id] = { ...data, status: 'LIVE' };
      } catch (e) {
        const msg = e.message + (cgErr && prov === 'coingecko' ? ` | CoinGecko: ${cgErr}` : '');
        prices[a.id] = ent && ent.src === a.priceSource
          ? { ...ent.data, status: 'CACHED', message: `Could not refresh (${msg}). Showing the last good price from ${new Date(ent.fetchedAt).toISOString()}.` }
          : { status: 'NONE', source: null, current: null, series: [], prevClose: null, asOf: null, message: msg };
      }
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));

  // USD/INR - only needed if some asset is in USD
  let fx = { status: 'NONE', current: null, series: [], message: 'No US assets' };
  if (assets.some((a) => a.currency === 'USD')) {
    const from = Object.entries(firstDates).filter(([id]) => assets.find((a) => a.id === id)?.currency === 'USD').map(([, d]) => d).sort()[0] || addDays(today, -400);
    const e = cache.fx;
    if (e && !force && now - e.fetchedAt < TTL.fx * 1000 && e.from <= from) fx = { ...e.data, status: 'LIVE' };
    else {
      try { const d = await fetchFx(from, today); cache.fx = { fetchedAt: Date.now(), from, data: d }; fx = { ...d, status: 'LIVE' }; }
      catch (err) { fx = e ? { ...e.data, status: 'CACHED', message: `Could not refresh (${err.message}). Showing the last good rate.` } : { status: 'NONE', current: null, series: [], message: err.message }; }
    }
  }
  save();
  return { prices, fx };
}
