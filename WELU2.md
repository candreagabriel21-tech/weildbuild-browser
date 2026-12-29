# WeLua 2

Lua for WeildBuild, rebuilt around a small sandboxed kernel.

## Install
WeLua 2 is part of the app (no patch step).

1. `npm install`, then `npm run dev` and open `/welu2`.
2. In the studio, Code > New script adds a game script; Test Play runs it in the sandbox.
3. `node scripts/welu2-test.js` runs the scene and attack tests.
4. `node scripts/welu2-sandbox-test.js` runs the real host, gate and sandbox in worker threads.
5. `node scripts/welu2-playground.js` rebuilds the one-file playground.

## Learn it
```lua
local box = wb.box(nil, 2, 2, 2, "#ff5a4d", 0, 1, 0)   -- parent, size, colour, position
wb.env({ sky = "#8cc8ff" })
wb.camera(0, 4, 12,  0, 1, 0,  50)                     -- from, look at, field of view
wb.onUpdate(function(dt, t) box:rot(0, t, 0) end)
wb.hud.button("jump", { text = "Jump", x = 0.5, y = 0.9, bg = "#ffbf1f", color = "#17233b" })
wb.on("click:jump", function()
  box:pos(0, 3, 0)
  wb.wait(0.5)
  box:pos(0, 1, 0)
end)
```

| Area | Calls |
|---|---|
| Shapes | `wb.box`, `wb.group`, `wb.mesh(parent, wb.geo(kind, numbers, jitter), wb.mat(color, opts))` |
| Kinds | box, cyl, sphere, torus, dodeca, icosa, plane, lathe, extrude, tris (any triangle mesh) |
| Nodes | `:pos` `:rot` `:size` `:show` `:setParent` `:remove` |
| Look | `wb.env`, `wb.texture`, `wb.sprite`, `wb.light` |
| Screen | `wb.hud.text/button/bar/panel/image/set/clear` |
| Time | `wb.onUpdate`, `wb.on`, `wb.start`, `wb.wait`, `wb.every`, `wb.after` |
| Input | `wb.input.px/py/keys/w/h`, `wb.on("key:e", fn)` |
| Code | `use("module")` |

A new feature is normally a new `.lua` module. The engine changes only when
scripts need a new power from the browser (sound, networking, saving).

## Security model
1. The language has no DOM, network, file or `load` access.
2. Scripts run in a Web Worker with network APIs removed.
3. Everything a script draws is a plain-data op, checked in `protocol.ts`.
4. HUD text uses `textContent`; scripts cannot create input fields.
5. Limits on steps, strings, tables, tasks, ops, nodes; a watchdog kills hangs.

Known limits, to handle before opening this to all creators:
- Total memory is not capped. A script keeping many large strings could exhaust the tab.
- A script could still draw misleading text. Label creator content and allow reports.
- When you add networking or saving, treat every value from a script as hostile,
  enforce quotas on the server, and reconsider what key events a script receives.
- The pattern matcher does not count steps; only the watchdog stops a pathological pattern.
- This has not had an independent security audit.

## Sandbox (all Test Plays and games)
Script code never runs on the page or in the game server's main logic.

    game  <-- gate.ts (allow-list) <--  sandbox: runtime-core + interpreter + a COPY of the game

Browser: a Web Worker with network access removed. Server: a worker thread with no
environment variables and a memory cap. A hung sandbox is terminated. There is no unsandboxed fallback.

Behaviour differences: changes reach the game about a frame later, and `wb.giveItem` returns true even for unknown items.

## Using it
- `wb.*` does everything `welu.*` did. `welu` still works.
- `wb.input.keys.w`, `wb.input.px/py/down`: keyboard and mouse.
- `wb.save(name, value)` / `wb.load(name)`: saved in this player's browser. Not saved on the server.
- `wb.box` / `wb.mesh` are decoration with no collision; `wb.create` makes solid parts.
- `use("name")` loads a library or a game script.

## Not done yet
- Script-to-script multiplayer messages and server-side saving.
- Collision for custom meshes, custom sounds.
- A browser worker cannot have its memory capped.
- A Node worker shares the server process. For hostile public creators, move sandboxes into a separate locked-down process or container.
- No independent security audit.

After editing a library in `public/welu2`, run `node scripts/welu2-libs.js`.
Tests: `node scripts/welu2-sandbox-test.js` and `node scripts/welu2-test.js`.

## Rules for code that runs in the sandbox worker
`runtime-core.ts`, `sandbox/*.ts`, `welu2/studio.ts` and the interpreter run inside a
worker, where there is no `window` or `document`. Do not guard with `typeof window`:
the browser bundler folds that to "always true" in app builds, so the guard is deleted
and the worker crashes. Use `hostWindow()` from `sandbox/env.ts` (it returns `null` in a
worker). `welu2-sandbox-test.js` fails if a `typeof window` guard comes back.
Keep `browser/src/lib/welu*` and `server/engine/welu*` identical; the server bundles its own copy.
