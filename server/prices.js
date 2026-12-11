// Gets prices for every asset by trying several free sources in turn (see sources.js), remembers the last good answer, and reports honestly:
//   LIVE   = fetched just now (price.eod = an end-of-day close, price.approx = a close stand-in such as a fund NAV)
//   CACHED = could not refresh, showing the last good price (with its age)
//   NONE   = no price at all       DEMO = made-up demo data (PRICE_MODE=demo only)
//
// A price and its history are fetched separately: the price every couple of minutes, the history (daily closes) only every few hours.
// That keeps the free backup sources well inside their limits and means one source can give the price while another gives the history.
import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import { addDays } from './engine.js';
import { cleanSeries } from './providers.js';
import * as P from './providers.js';
import { describeError } from './http.js';
import { chainFor, fxChain } from './sources.js';
import { demoPrices, demoFx } from './demo.js';

const TTL_HISTORY = 6 * 3600;         // seconds: daily closes change once a day
const TTL_FX = 900;
const CACHE_VERSION = 2;
const CACHE_FILE = path.join(process.cwd(), '.cache', 'prices.json');
let cache = { v: CACHE_VERSION, assets: {}, fx: null };
try { const j = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); if (j.v === CACHE_VERSION) cache = { assets: {}, fx: null, ...j }; } catch { /* first run, or an older cache format: start fresh */ }
const save = () => { try { fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true }); fs.writeFileSync(CACHE_FILE, JSON.stringify(cache)); } catch { /* read-only disk: fine */ } };

// A website that keeps failing is paused for a few minutes, so one dead source cannot make every asset wait for its own timeouts.
const BREAKER_AFTER = 3, BREAKER_MS = 5 * 60 * 1000, TRANSPORT_KINDS = new Set(['rate-limit', 'blocked', 'timeout', 'network', 'server', 'tls']);
const KIND_WORDS = { 'rate-limit': 'rate limited', blocked: 'refused the request', timeout: 'timed out', network: 'could not be reached', server: 'server error', tls: 'certificate problem' };
const breakers = new Map();
export const resetBreakers = () => breakers.clear();

const ageSec = (t) => (Date.now() - t) / 1000;
// What the website is told about each source that was tried (no web addresses, no keys: only the source's name and why it failed)
const slimAttempts = (list) => (list || []).map((x) => ({ source: x.source, ok: x.ok === true ? true : x.ok === false ? false : null, skipped: x.skipped || null, error: x.error || null, kind: x.kind || null, used: !!x.used, ms: Number.isFinite(x.ms) ? x.ms : null }));
const attemptsOf = (ent) => ({ attempts: ent?.attempts?.list || [], attemptsAt: ent?.attempts ? new Date(ent.attempts.at).toISOString() : null });
const covers = (series, from) => !!series?.length && series[0].date <= addDays(from, 10);
const fin = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

/**
 * Runs one list of sources top to bottom. ctx.need says what is still wanted: { quote, history }.
 * Stops as soon as there is a live price and (if wanted) history that reaches back far enough.
 */
export async function runChain(chain, ctx) {
  const need = ctx.need, attempts = []; let quote = null, history = null, resolvedCode = null;
  const liveQuote = () => quote && !quote.eod, haveHistory = () => history && history.covers;
  for (const s of chain) {
    const wantQ = need.quote && s.quote && !liveQuote(), wantH = need.history && s.history && !haveHistory();
    if (!wantQ && !wantH) continue;                          // this source cannot add anything new
    if (s.key && !(process.env[s.key] || '').trim()) { attempts.push({ source: s.name, skipped: `needs a free key (${s.key}) - see .env.example` }); continue; }
    const grp = s.group || s.name, br = breakers.get(grp);
    if (!ctx.fresh && br && Date.now() < br.openUntil) { attempts.push({ source: s.name, ok: false, kind: 'paused', ms: 0, error: `paused for a few minutes after ${br.fails} failures in a row (${br.last})` }); continue; }
    const t0 = Date.now();
    try {
      const r = await s.run(ctx), label = r.source || s.name;
      if (r.resolvedCode) resolvedCode = r.resolvedCode;
      let used = false;
      if (need.quote && fin(r.current)) {
        const cand = { value: r.current, date: r.date || null, asOf: r.asOf || null, prevClose: r.prevClose || null, source: label, eod: !!r.eod, approx: !!r.approx, message: r.message || null };
        if (!quote || (quote.eod && !cand.eod)) { quote = cand; used = true; }
      }
      if (need.history && Array.isArray(r.series) && r.series.length) {
        const series = cleanSeries(r.series);
        if (series.length) {
          const cov = covers(series, ctx.from);
          if (!history || (!history.covers && (cov || series.length > history.series.length))) { history = { series, covers: cov, source: label, approx: !!r.approx, message: r.message || null }; used = true; }
        }
      }
      attempts.push({ source: s.name, ok: true, used, ms: Date.now() - t0 });
      breakers.delete(grp);
    } catch (e) {
      const error = describeError(e);
      attempts.push({ source: s.name, ok: false, ms: Date.now() - t0, error, kind: e.kind || 'other' });
      if (TRANSPORT_KINDS.has(e.kind)) {
        const b = breakers.get(grp) || { fails: 0, openUntil: 0, last: '' };
        b.fails++; b.last = KIND_WORDS[e.kind] || 'failed';
        if (b.fails >= BREAKER_AFTER) b.openUntil = Date.now() + BREAKER_MS;
        breakers.set(grp, b);
      }
    }
    if (liveQuote() && (!need.history || haveHistory())) break;
  }
  const problems = [];
  // two different sources must roughly agree, otherwise one of them is in the wrong unit or is a different instrument
  if (quote && history && quote.source !== history.source) {
    const ratio = history.series[history.series.length - 1].close / quote.value;
    if (!(ratio > 0.5 && ratio < 2)) { problems.push(`${history.source} history did not match the ${quote.source} price, so the history was ignored`); history = null; }
  }
  return { quote, history, attempts, problems, resolvedCode };
}

/** Joins a live price, a history and the day's previous close into the shape the engine reads. */
export function compose(quote, history, today) {
  let series = history?.series ? history.series.slice() : [];
  const curDate = quote.date || (series.length ? series[series.length - 1].date : today);
  if (!series.length || series[series.length - 1].date <= curDate) { series = series.filter((s) => s.date < curDate); series.push({ date: curDate, close: quote.value }); }
  const before = [...series].reverse().find((s) => s.date < curDate);
  const prevClose = quote.prevClose?.price ? { date: quote.prevClose.date || before?.date || addDays(curDate, -1), price: quote.prevClose.price } : before ? { date: before.date, price: before.close } : null;
  return { series, prevClose, curDate };
}

const sentence = (s) => (s && /[.!?]$/.test(s) ? s : s ? s + '.' : '');
/** "Yahoo Finance did not answer, so Nasdaq.com was used." The reasons are in the attempts list (shown on the Status page and by npm run check), not here. */
const failedNote = (failed, used) => {
  const names = failed.map((f) => f.source);
  return `${names.length === 1 ? names[0] : `${names[0]} and ${names.length - 1} other source${names.length > 2 ? 's' : ''}`} did not answer, so ${used} was used.`;
};
function describe({ quote, history, attempts, problems, needHistory, refreshed }) {
  const parts = [];
  const failed = attempts.filter((a) => a.ok === false);
  if (refreshed && quote && failed.length && !quote.eod && !quote.approx) parts.push(failedNote(failed, quote.source));   // end-of-day and approximate prices already explain themselves
  if (quote?.eod) parts.push('End-of-day price: no live-price source answered.');
  if (quote?.message) parts.push(sentence(quote.message));
  if (history?.message && history.message !== quote?.message) parts.push(sentence(history.message));
  parts.push(...problems.map(sentence));
  if (needHistory && !history) parts.push('No price history from any source, so month and year figures are unavailable.');
  return parts.join(' ').trim() || null;
}

async function resolveAsset(a, { firstDates, today, force, fresh, now, helpers }) {
  const { kind, chain, ttl, error } = chainFor(a, cache.assets[a.id]?.resolvedCode);
  const from = addDays(firstDates[a.id] || addDays(today, -400), -10);
  if (error) return { status: 'NONE', source: null, current: null, series: [], prevClose: null, asOf: null, message: error, attempts: [], attemptsAt: null };
  const prev = cache.assets[a.id], ent = prev && prev.src === a.priceSource ? prev : { src: a.priceSource, quote: null, history: null };
  const quoteFresh = ent.quote && ageSec(ent.quote.at) < (ent.quote.data.eod ? Math.max(ttl, 600) : ttl);     // an end-of-day price does not change by the minute: look for a live source again every 10 minutes
  const histFresh = ent.history && ageSec(ent.history.at) < (force && !fresh ? 600 : TTL_HISTORY) && from >= ent.history.from;   // asked for an earlier start than last time? fetch again
  const need = { quote: fresh || force || !quoteFresh, history: fresh || !histFresh };
  const ctx = { from, today, need, fresh, asset: a, kind, fromFor: () => (need.history ? from : addDays(today, -10)), ...helpers, remembered: ent.resolvedCode };

  let run = { quote: null, history: null, attempts: [], problems: [], resolvedCode: null };
  if (need.quote || need.history) run = await runChain(chain, ctx);

  if (run.quote) ent.quote = { at: now, data: run.quote };
  if (run.history) ent.history = { at: now, from, data: run.history };
  if (run.resolvedCode) ent.resolvedCode = run.resolvedCode;
  if (run.attempts.length) ent.attempts = { at: now, list: slimAttempts(run.attempts) };   // kept, so the next refresh (which may need no request) still shows them
  cache.assets[a.id] = ent;

  const q = (need.quote ? run.quote : null) || ent.quote?.data || null;
  const h = (need.history ? run.history : null) || ent.history?.data || null;
  const gotQuoteNow = !!run.quote, stale = need.quote && !run.quote && ent.quote;
  if (!q) {
    const msg = run.attempts.some((x) => x.ok === false || x.skipped) ? 'No source answered.' : 'No price source is available for this asset.';
    return { status: 'NONE', source: null, current: null, series: [], prevClose: null, asOf: null, message: msg, ...attemptsOf(ent), kind };
  }
  const { series, prevClose } = compose(q, h, today);
  const source = h && h.source !== q.source ? `${q.source} (price) + ${h.source} (history)` : q.source;
  const out = { current: q.value, asOf: q.asOf || q.date, prevClose, series, source, eod: !!q.eod, approx: !!(q.approx || h?.approx), ...attemptsOf(ent), kind };
  if (stale && ent.quote.data.eod && ageSec(ent.quote.at) < TTL_HISTORY) {    // the saved price was an end-of-day close, still the latest one there is
    return { ...out, status: 'LIVE', message: describe({ quote: q, history: h, attempts: run.attempts, problems: run.problems, needHistory: !h, refreshed: false }) };
  }
  if (stale) {
    return { ...out, status: 'CACHED', message: 'Could not refresh. Showing the last good price.' };
  }
  return { ...out, status: 'LIVE', message: describe({ quote: q, history: h, attempts: run.attempts, problems: run.problems, needHistory: !h, refreshed: gotQuoteNow }) };
}

async function resolveFx({ from, today, force, fresh, now }) {
  const ent = cache.fx && cache.fx.from !== undefined ? cache.fx : { quote: null, history: null, from };
  const quoteFresh = ent.quote && ageSec(ent.quote.at) < TTL_FX;
  const histFresh = ent.history && ageSec(ent.history.at) < (force && !fresh ? 600 : TTL_HISTORY) && from >= ent.history.from;
  const need = { quote: fresh || force || !quoteFresh, history: fresh || !histFresh };
  const ctx = { from, today, need, fresh, fromFor: () => (need.history ? from : addDays(today, -10)) };
  let run = { quote: null, history: null, attempts: [], problems: [] };
  if (need.quote || need.history) run = await runChain(fxChain(), ctx);
  if (run.quote) ent.quote = { at: now, data: run.quote };
  if (run.history) ent.history = { at: now, from, data: run.history };
  if (run.attempts.length) ent.attempts = { at: now, list: slimAttempts(run.attempts) };
  cache.fx = { ...ent, from };
  const q = (need.quote ? run.quote : null) || ent.quote?.data || null, h = (need.history ? run.history : null) || ent.history?.data || null;
  const series = h?.series || [], last = series[series.length - 1];
  const current = q?.value ?? last?.close ?? null;
  if (current == null) return { status: 'NONE', current: null, series: [], source: null, asOf: null, message: 'No source answered.', ...attemptsOf(ent) };
  const stale = need.quote && !run.quote && ent.quote;
  const source = q && h && q.source !== h.source ? `${q.source} (live) + ${h.source}` : (q?.source || h?.source);
  const msgs = [];
  if (!h) msgs.push('No history of USD/INR rates: older values use the nearest rate available.');
  const failed = run.attempts.filter((x) => x.ok === false);
  if (!stale && run.quote && failed.length) msgs.push(`${failed.length === 1 ? failed[0].source : `${failed[0].source} and ${failed.length - 1} other source${failed.length > 2 ? 's' : ''}`} did not answer.`);
  if (stale) return { status: 'CACHED', current, series, source, asOf: q?.asOf || q?.date || last?.date || null, ...attemptsOf(ent), message: 'Could not refresh. Showing the last good rate.' };
  return { status: 'LIVE', current, series, source, asOf: q?.asOf || q?.date || last?.date || null, ...attemptsOf(ent), message: msgs.join(' ') || null };
}

let inflight = null;
export function getPrices(args) {
  if (!inflight) inflight = run(args).finally(() => { inflight = null; });
  return inflight;
}

async function run({ assets, firstDates, today, force = false, fresh = false, mode = 'live' }) {
  if (mode === 'demo') return { prices: demoPrices(assets, firstDates, today), fx: demoFx(today) };
  const now = Date.now(), prices = {};

  // USD/INR is fetched once, only when something needs it (US assets, or crypto priced from dollars)
  const usdFirst = assets.filter((a) => a.currency === 'USD' || /^coingecko:/i.test(a.priceSource || '')).map((a) => firstDates[a.id]).filter(Boolean).sort()[0] || addDays(today, -400);
  const fxFrom = addDays(usdFirst, -10);
  let fxPromise = null;
  const fx = () => (fxPromise ??= resolveFx({ from: fxFrom, today, force, fresh, now }));
  // CoinGecko: one call for every coin
  let cgPromise = null;
  const coinIds = [...new Set(assets.filter((a) => /^coingecko:/i.test(a.priceSource || '')).map((a) => a.priceSource.split(':')[1].trim()))];
  const cg = () => (cgPromise ??= P.coingecko(coinIds));
  const helpers = { fx, cg };

  const queue = [...assets];
  const worker = async () => {
    while (queue.length) {
      const a = queue.shift();
      try { prices[a.id] = await resolveAsset(a, { firstDates, today, force, fresh, now, helpers }); }
      catch (e) { prices[a.id] = { status: 'NONE', source: null, current: null, series: [], prevClose: null, asOf: null, message: `Unexpected problem: ${e.message}`, attempts: [] }; }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));

  let fxResult = { status: 'NONE', current: null, series: [], message: 'No US assets' };
  if (assets.some((a) => a.currency === 'USD') || fxPromise) {
    try { fxResult = await fx(); } catch (e) { fxResult = { status: 'NONE', current: null, series: [], message: `Unexpected problem: ${e.message}` }; }
  }
  save();
  return { prices, fx: fxResult };
}
