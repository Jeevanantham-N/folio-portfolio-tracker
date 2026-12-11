// npm run check   - asks every price source for every asset once (ignoring saved prices) and shows what worked, what failed, and why.
import { loadWorkbook } from './data.js';
import { getPrices } from './prices.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.resolve(ROOT, process.env.DATA_FILE || 'data/My_Investments.xlsx');
const data = await loadWorkbook(file);
const today = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.TZ_NAME || 'Asia/Kolkata' }).format(new Date());
const firstDates = {};
for (const t of data.transactions) if (!firstDates[t.asset] || t.date < firstDates[t.asset]) firstDates[t.asset] = t.date;

const KEYS = [['TIINGO_API_KEY', 'Tiingo'], ['TWELVEDATA_API_KEY', 'Twelve Data'], ['FINNHUB_API_KEY', 'Finnhub'], ['COINGECKO_API_KEY', 'CoinGecko demo key'], ['CRYPTOCOMPARE_API_KEY', 'CryptoCompare']];
const have = KEYS.filter(([k]) => (process.env[k] || '').trim()).map(([, n]) => n), missing = KEYS.filter(([k]) => !(process.env[k] || '').trim()).map(([, n]) => n);
console.log(`\nChecking live prices for ${data.assets.length} assets (${today})...`);
console.log(`Free keys found: ${have.length ? have.join(', ') : 'none'}${missing.length ? `   (not set: ${missing.join(', ')} - see .env.example)` : ''}\n`);

const { prices, fx } = await getPrices({ assets: data.assets, firstDates, today, force: true, fresh: true, mode: 'live' });

const kinds = {};            // how many failures of each kind, for the hints at the end
const countKinds = (attempts) => { for (const a of attempts || []) if (a.ok === false) kinds[a.kind] = (kinds[a.kind] || 0) + 1; };
const showAttempts = (attempts) => {
  for (const a of attempts || []) {
    if (a.skipped) console.log(`       -  ${a.source.padEnd(34)} skipped: ${a.skipped}`);
    else if (a.ok) console.log(`       OK ${a.source.padEnd(34)} ${String(a.ms ?? '?').padStart(5)} ms${a.used ? '' : '   (answered, not needed)'}`);
    else console.log(`       X  ${a.source.padEnd(34)} ${a.error}`);
  }
};

let bad = 0, soft = 0;
for (const a of data.assets) {
  const p = prices[a.id], ok = p.status === 'LIVE';
  if (!ok) bad++;
  const flag = p.status === 'LIVE' ? (p.approx ? 'OK~ ' : p.eod ? 'OK* ' : 'OK  ') : p.status === 'CACHED' ? 'OLD ' : 'FAIL';
  if (p.approx || p.eod) soft++;
  const px = p.current != null ? String(p.current).slice(0, 12) : '-';
  console.log(`${flag} ${a.id.padEnd(18)} price ${px.padEnd(13)} history ${String(p.series?.length ?? 0).padStart(4)} days  ${p.source || ''}`);
  if (p.message) console.log(`       ${p.message}`);
  showAttempts(p.attempts); countKinds(p.attempts);
}
if (data.assets.some((a) => a.currency === 'USD')) {
  const ok = fx.status === 'LIVE'; if (!ok) bad++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} USD/INR            rate ${fx.current ?? '-'}   history ${fx.series?.length ?? 0} days  ${fx.source || ''}`);
  if (fx.message) console.log(`       ${fx.message}`);
  showAttempts(fx.attempts); countKinds(fx.attempts);
}

console.log('\nOK = live price   OK* = end-of-day price (no live source answered)   OK~ = fund NAV used in place of an exchange price   OLD = saved price   FAIL = nothing');
const hints = [];
const n = (k) => kinds[k] || 0;
if (n('tls')) hints.push('Certificate errors: your network (for example a company proxy) is re-signing secure connections. Ask IT for the root certificate file and start the app with  NODE_EXTRA_CA_CERTS=path\\to\\that.pem  (or try  node --use-system-ca  on a recent Node).');
if (n('network') + n('timeout') >= 6) hints.push('Many requests could not reach the internet at all. If you are behind a company proxy, recent Node versions can use it when you set  NODE_USE_ENV_PROXY=1  together with  HTTPS_PROXY=http://your-proxy:port .');
if (n('rate-limit')) hints.push('Some sites said "too many requests". Wait a few minutes before running this again, and avoid pressing refresh repeatedly. The app already spaces its requests out.');
if (n('blocked')) hints.push('Some sites refused the request (403/401). Free keys (see .env.example) are the reliable way round that, because they do not depend on how the request looks.');
if (bad && !have.length) hints.push('Tip: free keys for Tiingo and Twelve Data take about two minutes each and give the US stocks two extra, official sources. Put them in a file called .env (copy .env.example).');
if (hints.length) { console.log('\nWhat to try:'); hints.forEach((h) => console.log(`  - ${h}`)); }
console.log(bad ? `\n${bad} item(s) are not live. The website shows "no price" or the last saved price for those, never a guess.\n` : soft ? '\nAll items have a price. Items marked * or ~ used a backup source - see the lines above.\n' : '\nAll sources working.\n');
process.exit(bad ? 1 : 0);
