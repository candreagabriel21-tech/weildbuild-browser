# WeildBuild v7.4.1 - WeLua multiplayer + wait() everywhere

Follow-up to v7.4 (WeLua + player inventory). Three asks: fix the
known limits, make code run for everyone in multiplayer, run
player-only code on the player's own machine - and shrink the
deliverable.

## 1. welu.wait() now works EVERYWHERE

The interpreter's suspending natives now thread resume values through
nested generators, so `welu.wait()` (and any suspending call chain)
works inside:

- **pcall / xpcall** - `local ok, v = pcall(function() welu.wait(1) ... end)`
- **table.sort comparators**
- **string.gsub function/table replacements** (and gsub's replacement
  table now honours `__index`)
- **`__index` / `__newindex` / `__call` / `__pairs` metamethods**
  (the interpreter's expression/assignment paths use new generator
  versions, `getIndexGen` / `setIndexGen`)

The only remaining sync-only spot is `__tostring` (inside
tostring/print) - it errors clearly if a wait is attempted there.
Tests: `npx tsx scripts/test-welu.ts` → **63/63 passing** (8 new
suspend-context tests).

## 2. Code runs for EVERYONE (server-authoritative multiplayer)

The gamehost now runs WeLua with full world authority:

- `server/src/gamehost/runtime/world-runtime.ts` starts/stops the
  WeLua runtime with the rules engine and dispatches every event to
  it: player join/leave, clicks, all three touch kinds, chat,
  damage and death.
- World changes from scripts (create/destroy/move parts, weather,
  gravity, explosions, effects…) apply on the gamehost and stream to
  every player through the existing snapshot machinery.
- Player-targeting script calls (`welu.player:kill()`, `:damage()`,
  `:teleport()`, `:heal()`, `:respawn()`, `health=`/`speed=` writes)
  go through the SAME per-player effect queue the block rules use
  (`weildCodeEngine.queuePlayerEffect`, now public) - the gamehost
  applies each to the right player. Events carry their acting player
  so "the player who touched it" routes correctly.
- Chat events now also fire locally on the sender's machine (and the
  gamehost fires them for everyone) - `onChat` rules/scripts work in
  multiplayer AND singleplayer.
- Part destruction now notifies the WeLua runtime (`onDestroy` fires
  from `removeObject`, same as the rule engine).

## 3. Player-only code runs on the PLAYER'S machine

Clients in server-authoritative multiplayer now start the WeLua
runtime in **player-local mode** (`setWorldAuthority(false)`):

- `welu.player:*` calls, messages, sounds, camera, items and the
  hotbar run on the player's own client with ZERO latency -
  "kill this player" executes instantly where that player is.
- World writes are gated off on clients (the server owns the world),
  so scripts can run everywhere without fighting the state stream.
- Local clicks fire locally too (instant feedback), while the server
  runs the authoritative copy of the same script.
- The item bar / inventory (grab with E, drop with Q, use, backpack)
  now also starts on multiplayer clients.

Singleplayer / Test Play behaviour is unchanged (full authority).

## 4. Server engine sync

`server/engine/` re-syncs from `platform/src/lib` on every build
(the bundler does it), so the gamehost runs the same WeLua code as
clients. The vendored copies (for standalone deploys) are updated
too. The gamehost bundle builds clean: 5.3 MB,
`node scripts/build-world-runtime.mjs`.

## 5. Storage - the zip is now tiny

The deliverable zip contains SOURCE ONLY (~a few MB): run
`npm ci` inside `platform/` (and `server/` if you deploy it) to
restore dependencies. `node_modules`, `.next`, build output and
backup files are excluded. Nothing was minified - all source stays
editable.

## Verification

- Platform: `tsc --noEmit` clean; 63/63 WeLua tests pass.
- Server: `npm ci` + `node scripts/build-world-runtime.mjs` → bundle
  builds clean with all WeLua wiring included (21 weluRuntime refs).
