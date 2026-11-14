# WeildBuild 1.0.0 - Changes

Version 1.0.0. The exe and apk are now BUILT from this code (see Round 5).

## Round 11 (r9 zip - the clothing catalog rework)

Per your request no new exe/apk was built - this round ships as the
runnable dev folder (`WeildBuild-dev-1.0.0-r9.zip`), together with a
SERVER update (**v1.8.1**) that pushes the new catalog to the live
database automatically on deploy.

### 32. Shirts & pants: new names, descriptions, colors - everything 5 WeBuy

Your rework of the clothing catalog, exactly as requested:

| Item | Was | Now | Description | Price |
|------|-----|-----|-------------|-------|
| SHIRT-7 | Blossom | **Strawberry Shirt** | Strawberry milkshake! | 5 |
| SHIRT-6 | Midnight | **Dark Blue** | Blue in the sky | 5 |
| SHIRT-2 | Flame | Flame (recolored) | Burn bright | 5 |
| SHIRT-5 | Gold Rush | **24K Golden Torso** | Midas Touch oh no! | 5 |
| PANTS-5 | Cloud White | Cloud White | Soft as a cloud! | 5 |
| PANTS-2 | Midnight | **Void** | Or they could be dark jeans | 5 |
| PANTS-6 | Nebula | **Purple** | You'll be either blend in or be in style with the platform | 5 |
| PANTS-4 | Crimson | **Tomato Red** | June and July are sisters | 5 |

Plus **every other shirt and pants is also 5 WeBuy now** (Classic Red,
Forest, Royal Purple, Ocean, Denim Blue, Camo). Faces are untouched.

- **Flame is now orange `#FF9B0F`** (was red-orange #FF4500), visible in
  the shop preview, the avatar, and the studio.
- **Tomato Red is a true tomato `#FF6347`** (was crimson #CC0000) so the
  color matches its new name - say the word if you'd rather keep the old
  crimson and I'll flip it back.
- The two colors live in the client's item color maps (3 copies kept in
  sync) + the server's shared `src/shared/item-colors.ts`.

### 33. Server v1.8.1: the catalog now updates itself on deploy

The reason this round NEEDS a server zip: the old boot-time setup only
seeded items into a COMPLETELY EMPTY database - your live Render database
already had the old names/prices, so JSON edits alone would never show
up. v1.8.1 adds an official-item re-sync that runs a few seconds after
EVERY boot and upserts the catalog from `data/items/*.json`. Deploy =
done - no SQL, no shell, no seed command (full notes in SERVER-UPGRADE.md
inside the server zip).

What it never touches: accounts, WeBuy balances, owned items, sessions,
and any item whose ID isn't in the official catalog (community items).
Players who own renamed items keep them - ownership is by ID.

### Verification (Round 11)

- Server: tsc clean; a full upgrade-path test against a real embedded
  Postgres (old production-like data -> boot v1.8.1 -> 46/46 checks:
  every rename, description, price and color correct; community item,
  faces, and user balances untouched).
- Client: tsc clean; an 11/11 E2E in a real browser (register, shop,
  both tabs: all new names, 7x/5x "Buy: 5 WeBuy", detail popups with
  the new descriptions, zero console errors) + VLM visual checks (Flame
  orange, Tomato Red tomato).

## Round 10 (r8 zip - the FPS counter status labels)

Per your request no new exe/apk was built - this round ships as the
runnable dev folder (`WeildBuild-dev-1.0.0-r8.zip`). The server is
UNCHANGED (v1.8.0) - everything here is client-side.

### 31. The studio FPS counter now tells you HOW it's doing
The little counter in the editor's top bar used to read just "62 FPS"
and hovering it explained the color legend ("green 50+, yellow 30+,
red below 30"). Now the counter itself carries the verdict and the
hover is down to one word:

- The counter reads **"(fps) FPS - (status)"** - e.g. `72 FPS - Perfect`.
- Hovering shows **just the status word** (the old color-legend
  description is gone).

Your scale, exactly (one note: your list said "40-59" twice - since
50-59 is Good, Acceptable covers 40-49):

| FPS | Status |
|-----|--------|
| 70+ | Perfect |
| 60-69 | Awesome |
| 50-59 | Good |
| 40-49 | Acceptable |
| 30-39 | Low |
| 20-29 | Bad |
| 10-19 | Choppy |
| 1-9 | Nearly frozen |
| 0 | Frozen |

The dot next to the number still colors by health (green for Perfect/
Awesome/Good, lime for Acceptable, yellow for Low, orange for Bad, red
for Choppy and below - and it pulses when things get rough, below 30).
The status logic lives in `src/lib/fps-status.ts` (one tiny table +
lookup) so it's easy to tweak words or thresholds later. Verified with
24 tier-boundary tests (every edge: 0/1, 9/10, 19/20 ... 69/70) plus a
live studio run and a visual check.

## Round 9 (server renumbered v1.8.0)

You asked for the server version to be **1.8.0** instead of 1.4.8 - done.
It is the SAME server code (Vercel web-app origins and everything since
v1.4.6), just renumbered for the final release: `/health` on Main,
Realtime and Game Host now reports `"version": "1.8.0"`, the zip is
`weildbuild-server-v1.8.0.zip`, and SERVER-UPGRADE.md is updated. No
migration, no seed, no env vars - deploy over v1.4.7 exactly like a
normal Render update. The client is untouched (still 1.0.0; this r7 zip
was re-cut with the doc references updated - no code changes).

## Round 8 (r7 zip - the pill hitbox + quick-moderation UI)

Per your request no new exe/apk was built - this round ships as the
runnable dev folder (`WeildBuild-dev-1.0.0-r7.zip`). The server is
UNCHANGED (the code staged as v1.4.8, renumbered **v1.8.0** in Round 9)
- everything here is client-side.

### 27. The character's hitbox is now a PILL (your diagnosis was right!)
You called it: the collider was TWO pieces - a sphere at the feet (which
slides over edges beautifully) and a BOX above it (whose flat bottom face
CATCHES on those same block edges mid-jump). When the box snagged a
corner, the whole character "caught up" and got pinned - the jump
animation stuck, you could slide along the edge but couldn't jump.

The collider is now ONE continuous PILL (capsule), exactly as you
described: the existing feet sphere, extended upward with the same
thickness and wideness all the way to the head. Nothing anywhere has a
flat face anymore, so there is nothing for a corner to snag on - the
character rolls off every edge it meets, at every height (feet, torso,
head).

Under the hood (for the curious): cannon-es has no capsule shape, and a
plain cylinder would re-break wedges (its collision math against
rotated/sloped parts is famously broken - that's why the feet sled was
a sphere to begin with). So the pill is built as a stack of overlapping
spheres, same radius, tightly spaced - their union is the exact pill,
and every single contact stays a well-tested sphere contact. Your
standing height on flat ground is unchanged to the millimeter.

Verified with a 1,089-trajectory sweep: the OLD box+sled gets pinned
mid-air on a block edge in multiple trajectories (bug reproduced), the
NEW pill NEVER pins - and it still can't pass through walls, lands
grounded on block edges (so you can jump right off them), and rides
ramps without falling through. `/show char-hitbox` now draws the true
capsule: a green x-ray pill from feet to head (green = you, cyan =
others) - thin, roughly torso-width, exactly like the real collider.

### 28. Quick warn + quick ban from the players list
Next to the eye/friend buttons on every player row in the Players panel
(admins only), there are now two tiny buttons: an amber warning triangle
(quick warn) and a red ban icon (quick ban). Clicking one opens a small
box right in the panel - type the reason, press Enter (or the
Warn/Ban button), done. The player gets the same instant pop-up as the
chat commands, and the action lands in your chat as an amber system
line. Escape or Cancel closes the box without doing anything.

### 29. The red Commands button (replaces the chat-panel hint)
The one-line "Admin commands: ..." hint at the bottom of the chat panel
is gone. Instead there's a small RED button in the top bar, right next
to the players and menu buttons (admins only). It pops out a tiny
collapsible list of all three commands with short explanations:
"Send warnings to people", "Ban a player", "Show hitboxes for
characters". Clicking a command drops it into the chat box and focuses
it, so you just type the arguments and press Enter. Non-admins never
see the button (and an unknown command now points you to it instead of
dumping the syntax into chat).

### 30. Notification wording tweaks
In Settings, "System pop-ups for new messages & friends - even when the
app is minimized" is now "System pop-ups for new messages and friends,
even when app is minimized", and the blocked-notifications warning is
now "Blocked in your browser settings! Allow notifications for this
site, then reload."

## Round 7 (r6 zip - admin chat commands + snappier jumps)

Per your request no new exe/apk was built - this round ships as the
runnable dev folder (`WeildBuild-dev-1.0.0-r6.zip`). The server is
UNCHANGED (same server as Round 6 - the code now released as v1.8.0) -
everything here is client-side.

### 23. Admin commands in chat
Three commands, usable in ANY game's chat (including Test Play). They
are **admin-only** (`admin_role` = admin or top_admin) and are handled
locally - a command is NEVER broadcast to the room, so `/ban X reason`
never leaks into the chat for others to see:

- **`/ban <username> <reason>`** - bans the player through the same
  server pipeline as the Admin tab: their warning/ban pop-up appears
  INSTANTLY on their screen (Round 6's realtime delivery), all their
  sessions are kicked, and login is blocked until unbanned.
- **`/warn <username> <reason>`** - sends a warning the same way: the
  full-screen warning pop-up pops instantly, and it lands in their
  notifications inbox.
- **`/show char-hitbox`** - toggles the physics hitbox debug view:
  a green wireframe around YOUR character (the exact box + foot-sphere
  collider the physics engine uses, live size and rotation - even for
  a custom-sized CharacterRoot) and a cyan one around every other
  player. Type it again to hide them.

Feedback appears as amber "system" lines in the chat (shield icon),
clearly not a player message. Non-admins who type a command get
"You don't have permission to use admin commands." Admins get a
one-line command hint at the bottom of the chat panel so the syntax
is always discoverable. Missing arguments show a usage line; unknown
commands say so. The permission check isn't just cosmetic - the real
enforcement is server-side on `/admin/moderate`, exactly like the
Admin tab.

### 24. Jump cooldown: 1s -> 0.5s
Exactly what it says: after a jump you can jump again after half a
second instead of a full second. Bunny-hopping still can't be spammed
mindlessly, but chained hops feel snappy now - especially landing
straight into the next jump.

### 25. Bonus fix found while testing: invisible characters in old games
Games published before the studio-state format (the "legacy" primitive
format) never stored the character's body parts, so anyone joining
them played as an INVISIBLE character - only the hitbox was walking
around (caught on camera during the hitbox-command testing). Legacy
games now auto-create the default character rig on join, so the
blocky yellow-head character shows up like everywhere else. No-op for
modern games that already carry their parts.

### 26. No server changes needed
Everything above is client-side and works against the server you
already have (v1.4.8, now released as v1.8.0). The ban/warn commands
reuse the existing
`/admin/moderate` endpoint and its instant realtime delivery - same
rails as the Admin tab, just faster to reach.

## Round 6 (r5 zip - web version, notifications, and the big bug fixes)

Per your request no new exe/apk was built - this round ships as the
runnable dev folder (`WeildBuild-dev-1.0.0-r5.zip`) plus the server
update (now `weildbuild-server-v1.8.0.zip` - renumbered from v1.4.8 in
Round 9, same code). The icon fixes below are in the
source and land in the NEXT installer build.

### 18. The website/webapp version (Vercel)
This folder is now also THE WEB APP - deploy it to Vercel and people can
play WeildBuild in their browser with nothing to install. It's the exact
same code as the exe/apk (accounts, studio, multiplayer, chat, shop, all
of it), talking to the same Render servers. Full instructions in
**VERCEL-DEPLOY.md** (CLI, GitHub or drag-and-drop - no env vars needed;
`vercel.json` is included). Requires server v1.8.0 (below), which
allows `https://*.vercel.app` origins. Locally the web version is just
`npm run dev`; share-link pages (`/USER-xxxx`) work on Vercel too.

### 19. Notifications when someone messages you
- A **tiny pop-up** (top-right card, not a toast, not full-screen) now
  appears the moment you receive a DM, friend request or friend
  acceptance - anywhere in the app, including inside a running game.
  It auto-dismisses after 5 seconds and closes on click (jumping you
  to the chat/friends screen).
- A **real system notification** (Windows/Android/macOS toast) fires at
  the same time, so you know about messages even when WeildBuild is
  minimized or in another tab. In the desktop exe it works out of the
  box; on the website it's one tap: Settings -> Notifications ->
  "Desktop Notifications" (or the one-tap nudge under the first
  pop-up).
- The bell badge refreshes with every push, and a soft chime plays.

### 20. Warnings, bans and sign-outs are now INSTANT (no refresh)
"The account is banned but I only see it when I refresh" - fixed from
two directions:
- **Session heartbeat** (new): while logged in, the app quietly
  verifies the session and refreshes notifications every 20 seconds.
  A ban, an admin clearing your sessions, a password change on another
  device or a plain expired ticket now lands on screen within seconds:
  bans still get the un-dismissable red pop-up (with the reason);
  everything else gets a new "You've been signed out" pop-up (same
  family as the no-internet one) and returns you to the login screen.
  This path needs NO new server - it also fixes it on v1.4.6 servers.
- **Warning fallback**: on older servers the warning notification the
  admin action creates is now detected by the heartbeat and raises the
  full warning pop-up (the instant socket push still does it in <1s on
  v1.4.7+).

### 21. Character no longer gets stuck on block edges
"If it jumps on the edge of a block it keeps the jumping animation,
slides around but cannot jump - the hitbox gets caught on there."
Exactly right - two separate resolvers had the same blind spot, both
fixed (17 + 6 automated physics tests):
- **Published games**: landing with your center just past a block's
  edge missed the ground check, you sank alongside the face, and the
  wall resolver then froze ALL movement on that axis - neither onto the
  block nor back off it: stuck "airborne", no jump, sliding on the
  face. Now such landings snap onto the edge and count as grounded
  (you can jump!), getting caught can always be escaped by moving
  away, and walking off an edge still falls cleanly. Also fixed while
  in there: walking under an overhead platform could teleport you on
  top of it.
- **Studio test-play**: the cannon-es hitbox rests on edges just fine,
  but the ground check was a single ray from your center - past the
  edge it reported "not grounded" (same can't-jump symptom). It now
  also probes the sled's rim (5 extra rays), so standing on an edge or
  corner is properly grounded.

### 22. App icons fixed (lands in the next exe/apk build)
Both complaints had the same root cause: the logo fills ~85% of its
source canvas.
- **Android "too big / overstretched"**: the adaptive-icon foreground
  was that full-bleed square, but launchers mask ~25-35% away and zoom
  the rest - hence the zoomed-in look. The foreground is now the WB
  cube alone at a safe-zone size on a transparent canvas, over the
  original purple gradient background; round launcher icons match.
- **Desktop**: the 16/24/32px icon sizes were a muddy smudge (the
  whole detailed logo squeezed down). The .ico now contains per-size
  art: full logo at 256/64/48, a zoomed cube at 32/24/16 - crisp and
  recognizable at every size. Plus: the splash window now carries the
  icon too, the icon is loaded from a real file (not from inside the
  asar archive), and the exe sets a proper Windows AppUserModelID.

## Round 5 (1.0.0 exe + apk - the release builds)

### 17. The installers are live
`WeildBuild-Setup-1.0.0.exe` (Windows, one-click, per-user, 121 MB) and
`WeildBuild-1.0.0-android.apk` (Android 6.0+, project-signed, 50 MB) are
built from the exact r4 code in this folder and on the download page:

- **Windows**: Electron shell that mirrors the Tauri flow 1:1 (the
  splashscreen.html animation with logo/splash text/cubes, then the
  windowed 1280x800 main window, same 6s/30s safety nets). Installs
  to the user's account with no admin prompt, desktop + Start menu
  shortcuts, clean Add/Remove entry, auto-launches after install, and
  tidies up the old 1.0.3 entry if present. Setup properties show
  "WeildBuild Team". SmartScreen "More info -> Run anyway" once, as
  always for unsigned apps.
- **Android**: Capacitor WebView shell, package `com.weildbuild.app`,
  real app icon (all densities + adaptive) and a dark logo splash,
  versionName 1.0.0 / versionCode 4. Players coming from the 1.0.3 apk
  must uninstall once (the signing key was renewed after the old one
  was lost) - same one-time step as the 1.0.2 -> 1.0.3 change.
- Both bake in the official Render server URLs (no .env needed) and
  were verified to contain the r4 moderation code. Rebuild recipes
  live in BUILD-AND-SHARE.md (the exe route is wine-free: resedit
  afterPack hook + custom NSIS installer script).

## Round 4 (r4 zip)

### 14. Warnings & bans are instant full-screen pop-ups
Admin warnings and bans now appear on screen the MOMENT they happen,
anywhere in the app (even mid-game), as full-screen pop-ups in the same
style as the "no internet" pop-up - never a little toast you could miss:
- **Warning** (amber): shows who sent it and the warning text. The player
  acknowledges it with "Understood" and keeps playing.
- **Ban** (red): shows the admin's reason and has NO close button - it
  stays on the screen until the ban is actually lifted. The pop-up
  quietly re-checks every 30 seconds and closes itself the moment the
  player is unbanned ("You have been unbanned. Welcome back!").
- A ban kicks the player out of any game and back to the home page, and
  logs them out (their session is deleted server-side anyway).
- The ban pop-up survives closing and reopening the app - until the ban
  is lifted.
- Logging in with a banned account shows the ban pop-up (with the
  reason) instead of a small error line.
- Requires server v1.4.7 (it pushes moderation events to the Realtime
  service the instant an admin acts). On an older server everything
  still works, just via the login-time detection instead of the instant
  push.

### 15. "No internet" now kicks you out of the game
The moment the connection pop-up appears (no internet, server asleep,
server error), the player is kicked out of any running game and sent to
the home page - a game without a connection is unplayable anyway. A
studio Test Play exits back into the studio instead, so the
work-in-progress survives. The pop-up still auto-closes as soon as the
server answers, and in-game connection loss is now detected instantly
(it used to only show on the next page load, because in-game traffic is
websocket-only).

### 16. Toasts: auto-dismiss + click anywhere to close
- Toast messages disappear on their own after 10 seconds (they used to
  linger for many minutes).
- Clicking ANYWHERE on a toast closes it - not just the little x.

## Round 3 (r3 zip)

### 13. Game photos: studio 3/4 angle instead of the flat side view
The thumbnail the studio takes when you save/publish a game is now shot
from the SAME angle the studio viewport itself shows a project at when
it loads in - up high on the corner, pitched down at the build (the
editor's classic 20:15:20 camera direction: 45° corner yaw, ~28°
top-down pitch). Round 2's version looked straight at the project from
the side, which read flat and generic. The camera still auto-fits any
project size so the whole build fills the 16:9 photo with breathing
room (verified against flat bases, towers, bridges, cubes and huge
maps). Existing games keep their old photo until re-saved; a fresh
save/publish in this studio re-captures it at the new angle.

## Round 2 (r2 zip) - sections 1-12 below

## 1. Mobile: top "Sign Up" button removed
The landing page nav no longer shows the Sign Up button on phones (below
640px) - it was overlapping the logo/nav row there. Desktop keeps it. The
big "Join the Fun" hero button opens the same register dialog, so nothing
is lost on mobile.

## 2. Jumping no longer shoots the character forward
- The moment a jump starts, the current horizontal speed is cut to 70%
  (a hop, not a leap).
- While airborne, holding a movement key only steers at 60% of ground walk
  speed - you keep momentum and stay steerable, but a running jump now
  covers ~4 studs instead of ~7 (it used to travel 3.5x the character's
  height, which felt like being launched).
- Vertical jump height is unchanged (still lands on 1x1x1 blocks).
- Landing restores full ground control instantly, exactly like before.

## 3. Multiplayer body animations are now the same for everyone
The position broadcast now carries an animation state
(walking / jumping / dying / sprint):

- **Death**: when another player dies you now see the same explosion-into-
  body-parts burst the local player sees, then they reappear at spawn.
  Before: they silently teleported to spawn.
- **Jump**: remote players play the jump pose instead of the character
  being "shot upwards" with no animation. Position updates are also
  smoothly interpolated now (no 15Hz teleport steps), and respawn/teleport
  snaps are detected so nobody streaks across the map.
- **Walk/sprint**: limb swing speed matches the real movement (sprint is
  faster), instead of a guessed approximation.
- Requires server v1.4.5+ (the game host relays the new field). Against an
  older server the client falls back to the old inference - nothing breaks.

## 4. Chat bubbles stretch correctly again
Root cause found and verified: the 3D HTML overlay mounts inside a
zero-width container, so the bubble's text collapsed to ONE CHARACTER PER
ROW ("h / e / l / l / o !"). Bubbles now size to their text width (capped
at ~220px): short messages are one straight line, long ones wrap normally.

## 5. Friend system - rewritten under the hood
- **Request direction fixed**: requests you RECEIVED no longer show up as
  if you SENT them. The server now tracks outgoing requests separately
  (new `sent_requests` field), and the Friends page has separate
  **Incoming** and **Sent** sections with the right buttons each. Search
  results and profile modals show Accept for incoming and Cancel only for
  requests you actually sent - even against the old server.
- **DMs keep their direction after refresh**: messages you sent stay on
  your side (indigo) after reloading. The old code read a field the server
  never sends, so every message rendered as "received".
- **Profile photos load fast**: avatars-by-username are now cached and
  deduplicated - opening Friends/Chat loads each player's avatar once per
  session instead of firing a request per icon (which also caused rate
  limit hits and half-loaded lists).
- Cancel / decline / block now clean both sides of the request bookkeeping,
  and canceling refreshes your list immediately.

## 6. Window title-bar icon (desktop exe) - fixed for the next build
The exe's window icon path pointed at a file that was never packaged into
the app (so the title bar fell back to a wrong/default icon). The icon is
now packaged with the app and applied to both the splash and main window,
plus a proper Windows AppUserModelID. This lands in the NEXT exe build -
per your request no exe/apk was rebuilt now.

## Also
- `next dev` now accepts both http://localhost:3000 and
  http://127.0.0.1:3000 (dev-server origin fix that could leave the app on
  the loading spinner).
- Server v1.4.5 accompanies this release: friend direction bookkeeping +
  multiplayer animation relay. Deploy it (and run `npm run migrate` once)
  to activate the friend + animation fixes online. See the server zip.

---

# Round 2 fixes (same 1.0.0 dev folder, updated zip: WeildBuild-dev-1.0.0-r2.zip)

## 7. "Can't add, block or unfriend anyone" - root cause found and fixed
This was a **ghost login**. When your session expired (e.g. after the
server redeploy wiped sessions), the app "restored" your login from a
cached profile fetch that needs NO authentication - so the UI looked
logged in, but every write action (add/block/unfriend, messages,
purchases) silently failed with 401 and the buttons appeared dead.
- The client now logs out CLEANLY when the server says the session is
  invalid (no more fake logins).
- Every friend action now shows a clear message when something fails -
  failures are never silent again ("Please log in again" for expired
  sessions, the server's own reason for everything else).
- Verified end-to-end in a real browser against a live server replica:
  add, accept, cancel, unfriend, block, unblock, DMs - all working with
  visible feedback.

## 8. The exe no longer keeps you logged out on re-open (staged for next build)
The exe used to serve the app from a RANDOM port on every launch -
each port is a different browser origin, so your saved login evaporated
every time you closed the app. It now always uses the same fixed port
(41799), so the origin - and your login - survive restarts. This lands
in the NEXT exe build (nothing was rebuilt now, per your request).

## 9. Multiplayer animations verified + lag fix
- **Jump / death animations in multiplayer: verified working.** Two
  real socket clients were run through a live game host: jump pose,
  death explosion, walk and sprint all relay to other players, and the
  players snapshot carries them for late joiners. Requires the updated
  game host (server v1.4.5+; deploy v1.4.6 below to also get honest
  /health versions - the old build kept reporting "1.4.4" even after a
  successful deploy, which made it LOOK un-deployed).
- **"Playing with people is a little laggy" - fixed.** Every remote
  player's movement packet (~15 per second EACH) used to re-render the
  ENTIRE game UI (viewport, HUD, chat, all parts) - with 2-3 players
  that was 30-45 full re-renders per second. Movement now streams
  straight into the remote characters with ZERO re-renders; only joins
  and leaves update the React tree.

## 10. Avatar cache now checks for updates
Profile photos were cached forever - if a player changed their avatar,
everyone else kept seeing the old one until a full reload. Cached
avatars now expire after 90 seconds (instant display of the cached one,
silent refresh in the background), and your OWN avatar invalidates the
moment you save a new one.

## 11. Shop items
- Checked all 33 avatar items: names, types, prices, descriptions and
  images all verified consistent.
- **Smile Face (FACE-1)** description is now "Every WeildBuilder starts
  with this friendly face. It's a WeildBuild classic!".
- Bonus: "Looking Up" (FACE-15) had a copy-paste duplicate of Calm
  Face's description - it now has its own ("Keep your eyes on the
  skies!").
- Item descriptions live in the database: after deploying server
  v1.4.6, run `npm run seed` once (safe, idempotent) to apply the new
  texts.

## 12. Games get real photos instead of the console icon
When you save or publish a game, the studio now captures a photo of
your project (480x270, straight from the editor's 3D scene, sky
included) from the SAME 3/4 top-down angle the studio viewport shows a
project at when it loads in - up high on the corner, pitched down at
the build. It's stored with the game, and Lobby and Inventory cards
show the photo; older games keep the classic icon (re-saving them in
the new studio adds their photo).
