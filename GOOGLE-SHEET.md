# Using your Google Sheet

The website reads your **Google Sheet** about once a minute. Change the sheet (or let Gemini change it) and the numbers follow by themselves. No upload, no deploy.

## One-time setup

1. Open your sheet in Google Sheets. Choose **Share**, then **General access**, then **Anyone with the link**, role **Viewer**. (Viewer means the website can read it and nobody can change it through the link.)
2. Copy the address from the browser's address bar. It looks like `https://docs.google.com/spreadsheets/d/…/edit`.
3. Put it on its own line in **`data/google-sheet-link.txt`** (lines starting with `#` are ignored) and commit that file to GitHub. That is the only place the link is needed: the website and the backup job both read it. (If you prefer, a `GOOGLE_SHEET_URL` setting in Netlify does the same and wins over the file.)
4. Check it works: run `npm run check:sheet` on your computer. It says what it found and what differs from the backup.

Any normal way of pasting the link works (edit, view, share, a "published to the web" address, or just the sheet's id). Links to anything that is not a Google Sheet are refused with a plain message, and the website only ever asks Google, never another address.

## What the sheet must look like

The same as your Excel file: tabs **Transactions**, **Dividends**, **Assets** (and optionally **Notes** and **Guide**), each with its header row. Capitals and spaces in header names do not matter (`Price Source` is fine), but the columns must exist:

| Tab | Needed columns |
|---|---|
| Transactions | date, asset, type, quantity, amount (and fee, account, ref, inr_amount, notes) |
| Dividends | date, type, amount (and asset, tax, currency, ref) |
| Assets | asset (and name, class, account, currency, price_source, code) |

Dates: `2026-12-31`, `31/12/2026`, `31-Dec-2026`, `31 December 2026` and real date cells all work. A date like `12/31/2026` (month first) or `2026-02-30` is **refused, never guessed**: that row is skipped and listed on the Status page.

## Telling Gemini how to edit it (copy this)

> You are updating my investments sheet. Only ADD new rows at the bottom of the Transactions or Dividends tab. Never delete, move, sort or rename any row, column, header or tab. Never change an existing row. Dates must be written like 2026-12-31. Type must be exactly BUY, SELL or COIN_FEE (Dividends: DIVIDEND or INTEREST). Every row needs the broker's order number in the ref column; if a ref already exists, do not add the row again. If anything is unclear, write it in the Notes tab instead of guessing.

## What happens when something goes wrong

The website never shows half-broken numbers. It checks every download, and a notice at the top of every page tells you what it is showing and why:

| You see | It means | What to do |
|---|---|---|
| nothing | your live sheet is being used | nothing |
| **Showing your backup … sheet is private** | Google asked for a sign-in | Share the sheet as "Anyone with the link, Viewer" |
| **Showing your backup … missing N records** (red) | records that your backup has are gone from the sheet, usually an edit by mistake | In Google Sheets: **File → Version history → See version history**, and restore. If you removed them on purpose, see "Accepting a removal" below |
| **… no longer has the expected layout** | a tab or a column header was renamed or deleted | restore with Version history |
| **… N rows cannot be read** | many rows have bad dates or numbers | open the Status page for the list, fix them or restore |
| **Showing your Google Sheet as it was 12 min ago** | Google could not be reached right now | wait; it retries by itself |
| **Check the Status page** (amber dot) | a few rows were skipped (bad date, unknown asset, duplicate ref) | Status lists each row |

The Status page also shows: the time the sheet was last read, a line **"Compared with the backup: N new, N changed, N missing"**, and which records.

## The backup

`data/My_Investments.xlsx` in your GitHub repository is the **one backup** of your sheet. It is also the fallback the website uses when the sheet cannot be used.

- **It updates by itself.** A GitHub job (`.github/workflows/backup-sheet.yml`, "Back up Google Sheet") runs every day, downloads your sheet and, **only if it is safe**, saves it as the backup. Nothing new in the sheet means nothing is saved.
- **It never copies a damaged sheet.** If records that the backup has are missing from the sheet (what an AI deleting rows looks like), or the layout is broken, the backup is **not touched** and the job **fails**, so GitHub e-mails you. That is your alert.
- To turn the job on: open your repository on GitHub, go to the **Actions** tab, and enable workflows if GitHub asks. You can run it any time with **Run workflow**.
- The daily commits say `[skip netlify]`, so they do not start a Netlify deploy (deploys use up free credits). On Sundays, if the sheet changed, the commit does start a deploy, so the copy of the backup inside the website is never more than a week old.
- On your own computer: `npm run backup` does the same thing, and `npm run check:sheet` only looks.

### Restoring from the backup
1. First try **File → Version history** in Google Sheets: it is the easiest way to undo an edit.
2. Otherwise download `data/My_Investments.xlsx` from GitHub, and in Google Drive choose **New → File upload**, then open it with Google Sheets. Share it as in step 1 above and put the new link in `data/google-sheet-link.txt`.

### Accepting a removal on purpose
If you really did remove records (for example a wrong row), the website keeps showing the backup until you accept the change. In GitHub: **Actions → Back up Google Sheet → Run workflow**, tick **"Accept records that were removed from the sheet on purpose"**. That replaces the backup and starts a deploy by itself; a minute or two later the notice is gone. (Or set `SHEET_ALLOW_REMOVALS=1` in Netlify, which accepts removals straight away; remove it afterwards.)

## Good to know

- The sheet is read by Google's "download as .xlsx" address, so the website sees exactly what Excel would: formulas show their values, nothing else.
- Google is asked at most once a minute (a refresh within 5 seconds of the last look is ignored), and requests at the same moment share one download.
- Anyone who has the sheet's link can read it. Keep the link out of public places: keep your GitHub repository **private**.
