import { Link, useParams } from 'react-router-dom';
import { Card, Delta, DeltaPct, H2, Icon, Label, Sources, Tag } from '../ui.jsx';
import ValueChart from '../Chart.jsx';
import { asOfText, dateFmt, inr, money, pct, price, priceState, qty, tone, toneClass } from '../lib.js';

const Stat = ({ label, children, sub }) => (
  <div className="py-3 border-b border-gray-100 dark:border-gray-800 last:border-0">
    <Label>{label}</Label><div className="mt-0.5 num font-medium text-gray-900 dark:text-gray-100">{children}</div>
    {sub && <div className="num text-xs text-gray-500 dark:text-gray-400">{sub}</div>}
  </div>
);
const typeTag = { BUY: ['Buy', 'good'], SELL: ['Sell', 'bad'], COIN_FEE: ['Fee in coins', 'warn'], DIVIDEND: ['Dividend', 'neutral'] };

export default function Asset({ data }) {
  const { id } = useParams();
  const a = data.assets.find((x) => x.id === id);
  if (!a) return <Card className="p-8 text-center"><p>Nothing called “{id}”.</p><Link className="underline" to="/">Back to overview</Link></Card>;
  const cur = a.currency, usd = cur === 'USD';
  const pts = (data.history.perAsset[a.id] || []).filter((p) => p.v != null);
  const txs = [...data.transactions.filter((t) => t.asset === a.id).map((t) => ({ ...t, kind: t.type })), ...data.dividends.filter((d) => d.asset === a.id).map((d) => ({ date: d.date, kind: 'DIVIDEND', amount: d.amount - d.tax, tax: d.tax, notes: d.notes }))]
    .sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : 0));
  const p = a.price, ps = priceState(p);
  const per = (k) => a.periods[k];
  const pTile = (label, pp) => (
    <Card className="p-4"><Label>{label}</Label>
      <div className="mt-1.5 text-lg"><Delta value={pp.profitI ?? pp.profit} why="Needs a price from the start of this period" size="lg" /></div>
      <div className="mt-1 text-sm h-5">{pp.pct != null && <DeltaPct value={pp.pct} hint="Time-weighted return: money you add or take out does not change it." />}</div></Card>
  );
  const b = a.breakdown;
  return (
    <div className="space-y-5 md:space-y-6">
      <Link to="/" className="inline-flex items-center gap-1 text-sm text-gray-600 dark:text-gray-300 hover:underline min-h-10"><Icon.back /> Overview</Link>

      <Card className="p-5 md:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap gap-2 mb-2"><Tag>{a.class}</Tag><Tag>{a.account}</Tag></div>
            <h1 className="text-2xl md:text-4xl font-semibold tracking-tight text-gray-900 dark:text-white">{a.name}</h1>
            <div className="mt-1 text-sm text-gray-500 dark:text-gray-400 num">{a.id} · {qty(a.quantity)} held</div>
          </div>
          <div className="text-right">
            <div className="num text-3xl md:text-4xl font-semibold text-gray-900 dark:text-white">{price(p.value, cur)}</div>
            <div className="mt-1 flex items-center justify-end gap-2 text-sm">
              {p.dayChangePct != null && <span className={`num ${toneClass[tone(p.dayChangePct)]}`}>{pct(p.dayChangePct)} today</span>}
              <Tag kind={ps.kind}>{ps.long}</Tag>
            </div>
            <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">{p.asOf ? `as of ${asOfText(p.asOf)}` : ''}{p.source ? `${p.asOf ? ' · ' : ''}${p.source}` : ''}</div>
          </div>
        </div>
        {p.message && <p className="mt-3 text-sm text-amber-700 dark:text-amber-300 break-words">{p.message}</p>}
        <Sources attempts={p.attempts} checkedAt={p.checkedAt} />
        <div className="mt-5 pt-5 border-t border-gray-100 dark:border-gray-800 flex flex-wrap items-baseline gap-x-8 gap-y-2">
          <div><Label>Value now</Label><div className="num text-2xl font-semibold">{inr(a.value.inr)}</div>{usd && <div className="num text-sm text-gray-500 dark:text-gray-400">{money(a.value.native, cur)}</div>}</div>
          <div><Label>Overall profit</Label><div className="text-2xl"><Delta value={a.profit.inr} percent={a.profit.pct} size="lg" /></div>{usd && <div className="num text-sm text-gray-500 dark:text-gray-400">{money(a.profit.native, cur, { sign: true })} in dollars</div>}</div>
          {a.xirr.rate != null && !a.xirr.shortHistory && <div><Label>Per year (XIRR)</Label><div className="num text-2xl font-semibold">{pct(a.xirr.rate)}</div></div>}
        </div>
      </Card>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        {pTile('Last 24 hours', per('d1'))}{pTile('This month', per('m'))}{pTile('This year', per('y'))}
        <Card className="p-4"><Label>Overall</Label><div className="mt-1.5 text-lg"><Delta value={a.profit.inr} size="lg" /></div><div className="mt-1 text-sm h-5">{a.profit.pct != null && <DeltaPct value={a.profit.pct} hint="Profit divided by all the money you paid in. Not a yearly rate - see XIRR for that." />}</div></Card>
      </div>

      <p className="text-xs text-gray-500 dark:text-gray-400 px-1 -mt-2">The % under last 24 hours, this month and this year is the return of this holding itself: money you add or take out does not change it. The % under Overall is profit divided by all the money you paid in.</p>

      {pts.length > 1 && <ValueChart points={pts} title="This holding over time" />}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 md:gap-6">
        <Card className="p-4 md:p-6">
          <H2>Money</H2>
          <Stat label="Money paid (purchases + fees)" sub={usd ? inr(a.paid.inr) + (a.inrEstimated ? ' (estimated rupees)' : '') : null}>{money(a.paid.native, cur)}</Stat>
          <Stat label="Money received (sales)" sub={usd ? inr(a.received.inr) : null}>{money(a.received.native, cur)}</Stat>
          <Stat label="Dividends received (after tax)" sub={usd ? inr(a.dividends.inr) : null}>{money(a.dividends.native, cur)}</Stat>
          <Stat label="Fees paid (included in money paid)">{money(a.fees, cur)}</Stat>
          <Stat label="Average cost of what you hold">{a.avgCost != null ? price(a.avgCost, cur) : dash2}</Stat>
          {usd && a.inrEstimated && <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">Rupee amounts for US purchases use the USD/INR rate of each day. To use the exact rupees you paid, type them into the inr_amount column of that purchase in the spreadsheet.</p>}
        </Card>
        <Card className="p-4 md:p-6">
          <H2>Where the profit comes from</H2>
          <p className="text-xs text-gray-500 dark:text-gray-400 -mt-2 mb-2">In {cur === 'USD' ? 'dollars' : 'rupees'}, before tax.</p>
          {[['Realised (sold)', b.realised], ['Unrealised (still held)', b.unrealised], ['Dividends', b.dividends], ['Fees', -b.fees]].map(([l, v]) => (
            <div key={l} className="flex justify-between py-2.5 border-b border-gray-100 dark:border-gray-800 text-sm"><span>{l}</span><span className={`num ${toneClass[tone(v)]}`}>{v == null ? dash2 : money(v, cur, { sign: true })}</span></div>
          ))}
          <div className="flex justify-between pt-3 font-semibold"><span>Total profit</span><span className={`num ${toneClass[tone(a.profit.native)]}`}>{a.profit.native == null ? dash2 : money(a.profit.native, cur, { sign: true })}</span></div>
          {a.class === 'Crypto' && <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">Fees paid in coins (ZebPay’s inactivity charge) are counted as a realised loss: the coins left your balance without any money coming in.</p>}
        </Card>
      </div>

      {a.openLots.length > 0 && (
        <Card className="p-4 md:p-6">
          <H2>What you hold, purchase by purchase</H2>
          <div className="overflow-x-auto -mx-1"><table className="w-full text-sm num">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400"><th className="py-2 pr-4 font-medium">Bought</th><th className="py-2 pr-4 font-medium text-right">Quantity left</th><th className="py-2 pr-4 font-medium text-right hidden sm:table-cell">Price paid</th><th className="py-2 font-medium text-right">Cost</th></tr></thead>
            <tbody>{a.openLots.map((l, i) => <tr key={i} className="border-t border-gray-100 dark:border-gray-800"><td className="py-2 pr-4">{dateFmt(l.date)}</td><td className="py-2 pr-4 text-right">{qty(l.qty)}</td><td className="py-2 pr-4 text-right hidden sm:table-cell">{price(l.unit, cur)}</td><td className="py-2 text-right">{money(l.cost, cur)}</td></tr>)}</tbody>
          </table></div>
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">Oldest purchases are treated as sold first (FIFO), with same-day purchases matched first – the same rule Groww uses.</p>
        </Card>
      )}

      <Card className="p-4 md:p-6">
        <H2 right={<span className="text-sm text-gray-500 dark:text-gray-400">{txs.length} entries</span>}>Transactions</H2>
        <ul className="divide-y divide-gray-100 dark:divide-gray-800">
          {txs.map((t, i) => {
            const [label, kind] = typeTag[t.kind];
            return (
              <li key={i} className="py-3 flex items-start justify-between gap-3">
                <div className="min-w-0"><div className="flex items-center gap-2"><Tag kind={kind}>{label}</Tag><span className="text-sm num text-gray-600 dark:text-gray-300">{dateFmt(t.date)}</span></div>
                  {t.notes && <div className="mt-1 text-xs text-gray-500 dark:text-gray-400 line-clamp-2">{t.notes}</div>}</div>
                <div className="text-right num shrink-0">
                  <div className="font-medium">{t.kind === 'COIN_FEE' ? `−${qty(t.quantity)} ${a.id}` : money(t.amount, cur)}</div>
                  <div className="text-xs text-gray-500 dark:text-gray-400">{t.kind === 'DIVIDEND' ? (t.tax ? `tax ${money(t.tax, cur)}` : '') : t.kind === 'COIN_FEE' ? `worth about ${money(t.amount, cur)}` : `${qty(t.quantity)}${t.fee ? ` · fee ${money(t.fee, cur)}` : ''}`}</div>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
const dash2 = '—';
