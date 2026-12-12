import { createContext } from 'react';
import { inr, pct, tone, toneClass, dash } from './lib.js';

export const ThemeCtx = createContext(true);

export const Card = ({ className = '', children, as: Tag = 'section', ...p }) => (
  <Tag className={`rounded-2xl border shadow-sm bg-white border-gray-100 text-gray-900 dark:bg-[#1d1d1f]/90 dark:border-gray-800 dark:text-gray-200 ${className}`} {...p}>{children}</Tag>
);
export const Label = ({ children, className = '' }) => <div className={`text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400 ${className}`}>{children}</div>;
export const H2 = ({ children, right }) => (
  <div className="flex items-center justify-between mb-3"><h2 className="text-lg md:text-xl font-semibold text-gray-900 dark:text-gray-100">{children}</h2>{right}</div>
);
/** Pill button / chip, like the buttons on the reference site. */
export const Pill = ({ active, onClick, children, className = '', ...p }) => (
  <button type="button" onClick={onClick} aria-pressed={active}
    className={`px-3.5 min-h-9 pointer-coarse:min-h-10 rounded-full border text-sm transition-colors whitespace-nowrap ${active
      ? 'bg-gray-900 text-white border-gray-900 dark:bg-white dark:text-black dark:border-white'
      : 'border-gray-300 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-900'} ${className}`} {...p}>{children}</button>
);
export const Tag = ({ children, kind = 'neutral', title }) => {
  const k = { neutral: 'bg-gray-100 text-gray-700 border-gray-200 dark:bg-[#0f1720] dark:text-gray-300 dark:border-gray-800',
    good: 'bg-green-50 text-green-800 border-green-200 dark:bg-green-950/40 dark:text-green-300 dark:border-green-900',
    warn: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
    bad: 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900' }[kind];
  return <span title={title} className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${k}`}>{children}</span>;
};
/** A profit amount in green/red with an optional percentage. Shows an em dash (and the reason) when it cannot be calculated. */
export function Delta({ value, percent, size = 'md', why, digits }) {
  const t = tone(value), big = size === 'lg';
  if (value == null) return <span className="text-gray-400 dark:text-gray-500" title={why || 'Not available'}>{dash}</span>;
  const arrow = t === 'up' ? '▲' : t === 'down' ? '▼' : '';
  return (
    <span className={`num ${toneClass[t]} ${big ? 'text-xl font-semibold' : 'font-medium'}`}>
      <span className="text-[0.7em] mr-1" aria-hidden>{arrow}</span>{inr(value, { sign: true })}
      {percent != null && <span className={`ml-2 font-normal ${big ? 'text-base' : 'text-sm'} opacity-90`}>{pct(percent, { digits })}</span>}
    </span>
  );
}
export const DeltaPct = ({ value, hint }) => <span className={`num ${toneClass[tone(value)]}`} title={hint}>{pct(value)}</span>;
/** Which sources were tried for a price and what each one said. Tap to open; it is how you see why a price is end-of-day, approximate or missing without a computer. */
export function Sources({ attempts, checkedAt }) {
  const tried = (attempts || []).filter((a) => !a.skipped);
  if (!tried.length) return null;
  const answered = tried.filter((a) => a.ok).length;
  return (
    <details className="group mt-1 text-xs text-gray-500 dark:text-gray-400">
      <summary className="cursor-pointer select-none min-h-10 flex items-center gap-1.5 w-fit text-gray-600 dark:text-gray-300">Sources tried · {answered} of {tried.length} answered<span aria-hidden className="transition-transform group-open:rotate-90">›</span></summary>
      <ul className="mb-2 space-y-1.5">
        {attempts.map((a, i) => (
          <li key={i} className="flex gap-2">
            <span className={`w-4 shrink-0 text-center ${a.skipped ? '' : a.ok ? 'text-[#238639] dark:text-[#30d158]' : 'text-[#d70015] dark:text-[#ff453a]'}`} aria-hidden>{a.skipped ? '–' : a.ok ? '✓' : '✕'}</span>
            <span className="min-w-0 break-words"><span className="sr-only">{a.skipped ? 'skipped: ' : a.ok ? 'answered: ' : 'failed: '}</span><b className="font-medium text-gray-700 dark:text-gray-300">{a.source}</b>{a.skipped ? ` – ${a.skipped}` : a.ok ? (a.used ? '' : ' – answered, not needed') : ` – ${a.error}`}</span>
          </li>
        ))}
      </ul>
      {checkedAt && <div className="mb-2 text-gray-400 dark:text-gray-500">Last asked {new Date(checkedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. Skipped sources need a free key: see .env.example.</div>}
    </details>
  );
}
export const Icon = {
  refresh: (p) => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>,
  sun: (p) => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>,
  moon: (p) => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>,
  back: (p) => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="m15 18-6-6 6-6" /></svg>,
  pie: (p) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="M21.2 15.9A10 10 0 1 1 8 2.8" /><path d="M22 12A10 10 0 0 0 12 2v10z" /></svg>,
  lock: (p) => <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...p}><rect x="5" y="11" width="14" height="10" rx="2.5" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>,
  home: (p) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="M3 11.5 12 4l9 7.5" /><path d="M5 10v10h14V10" /></svg>,
  list: (p) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" {...p}><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>,
  shield: (p) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...p}><path d="M12 3 4 6v6c0 4.5 3.2 7.8 8 9 4.8-1.2 8-4.5 8-9V6z" /><path d="m9 12 2 2 4-4" /></svg>,
};
