#!/usr/bin/env python3
"""v7.6 component patches:
- Viewport3D: mount ScreenUiLayer (edit mode), skip screen UI in the 3D
  part list.
- StudioPlayViewport: mount ScreenUiLayer (play mode), skip screen UI in
  physics + the play render list.
- ObjectExplorer: StarterUI replaces Interface (top-level folder, trash
  icons, label chips); Primitives hides screen UI.
- PropertiesPanel: a Text field under Name for UI elements.
- RibbonToolbar: UI palette entries insert directly (no 3D placement),
  labels Button / Text / Panel + a StarterUI hint.
"""
import re, sys

BASE = "/home/z/my-project/platform/extracted/WeildBuild/platform/src"
report = []

def patch(path, old, new, label, count=1):
    full = f"{BASE}/{path}"
    src = open(full).read()
    n = src.count(old)
    if n != count:
        print(f"FAIL {label}: found {n}x, expected {count}")
        sys.exit(1)
    open(full, "w").write(src.replace(old, new, count))
    report.append(f"OK {label}")

# ═══ 1. Viewport3D ═══
patch("components/studio/Viewport3D.tsx",
  """  return (
    <div className="w-full h-full canvas-container relative">
      <Canvas""",
  """  return (
    <div className="w-full h-full canvas-container relative">
      {/* v7.6: StarterUI - 2D screen elements (Button/Text/Panel) on an
          overlay. Edit mode: select, drag to move, corner to resize. */}
      <ScreenUiLayer />
      <Canvas""",
  "Viewport3D mounts ScreenUiLayer")

patch("components/studio/Viewport3D.tsx",
  "import { PartLabelMesh } from '../PartLabelMesh';",
  "import { PartLabelMesh } from '../PartLabelMesh';\nimport { ScreenUiLayer } from './ScreenUiLayer';",
  "Viewport3D ScreenUiLayer import")

patch("components/studio/Viewport3D.tsx",
  """  const visibleParts = useMemo(
    () => (partRevealLimit === Infinity ? parts : parts.slice(0, partRevealLimit)),
    [parts, partRevealLimit],
  );""",
  """  const visibleParts = useMemo(
    () => (partRevealLimit === Infinity ? parts : parts.slice(0, partRevealLimit)).filter((p) => !p.isScreenUi),
    [parts, partRevealLimit],
  );""",
  "Viewport3D skips screen UI in 3D")

# ═══ 2. StudioPlayViewport ═══
patch("components/studio/StudioPlayViewport.tsx",
  """  return (
    <div className="w-full h-full relative">
      <Canvas""",
  """  return (
    <div className="w-full h-full relative">
      {/* v7.6: StarterUI in play mode - buttons are live (same click
          pipeline as 3D parts: rules + WeLua). */}
      <ScreenUiLayer playing />
      <Canvas""",
  "PlayViewport mounts ScreenUiLayer")

# physics iteration: skip screen UI
patch("components/studio/StudioPlayViewport.tsx",
  """    state.objects.forEach((obj) => {
      if (!isPart(obj)) return;
      if (obj.isSpawnPoint) return;
      if (obj.isCharacterPart) return;""",
  """    state.objects.forEach((obj) => {
      if (!isPart(obj)) return;
      if (obj.isSpawnPoint) return;
      if (obj.isCharacterPart) return;
      if (obj.isScreenUi) return; // v7.6: 2D elements have no physics body""",
  "PlayViewport physics skips screen UI")

# render list: skip screen UI (anchor: the memo that filters character parts)
patch("components/studio/StudioPlayViewport.tsx",
  """    objects.forEach((obj) => {
      if (!isPart(obj)) return;
      // Character parts are rendered by CharacterPartsRenderer, NOT here.
      // If we don't filter them, they appear as a "ghost character" at origin.
      if (obj.isCharacterPart) return;""",
  """    objects.forEach((obj) => {
      if (!isPart(obj)) return;
      // Character parts are rendered by CharacterPartsRenderer, NOT here.
      // If we don't filter them, they appear as a "ghost character" at origin.
      if (obj.isCharacterPart) return;
      // v7.6: screen UI elements render in the 2D overlay, not in 3D.
      if (obj.isScreenUi) return;""",
  "PlayViewport render skips screen UI")

src = open(f"{BASE}/components/studio/StudioPlayViewport.tsx").read()
if "ScreenUiLayer" not in src.split("\n\n")[0] and "from './ScreenUiLayer'" not in src:
    m = re.search(r"import \{ useStudioStore[^\n]*\n", src)
    if not m:
        m = re.search(r"import .*from '@/lib/studio-store';\n", src)
    if not m:
        print("FAIL SPV import anchor")
        sys.exit(1)
    src = src.replace(m.group(0), m.group(0) + "import { ScreenUiLayer } from './ScreenUiLayer';\n", 1)
    open(f"{BASE}/components/studio/StudioPlayViewport.tsx", "w").write(src)
    report.append("OK SPV ScreenUiLayer import")

# ═══ 3. ObjectExplorer: StarterUI replaces Interface ═══
patch("components/studio/ObjectExplorer.tsx",
  """        <CollapsibleFolder label="Interface" icon={<Layout className="w-3.5 h-3.5" />} count={uiParts.length} accentColor="text-violet-400/70" defaultOpen={false}>
          <CollapsibleFolder
            label="StarterUI"
            icon={<Layout className="w-3.5 h-3.5" />}
            count={uiParts.length}
            accentColor="text-violet-400/60"
            defaultOpen={true}
            onDropObjects={(ids) => useStudioStore.getState().reparentObjects(ids, null)}
          >
            {/* v7.5: every UI part (Button/Sign/Panel) in the world, wherever
                it lives — the StarterUI view. Click to select, like Character. */}
            {uiParts.length === 0 ? (
              <div className="px-4 py-3 text-center"><Layout className="w-5 h-5 text-white/10 mx-auto mb-1" /><p className="text-[10px] text-white/20">No UI elements yet</p><p className="text-[10px] text-white/15">Insert a Button, Sign or Panel (Insert Part menu)</p></div>
            ) : (
              uiParts.map((p) => (
                <div
                  key={p.id}
                  data-obj-id={p.id}
                  onClick={(e) => { const store = useStudioStore.getState(); if (!(e.shiftKey || e.ctrlKey || e.metaKey)) store.selectObject(null); store.selectObject(p.id, e.shiftKey || e.ctrlKey || e.metaKey); }}
                  className={`flex items-center gap-1.5 py-1 px-2 mx-1 mb-1 rounded cursor-pointer transition-colors ${selectedIds.includes(p.id) ? 'bg-violet-500/20 text-violet-200' : 'text-white/60 hover:bg-white/5 hover:text-white/80'}`}
                  style={{ paddingLeft: '52px' }}
                >
                  <span className="shrink-0">{getObjectIcon(p)}</span>
                  <span className="text-xs truncate flex-1">{p.name}</span>
                  {p.label ? <span className="text-[9px] text-white/30 truncate max-w-[80px]">“{p.label}”</span> : null}
                </div>
              ))
            )}
          </CollapsibleFolder>
        </CollapsibleFolder>""",
  """        {/* v7.6: StarterUI REPLACED Interface - the home of every 2D screen
            element (they render on the viewport overlay, move/resize in 2D). */}
        <CollapsibleFolder
          label="StarterUI"
          icon={<Layout className="w-3.5 h-3.5" />}
          count={uiParts.length}
          accentColor="text-violet-400/70"
          defaultOpen={true}
          onDropObjects={(ids) => useStudioStore.getState().reparentObjects(ids, null)}
        >
          {uiParts.length === 0 ? (
            <div className="px-4 py-3 text-center"><Layout className="w-5 h-5 text-white/10 mx-auto mb-1" /><p className="text-[10px] text-white/25">No UI elements yet</p><p className="text-[10px] text-white/35">Insert a Button, Text or Panel (Insert Part menu)</p></div>
          ) : (
            uiParts.map((p) => (
              <div
                key={p.id}
                data-obj-id={p.id}
                onClick={(e) => { const store = useStudioStore.getState(); if (!(e.shiftKey || e.ctrlKey || e.metaKey)) store.selectObject(null); store.selectObject(p.id, e.shiftKey || e.ctrlKey || e.metaKey); }}
                className={`group flex items-center gap-1.5 py-1 px-2 mx-1 mb-1 rounded cursor-pointer transition-colors ${selectedIds.includes(p.id) ? 'bg-violet-500/20 text-violet-200' : 'text-white/60 hover:bg-white/5 hover:text-white/80'}`}
                style={{ paddingLeft: '52px' }}
              >
                <span className="shrink-0">{getObjectIcon(p)}</span>
                <span className="text-xs truncate flex-1">{p.name}</span>
                {p.label ? <span className="text-[9px] text-white/45 truncate max-w-[80px]">“{p.label}”</span> : null}
                {/* v7.6: tiny trash can to delete UI elements (Ctrl+Z undoes) */}
                <button
                  onClick={(e) => { e.stopPropagation(); useStudioStore.getState().removeObject(p.id); }}
                  className="shrink-0 text-white/25 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity"
                  title="Delete this UI element"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))
          )}
        </CollapsibleFolder>""",
  "StarterUI replaces Interface")

# Primitives hides screen UI elements
patch("components/studio/ObjectExplorer.tsx",
  """  const rootObjects = allObjects.filter((obj) => {
    if (obj.parentId !== null) return false;
    if (isPart(obj)) return !obj.isCharacterPart;
    return 'children' in obj; // StudioModel group
  });""",
  """  const rootObjects = allObjects.filter((obj) => {
    if (obj.parentId !== null) return false;
    if (isPart(obj)) return !obj.isCharacterPart && !obj.isScreenUi; // v7.6: screen UI lives in StarterUI only
    return 'children' in obj; // StudioModel group
  });""",
  "Primitives hides screen UI")

# uiParts list: screen UI only (not every UI part type)
patch("components/studio/ObjectExplorer.tsx",
  """  // v7.5: the UI part family — shown under Interface → StarterUI.
  const uiParts = allObjects.filter((obj) => isPart(obj) && isUiPartType(obj.type)) as StudioPart[];""",
  """  // v7.6: StarterUI = the screen-space 2D elements (isScreenUi), wherever
  // they live in the tree.
  const uiParts = allObjects.filter((obj) => isPart(obj) && obj.isScreenUi) as StudioPart[];""",
  "uiParts = screen elements")

# isUiPartType import no longer needed by the explorer
src = open(f"{BASE}/components/studio/ObjectExplorer.tsx").read()
src = src.replace("import { useStudioStore, isPart, isUiPartType, StudioObject, StudioPart, rootOrderOf, topMostSelectedIds } from '@/lib/studio-store';",
                  "import { useStudioStore, isPart, StudioObject, StudioPart, rootOrderOf, topMostSelectedIds } from '@/lib/studio-store';", 1)
open(f"{BASE}/components/studio/ObjectExplorer.tsx", "w").write(src)
report.append("OK explorer import cleanup")

# ═══ 4. PropertiesPanel: Text field under Name ═══
patch("components/studio/PropertiesPanel.tsx",
  """          <div className="space-y-0.5">
            <Label className="text-[10px] text-white/40">Name</Label>
            <Input
              value={selectedPart.name}
              onChange={(e) => handleUpdate({ name: e.target.value })}
              className="h-6 text-xs bg-white/5 border-white/10 text-white"
            />
          </div>
        </div>""",
  """          <div className="space-y-0.5">
            <Label className="text-[10px] text-white/40">Name</Label>
            <Input
              value={selectedPart.name}
              onChange={(e) => handleUpdate({ name: e.target.value })}
              className="h-6 text-xs bg-white/5 border-white/10 text-white"
            />
          </div>
          {/* v7.6: the text a UI element (Button/Text/Panel) displays. */}
          {isUiPartType(selectedPart.type) && (
            <div className="space-y-0.5">
              <Label className="text-[10px] text-white/40">Text</Label>
              <Input
                value={selectedPart.label ?? ''}
                onChange={(e) => handleUpdate({ label: e.target.value })}
                placeholder="What it says on screen"
                className="h-6 text-xs bg-white/5 border-white/10 text-white"
              />
            </div>
          )}
        </div>""",
  "Properties Text field")

src = open(f"{BASE}/components/studio/PropertiesPanel.tsx").read()
if "isUiPartType" not in src.split("\n")[0:30].__str__():
    m = re.search(r"import \{[^}]*\} from '@/lib/studio-store';", src)
    if not m:
        print("FAIL PropertiesPanel store import")
        sys.exit(1)
    src = src.replace(m.group(0), m.group(0) + "\nimport { isUiPartType } from '@/lib/studio-store';", 1)
    open(f"{BASE}/components/studio/PropertiesPanel.tsx", "w").write(src)
    report.append("OK PropertiesPanel isUiPartType import")

# ═══ 5. RibbonToolbar: UI entries insert directly + renamed labels ═══
patch("components/studio/RibbonToolbar.tsx",
  """            { type: 'Button' as const, icon: <SquareMousePointer className="w-4 h-4" style={{color: '#ffc93c'}} />, label: 'Button' },
            { type: 'Sign' as const, icon: <Type className="w-4 h-4" style={{color: '#e7e5e4'}} />, label: 'Sign' },
            { type: 'Panel' as const, icon: <Frame className="w-4 h-4" style={{color: '#8b7bff'}} />, label: 'Panel' },""",
  """            { type: 'Button' as const, icon: <SquareMousePointer className="w-4 h-4" style={{color: '#ffc93c'}} />, label: 'Button' },
            { type: 'Sign' as const, icon: <Type className="w-4 h-4" style={{color: '#e7e5e4'}} />, label: 'Text' },
            { type: 'Panel' as const, icon: <Frame className="w-4 h-4" style={{color: '#8b7bff'}} />, label: 'Panel' },""",
  "palette labels Button/Text/Panel")

patch("components/studio/RibbonToolbar.tsx",
  """            <button
              key={item.type}
              onClick={() => { beginPlacement(item.type); onClose(); }}""",
  """            <button
              key={item.type}
              onClick={() => {
                // v7.6: UI elements are 2D screen elements - they go straight
                // to StarterUI (no 3D spot to pick).
                if (isUiPartType(item.type)) { state.addPart(item.type); onClose(); return; }
                beginPlacement(item.type); onClose();
              }}""",
  "palette insert path")

# the onClick needed `state` in scope: confirm it exists in that component
src = open(f"{BASE}/components/studio/RibbonToolbar.tsx").read()
m = re.search(r"onClick=\{\(\) => \{\s*// v7\.6[^}]*state\.addPart", src)
if m and "const state = useStudioStore" not in src and "useStudioStore()" not in src:
    print("WARN: check `state` binding in RibbonToolbar palette scope")
report.append("OK palette state check (verify in tsc)")

# isUiPartType import for RibbonToolbar
src = open(f"{BASE}/components/studio/RibbonToolbar.tsx").read()
if "isUiPartType" not in src[:3000]:
    m = re.search(r"import \{ useStudioStore[^;]*;", src)
    if not m:
        print("FAIL RibbonToolbar store import")
        sys.exit(1)
    src = src.replace(m.group(0), m.group(0) + "\nimport { isUiPartType } from '@/lib/studio-store';", 1)
    open(f"{BASE}/components/studio/RibbonToolbar.tsx", "w").write(src)
    report.append("OK RibbonToolbar isUiPartType import")
else:
    report.append("OK RibbonToolbar import (already present)")

# the insert hint under the palette header
patch("components/studio/RibbonToolbar.tsx",
  """            <span className="text-[10px] text-indigo-400 font-semibold">Insert Part</span>
            <span className="block text-[9px] text-white/30 mt-0.5">Pick a type, then click a spot in the 3D view</span>""",
  """            <span className="text-[10px] text-indigo-400 font-semibold">Insert Part</span>
            <span className="block text-[9px] text-white/30 mt-0.5">Pick a type, then click a spot in the 3D view. Buttons, Text and Panels go straight to StarterUI (2D).</span>""",
  "palette hint text")

print("\n".join(report))
print(f"\n{len(report)} component patches applied")
