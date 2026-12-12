import { useRef, useState } from 'react';
import { Icon } from './ui.jsx';

const field = 'w-full min-h-12 rounded-xl border px-4 pr-20 text-base bg-white text-gray-900 border-gray-400 dark:bg-black dark:text-gray-100 dark:border-gray-500';

function Shell({ title, lead, children }) {
  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-10 bg-[#f5f5f7] text-gray-900 dark:bg-black dark:text-gray-200">
      <div className="w-full max-w-sm">
        <div className="mx-auto mb-5 w-16 h-16 rounded-2xl bg-gray-900 text-white dark:bg-white dark:text-black flex items-center justify-center" aria-hidden="true"><Icon.lock /></div>
        <h1 className="text-center text-2xl font-semibold tracking-tight text-gray-900 dark:text-white">{title}</h1>
        <p className="mt-1 text-center text-gray-600 dark:text-gray-400">{lead}</p>
        {children}
      </div>
    </main>
  );
}

/** The page shown before the access code is entered. Nothing from your portfolio is on it. */
export function LockScreen({ ended, signedOut, onSignedIn }) {
  const [code, setCode] = useState(''), [show, setShow] = useState(false), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const sending = useRef(false), input = useRef(null);
  const fail = (m) => { setErr(m); requestAnimationFrame(() => { input.current?.focus(); input.current?.select?.(); }); };
  async function submit(e) {
    e.preventDefault();
    if (sending.current) return;                                          // a double tap sends one attempt
    if (!code.trim()) { fail('Enter the access code.'); return; }
    sending.current = true; setBusy(true); setErr('');
    try {
      const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }), cache: 'no-store' });
      let j = null; try { j = await r.json(); } catch { /* not JSON */ }
      if (r.ok) {
        const opened = await onSignedIn();
        if (!opened) fail('The code is right, but your browser did not keep the sign-in. Turn on cookies for this site and try again.');
      } else if (r.status === 401 || r.status === 400) fail(j?.error || 'That code is not right. Check it and try again.');
      else if (r.status === 429) fail(j?.error || 'Too many wrong codes. Please wait 15 minutes and try again.');
      else if (r.status === 503 && j?.setup) { await onSignedIn(); }
      else fail('Something went wrong. Please try again.');
    } catch { fail('Cannot reach the server. Check your connection and try again.'); }
    finally { sending.current = false; setBusy(false); }
  }
  return (
    <Shell title="My Investments" lead={ended ? 'You were signed out. Enter the access code again.' : signedOut ? 'You are signed out of this device.' : 'This page is private.'}>
      <form onSubmit={submit} noValidate className="mt-6 rounded-2xl border shadow-sm p-5 bg-white border-gray-100 dark:bg-[#1d1d1f]/90 dark:border-gray-800">
        <p id="code-help" className="text-sm text-gray-600 dark:text-gray-300">Enter the access code to open it. This device will remember it, so you will not be asked again.</p>
        <input type="text" name="username" autoComplete="username" tabIndex={-1} aria-hidden="true" defaultValue="My Investments" className="sr-only" />
        <label htmlFor="access-code" className="mt-4 block text-sm font-medium text-gray-900 dark:text-gray-100">Access code <span className="font-normal text-gray-600 dark:text-gray-400">(required)</span></label>
        <div className="relative mt-1.5">
          <input id="access-code" ref={input} name="password" type={show ? 'text' : 'password'} autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go" autoFocus required
            aria-required="true" aria-invalid={err ? 'true' : 'false'} aria-describedby={err ? 'code-help code-error' : 'code-help'} value={code} onChange={(e) => { setCode(e.target.value); if (err) setErr(''); }} className={field} />
          <button type="button" onClick={() => setShow((s) => !s)} aria-pressed={show} className="absolute right-1 top-1/2 -translate-y-1/2 min-h-10 px-3 rounded-lg text-sm font-medium text-[#0071e3] dark:text-[#0a84ff]">{show ? 'Hide' : 'Show'}</button>
        </div>
        {err && <p id="code-error" role="alert" className="mt-2 text-sm text-[#d70015] dark:text-[#ff453a]">{err}</p>}
        <button type="submit" disabled={busy} className="mt-4 w-full min-h-12 rounded-full font-medium bg-gray-900 text-white dark:bg-white dark:text-black disabled:opacity-60">{busy ? 'Checking…' : 'Open'}</button>
      </form>
    </Shell>
  );
}

/** Shown (instead of the lock) when the access code has not been set up on the host yet. The site shows nothing until it is. */
export function SetupScreen({ setup, onRecheck }) {
  const [busy, setBusy] = useState(false);
  return (
    <Shell title="One more step" lead="Your portfolio stays hidden until an access code is set.">
      <div className="mt-6 rounded-2xl border shadow-sm p-5 bg-white border-gray-100 dark:bg-[#1d1d1f]/90 dark:border-gray-800 text-sm text-gray-800 dark:text-gray-200">
        <p>{setup?.reason === 'short' || setup?.reason === 'long' ? `${setup.message} Choose another one.` : 'The access code has not been set up yet.'}</p>
        <ol className="mt-3 list-decimal pl-5 space-y-2">
          <li>In Netlify, open your site, then <b>Site configuration → Environment variables</b>.</li>
          <li>Add a variable named <b>ACCESS_CODE</b>. Its value is the code you will type on this page: at least 8 characters, for example three or four words joined by hyphens.</li>
          <li>Open <b>Deploys</b> and choose <b>Trigger deploy</b>. When it finishes, press the button below.</li>
        </ol>
        <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await onRecheck(); } finally { setBusy(false); } }} className="mt-4 w-full min-h-12 rounded-full font-medium bg-gray-900 text-white dark:bg-white dark:text-black disabled:opacity-60">{busy ? 'Checking…' : 'Check again'}</button>
      </div>
    </Shell>
  );
}
