import { Link } from 'react-router-dom';
import { ago } from './lib.js';

/** One plain sentence about where the numbers came from, but ONLY when it is not the normal case (the live Google Sheet, or the file when no sheet is linked). */
export function dataProblem(data) {
  const ds = data?.dataSource;
  if (!ds || data.mode === 'demo') return null;
  if (ds.source === 'backup' && ds.linkSet) return { kind: ds.reason?.code === 'lost-data' ? 'bad' : 'warn', short: 'Showing your backup, not the Google Sheet', title: 'Showing your backup, not your Google Sheet', ds };
  if (ds.source === 'google-cached') return { kind: ds.reason?.code === 'lost-data' ? 'bad' : 'warn', short: 'Google Sheet not readable now – showing the last copy', title: `Showing your Google Sheet as it was ${ago(ds.sheetReadAt) || 'a moment ago'}`, ds };
  return null;
}

export default function DataNotice({ data }) {
  const p = dataProblem(data);
  if (!p) return null;
  const { ds } = p, r = ds.reason || {}, lost = r.code === 'lost-data';
  const tone = p.kind === 'bad' ? 'bg-red-50 border-red-200 text-red-900 dark:bg-red-950/40 dark:border-red-900 dark:text-red-200' : 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-950/40 dark:border-amber-900 dark:text-amber-200';
  return (
    <div role={lost ? 'alert' : 'status'} className={`mb-4 rounded-2xl border px-4 py-3 text-sm ${tone}`}>
      <div className="font-semibold">{p.title}</div>
      {r.message && <p className="mt-1 break-words">{r.message}</p>}
      {r.hint && <p className="mt-1 opacity-90 break-words">{r.hint}</p>}
      <Link to="/status" className="inline-flex items-center min-h-10 mt-1 font-medium underline">See details on the Status page</Link>
    </div>
  );
}
