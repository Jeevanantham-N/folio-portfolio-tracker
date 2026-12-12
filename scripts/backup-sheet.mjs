// node scripts/backup-sheet.mjs [--check] [--force]
//   (no option)  copy your Google Sheet into data/My_Investments.xlsx, but only if it is safe to replace the backup
//   --check      only look: download the sheet, run the safety checks, say what changed. Nothing is written.
//   --force      accept records that were removed from the sheet on purpose (the backup is then replaced)
// Exit code 0 = fine, 1 = the sheet could not be used, 2 = refused because records disappeared (see the message).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBackup } from '../server/backup.js';
import { readSheetLink } from '../server/google-sheet-link.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const unknown = [...args].filter((a) => !['--check', '--force'].includes(a));
if (unknown.length) { console.error(`Unknown option: ${unknown.join(' ')}\nUse --check or --force.`); process.exit(1); }
const { text } = readSheetLink();
const r = await runBackup({ link: text, backupFile: path.join(root, process.env.DATA_FILE || 'data/My_Investments.xlsx'), force: args.has('--force'), check: args.has('--check'), log: (m) => console.log(m) });
process.exit(r.code);
