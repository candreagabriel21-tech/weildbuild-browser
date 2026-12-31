# WeildBuild - Complete Keyboard & Mouse Reference

Every keyboard shortcut and mouse control in the **Studio editor**, **Test Play**, and **live games**, as of v7.7 (pass 27.2). Fly up/down was changed from Space/Shift to **Page Up / Page Down / O / P** in this version.

---

## 1. Studio Editor - Camera (build viewport)

| Input | Action |
|---|---|
| `W` `A` `S` `D` | Fly forward / left / back / right (look direction) |
| `Arrow Keys` | Also fly - **except** with an object selected: Up/Down reorder the selection in the Explorer tree instead |
| `Page Up` or `O` | Fly **up** *(changed in v7.7 pass 27.2 - was Space)* |
| `Page Down` or `P` | Fly **down** *(changed in v7.7 pass 27.2 - was Shift)* |
| Left-drag (canvas) | Look around (drag up = look down) |
| Right-drag (canvas) | Pan left/right/up/down (screen-space) |
| Mouse wheel | Move forward / backward along the view |
| Touch | One finger = look; two-finger pinch = dolly |
| Click an axis ball (nav gizmo, bottom-right) | Turn the camera to look along that axis (position unchanged) |

## 2. Studio Editor - Tools & Objects

| Input | Action |
|---|---|
| `Q` | Select tool + clear selection |
| `E` | Move tool |
| `R` | Rotate tool |
| `S` | Scale tool |
| `G` (hold) | **Invert snapping** for the current drag only |
| `U` | Union mode |
| `F` | Focus/frame the selected object (one-shot glide) |
| `Alt` (tap) | Deselect all |
| `Enter` | Confirm Group/Union multi-select (when ≥ 2 parts selected) |
| `Escape` | Cancel placement → cancel Group/Union → close popup |
| `Delete` / `Backspace` | Delete selection (incl. trees/water), clear selection |
| `Ctrl+Z` | Undo |
| `Ctrl+Y` or `Ctrl+Shift+Z` | Redo |
| `Ctrl+C` | Copy |
| `Ctrl+X` | Cut |
| `Ctrl+V` | Paste |
| `Ctrl+D` | Duplicate |
| `Ctrl+S` / `Cmd+S` | Save draft (`/studio` and `/create`) |

### Mouse in the editor viewport
| Input | Action |
|---|---|
| Click a part | Select (`Shift/Ctrl/Cmd+click` = multi-select) |
| Double-click a selected part | Toggle it out of the multi-selection |
| Click empty space | Deselect (not during Group/Union mode) |
| Click with Delete tool active | Remove the object |
| Click in Group/Union mode | Toggle the part in/out of the group/union |
| Drag gizmo arrows/rings | Move/rotate (snapping applies - see below) |
| Drag a face handle (Scale tool) | Resize the part (snaps size to grid) |
| Click-to-place mode | Move = position ghost; **Left click** = place; **Right click / `Esc`** = cancel |
| Terrain tools | Pointer-down paints/plants; drag paints a stroke |

### Snapping (3D parts)
- **Toggle Snapping** button in the ribbon (magnet icon) turns grid snapping on/off.
- **Snap Unit** input = how many studs each step is. `0` or empty = no snapping. Type a value + `Enter`.
- Move snap = grid steps; Rotate snap = fixed **15°**; Scale/resize snaps the size.
- Hold `G` mid-drag to invert snapping temporarily.

## 3. Studio Editor - Explorer & Panels

| Input | Action |
|---|---|
| `ArrowUp` / `ArrowDown` (with selection) | Move selection up/down in the tree |
| `Ctrl/Cmd+A` (Explorer) | Select all parts |
| `Shift/Ctrl/Cmd + click` row | Multi-select in the tree |
| Search box: `Esc` | Clear search |
| Search box: `Enter` | Select first result |
| Right-click a part/group | Context menu → **Send to Inventory** |
| Click an Inventory item | Select it → shows rename + **hand grip editor with live 3D preview** (position/rotation/scale in hand) |
| Properties panel numeric fields: `Enter` | Commit value |
| WeLua code editor: `Tab` | Insert two spaces |

## 4. Studio Editor - StarterUI (2D elements)

| Input | Action |
|---|---|
| Click element | Select (Shift/Ctrl/Cmd = multi-select) |
| Drag body | Move (snaps to the grid when snapping is on - 1 stud = 10 design px) |
| Drag corner handle (bottom-right) | Resize (snaps when snapping is on) |
| Drag top handle (Rotate tool active) | Rotate - **15° steps while snapping is on**, or hold `Shift` for 15° steps with snapping off |
| `G` (hold) | Invert snapping mid-drag |
| `Delete` | Delete the element |
| Click element (Play mode) | Fires its click rules/scripts like a 3D part |

Text variables: a label containing `$name` or `$(name)` shows the live value - `$username`, `$hp`/`$health`, `$maxHealth`/`$maxhp`, `$speed`, the element's own variables, and global variables (e.g. `Money: $money`). Unknown names stay literal.

## 5. Test Play (editor playtest)

| Input | Action |
|---|---|
| `W` `A` `S` `D` / arrows | Move |
| `Space` | Jump (120 ms input buffer) |
| `Shift` (hold) | Sprint (1.7× speed + FOV kick) |
| `V` | Toggle first-person camera |
| Right-drag | Camera look |
| Mouse wheel | Zoom (≤ 2.2 = first person, ≥ 2.8 = exit first person) |
| `Escape` | Stop Test Play / Simulation, restore editor |
| `1` to `4` | Select/deselect hotbar slot |
| `E` | Grab the part/group under the cursor into the inventory |
| `Q` | Drop the held item |
| Left click | Use the held item (fires when_used / onItemUsed) |
| Keys (any) | Forwarded to WeLua `onKey` + WeildCode key triggers |
| Tower Sword Fight playtest | `1` to `5` = sword/bomb/bazooka/staff/hook; `E` or left click = use tool |
| Build to Survive playtest | `1`/`2`/`3` = hammer/pickaxe/wrench; `B` = build menu |

## 6. Live Game (published games)

| Input | Action |
|---|---|
| `W` `A` `S` `D` | Move |
| `Space` | Jump (hold to swim up in water; climbs trusses with `W`) |
| `S` (on a truss) | Climb down |
| `E` | Open/close nearby door |
| Right-drag | Orbit camera |
| Mouse wheel | Zoom camera distance |
| Left click a part | Fire its `on_click` script |
| One finger (touch) | Orbit; D-pad/joystick to move; SPRINT/JUMP buttons |
| Chat input: `Enter` | Send |
| Menu (click) | Players / Settings / **Reset Character** / Leave Game |
| Admin moderation input: `Enter` confirm, `Esc` cancel | - |

Note: the live game has **no fly mode and no keyboard sprint** - those exist in Test Play only.

## 7. WeLua Starter Scripts (v7.7 pass 27.2 fixes)

The ready-made examples now work in multiplayer too:
- **Day/night + weather controller** - runs on the gamehost; every client's sky stays in sync (world settings stream from the host).
- **Magic sword** - item use is relayed to the host, so `onItemUsed` scripts launch "Target" parts for real. Unanchor targets first.
- **Zombie waves** - the previous wave despawns when the next spawns; wave announcements no longer double in multiplayer.
- **Countdown clock** - creates its "Status" Sign automatically if the world doesn't have one; sign text is host-authoritative (no more duplicated counters).

## 8. Global app

| Input | Action |
|---|---|
| `Esc` | Close welcome popup / announcement letter / ribbon popups |
| `Enter` | Confirm in auth, search and admin inputs |

---

*Generated from the source (pass 27.2). File lives at `platform/SHORTCUTS.md` in the repo.*
