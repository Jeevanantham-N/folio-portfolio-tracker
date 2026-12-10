// npm run check   - asks every price source for every asset once and prints what works.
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

console.log(`\nChecking live prices for ${data.assets.length} assets (${today})...\n`);
const { prices, fx } = await getPrices({ assets: data.assets, firstDates, today, force: true, mode: 'live' });
let bad = 0;
for (const a of data.assets) {
  const p = prices[a.id], ok = p.status === 'LIVE';
  if (!ok) bad++;
  const px = p.current != null ? String(p.current).slice(0, 12) : '-';
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${a.id.padEnd(18)} ${String(a.priceSource || '').padEnd(24)} price ${px.padEnd(13)} history ${String(p.series?.length ?? 0).padStart(4)} days  ${p.source || ''}`);
  if (p.message) console.log(`       ${p.message}`);
}
if (data.assets.some((a) => a.currency === 'USD')) {
  const ok = fx.status === 'LIVE'; if (!ok) bad++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} USD/INR            rate ${fx.current ?? '-'}   history ${fx.series?.length ?? 0} days  ${fx.source || ''}`);
  if (fx.message) console.log(`       ${fx.message}`);
}
console.log(bad ? `\n${bad} source(s) failed. The website will show "no price" or the last saved price for those, never a guess.\n` : '\nAll sources working.\n');
process.exit(bad ? 1 : 0);
