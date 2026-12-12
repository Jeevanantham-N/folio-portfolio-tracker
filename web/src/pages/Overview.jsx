import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, Delta, DeltaPct, H2, Label, Pill, Tag } from '../ui.jsx';
import ValueChart from '../Chart.jsx';
import { inr, pct, priceState, qty, tone, toneClass } from '../lib.js';

function Tile({ label, sub, profit, percent, partial, why, hint }) {
  return (
    <Card className="p-4 md:p-5">
      <Label>{label}</Label>
      <div className="mt-2 text-lg md:text-xl leading-tight">
        <Delta value={profit} why={why} size="lg" />
      </div>
      <div className="mt-1 text-sm h-5 flex items-center gap-2">
        {percent != null ? <span className={`num ${toneClass[tone(percent)]}`} title={hint}>{pct(percent)}</span> : <span className="text-gray-400 dark:text-gray-500">{sub || ''}</span>}
        {partial && <Tag kind="warn" title={why}>partial</Tag>}
      </div>
    </Card>
  );
}

const PERIODS = [['d1', 'Last 24 hours'], ['m', 'This month'], ['y', 'This year']];

export default function Overview({ data }) {
  const { total, assets, allocation, history } = data;
  const [cls, setCls] = useState('All');
  const classes = useMemo(() => ['All', ...new Set(assets.map((a) => a.class))], [assets]);
  const rows = useMemo(() => assets.filter((a) => cls === 'All' || a.class === cls).sort((a, b) => (b.value.inr ?? -1) - (a.value.inr ?? -1)), [assets, cls]);
  const missing = total.missing;
  const nothing = missing.length === assets.length;      // no price at all: say so instead of showing zeros
  const period = (k) => {
    const p = total.periods[k];
    const none = p.missing.length === assets.length;
    return { profit: none ? null : p.profitInr, percent: none ? null : p.pct, partial: !p.complete && !none,
             why: p.complete ? null : `No price for the start of this period for: ${p.missing.join(', ')}. Their share is left out.` };
  };
  return (
    <div className="space-y-5 md:space-y-6">
      <Card className="p-5 md:p-8">
        <Label>Total value</Label>
        <div className="mt-1 text-4xl md:text-6xl font-semibold tracking-tight num text-gray-900 dark:text-white">{nothing ? '—' : inr(total.valueInr)}</div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
          <Delta value={nothing ? null : total.profitInr} percent={total.pct} size="lg" why="No prices available" />
          <span className="text-sm text-gray-500 dark:text-gray-400" title="Profit divided by all the money you paid in. Not a yearly rate - see XIRR for that.">overall profit (% of money paid)</span>
          {total.xirr.rate != null && !total.xirr.shortHistory && <span className="text-sm text-gray-500 dark:text-gray-400 num">{pct(total.xirr.rate)} a year (XIRR)</span>}
        </div>
        {nothing && <p className="mt-3 text-sm text-amber-700 dark:text-amber-300">No prices could be fetched, so value and profit cannot be calculated. Check your internet connection, then press refresh. The Status page shows what failed.</p>}
        {!nothing && missing.length > 0 && (
          <div className="mt-3"><Tag kind="warn">No price for {missing.join(', ')} – left out of profit and value</Tag></div>
        )}
      </Card>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        {PERIODS.map(([k, label]) => { const p = period(k); return <Tile key={k} label={label} profit={p.profit} percent={p.percent} partial={p.partial} why={p.why} sub="needs prices" hint="Time-weighted return: money you add or take out does not change it." />; })}
        <Tile label="Overall" profit={nothing ? null : total.profitInr} percent={nothing ? null : total.pct} sub="" partial={missing.length > 0 && !nothing} why={`Left out: ${missing.join(', ')}`} hint="Profit divided by all the money you paid in. Not a yearly rate - see XIRR for that." />
      </div>

      {!nothing && <ValueChart points={history.points} partial={history.partial} missing={history.missing} />}

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5 md:gap-6">
        {allocation.length > 0 && <Card className="p-4 md:p-6 lg:col-span-2 self-start min-w-0">
          <H2 right={<Link to="/categories" className="inline-flex items-center min-h-10 text-sm text-[#0071e3] dark:text-[#0a84ff] hover:underline">By category ›</Link>}>Allocation</H2>
          <div className="flex h-3 rounded-full overflow-hidden bg-gray-100 dark:bg-gray-800" role="img" aria-label="Allocation by asset class">
            {allocation.map((a, i) => <div key={a.class} style={{ width: `${a.pct * 100}%`, background: PALETTE[i % PALETTE.length] }} title={`${a.class} ${pct(a.pct, { sign: false, digits: 1 })}`} />)}
          </div>
          <ul className="mt-4 space-y-2.5">
            {allocation.map((a, i) => (
              <li key={a.class} className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-2"><i className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: PALETTE[i % PALETTE.length] }} />{a.class}</span>
                <span className="num text-gray-600 dark:text-gray-300">{inr(a.valueInr)} <span className="text-gray-400 dark:text-gray-500 ml-1">{pct(a.pct, { sign: false, digits: 1 })}</span></span>
              </li>
            ))}
          </ul>
        </Card>}

        <Card className="p-4 md:p-6 lg:col-span-3 min-w-0">
          <H2 right={<span className="text-sm text-gray-500 dark:text-gray-400">{rows.length} holdings</span>}>Holdings</H2>
          <div className="flex gap-1.5 overflow-x-auto pb-2 -mx-1 px-1" role="group" aria-label="Filter holdings">
            {classes.map((c) => <Pill key={c} active={cls === c} onClick={() => setCls(c)}>{c}</Pill>)}
          </div>
          <ul className="divide-y divide-gray-100 dark:divide-gray-800">
            {rows.map((a) => (
              <li key={a.id}>
                <Link to={`/asset/${encodeURIComponent(a.id)}`} className="flex items-center justify-between gap-3 py-3 min-h-14 rounded-lg hover:bg-gray-50 dark:hover:bg-white/5 -mx-2 px-2">
                  <div className="min-w-0">
                    <div className="font-medium text-gray-900 dark:text-gray-100 line-clamp-2 leading-snug">{a.name}</div>
                    <div className="text-xs text-gray-500 dark:text-gray-400 truncate">{a.account} · {qty(a.quantity)} {a.class === 'Mutual Funds' ? 'units' : ''}{priceState(a.price).short && <span className="text-amber-700 dark:text-amber-300"> · {priceState(a.price).short}</span>}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="num font-medium">{inr(a.value.inr)}</div>
                    <div className="text-xs flex items-center justify-end gap-2">
                      {a.price.dayChangePct != null && <span className={`num ${toneClass[tone(a.price.dayChangePct)]}`} title="Change in price since the previous close">{pct(a.price.dayChangePct)}</span>}
                      {a.price.status === 'NONE' ? <Tag kind="bad">no price</Tag> : <span className={`num ${toneClass[tone(a.profit.inr)]}`} title="Overall profit">{inr(a.profit.inr, { sign: true })}</span>}
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400 px-1">Profit = value now + money received (sales, dividends, interest) − money paid (purchases and fees). 24-hour, month and year figures compare with the price at the end of the previous day, month and year. US assets are converted to rupees at each date’s USD/INR rate, so currency moves are included. Before tax. The % under last 24 hours, this month and this year is the return of the investments themselves: money you add or take out does not change it. The % under Overall is profit divided by all the money you paid in, and “a year (XIRR)” is the same result worked out as a yearly rate.</p>
    </div>
  );
}
const PALETTE = ['#0a84ff', '#30d158', '#ff9f0a', '#bf5af2', '#ff453a', '#64d2ff', '#ffd60a'];
