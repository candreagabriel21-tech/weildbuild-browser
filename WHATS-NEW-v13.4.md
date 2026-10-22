# What's new in WeildBuild v13.4 — the BIG performance update

This update fixes the six things you reported after loading the city map, in
plain words: slow loading, slow Test Play, the janky Resize tool, scripts that
didn't work, the missing loading screen, and the "WeildCreate" text in the
top bar. Everything below was tested with your actual 5,801-part city map.

---

## 1. Big maps now load smoothly (no more giant freeze)

**What was wrong before:** When you opened the city map, WeildBuild tried to
put all 5,801 parts on screen in one single go. The app froze for several
seconds, then everything appeared at once.

**What happens now:** Parts appear in small batches of about 250 per frame,
like pouring water into a glass instead of dropping a block of ice in. While
that happens you see a **loading screen** with a spinner, a progress bar, and
a live counter like "2,500 / 5,801 objects". The app stays responsive the
whole time - you can move your mouse, nothing is frozen.

**Also:** small projects (under 300 parts) still load instantly, same as
before - the loading screen only appears when it's actually needed.

## 2. The editor runs much faster (distance culling + shadow diet)

**What was wrong before:** Every part in the world was drawn every frame, and
EVERY part also cast a shadow every frame - even parts far away behind you.
With the city map that meant 5,801 shadow calculations per frame that you
could never even see.

**What happens now:**
- Parts farther than 320 units from the camera stop being drawn until you
  get closer or look toward them (the baseplate is never hidden).
- Parts farther than 90 units stop casting shadows. Shadows only look good
  up close anyway, so you lose nothing visible.
- These checks run 5 times per second and only when the camera actually
  moved - so they cost almost nothing themselves.

**Bonus fix found during the work:** when you dragged a part or ran physics,
ALL 5,801 parts in the Explorer panel and the 3D view re-rendered every
single frame, even ones that didn't change. Now each part only updates when
IT changes. This alone makes dragging parts on the city map dramatically
smoother.

## 3. Test Play / Play mode performance FIXED (your newest report)

**What was wrong before (this is why playing the city was so slow):**
- The physics engine compared every part against every other part every
  frame: 5,801 parts = about 16.8 MILLION pair checks per frame. That alone
  dropped the game to single-digit FPS.
- All 2,155 loose (unanchored) parts in the city were simulated at once -
  even ones far away that you couldn't see.
- Every moving part wrote its new position into the app's memory store 60
  times per second, and each write re-rendered hundreds of on-screen parts.
- The character controller built a fresh list of all 5,801 parts every
  frame just to check "what is the player standing on".

**What happens now:**
- The physics engine sorts parts smartly (sweep-and-prune) so it only checks
  pairs that are actually near each other.
- Loose parts far from your character (more than 80 units) go to "sleep" -
  they stop simulating until you walk near them again. You can't see them
  moving anyway.
- Moving parts update their positions in ONE batched write instead of
  thousands of individual ones, and the 3D meshes move directly without
  waking up React at all.
- The character controller only looks at parts within a few steps of you.

**Plain result:** in our automated test with your full city map, play mode
now starts, runs physics, and the character walks - with the Stop button
cleanly restoring the world afterwards (25/25 automated checks passed).

## 4. Resize tool: reliable + opposite face stays put (like Roblox Studio)

**What was wrong before:** The Scale tool sometimes didn't work at all -
especially right after loading a big map, because the tool gave up waiting
for the part to appear after 200 milliseconds. And when it did work, it
resized from the CENTER, so the part grew in both directions at once.

**What happens now:** Select a part, pick the Scale tool, and you get SIX
handles - one on each face, like Roblox Studio:
- Grab a face and pull: THAT face moves. The opposite face stays exactly
  where it was. (Pull the top face up and the bottom stays on the ground.)
- The handles have a margin around thin parts, so even paper-thin walls are
  easy to grab.
- The tool now waits as long as needed for a part to appear on big maps -
  it never gives up early anymore.
- Grid snap (if enabled) now snaps the SIZE, so the anchored face still
  stays perfectly still.
- Multi-part group scaling still works exactly like before.

**Verified in the test:** dragging the top face of a 2x2x2 block made it
2x5x2, and the bottom face stayed locked at exactly the same height.

## 5. Scripts (WeildCode) actually run now

**What was wrong before:** "Most of them don't work at all" - you were right:
- "When touched by player" rules never fired, because the code was checking
  the wrong thing (it watched the character's own body parts instead of the
  world parts the character walks on).
- "Play sound" only printed a message in the console - no sound ever played.
- Rules could crash the editor when they triggered each other in a loop.

**What's fixed:**
- **when_touched** now fires the moment the player (or a loose part) touches
  a world part, once per touch, and re-arms when you step off.
- **when_destroyed** fires when a part is deleted - including every part
  inside a deleted group.
- **on_property_change** fires when a property (like color) actually
  changes - throttled to at most ~7 checks per second per property so
  dragging doesn't spam it.
- **when_clicked** works in play mode.
- **play_sound** now plays REAL sound: "boom" uses the actual explosion
  audio file, and click / pop / whoosh / chime / alert are each synthesized
  with a different waveform so they sound different. Volume in the rule
  works too.
- **Loop protection:** rules that trigger other rules are capped at a depth
  of 3, so a rule that deletes parts (which fires when_destroyed rules...)
  can never freeze the editor.

## 6. Loading screen + "weildcreate" text replaced with an FPS counter

- The old "WeildCreate" logo + text in the studio top bar is gone.
- In its place: a live **FPS counter** - green means smooth (50+), yellow
  means playable (30+), red means the app is struggling (below 30, and it
  pulses so you notice). This makes it easy to tell WHERE slowness comes
  from: if it drops while looking at a dense area, that's rendering; if it
  drops while things move, that's physics.

## 7. Editor audit - other hidden bugs found and fixed

While testing everything, we found and fixed these too:

- **Save was losing your work:** the "Save to computer" button only saved
  parts and joints - it silently threw away terrain, trees, water, global
  variables, physics settings, and world settings. It now saves the FULL
  project (and old files still load fine).
- **Undo was a memory bomb on big maps:** during play mode, physics wrote
  positions up to 60 times per second, and EVERY write saved a full copy of
  the whole world (3+ MB each on the city map). Undo is now disabled during
  play (play mode already restores itself when you press Stop) and rapid
  editor edits collapse into one undo step every 400 ms.
- **Move/Rotate gizmo could be missing:** if you selected a part right after
  loading a big map, the gizmo gave up after 200 ms and never appeared. It
  now keeps waiting patiently for as long as the part is selected.
- **Group delete now runs the destroy rules** on every part inside the group.
- **File names:** saved projects are now named "weildbuild-project.json"
  instead of "weildcreate-project.json".

---

## How to install

Same as always: delete your old WeildBuild folder (or keep it), extract the
zip into a folder OUTSIDE OneDrive (for example C:\Users\Gabriel\dev\WeildBuild),
open a terminal there, then:

```
npm install
npm run desktop:dev
```

If you moved the folder: delete the src-tauri\target folder first, then run
the commands above.

**The city map test:** Studio → File tab → Load → weildbuild_city_map.json.
You should see the loading screen with a progress bar, then the city - and
the FPS counter in the top bar should stay green or yellow while you work.
Then try the Test tab → Test Play and walk around with WASD.
