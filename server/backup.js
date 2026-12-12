// Keeps ONE backup of your Google Sheet in the project folder (data/My_Investments.xlsx).
// Used by `npm run backup`, `npm run check:sheet` and the weekly GitHub job (.github/workflows/backup-sheet.yml).
//
// The backup is only replaced when the new copy is safe:
//   - it is a readable spreadsheet with the Transactions, Dividends and Assets tabs and nothing important missing,
//   - and no record that the backup has has disappeared from the sheet (that is what an AI assistant deleting rows looks like).
// A refused backup ends with a failed run, so GitHub e-mails you. `force` accepts removals you did on purpose.
import fs from 'node:fs';
import path from 'node:path';
import { loadWorkbook, parseWorkbook } from './data.js';
import { parseSheetLink, downloadSheet, judge, summary, reasonOf } from './sheet.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Result codes: 0 = fine (updated / already up to date / checked), 1 = the sheet could not be used, 2 = refused because records disappeared. */
export async function runBackup({ link, backupFile, force = false, check = false, download = downloadSheet, log = () => {} } = {}) {
  const done = (code, status, message, extra = {}) => { log(message); return { code, status, message, ...extra }; };
  const parsed = parseSheetLink(link);
  if (!parsed.ok) return done(1, 'failed', `No usable Google Sheet link: ${parsed.message} Put the link in data/google-sheet-link.txt.`);
  let bytes, live;
  try { ({ bytes } = await download(parsed.exportUrl)); live = parseWorkbook(bytes, { file: null, modified: new Date().toISOString(), requireZip: true }); }
  catch (e) { const r = reasonOf(e); return done(1, 'failed', `Could not read the Google Sheet: ${r.message}${r.hint ? ` ${r.hint}` : ''}`); }

  let backup = null;
  if (fs.existsSync(backupFile)) { try { backup = await loadWorkbook(backupFile); } catch { backup = null; } }
  const j = judge(live, backup, { allowRemovals: force });
  const s = summary(live);
  const head = `Sheet: ${plural(s.transactions, 'transaction')}, ${plural(s.dividends, 'dividend/interest row')}, ${plural(s.assets, 'asset')}.`;
  if (!j.ok) return done(j.code === 'lost-data' ? 2 : 1, 'refused', `${head}\nBackup NOT changed. ${j.message} ${j.hint || ''}`.trim(), { compare: j.compare });
  const c = j.compare;
  if (check) return done(0, 'checked', `${head} The sheet passes the checks.${c ? ` Compared with the backup: ${c.addedTotal} new, ${c.changedTotal} changed, ${c.missingTotal} missing.` : ' There is no backup yet.'}`, { compare: c });
  if (backup && c.identical) return done(0, 'unchanged', `${head} The backup is already up to date.`, { compare: c });

  fs.mkdirSync(path.dirname(backupFile), { recursive: true });
  const tmp = `${backupFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, bytes);
  try {                                                             // never replace a good backup with a file that does not read back the same
    const check2 = await loadWorkbook(tmp), t = summary(check2);
    if (t.transactions !== s.transactions || t.dividends !== s.dividends || t.assets !== s.assets) throw new Error('the saved copy did not read back the same');
    fs.renameSync(tmp, backupFile);
  } catch (e) { try { fs.unlinkSync(tmp); } catch { /* nothing to remove */ } return done(1, 'failed', `${head} Backup NOT changed: ${e.message}.`); }
  return done(0, 'updated', `${head} Backup updated${c ? `: ${c.addedTotal} new, ${c.changedTotal} changed${c.missingTotal ? `, ${c.missingTotal} removed (accepted)` : ''}` : ' (first backup)'}.`, { compare: c });
}
