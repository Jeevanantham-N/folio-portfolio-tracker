import { Card, Delta, Label, Tag } from '../ui.jsx';
import { inr, pct, tone, toneClass } from '../lib.js';

const PERIODS = [['d1', 'Last 24 hours'], ['m', 'This month'], ['y', 'This year']];
const TWR_HINT = 'Time-weighted return: money you add or take out does not change it.';
const PAID_HINT = 'Profit divided by all the money you paid in. Not a yearly rate.';
const slug = (s) => `cat-${String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

/** One figure: the profit in rupees, with its percentage under it. Same look and same wording as the tiles on the Overview. */
function Metric({ label, profit, percent, partial, why, hint, sub }) {
  return (
    <div className="min-w-0">
      <Label>{label}</Label>
      <div className="mt-1.5 text-base sm:text-lg leading-tight break-words"><Delta value={profit} why={why} /></div>
      <div className="mt-1 text-sm min-h-5 flex flex-wrap items-center gap-x-2 gap-y-1">
        {percent != null ? <span className={`num ${toneClass[tone(percent)]}`} title={hint}>{pct(percent)}</span> : <span className="text-gray-500 dark:text-gray-400">{sub || ''}</span>}
        {partial && <Tag kind="warn" title={why}>partial</Tag>}
      </div>
    </div>
  );
}

function CategoryCard({ c, showShare }) {
  const nothing = c.missing.length === c.assets.length;           // no price for anything in it: say so instead of showing zeros
  const period = (k) => {
    const p = c.periods[k], none = p.missing.length === c.assets.length;
    return { profit: none ? null : p.profitInr, percent: none ? null : p.pct, partial: !p.complete && !none, miss: p.missing.length > 0,
             why: p.complete ? null : `No price for the start of this period for: ${p.missing.join(', ')}. Their share is left out.` };
  };
  const id = slug(c.class);
  return (
    <Card className="p-4 md:p-6" aria-labelledby={id}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id} className="text-lg md:text-xl font-semibold text-gray-900 dark:text-gray-100">{c.class}</h2>
          <div className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{c.holdings === 0 ? 'No holdings now' : `${c.holdings} holding${c.holdings === 1 ? '' : 's'}`}</div>
        </div>
        {showShare && c.share != null && (
          <div className="text-right shrink-0">
            <div className="num text-lg font-semibold text-gray-900 dark:text-gray-100">{pct(c.share, { sign: false, digits: 1 })}</div>
            <div className="text-xs text-gray-500 dark:text-gray-400">of portfolio</div>
          </div>
        )}
      </div>
      <div className="mt-3 text-3xl md:text-4xl font-semibold tracking-tight num text-gray-900 dark:text-white">{nothing ? '—' : inr(c.valueInr)}</div>
      {nothing && <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">No price for anything here right now, so value and profit cannot be calculated. The Status page shows what failed.</p>}
      {!nothing && c.missing.length > 0 && <div className="mt-2"><Tag kind="warn">No price for {c.missing.join(', ')} – left out of value and profit</Tag></div>}
      <div className="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800 grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-5">
        {PERIODS.map(([k, label]) => { const p = period(k); return <Metric key={k} label={label} profit={p.profit} percent={p.percent} partial={p.partial} why={p.why} hint={TWR_HINT} sub={p.miss ? 'needs prices' : ''} />; })}
        <Metric label="Overall" profit={nothing ? null : c.profitInr} percent={nothing ? null : c.pct} partial={c.missing.length > 0 && !nothing}
                why={`Left out: ${c.missing.join(', ')}`} hint={PAID_HINT} sub={c.missing.length > 0 ? 'needs prices' : ''} />
      </div>
    </Card>
  );
}

export default function Categories({ data }) {
  const cats = Array.isArray(data.categories) ? data.categories : null;       // an older server does not send them: say so, do not crash
  const total = data.total, interest = Math.abs(total.interestInr) >= 0.005 ? total.interestInr : 0;
  return (
    <div className="space-y-5 md:space-y-6">
      <div className="px-1">
        <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-gray-900 dark:text-white">By category</h1>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">The same figures as the Overview, split by type of investment.</p>
      </div>
      {!cats && <Card className="p-5 text-sm text-amber-700 dark:text-amber-300" role="status">The server did not send category figures. Restart the server with the latest version, then press refresh.</Card>}
      {cats && cats.length === 0 && <Card className="p-5 text-sm text-gray-600 dark:text-gray-300">Nothing to show yet. Add your investments to your sheet and they will appear here.</Card>}
      {cats && cats.map((c) => <CategoryCard key={c.class} c={c} showShare={total.complete} />)}
      {cats && cats.length > 0 && (
        <p className="text-xs text-gray-500 dark:text-gray-400 px-1">
          Worked out exactly like the Overview. The last 24 hours, this month and this year compare with the price at the end of the previous day, month and year, and the % ignores money you add or take out. Overall % is profit divided by all the money you paid in.
          Each % is for that category on its own, so the percentages do not add up.{interest ? ` The Overview total also includes ${inr(interest)} of cash interest, which belongs to no category.` : ''}
        </p>
      )}
    </div>
  );
}
