// The Netlify version of "GET /api/portfolio" (on your own computer, server/index.js answers it). It calls the SAME compute() as the normal
// server, so the numbers are identical. Netlify's redirect in netlify.toml sends /api/portfolio here.
//
//   0. The access code is checked FIRST. A visitor who has not signed in causes no work at all: nothing is unpacked, no code is loaded,
//      Google and the price websites are not asked anything.
//   1. Your Google Sheet is read live (see server/source.js). The backup copy of the workbook, packed into this function at build time
//      by netlify/embed-workbook.mjs, is the fallback if Google cannot be reached or the sheet has lost records.
//   2. A function lives for seconds to minutes: what it learned (prices, the last good sheet) is kept while it stays warm.
//   3. A function must answer within 60 seconds: after 50 s you get a clear message instead of a raw 502 (the work carries on).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WORKBOOK_NAME, WORKBOOK_MODIFIED, WORKBOOK_BASE64, SHEET_LINK } from '../lib/workbook.generated.mjs';
import { checkAccess, json } from '../shared/auth.mjs';

let booting = null, workbookFile = null, workbookSize = 0;
function unpackWorkbook() {
  const dir = path.join(os.tmpdir(), 'portfolio-tracker');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, WORKBOOK_NAME), bytes = Buffer.from(WORKBOOK_BASE64, 'base64');
  fs.writeFileSync(file, bytes);
  const when = new Date(WORKBOOK_MODIFIED);
  if (!Number.isNaN(when.getTime())) fs.utimesSync(file, when, when);
  workbookFile = file; workbookSize = bytes.length;
  return file;
}
const workbookIntact = () => { try { return fs.statSync(workbookFile).size === workbookSize; } catch { return false; } };

function boot() {
  if (!booting) {
    booting = (async () => {
      process.env.DATA_FILE = unpackWorkbook();                                          // the backup
      if (!(process.env.GOOGLE_SHEET_URL || '').trim() && SHEET_LINK) process.env.GOOGLE_SHEET_URL = SHEET_LINK;   // the link from data/google-sheet-link.txt
      process.env.PORTFOLIO_HOSTED = '1';
      return import('../../server/index.js');
    })().catch((e) => { booting = null; throw e; });                                     // a failed start is not remembered: the next request tries again
  }
  return booting;
}

export default async function handler(req) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return json({ error: 'Use GET.' }, 405, { headers: { allow: 'GET, HEAD' } });
  const access = checkAccess(req);
  if (access.response) return access.response;
  const cookies = access.renewCookie ? [access.renewCookie] : [];
  if (req.method === 'HEAD') return new Response(null, { status: 200, headers: { 'cache-control': 'no-store', ...(cookies[0] ? { 'set-cookie': cookies[0] } : {}) } });
  const force = new URL(req.url).searchParams.get('force') === '1';
  const limit = Number(process.env.FUNCTION_DEADLINE_MS) > 0 ? Number(process.env.FUNCTION_DEADLINE_MS) : 50000;
  let timer;
  try {
    const { compute } = await boot();
    if (!workbookIntact()) unpackWorkbook();                                             // the temporary copy went missing or was damaged: put it back
    const work = compute(force);
    work.catch(() => {});                                                                // if we stop waiting, a late failure must not crash the function
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), limit); });
    const data = await Promise.race([work, late]);
    if (data === null) return json({ error: 'The price sources are taking too long to answer. Wait a few seconds and press refresh: the work carries on in the background.' }, 504, { cookies });
    return json({ ...data, protected: true }, 200, { cookies });
  } catch (e) {
    return json({ error: e?.message || 'Something went wrong while working out your portfolio.' }, 500, { cookies });
  } finally { clearTimeout(timer); }
}
