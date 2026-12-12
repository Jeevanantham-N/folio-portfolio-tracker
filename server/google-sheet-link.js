// Where the Google Sheet link comes from. The first one found wins:
//   1. the GOOGLE_SHEET_URL setting (Netlify "Environment variables", or your .env file)
//   2. the first line of data/google-sheet-link.txt that is not empty and does not start with #
// No link at all is fine: the website then simply reads the backup file (data/My_Investments.xlsx), exactly as before.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LINK_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'google-sheet-link.txt');

/** GOOGLE_SHEET_LINK_FILE points at another file (the tests use it, so they never read your real link). */
export function readSheetLink({ env = process.env, file = env.GOOGLE_SHEET_LINK_FILE ? path.resolve(env.GOOGLE_SHEET_LINK_FILE) : LINK_FILE } = {}) {
  const fromEnv = String(env.GOOGLE_SHEET_URL ?? '').trim();
  if (fromEnv) return { text: fromEnv, from: 'setting' };
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return { text: null, from: null }; }
  const line = raw.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  return line ? { text: line, from: 'file' } : { text: null, from: null };
}
