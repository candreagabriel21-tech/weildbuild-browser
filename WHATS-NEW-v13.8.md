# WeildBuild v13.8 — "It Actually Works" Update

This one goes out to the bug report that read like a to-do list from a
detective novel. Every single item on it is fixed, plus the two movement
tweaks you asked for. Same install routine as always — full instructions
are in README-DESKTOP.md.

## 1. Selecting body parts no longer teleports them
The ~3-stud jump when you clicked a body part is gone for good. The cause:
gizmos used to grab the part's group *inside* the character rig, so every
move/snap calculation had to mentally subtract the rig's position — and
several code paths forgot. Now every body part gets an invisible
world-space stand-in at the scene root that the gizmo drives, and the
character follows it perfectly. Rotating the CharacterRoot now also turns
the preview body, and parts with stored rotations render exactly as they'll
behave — what you see is what you get, selected or not.

## 2. You stop when you STOP (obby-safe)
Releasing W used to let you glide ~2.5 studs — instant obby heartbreak.
Stopping is now ~12x snappier than accelerating: you halt in about a
tenth of a second (under half a stud), with a hard dead-zone kill for the
last bit of creep. You still keep momentum in the air for proper jumps,
exactly like classic obby games.

## 3. The death effect: EXPLOSION
The tip-over animation is retired. When you die now, the character
instantly bursts into its actual body parts plus a spray of gibs — they
fly, spin, and fade — while the scream plays **40% louder** and an
explosion booms underneath it. All character animation (walk swing,
squash & stretch, footsteps) is fully cancelled during the death, then
you respawn clean at the spawn point.

## 4. Multi-select works (Shift-click AND Ctrl-click)
You could never select two parts at once — here's why: every left click
secretly fired TWICE (a press event and a click event), so shift-click
added a part to your selection and immediately removed it again. Both
the editor viewport and the Explorer now support Shift-click and
Ctrl-click to build selections, and plain click still picks just one.

## 5. The Model tab tools finally work
With multi-select alive, the tools that need it work too. Weld, Motor and
Rope chain across your whole selection, and the Model tab tools operate on
everything you've selected.

## 6. Weld actually WELDS
Two things were broken: the Weld button only welded parts that *overlapped*
(faces merely touching didn't count), and — the big one — joints were
stored in the project but never turned into real physics constraints, so
welded objects just... fell apart. Now:
- Select 2+ parts → Weld → they're joined (no touching required)
- One part selected → auto-welds to everything it touches
- In play, joints become real physics: Weld = rigid lock (parts stick),
  Motor = spinning hinge, Rope = distance link. Anchored + loose parts
  welded together properly hang in mid-air.

## 7. "When clicked" fires once — left AND right
Same double-fire bug as #4: left clicks triggered click rules twice, right
clicks once. Now a click is a click, whichever button you use.

## 8. Loading published games works in the desktop app
The "Published" dialog fetched games from a relative `/api` URL — fine in a
browser, dead on arrival in the desktop app (there's no local server, so it
always said "Failed to fetch"). It now talks to the real Main Server with
your session token, exactly like the rest of the app.

## For the curious
- Verified end-to-end: 14/14 new checks, 31/31 v13.7 checks, and 22/23
  legacy checks green (the one "failure" tests a v13.6-era Explorer node
  that v13.7 intentionally replaced with the real CharacterRoot part).
- The movement stop is tuned so a full-speed release travels under half a
  stud on the ground while airborne momentum is preserved for jumps.

**Happy building — and enjoy the confetti.** 🎇
