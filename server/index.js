import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildPortfolio } from './engine.js';
import { getPrices } from './prices.js';
import { createDataSource } from './source.js';
import { readSheetLink } from './google-sheet-link.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_FILE = path.resolve(ROOT, process.env.DATA_FILE || 'data/My_Investments.xlsx');
const MODE = (process.env.PRICE_MODE || 'live').toLowerCase();       // live | demo
const TZ = process.env.TZ_NAME || 'Asia/Kolkata';
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '127.0.0.1';          // this computer only. HOST=0.0.0.0 shares it on your Wi-Fi (e.g. to open it on your phone)

const todayLocal = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());

// ---- where the numbers come from: your Google Sheet when a link is set (see google-sheet-link.js and source.js), otherwise the file above.
// The file is also the BACKUP: it is used automatically when Google cannot be reached or the sheet looks broken or has lost records.
// Demo mode (made-up prices) never talks to Google.
export const source = createDataSource({ link: MODE === 'demo' ? null : readSheetLink().text, backupFile: DATA_FILE, allowRemovals: process.env.SHEET_ALLOW_REMOVALS === '1' });
export const getData = (force = false) => source.get({ force });

function statementChecks(data) {
  return data.assets.filter((a) => a.statementQty != null && a.statementDate).map((a) => {
    const q = data.transactions.filter((t) => t.asset === a.id && t.date <= a.statementDate).reduce((s, t) => s + (t.type === 'BUY' ? t.quantity : -t.quantity), 0);
    return { asset: a.id, statementQty: a.statementQty, statementDate: a.statementDate, fromTransactions: q, ok: Math.abs(q - a.statementQty) <= 1e-6 };
  });
}

export async function compute(force = false) {
  const { data, info } = await getData(force);
  const today = todayLocal();
  const firstDates = {};
  for (const t of data.transactions) if (!firstDates[t.asset] || t.date < firstDates[t.asset]) firstDates[t.asset] = t.date;
  const { prices, fx } = await getPrices({ assets: data.assets, firstDates, today, force, mode: MODE });
  const p = buildPortfolio({ assets: data.assets, transactions: data.transactions, dividends: data.dividends, prices, fx, today });
  const issues = [...data.issues, ...p.warnings.map((w) => ({ level: w.level, text: w.text }))];
  if (info.notice) issues.unshift({ level: 'warn', text: info.notice });
  const fromSheet = info.source === 'google' || info.source === 'google-cached';
  // price series are only needed by the chart; do not send them to the browser
  return {
    generatedAt: new Date().toISOString(), today, mode: MODE,
    file: { name: fromSheet ? 'Google Sheet' : path.basename(DATA_FILE), modified: data.meta.modified }, dataSource: info,
    fx: { current: fx.current, status: fx.status, source: fx.source || null, asOf: fx.asOf || null, message: fx.message || null, attempts: Array.isArray(fx.attempts) ? fx.attempts : [], checkedAt: fx.attemptsAt || null },
    total: p.total, categories: p.categories, allocation: p.allocation, assets: p.assets, history: p.history,
    transactions: data.transactions.map((t) => ({ date: t.date, asset: t.asset, type: t.type, quantity: t.quantity, amount: t.amount, fee: t.fee, account: t.account, ref: t.ref, source: t.source, notes: t.notes, inrAmount: t.inrAmount })),
    dividends: data.dividends, notes: data.notes, issues, statementChecks: statementChecks(data),
  };
}

const app = express();
app.get('/api/portfolio', async (req, res) => {
  try { res.set('Cache-Control', 'no-store').json(await compute(req.query.force === '1')); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/health', (req, res) => res.json({ ok: true, mode: MODE }));
const DIST = path.join(ROOT, 'web', 'dist');
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(DIST, 'index.html')));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  app.listen(PORT, HOST, () => {
    console.log(`\n  Portfolio tracker running at http://localhost:${PORT}   (prices: ${MODE})`);
    if (HOST !== '127.0.0.1') console.log('  Shared on your network: anyone on this Wi-Fi can open it.');
    const L = readSheetLink();
    console.log(MODE !== 'demo' && L.text ? `  Reading your Google Sheet (link from ${L.from === 'setting' ? 'the GOOGLE_SHEET_URL setting' : 'data/google-sheet-link.txt'}); backup: ${DATA_FILE}\n` : `  Reading ${DATA_FILE}\n`);
    if (MODE === 'demo') console.log('  DEMO MODE: prices are made up. Use only to look at the layout.\n');
  });
}
