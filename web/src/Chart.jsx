import { useContext, useMemo, useState } from 'react';
import { Area, ComposedChart, CartesianGrid, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, Pill, ThemeCtx, Tag } from './ui.jsx';
import { dateFmt, dateShort, inr, tone, toneClass } from './lib.js';

const RANGES = [['1M', 31], ['6M', 183], ['1Y', 366], ['All', 99999]];
const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

function Tip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload, profit = p.v - p.m;
  return (
    <div className="rounded-xl border px-3 py-2 text-sm shadow-lg bg-white/95 border-gray-200 text-gray-900 dark:bg-[#1d1d1f]/95 dark:border-gray-700 dark:text-gray-100">
      <div className="text-xs text-gray-500 dark:text-gray-400 mb-1">{dateFmt(p.d)}</div>
      <div className="num flex justify-between gap-6"><span>Value</span><b>{inr(p.v)}</b></div>
      <div className="num flex justify-between gap-6"><span className="text-gray-500 dark:text-gray-400">Money in</span><span>{inr(p.m)}</span></div>
      <div className={`num flex justify-between gap-6 ${toneClass[tone(profit)]}`}><span>Profit</span><b>{inr(profit, { sign: true })}</b></div>
    </div>
  );
}

/** Value of the holding over time vs the money you put in (the gap is your profit). */
export default function ValueChart({ points, partial, missing = [], title = 'Value over time' }) {
  const dark = useContext(ThemeCtx);
  const [range, setRange] = useState('1Y');
  const data = useMemo(() => {
    if (!points?.length) return [];
    const days = RANGES.find((r) => r[0] === range)[1];
    const cut = addDays(points[points.length - 1].d, -days);
    return points.filter((p) => p.d >= cut);
  }, [points, range]);
  if (!points?.length) return null;
  const accent = dark ? '#0a84ff' : '#0071e3', grey = dark ? '#8e8e93' : '#98989d', grid = dark ? '#2c2c2e' : '#ececf0', txt = dark ? '#98989d' : '#6e6e73';
  const last = data[data.length - 1], first = data[0];
  return (
    <Card className="p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 className="text-lg md:text-xl font-semibold text-gray-900 dark:text-gray-100">{title}</h2>
        <div className="flex gap-1.5" role="group" aria-label="Chart range">{RANGES.map(([r]) => <Pill key={r} active={range === r} onClick={() => setRange(r)}>{r}</Pill>)}</div>
      </div>
      <div className="h-56 md:h-72 -ml-1" aria-label="Chart of value over time">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 6, right: 6, bottom: 0, left: 6 }}>
            <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={accent} stopOpacity={0.28} /><stop offset="100%" stopColor={accent} stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid stroke={grid} vertical={false} />
            <XAxis dataKey="d" tickFormatter={dateShort} tick={{ fill: txt, fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={36} />
            <YAxis hide domain={['auto', 'auto']} />
            <Tooltip content={<Tip />} cursor={{ stroke: grey, strokeDasharray: '3 3' }} />
            <Line type="monotone" dataKey="m" stroke={grey} strokeWidth={1.5} strokeDasharray="4 4" dot={false} isAnimationActive={false} />
            <Area type="monotone" dataKey="v" stroke={accent} strokeWidth={2} fill="url(#g)" dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
        <span className="flex items-center gap-1.5"><i className="inline-block w-4 h-0.5" style={{ background: accent }} />Value</span>
        <span className="flex items-center gap-1.5"><i className="inline-block w-4 border-t-2 border-dashed" style={{ borderColor: grey }} />Money in (paid − received − income)</span>
        {last && first && <span className="num ml-auto">{dateFmt(first.d)} → {dateFmt(last.d)}</span>}
      </div>
      {partial && <div className="mt-2"><Tag kind="warn" title={missing.join(', ')}>Some prices missing for {missing.join(', ')} – chart understates value on those days</Tag></div>}
    </Card>
  );
}
