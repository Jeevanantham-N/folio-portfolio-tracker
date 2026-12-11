// Reads optional settings (free API keys) from a file called ".env" in the project folder.
// Format, one per line:   TIINGO_API_KEY=abc123      (lines starting with # are ignored)
// A value already set in your terminal always wins. No package needed.
// Set PRICE_NO_DOTENV=1 to skip this (the tests do, so your keys never change test results).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function parseEnv(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');                      // "KEY=abc  # my key" -> abc
    out[m[1]] = v;
  }
  return out;
}

export function loadEnv(file) {
  if (process.env.PRICE_NO_DOTENV === '1') return [];
  const f = file || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');
  let text;
  try { text = fs.readFileSync(f, 'utf8'); } catch { return []; }
  const set = [];
  for (const [k, v] of Object.entries(parseEnv(text))) if (process.env[k] === undefined && v !== '') { process.env[k] = v; set.push(k); }
  return set;
}

loadEnv();
