# WeildBuild 1.0.0 (r9) - Dev Folder

The full WeildBuild game source, version **1.0.0**, with all the latest
fixes through Round 11 (see CHANGES-1.0.0.md): the clothing catalog
rework - Strawberry Shirt, Dark Blue, 24K Golden Torso, Void, Purple,
Tomato Red, the new descriptions, orange Flame (#FF9B0F), true-tomato
Tomato Red (#FF6347), and every shirt+pants at 5 WeBuy (Round 11); the
studio FPS counter reads "(fps) FPS - (status)" (e.g. `72 FPS -
Perfect`) with a nine-step scale down to Frozen, hover = status word
(Round 10); the character hitbox is a PILL/capsule (the edge-catch bug
you diagnosed - fixed and verified with a 1,089-trajectory physics
sweep), quick warn/ban buttons with a reason box in the players list,
the red admin Commands button with a collapsible command list, and the
notification wording tweaks (Round 8) - on top of admin chat commands
`/ban`, `/warn`, `/show char-hitbox`, 0.5s jump cooldown (Round 7) and
the Vercel web version, message notifications, instant
bans/warnings/sign-outs, icon fixes (Round 6). The server zip that
goes with this folder is **v1.8.1** (the catalog re-sync release -
deploying it is what pushes the new item names/prices to the live
database).
No exe/apk was rebuilt - this folder is for running the game locally so
you can verify everything before telling me to ship an update.

## Requirements

- **Node.js 18+** (20 LTS recommended)
- **Rust toolchain** (only for the desktop command - the Tauri shell is Rust)
  - Install from https://rustup.rs if you don't have it:
    `winget install Rustlang.Rustup` or the installer from the site
- A terminal (PowerShell / CMD / bash all work)

## Run it (desktop - the real app window)

```bash
npm install        # once (takes a few minutes)
npm run desktop:dev
```

The first `desktop:dev` compiles the Rust shell (one-time, ~1-5 minutes);
after that it starts in seconds. You get the REAL desktop window: splash
screen with the cube, then the landing page, studio, multiplayer - everything
the shipped app has.

> If a Rust compile ever acts weird after pulling changes, delete
> `src-tauri/target` and run `npm run desktop:dev` again.

## Run it (browser only - no Rust needed)

```bash
npm install
npm run dev
```

Open http://localhost:3000. Same app, browser tab instead of a window.

## Things to know while testing

- **FPS counter with status labels (new in r8)**: the studio's top-bar
  counter reads "(fps) FPS - (status)" - e.g. `72 FPS - Perfect` -
  using the scale 70+ Perfect / 60-69 Awesome / 50-59 Good / 40-49
  Acceptable / 30-39 Low / 20-29 Bad / 10-19 Choppy / 1-9 Nearly
  frozen / 0 Frozen. Hovering shows just the status word (the old
  color-legend tooltip is gone). The thresholds live in
  `src/lib/fps-status.ts` if you ever want to tweak the words.
- **Pill hitbox (r7)**: the character's collider is a capsule
  from feet to head (the edge-catch bug is fixed). Try jumping onto
  block edges, ledge corners at torso height, and sliding along edges -
  the character should roll off cleanly instead of getting pinned with
  a stuck jump animation. `/show char-hitbox` (admin) draws the true
  pill as a green x-ray wireframe around you and cyan around others.
- **Quick warn/ban (new in r7)**: in the Players panel, admins get a
  tiny amber warning-triangle and red ban button on every player row -
  click, type the reason, press Enter. The red Commands button next to
  Players/Menu lists all admin chat commands with explanations and
  drops them into the chat box when clicked.
- **Admin chat commands (r6)**: type them in any game's chat box -
  `/ban <username> <reason>`, `/warn <username> <reason>`,
  `/show char-hitbox` (toggle). Admin accounts only; non-admins get a
  polite denial. Commands never appear in the chat for other players.
- **Jump cooldown is 0.5s now** (was 1s): land and hop again almost
  immediately - that's the intended Round 7 change, not a bug.
- **"Update available" banner**: the server reports the latest released
  version; a dev build at 1.0.0 may show the dismissible banner. That is
  expected and harmless in dev.
- **Server v1.8.1 zip goes with this folder** (Vercel web-app origins
  allowed; also carries everything since v1.4.6: honest /health
  versions, shop item description updates via `npm run seed`, game
  thumbnail validation + the v1.8.1 catalog re-sync). No migration,
  no seed needed for v1.8.1 - just
  deploy Main + Realtime. The client handles both old and new servers
  gracefully.
- **If friend buttons ever look dead**: that was the ghost-login bug -
  now fixed (the app logs out cleanly when the session expires, and
  every friend action shows an error message instead of failing
  silently). If you ever see it on an OLD client, log out and back in.
- **Game photos**: save/publish any game and its lobby card shows a
  real photo of the project, taken from the same 3/4 top-down angle the
  studio shows a project at on load-in. Old games keep the console icon
  until re-saved.
- **Moderation pop-ups**: warnings and bans appear instantly, anywhere
  (same style as the "no internet" pop-up). Bans show the reason, kick
  you out of any game to the home page, and stay on screen until
  lifted; the "no internet" pop-up also kicks you out of games now.
  Toasts disappear after 10 seconds and close when clicked anywhere.
  Instant delivery needs server v1.4.7+; on ANY server the new session
  heartbeat also catches bans/warnings/sign-outs within ~20 seconds
  WITHOUT a refresh (bans still get the red pop-up; plain sign-outs get
  the "You've been signed out" pop-up).
- **Message notifications**: DMs, friend requests and acceptances pop a
  small card in the top-right corner (also mid-game; auto-dismisses
  after 5s, click to jump to chat/friends) plus a system notification
  when allowed. Enable the system ones from Settings -> Notifications
  (in the desktop exe they're on by default).
- **Web version**: this same folder deploys to Vercel - see
  VERCEL-DEPLOY.md (needs server v1.8.0+).
- The client talks to the **official servers** by default. For a fully
  local stack, set `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_REALTIME_URL`
  before building (see src/lib/server-config.ts).
