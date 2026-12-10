# My Investments

A website that reads **data/My_Investments.xlsx**, gets live prices from the internet, and shows how much you have earned:
last 24 hours, this month, this year and overall. Covers Vested (US), Groww (stocks, ETFs, gold, silver, mutual funds) and ZebPay (crypto).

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

Open `data/My_Investments.xlsx`, go to the **Transactions** tab, and type in the first empty row under the table:
date, asset, type (BUY / SELL / COIN_FEE), quantity, amount, fee, account. Save. The website updates by itself (no restart).
A new asset goes in the **Assets** tab first. See the **Guide** tab in the spreadsheet for details.

If a row is wrong (unknown asset, bad date, duplicate ref) the website skips it and tells you on the **Status** page. It is never counted twice.

## How profit is worked out

- **Overall** = value now + money received (sales, dividends, interest) - money paid (purchases and all fees)
- **A period** (24 hours / month / year) = (value at the end - value at the start) + received in the period - paid in the period
- Value at the start = quantity you held then x the price then. For US assets, rupee values use that day's USD/INR rate, so currency movement is included.
- Before tax. Prices that cannot be fetched are shown as "no price" and left out - never guessed.

## Prices come from

| Asset | Source (set in the Assets tab, `price_source`) |
|---|---|
| US stocks/ETFs, Indian ETFs | Yahoo Finance (US also falls back to Stooq) |
| Mutual funds | MFAPI.in (AMFI NAV). Invesco has no code yet: it is matched by name and shown on the Status page. |
| Crypto | CoinGecko for the live price, Yahoo for history |
| USD/INR | Yahoo (live) + ECB daily rates via Frankfurter |

The last good price is saved in `.cache/`, so if a source is down you see that price **with its age**, marked "Saved".

## Settings (optional environment variables)

`PORT` (3001) · `DATA_FILE` (data/My_Investments.xlsx) · `TZ_NAME` (Asia/Kolkata) · `COINGECKO_API_KEY` ·
`HOST` (127.0.0.1 = this computer only; set `0.0.0.0` to open it on your phone over Wi-Fi, but then anyone on that Wi-Fi can see it).

## For developers

`npm run dev` (hot reload) · `npm test` (calculation + price-source tests) · code: `server/engine.js` (all the maths), `server/providers.js` (price sources), `web/src` (pages).
