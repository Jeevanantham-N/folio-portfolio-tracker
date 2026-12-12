# My Investments

A website that reads **your Google Sheet** (or, with no sheet linked, the file **data/My_Investments.xlsx**), gets live prices from the internet, and shows how much you have earned:
last 24 hours, this month, this year and overall, for the whole portfolio and for each type of investment. Covers Vested (US), Groww (stocks, ETFs, gold, silver, mutual funds) and ZebPay (crypto).

**Putting it on the internet (Netlify) and keeping it private with an access code: see NETLIFY.md. Using a Google Sheet, and how its backup works: see GOOGLE-SHEET.md.**

## Run it (needs Node.js 20 or newer)

```
npm run setup      # once: installs everything and builds the website
npm start          # then open http://localhost:3001
```

Check that the live price sources work from your computer (takes a few seconds):

```
npm run check
```

Just want to look at the layout without internet? `npm run demo` shows **made-up prices**, clearly labelled.

## Add a transaction

**With a Google Sheet** (recommended): open your sheet, go to the **Transactions** tab and type in the first empty row under the table:
date, asset, type (BUY / SELL / COIN_FEE), quantity, amount, fee, account. The website looks at the sheet about once a minute, so the change appears by itself. Gemini can do this for you: GOOGLE-SHEET.md has a short instruction to give it so it only adds rows.

**Without a Google Sheet:** the same, in `data/My_Investments.xlsx`. Save, and the website updates by itself (no restart).

A new asset goes in the **Assets** tab first. See the **Guide** tab for details. If a row is wrong (unknown asset, bad date, duplicate ref) the website skips it and tells you on the **Status** page. It is never counted twice.

## The pages

- **Overview**: total value and profit (last 24 hours, this month, this year, overall), a chart, the allocation and every holding.
- **Categories**: the same four figures for each type of investment (US stocks & ETFs, Indian stocks & ETFs, gold & silver, mutual funds, crypto). Every category is worked out by the same code as the Overview total, so they always agree; the categories add up to the Overview total, except for cash interest, which belongs to no category (the page tells you the amount). If one price is missing only that category is marked *partial*.
- **Transactions**: search and filter every transaction.
- **Status**: where the numbers came from (your Google Sheet, or the backup, and why), prices and which sources answered, quantities against your statements, notes, and (on the website) *Sign out of this device*.

## How profit and returns are worked out

- **Overall profit** = value now + money received (sales, dividends, interest) - money paid (purchases and all fees)
- **Profit in a period** (24 hours / month / year) = (value at the end - value at the start) + received in the period - paid in the period
- Value at the start = quantity you held then x the price then. For US assets, rupee values use that day's USD/INR rate, so currency movement is included.
- **Return % for a period** (24 hours / month / year) is a *time-weighted return*: each day's return is worked out and the days are multiplied together, so money you add or take out does not change it. Day return = (value today + money out) / (value yesterday + money in). Money in (purchases, fees) is assumed to arrive at the start of the day, money out (sales, dividends, interest) at the end. The day you first buy something counts too. Days with nothing held are skipped. If a price is missing in the period, the % is left blank. For the last 24 hours (one period) this is simply profit / (value at the start + money added).
- **Overall %** = overall profit / all the money you paid. It is a simple ratio, not a yearly rate.
- **XIRR** is the yearly rate for the overall return. It uses the date and amount of every purchase, sale, dividend and interest payment, plus today's value as the last amount. It is only shown once you have a year of history.
- Before tax. Prices that cannot be fetched are shown as "no price" and left out - never guessed.

## Prices come from

Every asset has a **list of free sources**. The app tries them top to bottom and stops as soon as it has a price and enough history, so one website being down no longer leaves a hole. `npm run check` shows what each source did.

| Asset type | Sources, in order (all free) |
|---|---|
| US stocks & ETFs | Yahoo Finance -> Finnhub *(key, price)* -> Tiingo *(key)* -> Twelve Data *(key)* -> Nasdaq.com |
| Indian ETFs (NSE) | Yahoo Finance (NSE) -> Yahoo Finance (BSE listing) -> the fund's official **NAV** from AMFI, found by the ISIN in the `code` column. The NAV is a close stand-in, not the exchange price, so it is marked **Approx.** |
| Mutual funds | MFAPI.in -> AMFI's official NAV file. A fund with no code is found by name in AMFI's list and remembered. |
| Crypto (in rupees) | CoinGecko -> CryptoCompare -> Yahoo Finance -> Binance public data *(dollars converted to rupees, marked **Approx.**)* -> Coinbase *(same)* |
| USD/INR | ECB daily rates via Frankfurter (history) with Yahoo (live) -> currency-api -> open.er-api.com -> Twelve Data *(key)* |

*(key)* = needs a free key you paste into a file called `.env` (copy `.env.example`; it takes about two minutes per site). Without any keys the app still has two sources for US stocks and three or more for everything else.

**Labels you may see on the Status page:** *Live* = fetched just now · *End of day* = a closing price, because no live source answered · *Approx.* = a close stand-in (fund NAV, or dollars converted) · *Saved* = no source answered, so the last good price is shown with its age. If nothing at all is known it says *No price*; the app never makes a number up.

On the **Status** page (and at the top of each asset's page) tap **Sources tried** to see what every source answered and why. That is the same information `npm run check` prints, so you can diagnose a missing price from your phone without a computer.

**Good to know**

- Prices are fetched every couple of minutes; **history** (daily closes) only every few hours. A source that fails three times in a row is paused for five minutes.
- CoinGecko's free plan only has the last 365 days, which is why crypto history comes from CryptoCompare / Yahoo / Binance when your first purchase is older.
- Stooq was removed: since March 2026 it needs a captcha key, and it has said it will stop serving data on 1 Jan 2027.
- Behind a company network? If `npm run check` reports certificate or connection errors, it prints what to try.

The last good price is saved in `.cache/`, so if every source is down you see that price **with its age**, marked "Saved".

## Settings (optional environment variables)

`PORT` (3001) · `DATA_FILE` (the backup, data/My_Investments.xlsx) · `TZ_NAME` (Asia/Kolkata) · `GOOGLE_SHEET_URL` (or a line in `data/google-sheet-link.txt`) · `ACCESS_CODE` (Netlify only) · free API keys and `HTTP_USER_AGENT` go in a `.env` file (see `.env.example`; keep `.env` out of git) ·
`HOST` (127.0.0.1 = this computer only; set `0.0.0.0` to open it on your phone over Wi-Fi, but then anyone on that Wi-Fi can see it).

## For developers

`npm run dev` (hot reload) · `npm test` (calculations, price sources, Google Sheet reading, the access code and the Netlify setup) · `npm run check` (do the price sources answer?) · `npm run check:sheet` (can the Google Sheet be read, and what differs from the backup?) · `npm run backup` (copy the sheet into the backup file, only if safe).
Code: `server/engine.js` (all the maths), `server/providers.js` + `server/sources.js` (price sources), `server/sheet.js` + `server/source.js` (Google Sheet), `netlify/` (the website's server part and the access code), `web/src` (pages).
