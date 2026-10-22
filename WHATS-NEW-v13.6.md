# What's New in WeildBuild v13.6

This update fixes the biggest "how the game actually behaves" problems you
reported. The short version: **your character is now a real physics object**,
the fake ground is gone, the sky follows you, and the editor is smoother.

---

## 1. The fake ground bug - FIXED

**What was wrong:** The ground your character stood on wasn't really the
baseplate. It was a special flat surface that only the player used. That's
why it stayed flat even when you rotated the baseplate, and why it was still
there even when you deleted the baseplate. Balls and other physics objects
used the REAL baseplate (that's why balls rolled down a tilted baseplate but
you didn't).

**What's new:** Your character now collides with the world using the same
physics engine as every other object. Delete the baseplate and you fall into
the void (and respawn). Rotate the baseplate and it's a real hill - you stand
on the slope, slide down it, everything behaves like the balls do.

## 2. CharacterRoot - your character's new hitbox

Your character's physics is now an **invisible box** - about as wide and
thick as the torso, and as tall as the whole character - with a **rounded
(cylindrical) bottom at the feet** so it slides smoothly up ramps and over
small ledges instead of getting stuck on corners.

You can see it in the Explorer: **Player > Character > CharacterRoot**.
It's built-in (locked - it can't be deleted). The visible body (head, arms,
legs) simply follows the CharacterRoot wherever physics takes it.

Because it's a real physics body:
- You collide correctly with rotated and resized objects.
- Objects can push you, and you can push objects.
- Walls, ceilings, and ramps all behave physically.

## 3. Objects that fall into the void are deleted (like Roblox)

During gameplay, any loose (unanchored) part that falls below the world gets
removed - just like Roblox. When you press Stop, everything comes back
exactly as it was in the editor, so nothing is ever lost while testing.

## 4. The sky follows you now

You can no longer walk out of the skybox sphere. The sky dome, clouds, sun,
and moon all stay around you as you play, always at the same distance - walk
500 units away and the sky comes with you.

## 5. Loading screen when you Test Play or join a game

Test Play and joining a published game now show the same kind of loading
screen the editor uses when opening a big map. Objects appear in smooth
batches, and the screen also waits for the physics world to finish building
("Preparing physics...") - so nothing pops in late or causes a lag spike
right after the screen fades.

Bonus: **Test Play now runs in the real game engine** (the same one published
games use) instead of a simpler in-editor preview. You get the follow camera,
the HUD, and identical behavior to what players will experience. The editor
panels and the Stop button stay where they always were.

## 6. Smoother editor - moving, rotating, and resizing lag - FIXED

Two things caused lag when dragging objects on big maps:
1. Every drag saved an "undo" copy of the ENTIRE world every fraction of a
   second. Now the whole drag saves ONE undo entry (at the moment you grab
   the object) - which is also how undo should behave.
2. The Explorer list re-rendered its thousands of rows on every single drag
   frame. Now it only re-renders when the list itself actually changes
   (something added, removed, or renamed).

## 7. Distant and hidden objects are unloaded in gameplay too

While playing, far-away objects stop rendering (same as the editor), AND
objects that are completely hidden behind other objects stop rendering too.
Faces pointing away from the camera were already skipped automatically. All
of this makes big maps run smoother while you play.

## 8. F to Focus - now it actually works

The F key did nothing except print a message. Now pressing F smoothly moves
the camera to frame your selected object (like Roblox Studio's F key).

## 9. Click to place new objects

When you pick a part from the Part menu (Block, Sphere, Wedge, Cylinder,
Spawn), a soft ghost preview follows your mouse over surfaces in the 3D
view. Click to place it exactly there - resting on the surface you clicked.
Press Esc (or right-click) to cancel. No more parts popping up in the middle
of the baseplate.

## 10. Alt deselects

Pressing the Alt key deselects whatever you have selected.

## 11. Lights spread naturally now

Light effects (and fire light) had two problems: the glow died out almost
immediately with distance (a "squared" falloff), and the light floated above
the part instead of coming from it. Now the light comes from the part's
center and fades gently across its whole range - a natural, even spread in
every direction, like Roblox's PointLight.

## 12. Snapping toggle repaired

Toggling Snap off and back on from the View tab now always works, and we
added a safety net: if a broken grid size (from an old save) ever produces
an invalid position (NaN), the part silently keeps its last good position
instead of vanishing. No pop-ups, no warnings - clean and professional.

## 13. New project defaults

- The **Baseplate** now spawns at exactly **0, 0, 0**.
- The **Spawn** now spawns at exactly **0, 0.5, 0** - resting right on the
  baseplate's surface.

---

## For the technically curious

- The character hitbox (CharacterRoot) is a cannon-es rigid body: a box
  (0.88 wide, 2.4 tall) plus a cylinder sled (0.5 tall) at the feet, with
  rotation locked, frictionless contacts, and a short downward ray for the
  grounded check.
- Void line: 30 units under the lowest part of the map, never higher than
  y = -50. Loose parts below it are removed during play; the player respawns.
- Physics worlds with more than 300 parts are built in batches of 300 per
  frame while the loading screen is up.
- The sky follow group retargets the sun/moon directional lights to the
  group itself, so light direction and shadows stay correct as you walk.
- 50 end-to-end tests passed on the real 5,801-part city map: 27 regression
  tests (everything from v13.4/v13.5 still works) + 23 new v13.6 tests.

## Install / update

1. Extract the zip into a folder that is NOT inside OneDrive.
2. Open a terminal in that folder and run `npm install` (first time only).
3. Run `npm run desktop:dev` to start the app.

If you moved the folder from another machine, delete `src-tauri/target`
before starting.
