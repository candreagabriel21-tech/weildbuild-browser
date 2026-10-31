# WeildBuild v7 — The Code Update (platform 1.1.0 / server 1.10.0)

The whole "code" system is ours now — plus the rules engine you asked for.

## The Code editor (rebuilt from scratch — goodbye Google Blockly)
- **In-house block editor** in the studio's look (dark panels, category
  colors, Roblox-style vertical stacks). No Blockly, no its bugs, no more
  "Google style" fighting the platform.
- **Events start rules** (click one on the left), **action blocks stack
  under them** — drag & drop between rules and into If/Else, or use the
  ↑ ↓ ⧉ 🗑 buttons on every block.
- Old rules open unchanged (the editor edits the same JSON the engine
  runs). Advanced text rules are kept as-is.
- Custom rules: click any block in a rule, then Custom → Save. Your saved
  rules live in the Custom category (same device storage as before).

## New rules (the ones you asked for)
- **If / Else** with fully customizable conditions — each side can be a
  number, text, a variable, a **player stat (health / max health / speed /
  username)** or a **part property (x/y/z, size, anchored, canCollide,
  color, material, name, mass)**, compared with = ≠ < > ≤ ≥ or "contains".
- **When a player takes damage** + **When a player dies** (game rules,
  with an optional "only this player" filter). Void deaths count.
- **Modify property**: anchored, canCollide, transparency, reflectance,
  friction, elasticity, density, color, material, name — on this part or
  a named part.
- **Set player speed** (10.8 is the default) + speed as a readable value
  in conditions and $(speed) text. Health works the same way.
- **Set spawn point** for this player / all players / a named player — a
  position or next to a part (top / bottom / sides / center + offset).
- **Respawn player** — back to (their) spawn at full health, no death.
- **Target selectors on player commands**: "This player / All players /
  A specific player (name)" on kill, heal, damage, set health, teleport,
  speed, spawn, respawn and print message. *"If a player says the magic
  word, all players die"* is now two blocks.
- **Targeted messages**: Print message with a target shows on THOSE
  players' screens only (a private channel, never broadcast).
- **$(variable) in ANY text**: "Score: $(score)" shows the live value.
  Built-ins: $(username), $(health), $(maxHealth), $(speed). Unknown
  names stay untouched.
- **Relative to another part**: Move, Create part and Teleport can
  position relative to a named part's CURRENT position (platforms that
  follow anchors), or absolute world coordinates.

## The "some commands skip" bugs — found and fixed (with tests)
1. A **wait inside repeat / if / tell-object children** resumed at the
   wrong level — every action after it silently skipped. Fixed (waits
   now remember their exact stack).
2. **repeat every** re-ran the WHOLE rule every interval (extra prints,
   double kills) and ignored its max on part rules. Fixed: only the
   block's children re-run, and the max is honored.
3. **A timer on a GAME rule never fired** (only part timers were ever
   scheduled). Fixed.
4. Two waits at the same spot in different blocks overwrote each other.
   Fixed (unique wait slots).

## Netcode (your flipped architecture, finished)
- Client-authoritative play stays (the "AWESOME!" model): each client
  simulates its own character — instant input, zero corrections, zero
  rubberbanding. The server keeps its self-correcting kinematic body per
  player (parts vs. players physics keeps working) and owns only the
  LIFE state (hp, death, teleports, speed, spawns).
- **Reports now run at 40 Hz (every 0.025 s)** as you requested — remote
  players and server-side collisions are that much fresher.
- Rule speed/spawn/respawn/damage state is per-player on the server and
  relays to exactly the right clients.

## The auth card fix
- The in-game "join the fun" sign-in/signup card (AuthScreen) now matches
  the new landing design: wb-card look, no blocky logo, text logo h-16,
  tight spacing, guest side-door, password eye button.

## Test suite
- `test:code-editor` — every one of the 47 actions + 17 triggers has a
  palette home and builds with complete defaults (nothing can be skipped
  again).
- `test:rules-v7` — 12 sections: if/else, operands, modify property,
  $(var), speed/spawn/respawn, targets, damage/died events,
  relative-to-part, and all four skip-bug regressions.
- Server suites (world-runtime, death/respawn, player collisions, netcode
  E2E) + the studio E2E smoke of the new editor: all green.
