import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { Icon, ThemeCtx, Tag } from './ui.jsx';
import { ago, priceState, usePortfolio, useTheme } from './lib.js';
import Overview from './pages/Overview.jsx';
import Asset from './pages/Asset.jsx';
import Categories from './pages/Categories.jsx';
import DataNotice, { dataProblem } from './DataNotice.jsx';
import { LockScreen, SetupScreen } from './Lock.jsx';
import Transactions from './pages/Transactions.jsx';
import Status from './pages/Status.jsx';

const TABS = [['/', 'Overview', Icon.home], ['/categories', 'Categories', Icon.pie], ['/transactions', 'Transactions', Icon.list], ['/status', 'Status', Icon.shield]];

function health(data) {
  if (!data) return null;
  if (data.mode === 'demo') return { kind: 'warn', text: 'Demo data – prices are made up' };
  const dp = dataProblem(data);
  if (dp) return { kind: dp.kind, text: dp.short };                       // where the numbers come from matters more than how fresh the prices are
  const st = [...data.assets.map((a) => a.price.status), data.assets.some((a) => a.currency === 'USD') ? data.fx.status : 'LIVE'];
  const bad = data.issues.some((i) => i.level === 'error');
  if (data.assets.every((a) => a.price.status === 'NONE')) return { kind: 'bad', text: 'No prices could be fetched' };
  if (st.includes('NONE')) return { kind: 'bad', text: 'Some prices missing' };
  if (st.includes('CACHED')) return { kind: 'warn', text: 'Some prices are saved ones' };
  if (bad) return { kind: 'warn', text: 'Check the Status page' };
  const soft = new Set(data.assets.map((a) => priceState(a.price).key).filter((k) => k === 'eod' || k === 'approx'));
  if (soft.size) return { kind: 'warn', text: soft.size > 1 ? 'Some prices are end-of-day or approximate' : soft.has('approx') ? 'Some prices are approximate' : 'Some prices are end-of-day' };
  return { kind: 'good', text: 'Live prices' };
}
const dot = { good: 'bg-[#30d158]', warn: 'bg-[#ff9f0a]', bad: 'bg-[#ff453a]' };

function Scroll() { const { pathname } = useLocation(); useEffect(() => { window.scrollTo(0, 0); }, [pathname]); return null; }

export default function App() {
  const { data, error, loading, refreshing, reload, gate, setup, ended, signedOut, signedIn, signOut } = usePortfolio();
  const [dark, toggle] = useTheme();
  const h = health(data);
  const [slow, setSlow] = useState(false);       // the first load can take a while when a price source is slow: say so instead of looking stuck
  useEffect(() => { if (!loading) { setSlow(false); return undefined; } const t = setTimeout(() => setSlow(true), 8000); return () => clearTimeout(t); }, [loading]);
  if (gate === 'setup') return <ThemeCtx.Provider value={dark}><SetupScreen setup={setup} onRecheck={signedIn} /></ThemeCtx.Provider>;
  if (gate === 'locked') return <ThemeCtx.Provider value={dark}><LockScreen ended={ended} signedOut={signedOut} onSignedIn={signedIn} /></ThemeCtx.Provider>;
  const btn = 'inline-flex items-center justify-center shrink-0 w-10 h-10 rounded-full border border-gray-300 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-900';
  return (
    <ThemeCtx.Provider value={dark}>
      <div className="min-h-screen bg-[#f5f5f7] text-gray-900 dark:bg-black dark:text-gray-200 pb-24 md:pb-10">
        <Scroll />
        <header className="sticky top-0 z-40 bg-white/80 border-b border-gray-200 dark:bg-black/80 dark:border-gray-800 backdrop-blur-md pt-[env(safe-area-inset-top)]">
          <nav className="max-w-6xl mx-auto px-4 md:px-8 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-6 min-w-0">
              <NavLink to="/" className="inline-flex items-center min-h-10 font-semibold text-lg tracking-tight text-gray-900 dark:text-white whitespace-nowrap">My Investments</NavLink>
              <div className="hidden md:flex gap-1.5">
                {TABS.map(([to, label]) => (
                  <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `px-4 py-1.5 pointer-coarse:py-2.5 rounded-full text-sm ${isActive ? 'bg-gray-900 text-white dark:bg-white dark:text-black' : 'text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-900'}`}>{label}</NavLink>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {h && <span className="hidden sm:inline-flex md:hidden lg:inline-flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300 mr-1 whitespace-nowrap"><i className={`w-2 h-2 shrink-0 rounded-full ${dot[h.kind]}`} />{h.text}{data && <span className="text-gray-400 dark:text-gray-500">· {ago(data.generatedAt)}</span>}</span>}
              <button className={btn} onClick={reload} aria-label="Refresh prices" title="Refresh prices"><Icon.refresh className={refreshing ? 'animate-spin' : ''} /></button>
              <button className={btn} onClick={toggle} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title="Light / dark">{dark ? <Icon.sun /> : <Icon.moon />}</button>
            </div>
          </nav>
          {h && <div className="flex sm:hidden md:flex lg:hidden items-start gap-2 px-4 md:px-8 pb-2 -mt-1 text-xs text-gray-600 dark:text-gray-300"><i className={`mt-1 w-2 h-2 shrink-0 rounded-full ${dot[h.kind]}`} /><span>{h.text}{data && <span className="text-gray-400 dark:text-gray-500 whitespace-nowrap"> · updated {ago(data.generatedAt)}</span>}</span></div>}
        </header>

        <main className="max-w-6xl mx-auto px-4 md:px-8 pt-5 md:pt-8">
          {data && <DataNotice data={data} />}
          {error && <div role="alert" className="mb-4 rounded-2xl border px-4 py-3 text-sm bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-950/40 dark:border-amber-900 dark:text-amber-200">{error}{data ? ' Showing the last data received.' : ''}</div>}
          {loading && !data && <div className="py-24 text-center text-gray-500 dark:text-gray-400" role="status">Loading your portfolio…{slow && <p className="mt-3 px-6 text-sm">This is taking longer than usual. A price source may be slow. It will appear as soon as the server has an answer.</p>}</div>}
          {data && (
            <Routes>
              <Route path="/" element={<Overview data={data} />} />
              <Route path="/categories" element={<Categories data={data} />} />
              <Route path="/asset/:id" element={<Asset data={data} />} />
              <Route path="/transactions" element={<Transactions data={data} />} />
              <Route path="/status" element={<Status data={data} onSignOut={signOut} />} />
              <Route path="*" element={<Overview data={data} />} />
            </Routes>
          )}
        </main>

        <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/85 border-t border-gray-200 dark:bg-black/85 dark:border-gray-800 backdrop-blur-md safe-b safe-x" aria-label="Main">
          <div className="grid grid-cols-4">
            {TABS.map(([to, label, I]) => (
              <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `flex flex-col items-center gap-0.5 py-2 min-h-14 text-[11px] font-medium ${isActive ? 'text-[#0071e3] dark:text-[#0a84ff]' : 'text-gray-500 dark:text-gray-400'}`}><I />{label}</NavLink>
            ))}
          </div>
        </nav>
      </div>
    </ThemeCtx.Provider>
  );
}
