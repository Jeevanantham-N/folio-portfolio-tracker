import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, H2, Pill, Tag } from '../ui.jsx';
import { dateFmt, money, qty } from '../lib.js';

const label = { BUY: ['Buy', 'good'], SELL: ['Sell', 'bad'], COIN_FEE: ['Fee in coins', 'warn'], DIVIDEND: ['Dividend', 'neutral'], INTEREST: ['Interest', 'neutral'] };
const input = 'min-h-10 rounded-full border px-4 text-sm pointer-coarse:text-base bg-white border-gray-300 text-gray-900 placeholder:text-gray-400 dark:bg-black dark:border-gray-700 dark:text-gray-100';

export default function Transactions({ data }) {
  const cur = Object.fromEntries(data.assets.map((a) => [a.id, a.currency]));
  const name = Object.fromEntries(data.assets.map((a) => [a.id, a.name]));
  const all = useMemo(() => [
    ...data.transactions.map((t) => ({ ...t, kind: t.type, cur: cur[t.asset] })),
    ...data.dividends.map((d) => ({ date: d.date, asset: d.asset, kind: d.type, amount: d.amount - d.tax, tax: d.tax, notes: d.notes, cur: d.currency, account: d.asset ? '' : 'Cash interest' })),
  ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)), [data]);
  const [q, setQ] = useState(''), [asset, setAsset] = useState(''), [kind, setKind] = useState('All'), [limit, setLimit] = useState(60);
  const rows = all.filter((t) => (kind === 'All' || t.kind === kind) && (!asset || t.asset === asset)
    && (!q || `${t.asset ?? ''} ${name[t.asset] ?? ''} ${t.notes ?? ''} ${t.ref ?? ''} ${t.account ?? ''}`.toLowerCase().includes(q.toLowerCase())));
  const kinds = ['All', 'BUY', 'SELL', 'DIVIDEND', 'INTEREST', 'COIN_FEE'];
  return (
    <Card className="p-4 md:p-6">
      <H2 right={<span className="text-sm text-gray-500 dark:text-gray-400 num">{rows.length} of {all.length}</span>}>Transactions</H2>
      <div className="flex flex-wrap gap-2 mb-3">
        <input className={`${input} grow md:grow-0 md:w-64`} placeholder="Search" aria-label="Search transactions" value={q} onChange={(e) => { setQ(e.target.value); setLimit(60); }} />
        <select className={input} aria-label="Filter by asset" value={asset} onChange={(e) => { setAsset(e.target.value); setLimit(60); }}>
          <option value="">All assets</option>{data.assets.map((a) => <option key={a.id} value={a.id}>{a.id}</option>)}
        </select>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-3" role="group" aria-label="Filter by type">{kinds.map((k) => <Pill key={k} active={kind === k} onClick={() => { setKind(k); setLimit(60); }}>{k === 'All' ? 'All' : label[k][0]}</Pill>)}</div>
      <ul className="divide-y divide-gray-100 dark:divide-gray-800">
        {rows.slice(0, limit).map((t, i) => {
          const [lab, kd] = label[t.kind], isDiv = t.kind === 'DIVIDEND' || t.kind === 'INTEREST';
          return (
            <li key={i} className="py-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><Tag kind={kd}>{lab}</Tag>
                  {t.asset ? <Link to={`/asset/${encodeURIComponent(t.asset)}`} className="font-medium text-gray-900 dark:text-gray-100 hover:underline py-2 -my-2 px-2 -mx-2">{t.asset}</Link> : <span className="font-medium">Cash interest</span>}
                  <span className="text-sm text-gray-500 dark:text-gray-400 num">{dateFmt(t.date)}</span></div>
                <div className="mt-0.5 text-xs text-gray-500 dark:text-gray-400 truncate">{[t.account, t.ref && `ref ${t.ref}`].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="text-right num shrink-0">
                <div className="font-medium">{t.kind === 'COIN_FEE' ? `−${qty(t.quantity)} ${t.asset}` : money(t.amount, t.cur)}</div>
                <div className="text-xs text-gray-500 dark:text-gray-400">{isDiv ? (t.tax ? `tax withheld ${money(t.tax, t.cur)}` : '') : t.kind === 'COIN_FEE' ? `worth about ${money(t.amount, t.cur)}` : `${qty(t.quantity)}${t.fee ? ` · fee ${money(t.fee, t.cur)}` : ''}`}</div>
              </div>
            </li>
          );
        })}
      </ul>
      {rows.length === 0 && <p className="py-8 text-center text-sm text-gray-500 dark:text-gray-400">Nothing matches.</p>}
      {rows.length > limit && <div className="pt-4 text-center"><Pill onClick={() => setLimit(limit + 60)}>Show more</Pill></div>}
      <p className="mt-4 text-xs text-gray-500 dark:text-gray-400">{data.dataSource?.linkSet ? 'To add a transaction, add a row in the Transactions tab of your Google Sheet.' : 'To add a transaction, add a row in the Transactions tab of My_Investments.xlsx.'} This page updates on its own.</p>
    </Card>
  );
}
