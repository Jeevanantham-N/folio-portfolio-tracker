// Decides where the numbers come from, every time the website asks:
//
//   1. Your Google Sheet, when a link is set and the sheet downloads, reads and passes the safety checks (sheet.js).
//   2. Otherwise the last good copy of the sheet that this running copy of the site still remembers.
//   3. Otherwise the backup file (data/My_Investments.xlsx), which travels with every version of the site.
//   No link set: just the backup file, exactly like before.
//
// It never mixes sources and never invents data: you always get ONE complete version, and `info` says which one and why.
// Google is asked at most once a minute (every few seconds at most when you press refresh), simultaneous requests share one download,
// and a failed attempt is remembered for a few seconds so a broken sheet is not hammered. The link is never part of `info`.
import fs from 'node:fs';
import path from 'node:path';
import { loadWorkbook, parseWorkbook } from './data.js';
import { parseSheetLink, downloadSheet, judge, summary, reasonOf } from './sheet.js';

const isoAt = (ms) => new Date(ms).toISOString();

export function createDataSource({ link = null, backupFile, download = downloadSheet, now = () => Date.now(), ttlMs = 60000, failTtlMs = 15000, minGapMs = 5000, allowRemovals = false } = {}) {
  let bSig = null, bData = null, bError = null;                 // the backup file, re-read only when it changes
  let attempt = null, lastGood = null, inflight = null;         // the last try at Google, and the last copy that passed the checks

  async function loadBackup() {
    try {
      const st = fs.statSync(backupFile), sig = `${st.mtimeMs}-${st.size}`;
      if (sig !== bSig) { bData = await loadWorkbook(backupFile); bSig = sig; }
      bError = null;
    } catch (e) {
      bError = `Could not read ${path.basename(backupFile)}: ${e.message}${bData ? ' - showing the last version that could be read.' : ''}`;
    }
    return bData;
  }
  const backupInfo = () => (bData ? { ...summary(bData), modified: bData.meta.modified } : null);

  async function refresh(parsed) {
    const backup = await loadBackup();
    try {
      const { bytes } = await download(parsed.exportUrl);
      const data = parseWorkbook(bytes, { file: null, modified: isoAt(now()), requireZip: true });
      const j = judge(data, backup, { allowRemovals });
      if (j.ok) { lastGood = { at: now(), data, compare: j.compare, warnings: j.warnings }; attempt = { at: now(), ok: true }; }
      else attempt = { at: now(), ok: false, rejected: true, reason: { code: j.code, message: j.message, hint: j.hint, details: j.details }, compare: j.compare };
    } catch (e) { attempt = { at: now(), ok: false, reason: reasonOf(e) }; }
  }

  async function get({ force = false } = {}) {
    if (!link) {                                                // no Google Sheet: the file, exactly as before
      const data = await loadBackup();
      if (!data) throw new Error(bError);
      return { data, info: { source: 'file', linkSet: false, checkedAt: isoAt(now()), sheetReadAt: null, reason: null, compare: null, warnings: [], backup: backupInfo(), notice: bError } };
    }
    const parsed = parseSheetLink(link);
    if (!parsed.ok) {
      const data = await loadBackup();
      if (!data) throw new Error(bError);
      return { data, info: { source: 'backup', linkSet: true, checkedAt: isoAt(now()), sheetReadAt: null, reason: { code: parsed.code, message: parsed.message, hint: 'Fix the link in data/google-sheet-link.txt (or the GOOGLE_SHEET_URL setting).' }, compare: null, warnings: [], backup: backupInfo(), notice: bError } };
    }
    const age = attempt ? now() - attempt.at : Infinity;
    const needs = !attempt || (force ? age >= minGapMs : age >= (attempt.ok ? ttlMs : failTtlMs));
    if (needs) { inflight ||= refresh(parsed).finally(() => { inflight = null; }); }
    if (inflight) await inflight;
    const backup = await loadBackup();
    const base = { linkSet: true, checkedAt: isoAt(attempt.at), sheetReadAt: lastGood ? isoAt(lastGood.at) : null, backup: backupInfo(), notice: bError };
    if (attempt.ok) return { data: lastGood.data, info: { ...base, source: 'google', reason: null, compare: lastGood.compare, warnings: lastGood.warnings } };
    if (lastGood) return { data: lastGood.data, info: { ...base, source: 'google-cached', reason: attempt.reason, compare: attempt.compare ?? lastGood.compare, warnings: lastGood.warnings } };
    if (!backup) throw new Error(`${attempt.reason.message} ${bError || ''}`.trim());
    return { data: backup, info: { ...base, source: 'backup', reason: attempt.reason, compare: attempt.compare ?? null, warnings: [] } };
  }
  return { get, reset: () => { attempt = null; lastGood = null; inflight = null; bSig = null; bData = null; } };
}
