# WeildBuild browser 1.2.5 - requests get a deadline, Publish says why

Two small changes in `src/lib/store.ts` and the Publish dialog, and
the version number to match the server's 1.2.5 (so the version gate
stays honest and nobody sees an "Update available" banner).

## What this fixes

- **Every request has a deadline.** `apiFetch` had no timeout at all: a
  request the server never answered (the laptop bridge dead, nothing
  coming back) kept the app on its loading screen forever - "the whole
  platform is stuck in a loading loop". A request now fails with a
  clear message after 30 s (uploads get more room, by size), the
  connection pop-up explains it, and the app keeps working: what was
  already loaded stays, your drafts are on the device.
- **Publish says why.** A failed publish used to return `null`
  silently: "Failed to publish game", or nothing at all. The reason
  from the server ("This world is too big to upload", "The database is
  reconnecting right now", "You need to log in", a timeout...) is now
  shown in the Publish dialog, which stays open so you can just try
  again, and in the studio console.

The world itself, scripts (WeLua 2 / Lua) and everything else are
untouched: the server stores a world as compressed JSON and never
runs the scripts in it.

## How to apply

1. Copy the folder contents over the `weildbuild-browser` repository
   folder (replace when asked): `package.json`, `package-lock.json`,
   `src/lib/store.ts`, `src/components/WeildCreateStudio.tsx`,
   `src/components/studio/RibbonToolbar.tsx`, this file.
2. Commit (suggested message: `1.2.5`) and push to `main`.
3. Vercel redeploys by itself. The app's Settings page then shows
   version 1.2.5.

Verified before delivery: `npx tsc --noEmit` clean, `next build` green,
`npm run test:all` green, no new ESLint findings in the changed files.
