# WeildBuild v13.13, What's New

This update is the Tower Sword Fight pass 5: the grappling hook's
lifetime is fixed, the NPCs fight smarter, the sword is 2x bigger, and
there's a kill counter.

---

## 1. The grappling hook behaves like a tool now

Three fixes to the hook, all from your reports:

- **The rope no longer hangs around forever.** The bug: a hook that
  caught a wall had its lifetime quietly REBILLED to 30 seconds, so
  the rope sat there half a minute. The rebill is gone - a hook ALWAYS
  decays exactly 10 seconds after it was fired, attached or not.
- **Putting it away deletes the hook instantly.** Switch to any other
  tool (or re-fire) and the live hook plus its rope vanish that frame.
- **The cooldown is 11 seconds**, as before.

## 2. The NPCs fight like pros

- **They favor the bazooka.** It's their default ranged tool from
  10-70 studs; the hook is reserved for long shots where a surface
  will actually catch it.
- **They close in while shooting.** No more standing at range - they
  walk (and pathfind) toward you while firing.
- **Their shots lead your movement**, and their hooks only fire when
  an anchor cast finds something for the hook to bite.
- **They dodge your rockets** (sidestep + jump off the flight line) and
  **walk toward your flying hook**.
- **They sprint** on open straightaways when you're far, **jump more
  often**, and when you swing your sword they **hop and circle you**
  just outside the blade.
- There are **6 of them now** (was 5).

## 3. The sword is 2x bigger

Every sword in the game - yours and the NPCs' - is 2x the size, and
the hotbar preview zooms onto the blade itself.

## 4. KILLS counter + notices at the left middle

The HUD now shows **KILLS** at the left middle of the screen, with the
spawn-protection (SHIELD) and respawn notices stacked under it.
