# WeildBuild Desktop (Tauri)

This turns the WeildBuild Next.js web app into a local desktop application
using **Tauri v2**, keeping the app 1:1 with the original.

## Roadmap status

| Step | What | Status |
|------|------|--------|
| 1 | App runs as a Tauri desktop app | ✅ done (dev mode) |
| 2 | Splash screen (logo + splash text + cube animation) | ✅ done |
| 2.4 | Mini-app for version-type UI testing | ⬜ optional, later |
| 2.5 | Version checking / auto-update | ✅ done - checks Main Server `/version` on boot (forced update + optional banner) |
| 3 | Other tweaks/changes | ⬜ as needed |
| 3.5 | Server re-write (hosted platform: Main Server + Realtime + Game Hosts) | ✅ done - see `../weildbuild-server/` + DEPLOY.md there |
| 3.6 | Connection pop-up + official URL fix + em-dash cleanup | ✅ done (v13.2) |
| 3.7 | Spacebar fix + single version source + settings server-call diet + Roblox map import | ✅ done (v13.3) |
| 3.8 | Big-map performance (culling, staged loading, play-mode physics) + resize tool + scripting fixes + FPS HUD | ✅ done (v13.4) |
| 3.9 | Resize tool rewrite (pixel-space, anchored opposite face) + hard value limits (size/rotation) + save-bar follows scroll | ✅ done (v13.5) |
| 3.10 | Real character physics (CharacterRoot hitbox, fake ground removed) + void deletion + sky follows you + play loading screen + editor drag lag fix + F-to-Focus / Alt / click-to-place | ✅ done (v13.6) |
| 4 | Package & distribute (.exe / .apk / etc.) | ⬜ next |

## What's new in v13.6

- **The character is a real physics object now ("CharacterRoot")**: an
  invisible box (torso width/thickness, full character height) with a
  cylinder "sled" at the feet, living in the same cannon-es world as every
  part. True collisions with rotated/resized objects, walls, ceilings,
  ramps; objects can push you and you can push them. Shown in Explorer under
  Player > Character. The fake flat ground is GONE: delete the baseplate and
  you fall (and respawn); rotate it and it's a real hill.
- **Test Play runs in the real game engine** (the same StudioPlayViewport
  published games use): loading screen + staged physics (300 bodies/frame)
  + follow camera. The studio panels and Stop button stay mounted.
- **Void deletion (like Roblox)**: loose parts that fall below the void line
  are removed during play and restored on Stop.
- **Sky follows you**: the dome, clouds, sun, moon, and weather track the
  camera in play mode (sun/moon light direction stays constant; the shadow
  frustum follows the player).
- **Editor drag lag fixed**: one undo snapshot per drag (not every 400 ms),
  and the Explorer only re-renders on structural changes (objectsVersion),
  not on every drag frame.
- **Play-mode occlusion culling**: distant + fully-hidden-behind parts stop
  rendering during gameplay too (back-faces were already skipped).
- **F to Focus** (camera frames the selection), **Alt deselects**, and the
  Part menu now uses **click-to-place** with a ghost preview instead of
  spawning at the baseplate middle.
- **Lights spread naturally** (decay=1 from the part center) and **fire
  light** too; NaN-position guard (silent revert) protects against broken
  grid sizes; new projects: baseplate at 0,0,0 and spawn at 0,0.5,0.
- Verified with 50 end-to-end tests on the real 5,801-part city map
  (27 regression + 23 new), zero page errors.

## What's new in v13.5

- **Resize tool rewritten from scratch**: the drag is plain pixel math - no
  per-move camera raycasts, no ray-vs-axis equation to degenerate at odd
  angles, no wrong-canvas measurement, and face picking chooses the face
  you are VISUALLY pointing at (nearest projected face center among ray
  hits), not whatever margin plane is closest. The opposite face (or
  opposite pole for spheres/cylinders) stays locked for the entire drag.
  Degenerate view (looking straight down the axis) falls back to
  "screen up = grow" instead of freezing.
- **Hard value limits enforced in ONE place** (`updateObject` +
  load/restore repair): sizes clamped to [0.05, 2048] on every write path
  (face handles, gizmos, properties panel, WeildCode rules, old-file
  loads); rotation wrapped into [0, 360); transparency/reflectance in
  [0, 1]; grid size in [0.1, 100]. Exported from the store
  (`PART_MIN_SIZE`, `clampPartSizeValue`, `normalizeRotationValue`,
  `clampUnitValue`) so all callers agree.
- **Properties panel number fields**: commit-on-blur/Enter with per-field
  rules. Typing is free (any text); on commit, invalid input silently
  reverts to the last value, out-of-range rotation is rejected (370 ->
  back to previous), sizes clamp. No toasts, no warnings.
- **Save Settings bar follows scroll**: fixed to the window bottom and
  PORTALED to document.body (position:sticky never engages in this layout
  - main grows unbounded and its overflow steals the sticky context; an
  in-tree fixed bar was measured 24px off). pb-24 clearance keeps it from
  covering the last card. Duplicate save toast removed (one toast total).

New: `WHATS-NEW-v13.5.md` (plain-words changelog).

## What's new in v13.4 (the BIG performance update)

Everything below was tested against the real 5,801-part city map:

- **Staged loading**: big projects (> 300 parts) mount in batches of ~250
  per frame behind a loading screen with a progress bar + live counter -
  no more multi-second freeze. Small projects still load instantly.
- **Distance culling**: parts beyond 320 units of the camera stop
  rendering; parts beyond 90 units stop casting shadows. Runs at 5 Hz,
  only when the camera moved.
- **Play-mode physics diet**: SAP broadphase (was naive all-pairs:
  ~16.8M pair checks/frame on the city), far bodies sleep beyond 80 units
  of the character, batched store writes (`syncPhysicsPositions`),
  imperative mesh sync (React no longer re-renders on every physics tick),
  and a cached collision world for the character controller.
- **Resize tool rebuilt**: six per-face handles (Roblox Studio style).
  Pull a face - the OPPOSITE face stays anchored. Handles raycast on raw
  canvas events (no more 200 ms give-up), thin parts get a grab margin,
  grid snap snaps the size (anchor stays put). Group scale unchanged.
- **WeildCode fixes**: `when_touched` now fires on the world parts the
  player actually touches (it used to watch the character's own body
  parts - i.e. never what you wanted); `when_destroyed` fires for deleted
  groups' children too; `on_property_change` throttled to 150 ms;
  `play_sound` plays REAL audio (boom = explosion file, click/pop/whoosh/
  chime/alert synthesized); rule chains capped at depth 3 (no loops).
- **FPS counter HUD** replaces the old "WeildCreate" logo + text in the
  studio top bar (green 50+, yellow 30+, red below - pulses).
- **Audit fixes**: Save-to-computer now saves the FULL state (terrain,
  trees, water, variables, physics + world settings were silently lost);
  undo no longer snapshots during play mode (was cloning the whole world
  up to 60x/second) and coalesces rapid editor edits; Move/Rotate gizmo
  never gives up waiting for a mesh on big maps; downloads renamed
  `weildbuild-project.json`.

New: `WHATS-NEW-v13.4.md` (plain-words changelog).

## What's new in v13.3

- **Spacebar fix**: typing spaces in ANY text box now works (a global game
  key listener was swallowing them). Also fixed "stuck keys" (press a key,
  click into chat, release → character kept walking) and Escape-while-renaming
  exiting the studio.
- **Single version source**: `package.json` "version" is now the only place
  the version exists. `scripts/sync-version.mjs` (runs automatically before
  dev/build) stamps it into the splash screen + Tauri config. The stale
  "v13.0.0" splash and "v1.2.5-dev" About strings are gone.
- **Settings on a diet**: visual settings (dark mode, animations, reduce
  motion, sidebar, volume) are saved locally per device with ZERO server
  calls; profile/notification changes are batched behind a Save Settings
  button (one request). Volume now persists between launches.
- **Roblox map support**: the companion `weildbuild_city_map.json`
  (converted from your Roblox Studio city map) imports via File → Load.

New files: `src/lib/visual-settings.ts`, `scripts/sync-version.mjs`,
`WHATS-NEW-v13.3.md`.

## What's new in v13.2

- **Official Main Server URL baked in**: the default `API_URL` now points at
  `https://weildbuild-server.onrender.com` (the real Render service), so
  login and register work out of the box with no `.env` needed.
- **Connection pop-up**: if the app cannot reach the Main Server, a pop-up
  explains WHY in plain English (no internet / server asleep / server busy /
  server error / unreachable). It has a Try again button, a "Continue anyway"
  option, and retries automatically every 20 seconds until the server answers.
  It lives in `layout.tsx`, so it works on every page, and any failed request
  mid-session opens it too. Raw "Failed to fetch" errors are replaced with a
  friendly message everywhere.
- **Em dashes removed**: every em dash in the app was replaced with a plain
  hyphen (392 occurrences across 42 files).

New files: `src/lib/connection.ts` (diagnostics) and
`src/components/app/ServerConnectionPopup.tsx` (the pop-up).

## Dev mode (1:1 with the web app)

```bash
npm install            # once
npm run desktop:dev    # starts `next dev` + launches the desktop shell
```

What happens on launch:

1. A frameless **splashscreen** window (900×600) appears:
   - `text_logo_simple.png` on the top half (floating, glowing)
   - a **random splash text** picked from `public/splash-texts.json`
     (91 texts, parsed from your `splash_texts.md`)
   - the **cube animation**: a hero cube that spins once, slows down to a
     stop, pauses, then spins again - changing colors randomly - while five
     mini cubes pop in one-by-one underneath it (cube-to-cube building)
2. The **main window** (1280×800) loads the Next.js app hidden in the
   background (dev server on `http://localhost:3000`).
3. When the main window finished loading, the splash plays out its minimum
   animation (~4.6s), fades out, and the main window takes over.
4. Safety nets: if the splash ever fails to close itself it gets force-closed
   (6s grace + 30s watchdog), so you can never get stuck on the splash.

### Editing splash texts
Just edit `public/splash-texts.json` (one entry per line in the
`splashTexts` array) - a random one is picked on every launch. No rebuild
needed in dev mode.

### Regenerating the app icon
```bash
npm run desktop:icon
```
Regenerates all platform icons in `src-tauri/icons/` from
`public/logos/logo.png`.

## Production build

```bash
npm run desktop:build
```

This runs `scripts/build-desktop.mjs`: a plain static export to `./out`
(NEXT_DESKTOP_EXPORT=1). The only folder set aside is `src/app/[key]`
(share-link pages that need a server - the desktop app uses in-app
modals instead). The desktop binary loads `./out`.

> ✅ Since step 3.5, the desktop client is a PURE static app: login,
> cloud saves, shop, friends, DMs, notifications, multiplayer -
> everything works in the production build, because every call goes
> to the official WeildBuild platform servers over HTTPS
> (`src/lib/server-config.ts`). Dev mode can point at local servers
> via `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_REALTIME_URL`.

## Building for other platforms

Tauri builds for the platform you build **on**:

| Target | Build on | Output |
|--------|----------|--------|
| Windows `.exe` (NSIS) / `.msi` | Windows | `src-tauri/target/release/bundle/` |
| macOS `.dmg` / `.app` | macOS | same |
| Linux `.deb` / `.AppImage` | Linux | same |
| Android `.apk` | any (Android SDK + NDK) | `npm run tauri android build` |

The Rust entry uses the lib+bin split, so `tauri android init` will work
when you're ready for the APK.

## File map (what was added)

```
src-tauri/
  tauri.conf.json        Tauri config (windows, bundle, version 13.2.0)
  Cargo.toml             Rust manifest
  build.rs               Tauri build script
  src/lib.rs             window orchestration (splash → main flow)
  src/main.rs            desktop entry point
  capabilities/default.json   IPC permissions for both windows
  icons/                 generated from public/logos/logo.png
public/
  splashscreen.html      the splash screen (self-contained HTML/CSS/JS)
  splash-texts.json      91 splash texts (edit me!)
scripts/
  build-desktop.mjs      static export helper for production builds
src/lib/server-config.ts  THE client↔server contract (official URLs + APP_VERSION)
src/lib/connection.ts     WHY the server is unreachable - friendly diagnostics (v13.2)
src/components/app/ServerConnectionPopup.tsx  connection failure pop-up (v13.2)
src/lib/store.ts          apiFetch - every API call (absolute URL + JWT ticket)
next.config.ts           NEXT_DESKTOP_EXPORT=1 static-export mode
package.json             desktop:dev / desktop:build / build:desktop / desktop:icon
```
