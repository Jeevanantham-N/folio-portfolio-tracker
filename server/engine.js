// Pure calculation engine. No network, no files: everything comes in as arguments, so it can be tested exactly.
//
//   profit (overall)   = value now + money received (sales, dividends, interest) - money paid (purchases + all fees)
//   profit (a period)  = (value at end - value at start) + received in period - paid in period
//   value at start     = quantity held at the start x price at the start   (USD assets: x USD/INR of that date)
//
//   return % (24h / month / year) = TIME-WEIGHTED return (TWR): daily returns chained together, so money you add or take out
//                        does not change it. Day return = (value today + money out) / (value yesterday + money in).
//   return % (overall)   = profit / money paid (a simple ratio, NOT annualised). The annualised overall rate is the XIRR.
//   categories           = the same figures for each asset class (US stocks, Indian stocks, gold & silver, mutual funds, crypto), worked out by the
//                          SAME function as the portfolio total (groupTotals). The only difference: cash interest belongs to no category, so the
//                          categories add up to the total minus interest.
// Nothing is guessed: if a price is missing, the affected number is null and the totals say which assets are left out.

const DAY = 86400000;
const EPS = 1e-9;
export const iso = (d) => d.toISOString().slice(0, 10);
export const addDays = (s, n) => iso(new Date(Date.parse(s + 'T00:00:00Z') + n * DAY));
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
const lastDayOfPrevMonth = (today) => addDays(today.slice(0, 7) + '-01', -1);
const lastDayOfPrevYear = (today) => addDays(today.slice(0, 4) + '-01-01', -1);
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
const nn = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** f(date) -> last close whose bar date <= date, or null. series ascending [{date, close}]. */
export function makeLookup(series) {
  const d = (series || []).map((s) => s.date), v = (series || []).map((s) => s.close);
  return (date) => {
    let lo = 0, hi = d.length - 1, ans = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (d[m] <= date) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans < 0 ? null : v[ans];
  };
}

/** XIRR for [{date, amount}] (negative = money out). null when it cannot be solved. */
export function xirr(flows) {
  const f = flows.filter((x) => x.amount && Number.isFinite(x.amount)).sort((a, b) => cmp(a.date, b.date));
  if (f.length < 2 || !f.some((x) => x.amount < 0) || !f.some((x) => x.amount > 0)) return null;
  const t0 = f[0].date;
  const npv = (r) => sum(f, (x) => x.amount / Math.pow(1 + r, daysBetween(t0, x.date) / 365));
  let lo = -0.999, hi = 1000, flo = npv(lo);
  const fhi = npv(hi);
  if (!Number.isFinite(flo) || !Number.isFinite(fhi) || flo * fhi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2, fm = npv(mid);
    if (Math.abs(fm) < 1e-9) return mid;
    if (flo * fm <= 0) hi = mid; else { lo = mid; flo = fm; }
  }
  return (lo + hi) / 2;
}

/**
 * Time-weighted return of one or more holdings over a window, from daily rows [value, moneyIn] (moneyIn is cumulative:
 * paid - received - income). `parts` is a list of { rows, from }: each holding counts on the days after its `from` date.
 * `extra` is an optional list of { cum, from } cumulative money-in series with no value attached (interest on cash).
 * For each day, the change in moneyIn is that day's net money flow, added up across the holdings (so moving money from one holding to
 * another inside the portfolio nets out). Money added is assumed to arrive at the START of the day and money taken out at the END:
 *     day factor = (value today + money out) / (value yesterday + money in);     TWR = product of the day factors - 1.
 * Purchases are not a gain, sales are not a loss, a dividend counts as return. Start-of-day for purchases matters because the price you
 * paid is rarely exactly the closing price: the gap is spread over the whole base instead of being blown up on a tiny holding.
 * The day of a first purchase counts too (money in at the start, value at the close), so fees and the gap between your price and the
 * close show up on that day. Days with (almost) nothing to measure are skipped. Returns null when it cannot be worked out (a price is missing, or nothing was
 * held in the window): never a guess.
 * Use it for windows where all holdings share one start date (month, year). For a single day it equals profit / (start value + money added).
 */
export function twr(dates, parts, toDate, extra = []) {
  if (!dates?.length || !parts?.length) return null;
  let g = 1, used = 0;
  for (let k = 0; k < dates.length; k++) {
    if (dates[k] > toDate) break;
    let v0 = 0, v1 = 0, cf = 0, any = false;
    for (const { rows, from } of parts) {
      if (dates[k] <= from) continue;
      const a = k ? rows[k - 1] : [0, 0], b = rows[k];         // the day before the history starts: nothing held, nothing paid
      if (a[0] == null || b[0] == null) return null;          // a price is missing: do not guess
      v0 += a[0]; v1 += b[0]; cf += b[1] - a[1]; any = true;
    }
    if (k) for (const { cum, from } of extra) if (dates[k] > from) cf += cum[k] - cum[k - 1];
    if (!any) continue;
    const base = v0 + Math.max(cf, 0);
    if (base <= 1) continue;                                   // nothing (or dust) held: nothing to measure today
    const f = (v1 + Math.max(-cf, 0)) / base;
    if (!Number.isFinite(f)) return null;
    g *= f; used++;
  }
  return used ? g - 1 : null;
}

/** FIFO lot matching with same-day buys matched first (reproduces Groww's capital-gains reports). Own currency, fees excluded. */
export function fifo(txns) {
  const rank = { BUY: 0, SELL: 1, COIN_FEE: 1 };
  const sorted = [...txns].sort((a, b) => cmp(a.date, b.date) || rank[a.type] - rank[b.type]);
  const lots = [], realised = [], problems = [];
  for (const t of sorted) {
    if (t.type === 'BUY') { lots.push({ date: t.date, left: t.quantity, unit: t.amount / t.quantity }); continue; }
    let q = t.quantity;
    const perUnit = t.type === 'SELL' ? t.amount / t.quantity : 0;      // a coin fee brings no money in
    const cand = lots.filter((l) => l.left > EPS).sort((a, b) => ((a.date !== t.date) - (b.date !== t.date)) || cmp(a.date, b.date));
    for (const l of cand) {
      if (q <= EPS) break;
      const m = Math.min(q, l.left);
      realised.push({ date: t.date, kind: t.type, qty: m, cost: m * l.unit, proceeds: m * perUnit, gain: m * (perUnit - l.unit), buyDate: l.date, days: daysBetween(l.date, t.date) });
      l.left -= m; q -= m;
    }
    if (q > 1e-6) problems.push(`${t.date}: ${t.type} of ${t.quantity} is more than you held (short by ${+q.toFixed(8)})`);
  }
  const open = lots.filter((l) => l.left > EPS).map((l) => ({ date: l.date, qty: l.left, unit: l.unit, cost: l.left * l.unit }));
  return { open, realised, problems };
}

/** The order the categories are shown in. Any other class in your Assets tab follows these, A to Z. */
export const CATEGORY_ORDER = ['US Stocks & ETFs', 'Indian Stocks & ETFs', 'Gold & Silver', 'Mutual Funds', 'Crypto'];
const rankOf = (c) => { const i = CATEGORY_ORDER.indexOf(c); return i < 0 ? CATEGORY_ORDER.length : i; };
/** The day a period starts after: the end of yesterday / last month / last year. */
const periodRef = (k, today) => (k === 'm' ? lastDayOfPrevMonth(today) : k === 'y' ? lastDayOfPrevYear(today) : addDays(today, -1));

/**
 * One group of assets summed up - the whole portfolio, or one category. The portfolio total and every category go through this
 * same function, so they can never be worked out differently. Assets with no price are left out and listed, never guessed.
 * `intr` = cash interest to include: the whole portfolio passes it, a category passes [] (cash interest belongs to no category).
 */
function groupTotals(group, intr, today) {
  const have = group.filter((x) => x.profit.inr != null);
  const left = group.filter((x) => x.profit.inr == null).map((x) => x.id);
  const interestInr = sum(intr, (d) => d.i ?? 0);
  const t = {
    valueInr: sum(group.filter((x) => x.value.inr != null), (x) => x.value.inr),
    paidInr: sum(have, (x) => x.paid.inr), receivedInr: sum(have, (x) => x.received.inr), dividendsInr: sum(have, (x) => x.dividends.inr),
    interestInr, profitInr: sum(have, (x) => x.profit.inr) + interestInr, missing: left, complete: left.length === 0,
  };
  t.pct = t.paidInr > 0 ? t.profitInr / t.paidInr : null;
  t.periods = {};
  for (const k of ['d1', 'm', 'y']) {
    const ps = group.map((x) => x.periods[k]);
    const okPs = ps.filter((p) => p.ok);
    const ref = periodRef(k, today);
    const profit = sum(okPs, (p) => p.profitI) + sum(intr.filter((d) => d.date > ref), (d) => d.i ?? 0);
    const base = sum(okPs, (p) => p.baseI ?? 0);
    const allOk = okPs.length === ps.length;
    t.periods[k] = { profitInr: profit, pct: allOk && base > EPS ? profit / base : null, complete: allOk, missing: group.filter((x, i) => !ps[i].ok).map((x) => x.id) };
  }
  return t;
}

/** Month and year percentages are time-weighted (see twr). 24 hours is one period, so its ratio already is the time-weighted return. */
function applyTwr(t, group, raw, today, interestCum) {
  for (const k of ['d1', 'm', 'y']) {
    const tp = t.periods[k];
    tp.simplePct = tp.pct;
    if (k === 'd1') continue;   // 24 hours is one period (each asset from its own last close, e.g. Friday), and for one period
                                // profit / (start value + money added) already IS the time-weighted return - nothing to chain
    const ref = periodRef(k, today);
    tp.pct = tp.complete ? twr(raw.dates, group.map((x) => ({ rows: raw.perAsset[x.id], from: ref })), today, interestCum ? [{ cum: interestCum, from: ref }] : []) : null;
  }
}

export function buildPortfolio({ assets, transactions, dividends, prices, fx, today }) {
  const warnings = [];
  const fxLookup = fx?.series?.length ? makeLookup(fx.series) : null;
  const fxFirst = nn(fx?.series?.[0]?.close);
  const fxNow = nn(fx?.current) ?? nn(fx?.series?.[fx.series.length - 1]?.close);
  /** USD/INR on a date (last known rate on or before it). Today and later use the live rate. */
  const fxAt = (date) => (date >= today && fxNow != null ? fxNow : nn(fxLookup ? (fxLookup(date) ?? fxFirst) : null) ?? fxNow);

  const byAsset = Object.fromEntries(assets.map((a) => [a.id, { meta: a, txns: [], divs: [] }]));
  for (const t of transactions) if (byAsset[t.asset]) byAsset[t.asset].txns.push(t);
  for (const d of dividends) if (d.asset && byAsset[d.asset]) byAsset[d.asset].divs.push(d);

  const out = [];
  for (const a of assets) {
    const { meta, txns, divs } = byAsset[a.id];
    const usd = meta.currency === 'USD';
    const conv = (date) => (usd ? fxAt(date) : 1);
    const pr = prices?.[a.id] || null;
    const priceNow = nn(pr?.current);
    const lookup = makeLookup(pr?.series || []);
    const sorted = [...txns].sort((x, y) => cmp(x.date, y.date));
    const qtyAt = (date) => sum(sorted.filter((t) => t.date <= date), (t) => (t.type === 'BUY' ? t.quantity : -t.quantity));

    // ---- every money flow, in the asset's own currency (N) and in rupees (I)
    let inrEstimated = false;
    const flows = sorted.map((t) => {
      const paidN = t.type === 'BUY' ? t.amount + t.fee : t.fee;
      const recvN = t.type === 'SELL' ? t.amount : 0;
      const f = conv(t.date);
      let paidI, recvI;
      if (t.inrAmount != null && t.type === 'BUY') { paidI = t.inrAmount; recvI = 0; }          // exact rupees you typed in
      else if (t.inrAmount != null && t.type === 'SELL') { paidI = 0; recvI = t.inrAmount; }
      else { paidI = f == null ? null : paidN * f; recvI = f == null ? null : recvN * f; if (usd) inrEstimated = true; }
      return { date: t.date, paidN, recvN, paidI, recvI };
    });
    const divFlows = divs.map((d) => { const n = d.amount - d.tax, f = conv(d.date); return { date: d.date, n, i: f == null ? null : n * f }; });
    const bad = (fl, dv) => fl.some((x) => x.paidI == null || x.recvI == null) || dv.some((x) => x.i == null);
    const inrBroken = bad(flows, divFlows);

    const qty = qtyAt('9999-12-31');
    const paidN = sum(flows, (x) => x.paidN), recvN = sum(flows, (x) => x.recvN), divN = sum(divFlows, (x) => x.n);
    const feesN = sum(sorted, (t) => t.fee);
    const paidI = inrBroken ? null : sum(flows, (x) => x.paidI), recvI = inrBroken ? null : sum(flows, (x) => x.recvI), divI = inrBroken ? null : sum(divFlows, (x) => x.i);

    const valueN = qty > EPS ? (priceNow == null ? null : qty * priceNow) : 0;
    const fNow = usd ? fxNow : 1;
    const valueI = valueN == null || fNow == null ? null : valueN * fNow;
    const profitN = valueN == null ? null : valueN + recvN + divN - paidN;
    const profitI = valueI == null || inrBroken ? null : valueI + recvI + divI - paidI;

    // ---- FIFO: realised vs unrealised (own currency, fees excluded - as brokers report it)
    const lots = fifo(sorted);
    lots.problems.forEach((p) => warnings.push({ level: 'error', asset: a.id, text: `${a.id}: ${p}` }));
    const realisedN = sum(lots.realised, (r) => r.gain);
    const costOpenN = sum(lots.open, (l) => l.cost);

    // ---- profit in a period that starts after the close of refDate
    const period = (label, refDate, startPrice) => {
      const q0 = qtyAt(refDate);
      let vsN = 0, vsI = 0, ok = true;
      if (q0 > EPS) {
        const f0 = conv(refDate);
        if (startPrice == null || f0 == null) ok = false; else { vsN = q0 * startPrice; vsI = vsN * f0; }
      }
      const after = flows.filter((x) => x.date > refDate), dAfter = divFlows.filter((x) => x.date > refDate);
      const broken = bad(after, dAfter);
      const pN = sum(after, (x) => x.paidN), rN = sum(after, (x) => x.recvN), dN = sum(dAfter, (x) => x.n);
      const pI = broken ? null : sum(after, (x) => x.paidI), rI = broken ? null : sum(after, (x) => x.recvI), dI = broken ? null : sum(dAfter, (x) => x.i);
      if (!ok || valueN == null) return { label, refDate, ok: false, profitN: null, profitI: null, baseI: null, pct: null };
      const profitNp = valueN - vsN + rN + dN - pN;
      const profitIp = broken || valueI == null ? null : valueI - vsI + rI + dI - pI;
      const baseI = broken ? null : vsI + pI;
      return { label, refDate, ok: profitIp != null, profitN: profitNp, profitI: profitIp, baseI, pct: profitIp != null && baseI > EPS ? profitIp / baseI : null };
    };
    const prev = pr?.prevClose || null;
    const periods = {
      d1: period('24h', prev?.date ?? addDays(today, -1), prev?.price ?? null),
      m: period('month', lastDayOfPrevMonth(today), lookup(lastDayOfPrevMonth(today))),
      y: period('year', lastDayOfPrevYear(today), lookup(lastDayOfPrevYear(today))),
    };

    // ---- annualised return (XIRR) in rupees
    const xf = [];
    for (const f of flows) { if (f.paidI) xf.push({ date: f.date, amount: -f.paidI }); if (f.recvI) xf.push({ date: f.date, amount: f.recvI }); }
    for (const d of divFlows) if (d.i) xf.push({ date: d.date, amount: d.i });
    if (valueI) xf.push({ date: today, amount: valueI });

    out.push({
      id: a.id, name: a.name, class: a.class, account: a.account, currency: a.currency,
      price: { value: priceNow, status: pr?.status || 'NONE', source: pr?.source || null, asOf: pr?.asOf || null, message: pr?.message || null, eod: !!pr?.eod, approx: !!pr?.approx, attempts: Array.isArray(pr?.attempts) ? pr.attempts : [], checkedAt: pr?.attemptsAt || null,
               prevClose: nn(prev?.price), dayChangePct: priceNow != null && prev?.price ? priceNow / prev.price - 1 : null },
      quantity: qty, avgCost: qty > EPS ? costOpenN / qty : null,
      paid: { native: paidN, inr: paidI }, received: { native: recvN, inr: recvI }, dividends: { native: divN, inr: divI }, fees: feesN,
      value: { native: valueN, inr: valueI },
      profit: { native: profitN, inr: profitI, pct: profitI != null && paidI > EPS ? profitI / paidI : null },
      periods, inrEstimated,
      breakdown: { realised: realisedN, unrealised: valueN == null ? null : valueN - costOpenN, dividends: divN, fees: feesN, currency: meta.currency },
      openLots: lots.open, realisedLots: lots.realised,
      xirr: { rate: inrBroken || valueI == null ? null : xirr(xf), shortHistory: sorted.length ? daysBetween(sorted[0].date, today) < 365 : true },
      firstDate: sorted[0]?.date || null,
      _xf: xf,
    });
  }

  // ---- interest on cash (not tied to an asset)
  const intr = dividends.filter((d) => !d.asset).map((d) => {
    const n = d.amount - d.tax, f = d.currency === 'USD' ? fxAt(d.date) : 1;
    return { date: d.date, i: f == null ? null : n * f };
  });

  // ---- portfolio total (INR): every asset plus cash interest. Assets with no price are left out and listed, never guessed.
  const total = groupTotals(out, intr, today);
  const firstEver = out.map((x) => x.firstDate).filter(Boolean).sort()[0];
  const xfAll = [...out.flatMap((x) => x._xf), ...intr.filter((d) => d.i).map((d) => ({ date: d.date, amount: d.i }))];
  total.xirr = { rate: total.missing.length ? null : xirr(xfAll), shortHistory: firstEver ? daysBetween(firstEver, today) < 365 : true };

  // ---- allocation by class
  const classes = {};
  for (const x of out) if (x.value.inr != null && x.value.inr > 0) classes[x.class] = (classes[x.class] || 0) + x.value.inr;
  const allocation = Object.entries(classes).map(([c, v]) => ({ class: c, valueInr: v, pct: total.valueInr > 0 ? v / total.valueInr : 0 })).sort((a, b) => b.valueInr - a.valueInr);

  const { raw, ...history } = buildHistory({ out, byAsset, fxAt, today, intr, prices });
  // ---- time-weighted return for 24h / month / year. The old ratio (profit / starting value + purchases) is kept as simplePct.
  for (const x of out) {
    for (const k of ['d1', 'm', 'y']) {
      const p = x.periods[k];
      p.simplePct = p.pct;
      p.pct = p.ok ? twr(raw.dates, [{ rows: raw.perAsset[x.id], from: p.refDate }], today) : null;
    }
  }
  applyTwr(total, out, raw, today, raw.interestMoney);

  // ---- one summary per category (asset class), by exactly the same rules as the total. Cash interest is in no category.
  const categories = [...new Set(out.map((x) => x.class))].sort((p, q) => rankOf(p) - rankOf(q) || cmp(p, q)).map((c) => {
    const group = out.filter((x) => x.class === c), t = groupTotals(group, [], today);
    applyTwr(t, group, raw, today, null);
    return { class: c, assets: group.map((x) => x.id), holdings: group.filter((x) => x.quantity > EPS).length, share: total.valueInr > 0 ? t.valueInr / total.valueInr : null, ...t };
  });
  out.forEach((x) => delete x._xf);
  return { assets: out, total, categories, allocation, history, warnings };
}

/** Daily value and "money in" (paid - received - income) in rupees, so value - money in = profit. */
function buildHistory({ out, byAsset, fxAt, today, intr, prices }) {
  const firsts = out.map((x) => x.firstDate).filter(Boolean).sort();
  if (!firsts.length) return { points: [], perAsset: {}, partial: false, missing: [], raw: { dates: [], perAsset: {}, interestMoney: [] } };
  const dates = [];
  for (let d = firsts[0]; d <= today; d = addDays(d, 1)) dates.push(d);
  const missing = new Set(), perAsset = {};
  for (const x of out) {
    const a = byAsset[x.id], usd = x.currency === 'USD';
    const txns = [...a.txns].sort((p, q) => cmp(p.date, q.date)), divs = [...a.divs].sort((p, q) => cmp(p.date, q.date));
    const look = makeLookup(prices?.[x.id]?.series || []);
    let qty = 0, ti = 0, di = 0, money = 0;
    const rows = [];
    for (const d of dates) {
      while (ti < txns.length && txns[ti].date <= d) {
        const t = txns[ti++], f = usd ? (fxAt(t.date) ?? 0) : 1;
        qty += t.type === 'BUY' ? t.quantity : -t.quantity;
        if (t.type === 'BUY') money += t.inrAmount ?? (t.amount + t.fee) * f;
        else if (t.type === 'SELL') money += t.inrAmount != null ? -t.inrAmount : (t.fee - t.amount) * f;
        else money += t.fee * f;
      }
      while (di < divs.length && divs[di].date <= d) { const dv = divs[di++]; money -= (dv.amount - dv.tax) * (usd ? (fxAt(dv.date) ?? 0) : 1); }
      let val = 0;
      if (qty > EPS) {
        const p = d >= today ? (prices?.[x.id]?.current ?? look(d)) : look(d), f = usd ? fxAt(d) : 1;
        if (p == null || f == null) { val = null; missing.add(x.id); } else val = qty * p * f;
      }
      rows.push([val, money]);
    }
    perAsset[x.id] = rows;
  }
  const ints = [...intr].sort((p, q) => cmp(p.date, q.date));
  let im = 0, ii = 0;
  const r2 = (n) => Math.round(n * 100) / 100;
  const interestMoney = [];
  const points = dates.map((d, k) => {
    while (ii < ints.length && ints[ii].date <= d) im -= ints[ii++].i ?? 0;
    interestMoney.push(im);
    let v = 0, m = im;
    for (const id in perAsset) { const [val, money] = perAsset[id][k]; if (val != null) v += val; m += money; }
    return { d, v: r2(v), m: r2(m) };
  });
  const per = {};
  for (const id in perAsset) per[id] = perAsset[id].map(([v, m], k) => ({ d: dates[k], v: v == null ? null : r2(v), m: r2(m) }));
  return { points, perAsset: per, partial: missing.size > 0, missing: [...missing], raw: { dates, perAsset, interestMoney } };
}
