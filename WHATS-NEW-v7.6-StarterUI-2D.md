# WeildBuild v7.6 - StarterUI 2D elements, brighter editor, undo fix

## 1. UI parts are now real 2D screen elements (StarterUI)

- **Interface is gone; StarterUI replaced it.** Every Button / Text /
  Panel you insert goes straight into StarterUI (the palette entries no
  longer ask for a 3D spot) and appears **on the screen** as a 2D
  element over the viewport.
- **Move and resize in 2D**: drag the element to move it, drag the
  corner handle to resize (one undo entry per drag, like gizmo drags).
  Click to select - the selection syncs with the explorer and the
  properties panel.
- **Text field**: under the Name field in Properties there is now a
  **Text** field that changes what the element displays.
- **Tiny trash can** on every StarterUI row deletes the element
  (Ctrl+Z undoes it, like every part).
- Elements live in a normalized coordinate space, so the layout scales
  with the window. They are skipped everywhere 3D matters: the world
  renderers, physics bodies and the click-to-place ghost.
- **Play mode works**: buttons are live in Test Play and in published
  games - a click runs the same pipeline as a 3D part click (WeildCode
  `when_clicked` rules + WeLua `welu.onClick`). See the Tower Sword
  Fight file for a working weapon HUD built entirely from StarterUI.

## 2. WeLua studio readability

- The too-dark text is brighter everywhere: the "WeLua Studio" subtitle,
  script names in the list, the empty states, the API panel text, the
  line-number gutter, and especially **code comments** in the editor.
- Removed the em dashes from the editor's visible strings
  ("Syntax OK, runs when the game starts...", "Syntax error: ...").

## 3. Bug fix: Ctrl+Z on inventory + UI deletions

The undo snapshot only carried objects and joints, so deleting an
inventory item could never be undone. The snapshot now carries the
inventory and the hotbar too, and deleting / renaming an inventory item
or changing a hotbar slot pushes an undo entry (UI element deletions
always did - they are parts).

## Verification

- `tsc --noEmit` clean; 63/63 WeLua tests; gamehost bundle rebuilds.
- The regenerated TowerSwordFight.weild.json passes
  `isValidStudioState` and all 5 embedded WeLua HUD scripts parse.
