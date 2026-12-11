# Test report (11 Dec 2026)

| Area | What was run | Result |
|---|---|---|
| Calculations, data, price sources | 77 automated tests (`npm test`): engine 24, providers 24, prices 24, outage 5. The outage tests load **your real workbook** (14 assets, 138 transactions) and simulate Yahoo down, crypto history down, internet lost, everything down. | 77 / 77 pass |
| Are the tests strong enough? | 21 deliberate breakages of the code (ignore sales, skip a source, leak an API key, forget to mark a price approximate, ...) | 21 / 21 caught |
| Every page, real Chromium, phone emulation | 420 page loads = 6 situations (all live, Yahoo down, crypto history gap, saved prices, no prices, demo) x 7 pages x 5 widths (320, 360, 390, 768, 1280 px) x dark and light. Each load checked for: sideways scrolling, any element wider than the screen, "NaN/undefined/null" text, tap targets under 36 px, text under 10.5 px, input fields under 16 px (iPhone zoom), content hidden behind the bottom bar, console errors | 0 issues |
| Tapping through the app (phone, touch) | 51 checks: filters, chart ranges and chart tap, search, dropdown, "Show more", every nav link, theme switch + memory, refresh, polling pause when the page is hidden, server off / HTML 502 / error 500 / server lost after data / server back / slow server (after 8 s), sources-tried list, phone held sideways (4 pages) | 51 / 51 pass |

## UI problems found by this testing, and fixed
- Asset and Status pages showed up to 12 lines of technical text per price (and a cut-off "(rate li)"). Now one short sentence; the reasons are under a tappable "Sources tried".
- iPhone Safari zoomed in when tapping the search box or the asset dropdown (fields were 14 px). Now 16 px on touch screens.
- Transaction asset links (24 px), the logo (28 px), the tablet nav tabs (32 px) and filter pills (36 px) were below a comfortable tap size. Hit areas enlarged without changing how anything looks; desktop with a mouse is unchanged.
- "Cannot reach the server" only appeared in Chrome (Safari says "Load failed", Firefox another wording), a hung connection waited for ever, and an HTML error page from a proxy showed "Unexpected token". All handled.
- Header status said "Live prices" even when prices were end-of-day or approximate; now says so. At tablet width the long status text squeezed the header buttons; it now moves under the header.
- The explanations of the new % figures were hover tooltips (invisible on a phone); they are now visible footnotes.
- Page background behind the content was white when over-scrolling in dark mode on a phone; now matches the theme. Content keeps clear of the notch when the phone is held sideways.

## What I could NOT test - please check these yourself
- **Live internet.** My environment cannot reach any of the price websites. Every network call in the tests is simulated from each service's documented reply format. Run `npm run check` once; it shows what each source really answered.
- **Real Recharts, React Router and the Vite build.** They are not installed here, so `npm run build` was not run and the chart was drawn by a small stand-in. Your own components, pages and CSS (compiled with Tailwind's own compiler) and React 19 did run for real. Chart.jsx itself is unchanged.
- **Real phones.** Tested in Chromium with touch, phone sizes and `pointer: coarse`. Safari-only behaviour (notch insets, toolbar height) is covered by rules, not seen on a device.
- **`xlsx` and `express`.** Tests ran with stand-ins for these two packages; `npm test` on your computer uses the real ones.
