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
export const tone = (n) => (!ok(n) || Math.abs(n) < 0.005 ? 'flat' : n > 0 ? 'up' : 'down');
export const toneClass = { up: 'text-[#248a3d] dark:text-[#30d158]', down: 'text-[#d70015] dark:text-[#ff453a]', flat: 'text-gray-500 dark:text-gray-400' };

// ------------------------------------------------------------------ loading the portfolio
export function usePortfolio(everyMs = 60000) {
  const [state, setState] = useState({ data: null, error: null, loading: true, refreshing: false });
  const busy = useRef(false);
  const load = useCallback(async (force = false) => {
    if (busy.current) return;
    busy.current = true;
    setState((s) => ({ ...s, refreshing: !s.loading }));
    try {
      const r = await fetch('/api/portfolio' + (force ? '?force=1' : ''), { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `Server answered ${r.status}`);
      setState({ data: j, error: null, loading: false, refreshing: false });
    } catch (e) {
      setState((s) => ({ data: s.data, error: e.message === 'Failed to fetch' ? 'Cannot reach the portfolio server. Is it running?' : e.message, loading: false, refreshing: false }));
    } finally { busy.current = false; }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), everyMs);
    const v = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', v);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', v); };
  }, [load, everyMs]);
  return { ...state, reload: () => load(true) };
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
