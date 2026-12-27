# WeildBuild v7.5 - fun editor, Exit button, folder drag-and-drop, UI parts, TSF game file

## 1. The WeLua scripting window got the WeildBuild treatment

- Gradient header with a glowing lime badge, playful title and the
  context ("scripts on *Part*" / "runs for every player").
- **Real syntax highlighting** - comments, strings, numbers, keywords
  and the welu world API in the WeildBuild palette, rendered in a layer
  perfectly aligned under the caret. Tab indents two spaces.
- Gradient active states in the script list (with a stable colour dot
  per script), glowing OK / error status bar, restyled examples + API
  panel.
- **A big gold "Exit" button** (top right) that applies your scripts and
  leaves the code editor - no more hunting for the tiny ✕.

## 2. Drag-and-drop into ANY folder (ObjectExplorer)

- The labelled folders are drop targets now: drop objects or groups on
  **Primitives** (or the root zone) to move them to the top level; drop
  them on **Inventory** to send them straight to the player inventory
  (parts AND groups); drop on **Interface → StarterUI** to move to top
  level.
- Group rows still accept "into" drops and part rows "after" drops;
  the cycle guard (a group into its own subtree) stays.

## 3. UI parts: Button, Sign, Panel (Insert Part palette)

- Three new part types - chunky gold **Button**, pale **Sign** board,
  wide violet **Panel** - thin boards, anchored by default, that resize,
  rotate, colour and take materials like every part.
- Every UI part carries a **label** (Button/Sign start labelled, Panel
  starts blank) rendered on both faces along its thinnest axis - a
  canvas-texture layer, no font files, works offline.
- They are clickable: the usual click/touch **rules + WeLua** fire on
  them (`on_click(p)` → `welu.player:give_item(...)`, etc.).
- Full-chain support: studio + Test Play + GamePlayer render labels;
  publishing maps them (`button`/`sign`/`panel` shape types) and the
  public GameWorld renders them; physics uses a box collider;
  WeLua reads/writes `part.label` and `welu.part.create{type='Button'}`.
- **Interface → StarterUI** in the explorer now lists every UI part in
  the world (click to select) instead of the "will appear here" stub.

## 4. Tower Sword Fight game file

`TowerSwordFight.weild.json` (in download/, 75.7 KB) - the complete
arena + all five weapons as display groups AND inventory items with
hotbar pre-loaded. File > Import restores it 1:1. The embedded game
MODE (NPCs, combat, grapple) is code behind a DB flag and is NOT
reproducible with studio tools - full verdict in
`README-TSF-game-file.md`.

## Verification

- `tsc --noEmit` clean; 63/63 WeLua tests; gamehost bundle rebuilds
  (engine sync + esbuild) clean.
- The TSF file passes the platform's own `isValidStudioState`.
