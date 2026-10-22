# What's New in WeildBuild 1.0.1

This is a fix round for the 1.0 PreRelease - everything you reported, plus a few things you'll discover below. Same install steps as always: extract the zip into a normal folder (not OneDrive), run `npm install`, then `npm run desktop:dev`.

## Test Play is full screen again (the old one!)
Test Play once again launches your creation as a REAL game - the editor unmounts, the full-screen game player takes over with the loading screen, HUD, chat and mobile controls, exactly like a published game. An amber **TEST PLAY** bar sits at the top with a **Back** button that returns you to the studio with your work-in-progress intact (joints, terrain, WeildCode rules - everything).

**Test Run** (the other button, in the Home tab) is the quick physics-only preview inside the editor canvas, with the "Playing - Physics active" pill. Two buttons, two jobs - just like v13.11.

## The loading screen, fixed for real
Three problems, three fixes:

1. **"It tries to resize"** - the loading screen now has an opaque base layer that covers the window from the very first frame. The 3D canvas mounting underneath (which starts small and snaps to full size) is completely hidden - that snap is what you were seeing.
2. **"The cube doesn't move - it's a square"** - two causes, both fixed:
   - the cube now spins on its own GPU layer, so even while a huge map is mounting the animation never freezes;
   - if you have **Animations turned OFF** in Settings, the loading screen used to be caught by the "disable all animations" switch and the cube froze into a static square. The loading screen is now exempt from that switch - the cube is a progress indicator, not decoration, and it always spins.
3. **"No fade"** - the screen now fades IN when it appears and fades OUT when the world is ready. The fade-out also can't be "skipped" anymore: on heavy maps the screen used to vanish instantly (a timer fired before the fade could even start) - now the screen waits for the fade to actually finish before it goes away.

## The wedge has a REAL hitbox - and you can walk up it
The wedge's collider is now its true triangular-prism shape (the slope is a slope, not an invisible wall). And we found the real reason characters couldn't walk up wedges - a bug in the physics engine's cylinder collision: the invisible "sled" at the character's feet was a cylinder, and cylinder-vs-wedge contacts silently fail, letting the character sink into the slope and jam. The sled is now a sphere (which the physics engine handles perfectly) - you walk up wedges smoothly, and you also slide over ramps and small ledges better than before.

## The bottom zoom bar is just a slider now
The cluster at the bottom-middle of the screen is now a single, better zoom slider - no WASD/Arrows toggle (it did nothing - arrow keys always work alongside WASD), no extra jump button (Space and the mobile JUMP button already exist). Desktop and mobile players both get the slider.

## Jump cooldown
You can jump once per second, maximum - on keyboard and on mobile. No more bunny-hopping.

## Remove unwanted accounts (Admin tab)
The Admin tab now has a **Delete this account** action (with a type-the-username confirmation) that permanently removes an account and every trace of it - sessions, games, DMs, friend entries, everything. To clean up accounts like `test`, `Test`, `Kael1`, `Kael`, `ZZdiag_join1`: open **Admin**, search the name, expand the row, and delete. (Those accounts came from early server-connection diagnostics - sorry about that!)

## Mobile controls: choose how games start
Settings > Mobile Controls now has a **When Joining a Game** option:
- **Auto** (default) - on-screen controls appear only on touch devices,
- **Always On** - every game starts with the joystick/d-pad,
- **Always Off** - never.

## Everything else
- Server v1.4.4 goes with this build (deploy it together) - it adds the account-deletion endpoint above, plus moderation (warn/ban/unban) and sleeping-game-host wake-up so joining a game doesn't fail while the server wakes.
- Zero-regression check: the full 48-point end-to-end suite passed (loading screen fades, Test Play/Run, zoom slider, jump cooldown, wedge walk-up, admin deletion, mobile settings, zero page errors).
