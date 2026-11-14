#!/usr/bin/env python3
"""ObjectExplorer v7.5:
1. Drag-and-drop into ANY folder — the labelled folders (Primitives,
   Inventory, Interface/StarterUI) become drop targets, and dropping onto
   a group row keeps working (into) / a part row (after).
2. UI parts (Button/Sign/Panel) get icons and a StarterUI view under
   Interface, so "UI elements will appear here" finally has content."""
import re, sys

PATH = "/home/z/my-project/platform/extracted/WeildBuild/platform/src/components/studio/ObjectExplorer.tsx"
src = open(PATH).read()
report = []

def patch(old, new, label, count=1):
    global src
    n = src.count(old)
    if n != count:
        print(f"FAIL {label}: found {n}x, expected {count}")
        sys.exit(1)
    src = src.replace(old, new, count)
    report.append(f"OK {label}")

# ── 1. icons for the UI part family ──
import re as _re
_m = _re.search(r"import \{\n?\s*Box,", src)
if not _m:
    print("FAIL lucide import anchor (Box,) not found")
    sys.exit(1)
src = src[:_m.start()] + "import {\n  SquareMousePointer, Type, Frame, Box," + src[_m.end():]
report.append("OK lucide UI icons")
patch("      case 'Spawn': return <MapPin className=\"w-3.5 h-3.5 text-blue-400\" />;",
      """      case 'Spawn': return <MapPin className="w-3.5 h-3.5 text-blue-400" />;
      case 'Button': return <SquareMousePointer className="w-3.5 h-3.5 text-amber-300" />;
      case 'Sign': return <Type className="w-3.5 h-3.5 text-stone-100" />;
      case 'Panel': return <Frame className="w-3.5 h-3.5 text-violet-400" />;""",
      "UI part icons")

# ── 2. CollapsibleFolder becomes a drop target ──
patch("""function CollapsibleFolder({
  label, icon, count, defaultOpen = true, accentColor = 'text-white/40',
  onToggleVisibility, onDelete, children,
}: {
  label: string;
  icon: React.ReactNode;
  count: number;
  defaultOpen?: boolean;
  accentColor?: string;
  /** When provided, shows an eye toggle button that affects all contents */
  onToggleVisibility?: () => void;
  /** When provided, shows a delete button that affects all contents */
  onDelete?: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <div className="flex items-center gap-1.5 px-3 py-1.5 cursor-pointer hover:bg-white/5 transition-colors select-none group" onClick={() => setOpen(!open)}>""",
"""function CollapsibleFolder({
  label, icon, count, defaultOpen = true, accentColor = 'text-white/40',
  onToggleVisibility, onDelete, onDropObjects, children,
}: {
  label: string;
  icon: React.ReactNode;
  count: number;
  defaultOpen?: boolean;
  accentColor?: string;
  /** When provided, shows an eye toggle button that affects all contents */
  onToggleVisibility?: () => void;
  /** When provided, shows a delete button that affects all contents */
  onDelete?: () => void;
  /** v7.5: when provided, the folder header accepts dragged objects and
   *  groups (any folder can be a drop target — not just group rows). */
  onDropObjects?: (ids: string[]) => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [dropHint, setDropHint] = useState(false);
  // v7.5: shared drag-payload reader (same wire format as TreeNode)
  const readDragged = (e: React.DragEvent): string[] => {
    try {
      const raw = e.dataTransfer.getData('application/x-wb-objects');
      if (raw) return JSON.parse(raw) as string[];
    } catch { /* bad payload */ }
    return [];
  };
  return (
    <div>
      <div
        className={`flex items-center gap-1.5 px-3 py-1.5 cursor-pointer hover:bg-white/5 transition-colors select-none group ${dropHint ? 'bg-amber-500/20 ring-1 ring-amber-400/70' : ''}`}
        onClick={() => setOpen(!open)}
        onDragOver={onDropObjects ? (e) => {
          if (e.dataTransfer.types.includes('application/x-wb-objects')) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setDropHint(true);
          }
        } : undefined}
        onDragLeave={onDropObjects ? (e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropHint(false);
        } : undefined}
        onDrop={onDropObjects ? (e) => {
          e.preventDefault();
          setDropHint(false);
          const ids = readDragged(e);
          if (ids.length > 0) onDropObjects(ids);
        } : undefined}
      >""",
"CollapsibleFolder drop target")

# ── 3. the Primitives folder header accepts drops (move to top level) ──
patch("""        <CollapsibleFolder
          label="Primitives"
          icon={<Box className="w-3.5 h-3.5" />}
          count={rootObjects.length + treeInstances.length + waterBodies.length}
          accentColor="text-blue-400/70\"""",
"""        <CollapsibleFolder
          label="Primitives"
          icon={<Box className="w-3.5 h-3.5" />}
          count={rootObjects.length + treeInstances.length + waterBodies.length}
          accentColor="text-blue-400/70"
          onDropObjects={(ids) => useStudioStore.getState().reparentObjects(ids, null)}""",
"Primitives header drop")

# ── 4. the Inventory folder header accepts drops (send to inventory) ──
patch("""          <CollapsibleFolder label="Inventory" icon={<Backpack className="w-3.5 h-3.5" />} count={inventoryItems.length} accentColor="text-amber-400/60" defaultOpen={false}>""",
"""          <CollapsibleFolder
            label="Inventory"
            icon={<Backpack className="w-3.5 h-3.5" />}
            count={inventoryItems.length}
            accentColor="text-amber-400/60"
            defaultOpen={false}
            onDropObjects={(ids) => {
              // v7.5: drop parts OR groups straight into the inventory.
              const store = useStudioStore.getState();
              ids.forEach((id) => store.sendObjectToInventory(id));
              store.addConsoleMessage('success', `[Inventory] Sent ${ids.length} object(s) to the player inventory.`);
            }}
          >""",
"Inventory header drop")

# ── 5. Interface/StarterUI: real content (UI parts view) + drop target ──
patch("""        <CollapsibleFolder label="Interface" icon={<Layout className="w-3.5 h-3.5" />} count={0} accentColor="text-violet-400/70" defaultOpen={false}>
          <CollapsibleFolder label="StarterUI" icon={<Layout className="w-3.5 h-3.5" />} count={0} accentColor="text-violet-400/60" defaultOpen={true}>
            <div className="px-4 py-3 text-center"><Layout className="w-5 h-5 text-white/10 mx-auto mb-1" /><p className="text-[10px] text-white/20">UI elements</p><p className="text-[10px] text-white/15">will appear here</p></div>
          </CollapsibleFolder>
        </CollapsibleFolder>""",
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
"StarterUI view + drop")

# the uiParts selector (defined with the other derived lists)
patch("""  const characterParts = allObjects.filter((obj) => isPart(obj) && obj.isCharacterPart) as StudioPart[];""",
"""  const characterParts = allObjects.filter((obj) => isPart(obj) && obj.isCharacterPart) as StudioPart[];
  // v7.5: the UI part family — shown under Interface → StarterUI.
  const uiParts = allObjects.filter((obj) => isPart(obj) && isUiPartType(obj.type)) as StudioPart[];""",
"uiParts list")

# import isUiPartType
patch("import { useStudioStore, isPart, StudioObject, StudioPart, rootOrderOf, topMostSelectedIds } from '@/lib/studio-store';",
      "import { useStudioStore, isPart, isUiPartType, StudioObject, StudioPart, rootOrderOf, topMostSelectedIds } from '@/lib/studio-store';",
      "isUiPartType import")

open(PATH, "w").write(src)
print("\n".join(report))
print(f"\n{len(report)} ObjectExplorer patches applied")
