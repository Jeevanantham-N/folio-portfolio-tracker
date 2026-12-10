// DEMO MODE ONLY (PRICE_MODE=demo). Prices here are made up: a smooth random walk ending at a plausible recent
// price. They let you look at the website without internet. Every price from here is labelled DEMO in the app.
import { addDays } from './engine.js';

const ANCHOR = { GOOGL: 287.75, NVDA: 130.87, VOO: 662.89, NIFTYBEES: 295.1, GOLDIETF: 110.31, SILVERBEES: 150.47,
  'CANARA-LARGECAP': 75.8, 'HDFC-FLEXICAP': 2360, 'INVESCO-MIDCAP': 232, 'NIPPON-SMALLCAP': 203, 'SBI-MIDCAP': 266,
  BTC: 7800000, ETH: 260000, SOL: 12500 };
const VOL = { 'Mutual Funds': 0.008, 'Gold & Silver': 0.011, Crypto: 0.03, 'US Stocks & ETFs': 0.014, 'Indian Stocks & ETFs': 0.009 };

function rng(seedStr) {
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) { h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function walk(id, start, today, anchor, vol, drift = 0) {
  const r = rng(id), dates = []; for (let d = start; d <= today; d = addDays(d, 1)) dates.push(d);
  const px = new Array(dates.length); px[dates.length - 1] = anchor;
  for (let i = dates.length - 1; i > 0; i--) px[i - 1] = px[i] / (1 + drift + (r() - 0.5) * 2 * vol);
  return dates.map((date, i) => ({ date, close: Math.round(px[i] * 10000) / 10000 }));
}
export function demoPrices(assets, firstDates, today) {
  const out = {};
  for (const a of assets) {
    const start = addDays(firstDates[a.id] || today, -10);
    const series = walk(a.id, start, today, ANCHOR[a.id] ?? 100, VOL[a.class] ?? 0.012, 0.0003);
    const n = series.length;
    out[a.id] = { status: 'DEMO', source: 'Demo data (not real)', asOf: new Date().toISOString(), current: series[n - 1].close,
      prevClose: n > 1 ? { date: series[n - 2].date, price: series[n - 2].close } : null, series, message: 'Made-up demo price' };
  }
  return out;
}
export function demoFx(today) {
  const series = walk('USDINR', addDays(today, -700), today, 92.5699, 0.002, 0.0002);
  return { status: 'DEMO', source: 'Demo data (not real)', asOf: new Date().toISOString(), current: series[series.length - 1].close, series, message: 'Made-up demo rate' };
}
