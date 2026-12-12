import { Card, H2, Sources, Tag } from '../ui.jsx';
import { ago, dateFmt, price, priceState, qty, timeFmt } from '../lib.js';

const kindOf = { LIVE: 'good', DEMO: 'warn', CACHED: 'warn', NONE: 'bad' };
const word = { LIVE: 'Live', DEMO: 'Demo', CACHED: 'Saved', NONE: 'No price' };     // for the USD/INR row (a rate has no end-of-day or approx. wording)

const when = (v) => (v ? `${timeFmt(v)} (${ago(v)})` : '—');
const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;

export default function Status({ data, onSignOut }) {
  const ds = data.dataSource, linked = !!ds?.linkSet, cmp = ds?.compare;
  const open = data.notes.filter((n) => n.status === 'Open'), info = data.notes.filter((n) => n.status !== 'Open');
  const errs = data.issues.filter((i) => i.level === 'error'), warns = data.issues.filter((i) => i.level !== 'error');
  return (
    <div className="space-y-5 md:space-y-6">
      <Card className="p-4 md:p-6" id="data">
        <H2>Your data</H2>
        {linked ? (
          <>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {ds.source === 'google' && <><b>Google Sheet</b> · read {when(ds.sheetReadAt)}. The website looks at your sheet again about once a minute, so changes appear by themselves.</>}
              {ds.source === 'google-cached' && <><b>Google Sheet</b> · last good copy read {when(ds.sheetReadAt)}. It could not be read just now.</>}
              {ds.source === 'backup' && <><b>Backup file</b> ({data.file.name}) · your Google Sheet is not being used right now.</>}
            </p>
            {ds.reason && <div className="mt-2 text-sm text-amber-700 dark:text-amber-300 break-words"><p>{ds.reason.message}</p>{ds.reason.hint && <p className="mt-1">{ds.reason.hint}</p>}</div>}
            {ds.backup && <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">Backup: {plural(ds.backup.transactions, 'transaction')} · {plural(ds.backup.dividends, 'dividend/interest entry', 'dividend/interest entries')} · {plural(ds.backup.assets, 'asset')} · saved {when(ds.backup.modified)}.</p>}
            {cmp && (
              <div className="mt-2 text-sm text-gray-600 dark:text-gray-300">
                Compared with the backup: <b>{cmp.addedTotal} new</b>, <b>{cmp.changedTotal} changed</b>, <b className={cmp.missingTotal ? 'text-[#d70015] dark:text-[#ff453a]' : ''}>{cmp.missingTotal} missing</b>.
                {(cmp.missingExamples?.length > 0 || cmp.changedExamples?.length > 0) && (
                  <details className="group mt-1 text-xs"><summary className="cursor-pointer select-none min-h-10 flex items-center gap-1.5 w-fit text-gray-600 dark:text-gray-300">Which records<span aria-hidden className="transition-transform group-open:rotate-90">›</span></summary>
                    <ul className="mb-2 space-y-1">{(cmp.missingExamples || []).map((x, i) => <li key={`m${i}`} className="text-[#d70015] dark:text-[#ff453a]">missing: {x}</li>)}{(cmp.changedExamples || []).map((x, i) => <li key={`c${i}`}>changed: {x}</li>)}</ul></details>
                )}
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-gray-600 dark:text-gray-300"><b>{data.file.name}</b> · last changed {timeFmt(data.file.modified)} ({ago(data.file.modified)}). It is re-read automatically whenever you save it.</p>
        )}
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{linked ? 'In use now: ' : ''}{data.transactions.length} transactions · {data.dividends.length} dividend/interest entries · {data.assets.length} assets.</p>
        {errs.length === 0 && warns.length === 0 && <div className="mt-3"><Tag kind="good">Every row was read correctly</Tag></div>}
        {[...errs, ...warns].length > 0 && (
          <ul className="mt-3 space-y-1.5 text-sm">{[...errs, ...warns].map((i, k) => <li key={k} className={i.level === 'error' ? 'text-[#d70015] dark:text-[#ff453a]' : 'text-amber-700 dark:text-amber-300'}>{i.level === 'error' ? '● ' : '○ '}{i.text}</li>)}</ul>
        )}
      </Card>

      <Card className="p-4 md:p-6">
        <H2>Prices</H2>
        {data.mode === 'demo' && <p className="mb-3 text-sm text-amber-700 dark:text-amber-300">Demo mode: all prices below are made up. Start the server without PRICE_MODE=demo for real prices.</p>}
        <ul className="divide-y divide-gray-100 dark:divide-gray-800">
          {data.assets.map((a) => (
            <li key={a.id} className="py-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="font-medium">{a.id}</div>
                <div className="text-xs text-gray-500 dark:text-gray-400">{a.price.source || 'no source worked'}{a.price.asOf ? ` · as of ${a.price.asOf.length === 10 ? dateFmt(a.price.asOf) : timeFmt(a.price.asOf)}` : ''}</div>
                {a.price.message && <div className="mt-0.5 text-xs text-amber-700 dark:text-amber-300 break-words">{a.price.message}</div>}
                <Sources attempts={a.price.attempts} checkedAt={a.price.checkedAt} />
              </div>
              <div className="text-right shrink-0"><div className="num text-sm">{price(a.price.value, a.currency)}</div><Tag kind={priceState(a.price).kind}>{priceState(a.price).label}</Tag></div>
            </li>
          ))}
          <li className="py-3 flex items-start justify-between gap-3">
            <div className="min-w-0"><div className="font-medium">USD → INR</div><div className="text-xs text-gray-500 dark:text-gray-400">{data.fx.source || 'no source worked'}{data.fx.asOf ? ` · as of ${data.fx.asOf.length === 10 ? dateFmt(data.fx.asOf) : timeFmt(data.fx.asOf)}` : ''}</div>
              {data.fx.message && <div className="mt-0.5 text-xs text-amber-700 dark:text-amber-300 break-words">{data.fx.message}</div>}
              <Sources attempts={data.fx.attempts} checkedAt={data.fx.checkedAt} /></div>
            <div className="text-right"><div className="num text-sm">{data.fx.current != null ? data.fx.current.toFixed(4) : '—'}</div><Tag kind={kindOf[data.fx.status] || 'neutral'}>{word[data.fx.status] || '—'}</Tag></div>
          </li>
        </ul>
        <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">Live = fetched just now. End of day = yesterday's or today's closing price because no live source answered. Approx. = a fund's official NAV used in place of its exchange price. Saved = the source could not be reached, so the last good price is shown with its age. No price = nothing is shown instead of a guess. Tap “Sources tried” under a price to see what each source answered.</p>
      </Card>

      <Card className="p-4 md:p-6">
        <H2>Quantities vs your statements</H2>
        <p className="text-xs text-gray-500 dark:text-gray-400 -mt-2 mb-2">Your transactions, counted up to each statement’s date, against the quantity the statement shows.</p>
        <ul className="divide-y divide-gray-100 dark:divide-gray-800">
          {data.statementChecks.map((c) => (
            <li key={c.asset} className="py-2.5 flex items-center justify-between gap-3 text-sm">
              <span><b>{c.asset}</b> <span className="text-gray-500 dark:text-gray-400">on {dateFmt(c.statementDate)}</span></span>
              <span className="flex items-center gap-3"><span className="num text-gray-600 dark:text-gray-300">{qty(c.fromTransactions)} vs {qty(c.statementQty)}</span><Tag kind={c.ok ? 'good' : 'bad'}>{c.ok ? 'Matches' : 'Differs'}</Tag></span>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="p-4 md:p-6">
        <H2>Notes from your spreadsheet</H2>
        {open.length > 0 && <><div className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">Needs your attention</div>
          <ul className="space-y-3 mb-5">{open.map((n, i) => <li key={i} className="text-sm"><div><Tag kind="warn">{n.area}</Tag> <span className="ml-1">{n.what}</span></div>{n.todo && <div className="mt-1 text-gray-500 dark:text-gray-400">→ {n.todo}</div>}</li>)}</ul></>}
        <div className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">Good to know</div>
        <ul className="space-y-3">{info.map((n, i) => <li key={i} className="text-sm"><Tag>{n.area}</Tag> <span className="ml-1 text-gray-700 dark:text-gray-300">{n.what}</span></li>)}</ul>
      </Card>

      {data.protected && (
        <Card className="p-4 md:p-6">
          <H2>This device</H2>
          <p className="text-sm text-gray-600 dark:text-gray-300">You are signed in on this device, so you are not asked for the access code again. Signing out here does not affect your other devices.</p>
          <button type="button" onClick={onSignOut} className="mt-3 min-h-11 px-5 rounded-full border text-sm font-medium border-gray-300 text-gray-900 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-100 dark:hover:bg-gray-900">Sign out of this device</button>
        </Card>
      )}
    </div>
  );
}
