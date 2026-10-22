# WeildBuild on the Web (Vercel)

This folder IS the website/webapp version of WeildBuild — the exact same
Next.js app as the desktop exe and the Android app, built for the browser
so anyone can try WeildBuild without installing anything.

Everything talks to the official WeildBuild platform servers on Render:

| What            | Where                                    |
| --------------- | ---------------------------------------- |
| Main Server API | `https://weildbuild-server.onrender.com` |
| Realtime (chat/presence/games) | `https://weildbuild-realtime.onrender.com` |

Those URLs are the **built-in defaults** (see `src/lib/server-config.ts`),
so you do NOT need to set any environment variables for the web version.
No database, no secrets — the site is a pure client.

**Important:** the server side must be **v1.4.8 or newer** — that is the
version that allows `https://*.vercel.app` origins (CORS + origin
validation). With an older server the site will load but every login will
be rejected. (See `SERVER-UPGRADE.md` in the server zip.)

---

## Run it locally (the "web folder")

```bash
npm install
npm run dev        # http://localhost:3000  (web version)
```

Prefer the desktop-style dev flow? `npm run desktop:dev` still works in
this same folder (Tauri window). They share one codebase.

For local dev against LOCAL servers instead of the real ones:

```bash
NEXT_PUBLIC_API_URL=http://localhost:8000 \
NEXT_PUBLIC_REALTIME_URL=http://localhost:3003 \
npm run dev
```

---

## Deploy to Vercel (pick one)

### Option A — Vercel CLI (fastest)

1. `npm i -g vercel` (once)
2. Open a terminal **in this folder**
3. Run `vercel` → follow the prompts (link to a new or existing project)
4. Run `vercel --prod` to go live

No environment variables needed. Your site lands on
`https://<your-project>.vercel.app` — the server already accepts it.

### Option B — GitHub + Vercel dashboard

1. Push this folder to a GitHub repository
2. vercel.com → **Add New → Project** → import that repo
3. Framework preset: **Next.js** (auto-detected) → **Deploy**

### Option C — Drag & drop (no Git)

vercel.com → **Add New → Project** → drag this folder onto the page
(Vercel treats it as a Next.js app).

---

## Custom domain

If you move off `*.vercel.app` to your own domain (e.g.
`play.weildbuild.com`), add it to the server's `ALLOWED_ORIGINS`
environment variable on Render (Main + Realtime both use it):

```
ALLOWED_ORIGINS=tauri://localhost,http://tauri.localhost,https://play.weildbuild.com
```

---

## What works on the web

Everything in the app: accounts, studio, publishing games, multiplayer,
chat, friends, shop, notifications (bell + tiny pop-ups), moderation
pop-ups — plus full **desktop notifications** when the browser allows
them (Settings → Notifications → *Desktop Notifications*, one tap).

Web-only extras the exe/apk don't have: share-link pages
(`/USER-xxxx`, `/ITEM-xxxx`) render server-side on Vercel.
