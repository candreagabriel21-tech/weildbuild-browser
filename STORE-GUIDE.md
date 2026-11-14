# Putting WeildBuild on the Microsoft Store

The Store is the ONLY way to distribute a Windows app with **zero
SmartScreen warnings** - Store-signed apps are trusted automatically.
Here is the shortest path, and what I already prepared for you.

## What I already did (v1.0.2)
- Added a **PWA manifest** (`public/manifest.webmanifest`) with proper
  name, colors, and 192/512 icons generated from your logo
  (`public/logos/icon-192.png`, `icon-512.png`). The app now declares
  itself as an installable app to any browser/PWABuilder.
- The desktop build is a **pure static site** (`npm run build:desktop`
  → `out/`), which is exactly what the Store path below needs.

## Step 1: Partner Center account (yours to do, ~20 min + waiting)
1. Go to https://partner.microsoft.com/dashboard/registration
2. Sign in with a Microsoft account and choose **Individual** developer
   account.
3. Pay the **one-time $19 USD fee** (no renewal, lifetime).
4. Identity verification (name/address) can take a few hours to a few
   days. Once approved, you can publish unlimited apps.

## Step 2: Host the app (free, no GitHub needed)
The easiest Store packaging route wraps your **live website**, so the
app needs a public URL. Free options that take minutes:

- **Netlify Drop**: https://app.netlify.com/drop - literally drag the
  `out/` folder onto the page. You get `https://something.netlify.app`
  instantly. (Free account needed to keep it.)
- Or Cloudflare Pages / Vercel - same idea, all have drag-and-drop or
  CLI uploads that do not require GitHub.

Your app already works like this: every login/shop/multiplayer call
goes to your Main Server at `weildbuild-server.onrender.com`, so the
host only serves static files. Bonus: updating the app later = re-drop
the new `out/` folder; the Store package never needs rebuilding.

## Step 3: Package with PWABuilder (free, ~10 min)
1. Go to https://www.pwabuilder.com
2. Enter your hosted URL (e.g. `https://your-site.netlify.app`) and
   click **Start**. It checks the manifest I added - it should pass.
3. Click **Package for stores** → select **Windows**.
4. Fill in the package details:
   - Package ID: you get this from Partner Center after reserving the
     name (Step 4 below) - e.g. `CN=XXXXX...` / identity values from
     the product's "Product identity" page.
   - You can also package first with placeholder identity and re-do it
     after reserving the name (PWABuilder explains both ways).
5. Download the generated **.msix** (plus signing info).

Note: PWABuilder may suggest adding a service worker for offline -
optional for Store submission, fine to skip for an online game.

## Step 4: Create the product in Partner Center
1. Partner Center → **Apps and Games** → **New product** → **MSIX or
   PWA**.
2. Reserve the name **WeildBuild**.
3. Open **Product identity** and copy the Package ID / Publisher values
   into PWABuilder if you packaged with placeholders, then re-package.
4. Submission checklist (all in Partner Center):
   - **Packages**: upload the .msix
   - **Store listing**: description (use the one from
     tauri.conf.json!), screenshots (run the game and grab 1-5 pics,
     1366x768 or larger), icons
   - **Age ratings**: answer the IARC questionnaire (a building game
     with chat = usually 3+/everyone area, chat raises it slightly)
   - **Pricing**: Free
5. **Submit for certification**. Reviews typically take **1-7 business
   days** for a first submission. If it fails, they tell you exactly
   why; fix and resubmit (unlimited tries, no extra fees).

## Why this route (and not an MSIX of the exe)?
- The Store's PWA packages are signed by Microsoft at review time -
  your friends get a clean, warning-free install from the Store.
- PWABuilder packaging happens **in the browser** - no Windows PC, no
  SDKs, no command line.
- The app auto-updates for everyone whenever you re-deploy the site.
- Alternative (if you ever want the full Electron/MSIX route instead):
  `electron-builder --win appx` on a Windows PC. Same Partner Center
  account, heavier tooling, no real benefit for this app.

## Store listing copy (ready to paste)
- **Name**: WeildBuild
- **Short description**: Build Anything, Be Anything.
- **Description**: WeildBuild is a 3D game creation platform. Build
  worlds in the studio with parts, terrain, physics and visual
  scripting, publish them to the cloud, and play them with friends on
  desktop and mobile.
- **Category**: Games / Developer tools fits too - Games is the better
  fit for discoverability.
- **Website**: your hosted URL from Step 2.
