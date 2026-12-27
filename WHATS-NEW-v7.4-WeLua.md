# WeildBuild v7.4 - WeLua + Player Inventory (pass 29)

## 1. WeLua - real Lua scripting ("code with actual code")

WeildCode blocks stay, and a brand-new **WeLua** system sits beside them:
a full Lua 5.4-flavoured language, implemented in-house (no external
engine), sandboxed and verified against real Lua 5.4 (55/55 tests,
including Lua pattern matching with `gsub`/`gmatch`/`find`).

**Where:** Code dialog → **WeLua** tab (next to Object / Game rules).
Script list + real code editor with line numbers, live syntax checking,
API reference panel and pasteable examples.

**How it runs:** every script runs when the game starts (Test Play or a
published game). Scripts are threads - `welu.wait(1)` pauses ONE script
without freezing the game. Infinite loops are auto-killed by a budget.

**API (see the editor's API panel):**
- Events: `welu.onStart/onTick/onTimer/onClick/onTouch/onDestroy/onKey/onChat/onPlayerJoin/onPlayerLeave/onPlayerDied/onPlayerDamaged/onItemUsed/onItemEquipped/onItemUnequipped/onGrabbed/onDropped`
- Parts: `welu.find/findAll/allParts/create`, part handles with readable/writable `name/position/size/rotation/color/material/transparency/anchored/canCollide/visible` plus methods (`destroy, clone, applyForce, applyImpulse, catchFire, light, smoke, weld, breakJoints…`)
- Player: `welu.player.name/position/health/maxHealth/speed`, `teleport/damage/heal/kill/respawn/giveItem/removeItem`
- World: `explode`, `gravity`, `timeOfDay`, `weather`, `camera.setPosition/setYaw/setPitch`, `sound`, `message`, `getVar/setVar`
- Items: `giveItem/removeItem/dropItem/inventoryNames`
- Full Lua stdlib: `string` (with real Lua patterns), `table`, `math`, `pcall`, `pairs`, `metatables`, …

Files: `src/lib/welu/` (lexer, parser, interpreter, runtime),
`src/components/studio/WeluCodeEditor.tsx`, tests in `scripts/test-welu.ts`.

## 2. Player inventory (grab / hold / use / drop)

- **Editor:** right-click a part or group in the Explorer → **Send to
  Inventory**. Items live in the **Player ▸ Inventory** folder (spawn
  them back with the ⚡spawn button). Saved with the project.
- **Play mode:** the project inventory is every player's starter pack.
  - **Item bar:** 4 slots at the bottom, each showing the item's NAME
    and a live **3D preview** (Tower-Sword-Fight-style).
  - **Select:** click a slot (or keys **1–4**) - the player HOLDS the
    item (rendered in the hand, arm raised Roblox-style).
  - **Click the selected slot again → deselects** it.
  - **Use:** left-click (or the Use flow) - the player's **arm swings**
    and the item's `when_used` rules fire.
  - **More than 4 items:** a small expand button (same style) opens the
    **backpack** - drag & drop items into the bar (Roblox-style), plus a
    per-item "drop" action.
  - **Grab (E):** pulls the part/group under your cursor into the
    inventory (fires `when_grabbed`).
  - **Drop (Q):** places the held item back into the world in front of
    you (fires `when_dropped`).
- Equipped items spawn hidden rule-host parts, so their rules run with a
  real part context.

Files: `src/lib/player-inventory.ts`, `PlayerInventoryHud.tsx`,
`HeldInventoryItem.tsx`, store actions in `studio-store.ts`
(`sendObjectToInventory`, `spawnInventoryItem`, `setHotbarItem`, …).

## 3. New rules (triggers + actions)

New triggers: `when_used`, `when_equipped`, `when_unequipped`,
`when_grabbed`, `when_dropped`, `on_key_pressed` (part + game rules).

New actions: `give_item`, `remove_item`, `drop_item`, `set_gravity`,
`set_time_of_day`, `set_weather`, `weld_parts`, `break_joints`,
`apply_impulse`, `set_visible`.

## 4. WeildCode bug fixes

- **Part-level `on_timer` rules never fired** - they are now scheduled
  at engine start (game-level ones already were).
- **Rules fired in EDIT mode** (delete/property-change) - the engine now
  guards with `isRunning`, so editing never runs rules.
- **The 7 camera actions were placeholders** - now wired: the four
  behaviour flags write worldSettings; `camera_position/yaw/pitch`
  drive a one-shot camera bridge in play mode.
- Consistent name lookup (`tell_object` etc. now use the first match,
  like `findPartByName`).

## 5. Verification

- `tsc --noEmit` clean; `npx tsx scripts/test-welu.ts` → 55/55 passing
  (semantics checked against real Lua 5.4 via liblua).
- Known not-yet-done: `welu.wait()` cannot be used inside `pcall`,
  metamethods, `table.sort` comparators or `gsub` replacements (the
  editor status bar and error messages say so); multiplayer server mode
  still expects the gamehost to drive rules/scripts remotely.
