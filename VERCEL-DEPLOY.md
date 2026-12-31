# WeildBuild on the Web (Vercel)

This folder IS WeildBuild: a Next.js app that runs in the browser. There is
no desktop or mobile build; the web app is the whole product.

Everything talks to the official WeildBuild platform servers on Render:

| What            | Where                                    |
| --------------- | ---------------------------------------- |
| Main Server API | `https://weildbuild-server.onrender.com` |
| Realtime (chat/presence/games) | `https://weildbuild-realtime.onrender.com` |

Those URLs are the **built-in defaults** (see `src/lib/server-config.ts`),
so you do NOT need to set any environment variables for the web version.
No database, no secrets, the site is a pure client.

**Important:** the server must allow the site's origin (CORS + origin
validation). The defaults already include `https://*.vercel.app`.

---

## Run it locally (the "web folder")

```bash
npm install
npm run dev        # http://localhost:3000  (web version)
```

For local development against a local stack (`npm run local` in the
server repository, which serves the Main Server on :8765 and the Realtime
server on :8766):

```bash
NEXT_PUBLIC_API_URL=http://localhost:8765 \
NEXT_PUBLIC_REALTIME_URL=http://localhost:8766 \
npm run dev
```

---

## Deploy to Vercel (pick one)

### Option A, Vercel CLI (fastest)

1. `npm i -g vercel` (once)
2. Open a terminal **in this folder**
3. Run `vercel` → follow the prompts (link to a new or existing project)
4. Run `vercel --prod` to go live

No environment variables needed. Your site lands on
`https://<your-project>.vercel.app`, the server already accepts it.

### Option B, GitHub + Vercel dashboard

1. Push this folder to a GitHub repository
2. vercel.com → **Add New → Project** → import that repo
3. Framework preset: **Next.js** (auto-detected) → **Deploy**

### Option C, Drag & drop (no Git)

vercel.com → **Add New → Project** → drag this folder onto the page
(Vercel treats it as a Next.js app).

---

## Custom domain

If you move off `*.vercel.app` to your own domain (e.g.
`play.weildbuild.com`), add it to the server's `ALLOWED_ORIGINS`
environment variable on Render (Main + Realtime both use it):

```
ALLOWED_ORIGINS=https://play.weildbuild.com
```

---

## What works on the web

Everything in the app: accounts, studio, publishing games, multiplayer,
chat, friends, shop, notifications (bell + tiny pop-ups), moderation
pop-ups, plus full **desktop notifications** when the browser allows
them (Settings → Notifications → *Desktop Notifications*, one tap).

Share-link pages (`/USER-xxxx`, `/ITEM-xxxx`) render server-side on Vercel.
