import { useCallback, useEffect, useRef, useState } from 'react';

// ------------------------------------------------------------------ number + date formatting
const inr0 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const inr2 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 2 });
const usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2, minimumFractionDigits: 2 });
export const dash = '—';
const ok = (n) => typeof n === 'number' && Number.isFinite(n);

/** Rupees. Whole rupees for big amounts, paise for small ones. */
export const inr = (n, { sign = false, exact = false } = {}) => {
  if (!ok(n)) return dash;
  const f = exact || Math.abs(n) < 1000 ? inr2 : inr0;
  const s = f.format(Math.abs(n));
  return (n < 0 ? '−' : sign && n > 0 ? '+' : '') + s;
};
/** Money in the asset's own currency. */
export const money = (n, cur, opts = {}) => {
  if (!ok(n)) return dash;
  if (cur === 'USD') return (n < 0 ? '−' : opts.sign && n > 0 ? '+' : '') + usd2.format(Math.abs(n));
  return inr(n, opts);
};
export const pct = (x, { sign = true, digits = 2 } = {}) => (ok(x) ? `${x < 0 ? '−' : sign && x > 0 ? '+' : ''}${(Math.abs(x) * 100).toFixed(digits)}%` : dash);
/** Quantities: as many decimals as needed (max 8), no trailing zeros. */
export const qty = (n) => (ok(n) ? Number(n.toFixed(8)).toLocaleString('en-IN', { maximumFractionDigits: 8 }) : dash);
/** Prices: more decimals for small prices. */
export const price = (n, cur) => (ok(n) ? (cur === 'USD' ? '$' : '₹') + n.toLocaleString(cur === 'USD' ? 'en-US' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: n < 10 ? 4 : 2 }) : dash);
export const dateFmt = (d) => (d ? new Date(d + (d.length === 10 ? 'T00:00:00' : '')).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : dash);
export const dateShort = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
export const timeFmt = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : dash);
export const ago = (iso) => {
  if (!iso) return '';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};
/** A date-only value ("2026-12-10") in calendar-day words: today / yesterday / 3 days ago. */
export const agoDate = (d) => {
  if (!d || d.length !== 10) return '';
  const today = new Date().toLocaleDateString('en-CA');                          // the phone's own calendar day, as YYYY-MM-DD
  const n = Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(d + 'T00:00:00Z')) / 86400000);
  return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`;
};
/** "as of ..." text for a price: a time with "5 min ago", or a date with "yesterday". */
export const asOfText = (v) => (!v ? '' : v.length === 10 ? `${dateFmt(v)} (${agoDate(v)})` : `${timeFmt(v)} (${ago(v)})`);
/** One place that decides how a price is described, so every page says the same thing. */
export function priceState(p) {
  const s = p?.status;
  if (!s || s === 'NONE') return { key: 'none', label: 'No price', long: 'No price', kind: 'bad', short: null };
  if (s === 'CACHED') return { key: 'saved', label: 'Saved', long: 'Saved price', kind: 'warn', short: 'saved price' };
  if (s === 'DEMO') return { key: 'demo', label: 'Demo', long: 'Demo', kind: 'warn', short: null };
  if (p.approx) return { key: 'approx', label: 'Approx.', long: 'Approx. price', kind: 'warn', short: 'approx. price' };
  if (p.eod) return { key: 'eod', label: 'End of day', long: 'End-of-day price', kind: 'warn', short: 'end-of-day price' };
  return { key: 'live', label: 'Live', long: 'Live', kind: 'good', short: null };
}
export const tone = (n) => (!ok(n) || Math.abs(n) < 0.005 ? 'flat' : n > 0 ? 'up' : 'down');
export const toneClass = { up: 'text-[#238639] dark:text-[#30d158]', down: 'text-[#d70015] dark:text-[#ff453a]', flat: 'text-gray-500 dark:text-gray-400' };

// ------------------------------------------------------------------ loading the portfolio
// Behind the access code (the hosted copy) the page asks again every 5 minutes, not every minute; your own computer: every minute.
const HOSTED_EVERY = 300000;
export function usePortfolio(everyMs = 60000) {
  const [state, setState] = useState({ data: null, error: null, loading: true, refreshing: false, gate: null, setup: null, ended: false, signedOut: false });
  const busy = useRef(false), last = useRef(0), now = useRef(state);
  now.current = state;
  /** Returns true when the portfolio was loaded. */
  const load = useCallback(async (force = false) => {
    if (busy.current) return false;
    busy.current = true;
    setState((s) => ({ ...s, refreshing: !s.loading }));
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 90000);       // never wait for ever (weak mobile signal)
    try {
      const r = await fetch('/api/portfolio' + (force ? '?force=1' : ''), { cache: 'no-store', signal: ctl.signal });
      let j = null;
      try { j = await r.json(); } catch { /* not JSON: for example an error page from a proxy or a Wi-Fi login page */ }
      last.current = Date.now();
      if (r.status === 401 && j?.locked) { setState((s) => ({ ...s, data: null, error: null, loading: false, refreshing: false, gate: 'locked', setup: null, ended: !!s.data || s.ended })); return false; }
      if (r.status === 503 && j?.setup) { setState((s) => ({ ...s, data: null, error: null, loading: false, refreshing: false, gate: 'setup', setup: { reason: j.reason, message: j.error }, ended: false })); return false; }
      if (!r.ok) throw new Error(j?.error || (r.status >= 502 && r.status <= 504 ? `The server is not answering (error ${r.status}). Is it running?` : r.status === 404 ? 'The data service was not found (error 404). The website is reachable, but its server part is not.' : `Server answered ${r.status}`));
      if (!j || !Array.isArray(j.assets)) throw new Error(j === null ? 'The address answered with a web page instead of your data. The website is reachable, but its server part is not (or a login page is in the way).' : 'The server sent something unexpected. Try the refresh button again.');
      setState({ data: j, error: null, loading: false, refreshing: false, gate: null, setup: null, ended: false, signedOut: false });
      return true;
    } catch (e) {
      // fetch() reports "no connection" as a TypeError whose wording differs by browser (Chrome "Failed to fetch", Safari "Load failed", Firefox "NetworkError...")
      const msg = e.name === 'AbortError' ? 'The server took too long to answer. Press the refresh button to try again.'
        : e instanceof TypeError ? 'Cannot reach the portfolio server. Check your connection and that the server is running.' : e.message;
      setState((s) => ({ ...s, error: msg, loading: false, refreshing: false }));
      return false;
    } finally { clearTimeout(timer); busy.current = false; }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => {
      const s = now.current;
      if (document.visibilityState !== 'visible' || s.gate) return;
      if (s.data?.protected && Date.now() - last.current < HOSTED_EVERY - 5000) return;     // hosted: once every 5 minutes
      load();
    }, everyMs);
    const v = () => { if (document.visibilityState === 'visible' && !now.current.gate) load(); };      // a locked page does not ask the server again
    document.addEventListener('visibilitychange', v);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', v); };
  }, [load, everyMs]);
  const signOut = useCallback(async () => {
    try { await fetch('/api/logout', { method: 'POST', cache: 'no-store' }); } catch { /* the cookie stays; the next request will say so */ }
    setState((s) => ({ ...s, data: null, error: null, gate: 'locked', ended: false, signedOut: true }));
  }, []);
  return { ...state, reload: () => load(true), signedIn: () => load(false), signOut };
}
export function useTheme() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle('dark', next);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', next ? '#000000' : '#f5f5f7');
    try { localStorage.setItem('theme', next ? 'dark' : 'light'); } catch { /* private mode */ }
    setDark(next);
  };
  return [dark, toggle];
}
