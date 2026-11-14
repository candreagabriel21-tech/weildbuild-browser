# WeildBuild v13.3 - What's New (explained in plain words)

This update fixes the spacebar bug in every text box, gives the version
number a single home, puts the settings screen on a server-call diet, and
comes with your Roblox city map converted to a WeildBuild map file.

## 1. The spacebar bug is FIXED ("Hi, I'm Gabe" now works)

**What was wrong:** Typing in any text box ate your spaces. "Hi, I'm Gabe"
became "Hi,I'mGabe".

**Why it happened:** The studio's 3D viewport installs a listener that
watches for game keys (WASD, Space = jump) the moment the app loads. That
listener called a "stop right there" command (`preventDefault`) on the
space key BEFORE checking whether you were typing in a box. So the space
never reached the text box.

**The fix:** The listener now checks first - if you are typing in a text
box, it does nothing. Space only means "jump" when you are NOT typing.
Also fixed a hidden cousin of the bug: pressing a key, then clicking into
chat, then letting go used to make your character walk/jump forever (the
"key released" signal was also being ignored while typing - now it never
is).

**Also:** pressing Escape while renaming a part no longer exits the whole
studio.

## 2. One version number, used everywhere

Before: the splash screen said "v13.0.0" (hand-written, with an em dash),
the About card said "v1.2.5-dev Browser Edition", and the real version
lived in three different files. They drifted apart.

Now: `package.json` "version" is the ONLY place the number exists.
- The app reads it directly (no more hand-editing).
- A new script (`scripts/sync-version.mjs`) automatically stamps the same
  number into the splash screen, the Tauri config, and the Rust config
  before every dev/build run.
- The em dash in the splash version label is gone ("v13.3.0 - desktop").

To bump the version from now on: change ONE line in package.json. Done.

## 3. Settings no longer spam the server

**What was wrong:** Every single toggle in Settings (Dark Mode, Animations,
Reduce Motion, sidebar position...) fired a request to the server. Toggling
5 things = 5 server calls. Those settings are purely visual - the server
does not need to know, and your PC's dark mode shouldn't force your
phone's dark mode anyway.

**The fix:**
- Visual settings (dark mode, animations, reduce motion, sidebar, volume)
  are now saved on THIS device only (browser storage) and apply
  instantly - zero server calls, works offline, and each device keeps its
  own look.
- Volume is now actually remembered between launches (it wasn't before).
- Profile + notification settings DO belong on the server (they change
  how the platform treats your account), but they no longer save on every
  click: changes collect and a "Save Settings" button sends them all in
  ONE request. A bar appears when you have unsaved changes.

## 4. Roblox Studio map -> WeildBuild map

Your `weildbuild_city_map.rbxl` (10,027 objects in Roblox) was converted
to `weildbuild_city_map.json`: 5,801 parts (buildings, roads, windows,
trees - the 2,297 welds/joints and services were skipped as they are not
geometry), scaled so characters are the right height, with a street-level
spawn point in the middle. Import it in the studio: File -> Load.
(Verified: the studio reports "Loaded project: 5801 objects".)

Note: the map also contained some character mannequin parts (Head, Torso,
arms) - they came along as ordinary parts. Delete them in the explorer if
you don't want them.

## 5. Small things

- The version-gate check and the connection pop-up from v13.2 keep
  working exactly the same.
- Server v1.3.2 (companion update): allows every localhost origin (fixes
  WB Admin CTRL in browser mode), and fixes a rare crash when logging in
  twice within the same second.
