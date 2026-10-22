# WeildBuild 1.0 PreRelease — What's New

The big one: the version number is now **1.0 PreRelease** — the final
tune-up round before the first packaged **.exe** builds of WeildBuild for
Windows (those are next; this delivery is the desktop source zip as usual).

---

## 1. The character's hitbox now rotates with the character

**The bug:** walking sideways into a cube left a big gap between you and
the block, but walking into it face-first or backwards didn't. The physics
hitbox (arm-span wide, torso thin) was locked to the direction the
CharacterRoot faced when you spawned — it never turned with the character,
so its wide side pointed across your path.

**The fix:** the hitbox now turns every frame with the character, exactly
matching what you see. Walking sideways into a wall now stops you where
your body visually touches it. Characters also now spawn facing the
direction the CharacterRoot marker points in the editor.

## 2. No more invisible "ghost collider" at the spawn point

**The bug:** after Test Play, looking toward the spawn point inside a big
enclosure made the camera freak out — but only in a player-sized area.
That was the CharacterRoot marker: invisible during play, but if its
CanCollide flag was ever on (older saves, or toggled in the properties
panel), it became a hidden player-sized wall that shoved the camera (and
the character) around.

**The fix (four layers):**
- The CharacterRoot can never be a physics body during play — even with
  CanCollide forced on.
- It's excluded from camera collision and touch detection too.
- Opening a project automatically repairs an old root with CanCollide on.
- The CanCollide checkbox in the properties panel is disabled for the
  CharacterRoot (it's the hitbox *marker* — the real hitbox is built from
  it, it never collides itself).

## 3. Roblox-style loading screen for games

Joining a game now shows a proper loading screen — same style as the app's
launch splash (dark studio grid, floating particles, spinning cube,
sliding progress bar):

> **Loading \<game name\>**
> By \<creator\>

It stays up while the world mounts and physics stages (with a minimum
display time so small games get the moment too), then fades out.

## 4. Better mobile controls — joystick OR d-pad, plus SPRINT

- New **analog thumb stick** (default): the further you push, the faster
  you walk — like modern mobile games.
- The classic **D-Pad** is still there if you prefer it.
- Switch between them in **Settings → Mobile Controls** or in the game's
  own **Settings menu** (applies instantly, even mid-game).
- New **SPRINT** button (hold to sprint) next to JUMP on touch devices.

## 5. Right-click never shows the browser menu

The WebView's right-click menu (Back / Refresh / Save as / Print /
Inspect...) is now completely disabled everywhere in the app — lobby,
studio, games — not just inside the game viewports. Right-click is a
camera control, like in any real game.

## 6. Test Play: one button, one behavior, no noise

- The **"Playing - Physics active, unanchored parts respond to gravity"**
  pill at the top of the studio is gone.
- Every Test button (the Test tab, the Home tab, and the floating Test
  Play button in the create flow) now does the SAME thing: runs your game
  **inside the studio** with the character and physics — the editor never
  closes, Stop is one click away, and the Output console keeps streaming.
- The old physics-only "Play" mode was retired — "make the test run do
  the same thing as test play" 🫡.

## 7. Version 1.0 PreRelease

The app now identifies as **1.0 PreRelease** (splash screen, Settings →
About, studio status bar). Internally the package version is 1.0.0, which
is also what the server's version gate now expects.

> ⚠️ **Deploy server v1.4.3 together with this client** — its version
> gate now accepts 1.0.0 clients (older deployed servers still require
> "13.x" and would show the new client an "Update Required" screen).

## 8. Windowed

The app always opens as a normal windowed window (1280×800, resizable) —
never maximized, never fullscreen, including when a game loads.

## 9. Settings cleanup

The **Admin Tools / database backup** card was removed from Settings
(admin features live in the Admin view).

---

## 📦 The exe — coming next

The packaged Windows builds are the very next step (not in this zip):

- **WeildBuild-1.0-PreRelease-Setup.exe** — the NSIS installer
  (shortcuts, WebView2 bootstrap if missing, uninstaller).
- **WeildBuild.exe** — a portable single-file build (Windows 10+ with the
  WebView2 runtime, which is preinstalled on most up-to-date systems).

Both will be built from this exact source with the official server URLs
baked in (`https://weildbuild-server.onrender.com`) — so everything you
test in this zip behaves exactly the same in the exe.

**Reminder for the server:** deploy `weildbuild-server-v1.4.3.zip` (full
repo replacement, same as before). The only change is the version gate
(minimum/latest = 1.0.0) and the health endpoint version stamps.
