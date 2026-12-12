# Put it on Netlify (GitHub → Netlify), private, and always up to date

**The picture.** Your **Google Sheet** holds the data. **GitHub** holds the program and one backup of the sheet. **Netlify** shows the website. Changing the sheet updates the website within about a minute, with no upload. The website asks for an **access code** once per device.

Nothing in the app was changed to make this work except what is described here. `npm start`, `npm run dev`, `npm test` and `npm run check` work exactly as before on your computer.

## One-time setup (about 15 minutes)

**1. GitHub.** Create a **private** repository and upload the whole project. Check that `.gitignore` came with it (it keeps `.env`, `node_modules` and generated files out). Keep the repository private: it holds your backup and the sheet link.

**2. Your Google Sheet.** Follow GOOGLE-SHEET.md, "One-time setup": share it as *Anyone with the link, Viewer*, and put the link on a line of `data/google-sheet-link.txt` (you can edit that file right on github.com: open it, pencil icon, paste, commit).

**3. Netlify.** **Add new project → Import an existing project → GitHub**, choose the repository, and click **Deploy**. The settings fill themselves in from `netlify.toml`; leave them alone. The first build takes a couple of minutes.
   If the build stops, the log says why in plain words (for example "found another workbook next to the backup" or "the Google Sheet link is not usable").

**4. The access code.** In Netlify open your site → **Site configuration → Environment variables → Add a variable**: name **`ACCESS_CODE`**, value = a code of at least 8 characters (three or four words joined by hyphens is easy to type on a phone, for example `maple-river-tiger-sun`; use your own). Leave "Contains secret values" **unticked**: variables flagged as secret have been reported to arrive empty inside functions. Then **Deploys → Trigger deploy → Deploy project without cache**.
   Until the code is set, the site shows a "One more step" page and no data at all.

**5. First open.** Open your site address on your phone, type the code once, tap **Open**. That device is remembered for a year, and the year restarts every time you open the site, so you will not be asked again. Closing the browser does not sign you out. Your phone's password manager can offer to save the code.
   If Netlify shows you a Netlify login page instead of your lock screen: **Project configuration → General → Visitor access → Project visibility → Public**. The access code is what keeps people out.

**6. The backup job.** On GitHub open the **Actions** tab and enable workflows if asked. Run **Back up Google Sheet** once by hand (**Run workflow**) to see it go green.

## Every day

- **Update the sheet** (yourself or with Gemini). The website follows by itself. Nothing to deploy.
- **Look at the top of the page.** No notice means all is well. A notice tells you what to do (table in GOOGLE-SHEET.md). The **Status** page shows when the sheet was last read and what differs from the backup.
- **The backup** saves itself daily; if it ever refuses (records disappeared from the sheet), GitHub e-mails you.
- **Changing code** (a push to GitHub) deploys again by itself.

## Lost a phone, or want to change the code

Change `ACCESS_CODE` in Netlify and trigger a deploy: every device is signed out at once. **Status → Sign out of this device** signs out just that one.

## What it costs (free plan)

- Netlify's free plan has a monthly limit of credits that covers deploys, compute, bandwidth and requests; when it is used up, the site is paused until the next month. Look at **Usage & billing** in Netlify now and then.
- **Sheet edits never deploy.** Daily backups never deploy (they say `[skip netlify]`) except once a week if the sheet changed, and when you accept a removal on purpose. Pushing code deploys.
- Each time the page is open it asks again every 5 minutes (not every minute): close the tab when you are not looking at it.
- The first open after a quiet spell can take 10 to 30 seconds (the website's server part starts cold and asks the price websites for history). After that prices are remembered while it stays warm. If the price websites are very slow you get a clear message after 50 seconds (Netlify stops a function at 60) and the next refresh picks up the finished work.

## Privacy

- The **access code** protects the data: without it the website sends no numbers and asks no price website anything. Wrong codes are slowed down, and 8 wrong codes lock that visitor out for 15 minutes.
- Anyone with the **Google Sheet's link** can read the sheet, and anyone who can see your **GitHub repository** can read the backup. Keep the repository private.
- The site asks search engines not to list it. That is a request, not a lock: the code is the lock.

## If something goes wrong

| What you see | What it means | What to do |
|---|---|---|
| Build stops: "cannot find data/My_Investments.xlsx" | the backup is not in GitHub (often `.gitignore` hides `*.xlsx`) | commit the file; `npm run backup` makes it |
| Build stops: "is not an .xlsx file" | the backup was saved as .xls / .csv, or is a Git LFS pointer | save it as .xlsx |
| Build stops: "found another workbook next to the backup" | a copy such as `My_Investments (1).xlsx` is in `data/` | delete the extra copy |
| Build stops: "the Google Sheet link … is not usable" | a typo in the link | fix `data/google-sheet-link.txt` (or the `GOOGLE_SHEET_URL` setting) |
| "One more step" page | `ACCESS_CODE` is missing or too short | step 4 above |
| Banner "The data service was not found (error 404)" | the function was not deployed | Netlify → **Functions** should list `portfolio`, `login`, `logout`; read the deploy log |
| "The price sources are taking too long" | price websites are slow right now | wait a few seconds and press refresh |
| "The server is not answering (error 502)" | the function crashed or hit Netlify's limit | Netlify → **Logs → Functions** |
| Prices say End of day, Approx. or No price | Yahoo is refusing Netlify's servers | free keys: put them in Netlify **Environment variables** (names in `.env.example`), then **Sources tried** on the Status page shows what each source said |
| Notice about the Google Sheet | see GOOGLE-SHEET.md | |
