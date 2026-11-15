'use client';

import { useStudioStore, isPart, StudioObject, StudioPart, rootOrderOf, topMostSelectedIds } from '@/lib/studio-store';
import {
  SquareMousePointer, Type, Frame, Box, Circle, Triangle, Cylinder, MapPin,
  FolderTree, FolderClosed, FolderOpen,
  ChevronRight, ChevronDown, Lock, Unlock,
  Trash2, Copy, Group, Ungroup, Zap,
  TreeDeciduous, Waves,
  User, Backpack, Layout, Wrench,
  Eye, EyeOff, Search, GripVertical,
} from 'lucide-react';
import { useState, useCallback, useEffect, useRef, memo, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { InventoryItemEditor } from './ItemHandPreview';

// Stable shared empty array - a selector returning a fresh [] on every
// snapshot causes an infinite re-render loop (React "getSnapshot should be
// cached" error), because [] !== [] by identity.
const NO_CHILDREN: StudioObject[] = [];

function getObjectIcon(obj: StudioObject, expanded?: boolean) {
  if (isPart(obj)) {
    if (obj.isCharacterPart) return <User className="w-3.5 h-3.5 text-pink-400/80" />;
    switch (obj.type) {
      case 'Block': return <Box className="w-3.5 h-3.5" />;
      case 'Sphere': return <Circle className="w-3.5 h-3.5" />;
      case 'Wedge': return <Triangle className="w-3.5 h-3.5" />;
      case 'Cylinder': return <Cylinder className="w-3.5 h-3.5" />;
      case 'Spawn': return <MapPin className="w-3.5 h-3.5 text-blue-400" />;
      case 'Button': return <SquareMousePointer className="w-3.5 h-3.5 text-amber-300" />;
      case 'Sign': return <Type className="w-3.5 h-3.5 text-stone-100" />;
      case 'Panel': return <Frame className="w-3.5 h-3.5 text-violet-400" />;
      case 'Text': return <Type className="w-3.5 h-3.5 text-white/80" />;
    }
  }
  return expanded ? <FolderTree className="w-3.5 h-3.5 text-amber-400/70" /> : <FolderClosed className="w-3.5 h-3.5 text-amber-400/70" />;
}

// v13.4 PERF: memoized tree node. On the city map the explorer renders
// thousands of these; previously every single one subscribed to the ENTIRE
// store, so every store change (a gizmo drag, a physics tick) re-rendered
// all of them. Now each node only re-renders when its own selection state
// changes (booleans) - all actions come from getState() calls inside the
// handlers, which are free.
const TreeNode = memo(function TreeNode({ obj, depth, isSelected }: { obj: StudioObject; depth: number; isSelected: boolean }) {
  // pass 26.1 (user request): folders start COLLAPSED. Remounting on
  // worldLoadNonce (see the key= at the render sites) re-collapses every
  // folder whenever a world is (re)loaded.
  const [expanded, setExpanded] = useState(false);
  const [showContext, setShowContext] = useState(false);
  const contextRef = useRef<HTMLDivElement>(null);
  // pass 26.1: drag-and-drop reparenting. 'into' = highlight as a drop
  // folder (groups), 'after' = insert next to this part.
  const [dropHint, setDropHint] = useState<null | 'into' | 'after'>(null);

  // Children of a group, resolved from the store. LEAF PARTS subscribe to
  // nothing here (the selector returns a STABLE shared empty array) - so
  // dragging a part or running physics doesn't re-render the explorer at
  // all. Only groups (a handful typically) re-resolve their children, and
  // useShallow keeps those from re-rendering unless a child actually changed.
  const childCount = 'children' in obj && Array.isArray((obj as any).children) ? (obj as any).children.length : 0;
  const objects = useStudioStore(
    useShallow((s) => {
      if (childCount === 0) return NO_CHILDREN;
      return (obj as any).children.map((cid: string) => s.objects.get(cid)).filter(Boolean) as StudioObject[];
    })
  );
  // Which of THIS node's children are selected. The selector returns a
  // STRING (stable identity) so unaffected nodes bail out via memo - only
  // nodes whose child selection actually changed re-render.
  const childIds: string[] = 'children' in obj && Array.isArray((obj as any).children) ? (obj as any).children : [];
  const selectedChildKey = useStudioStore((s) => {
    let key = '';
    for (const id of childIds) {
      if (s.selectedIds.includes(id)) key += (key ? ',' : '') + id;
    }
    return key;
  });
  const selectedChildIds = useMemo(() => new Set(selectedChildKey ? selectedChildKey.split(',') : []), [selectedChildKey]);

  useEffect(() => {
    if (!showContext) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (contextRef.current && !contextRef.current.contains(e.target as Node)) setShowContext(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showContext]);

  const handleClick = useCallback((e: React.MouseEvent) => { e.stopPropagation(); useStudioStore.getState().selectObject(obj.id, e.shiftKey || e.ctrlKey || e.metaKey); }, [obj.id]);
  const handleContextMenu = useCallback((e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); setShowContext(true); }, []);

  // ── pass 26.1: drag-and-drop ──
  const isGroup = !isPart(obj) && 'children' in obj;
  const hasChildren = isGroup && obj.children.length > 0;
  const children = hasChildren ? objects : [];
  // Dragging a SELECTED object drags the whole (top-most) selection.
  const draggedIds = (e: React.DragEvent) => {
    const s = useStudioStore.getState();
    const raw = e.dataTransfer.getData('application/x-wb-objects');
    if (raw) { try { return JSON.parse(raw) as string[]; } catch { /* fall through */ } }
    return s.selectedIds.includes(obj.id) ? topMostSelectedIds(s.objects, s.selectedIds) : [obj.id];
  };

  const handleDragStart = useCallback((e: React.DragEvent) => {
    const s = useStudioStore.getState();
    const ids = s.selectedIds.includes(obj.id) ? topMostSelectedIds(s.objects, s.selectedIds) : [obj.id];
    e.dataTransfer.setData('application/x-wb-objects', JSON.stringify(ids));
    e.dataTransfer.setData('text/plain', ids.join(','));
    e.dataTransfer.effectAllowed = 'move';
  }, [obj.id]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('application/x-wb-objects')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDropHint(isGroup ? 'into' : 'after');
  }, [isGroup]);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropHint(null);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDropHint(null);
    const ids = draggedIds(e);
    if (ids.length === 0 || ids.includes(obj.id)) return;
    const s = useStudioStore.getState();
    if (isGroup) {
      // into the group, at the end
      s.reparentObjects(ids, obj.id);
    } else if (obj.parentId) {
      // next to this part, inside its group
      const parent = s.objects.get(obj.parentId);
      const idx = parent && 'children' in parent ? parent.children.indexOf(obj.id) + 1 : undefined;
      s.reparentObjects(ids, obj.parentId, idx);
    } else {
      // next to this part, at the top level
      const idx = rootOrderOf(s.objects).indexOf(obj.id) + 1;
      s.reparentObjects(ids, null, idx);
    }
  }, [obj.id, obj.parentId, isGroup]);

  return (
    <div>
      <div
        draggable
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`flex items-center gap-1 py-1 px-2 cursor-pointer group transition-colors border-l-2 ${isSelected ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400' : 'text-white/60 hover:bg-white/5 hover:text-white/80 border-transparent'} ${dropHint === 'into' ? '!bg-amber-500/20 border-amber-400' : ''} ${dropHint === 'after' ? 'border-b-2 border-b-amber-400/70' : ''}`}
        style={{ paddingLeft: `${depth * 16 + 8}px` }}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
      >
        <GripVertical className="w-2.5 h-2.5 text-white/15 shrink-0 group-hover:text-white/30" />
        {hasChildren ? (
          <button onClick={(e) => { e.stopPropagation(); setExpanded(!expanded); }} className="text-white/30 hover:text-white/60">
            {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          </button>
        ) : <span className="w-3" />}
        <span className="text-white/40">{getObjectIcon(obj, expanded)}</span>
        <span className="text-xs truncate flex-1">{obj.name}</span>
        {isPart(obj) && (
          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
            {(obj.rules || []).length > 0 && <span className="text-amber-400/60" title={`${(obj.rules || []).length} rule(s)`}><Zap className="w-3 h-3" /></span>}
            <span className="text-[9px] text-white/20">{obj.anchored ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}</span>
            {/* Show in World toggle */}
            <button
              onClick={(e) => { e.stopPropagation(); useStudioStore.getState().updateObject(obj.id, { showInWorld: obj.showInWorld === false ? true : false } as any); }}
              className={`transition-colors ${obj.showInWorld === false ? 'text-white/20 hover:text-white/40' : 'text-emerald-400/70 hover:text-emerald-300'}`}
              title={obj.showInWorld === false ? 'Show in World (currently hidden)' : 'Hide in World (currently visible)'}
            >
              {obj.showInWorld === false ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
            </button>
            {/* Delete button */}
            <button
              onClick={(e) => { e.stopPropagation(); useStudioStore.getState().removeObject(obj.id); }}
              className="text-white/30 hover:text-red-400 transition-colors"
              title="Delete"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
      {showContext && (
        <div ref={contextRef} className="absolute z-50 bg-[#252536] border border-white/10 rounded-lg shadow-xl py-1 min-w-[140px]" style={{ marginLeft: `${depth * 16 + 24}px` }}>
          <button onClick={() => { useStudioStore.getState().removeObject(obj.id); setShowContext(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-red-400 hover:bg-white/5"><Trash2 className="w-3 h-3" /> Delete</button>
          <button onClick={() => { useStudioStore.getState().selectObject(obj.id); useStudioStore.getState().duplicateSelected(); setShowContext(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-white/60 hover:bg-white/5"><Copy className="w-3 h-3" /> Duplicate</button>
          <button onClick={() => { useStudioStore.getState().sendObjectToInventory(obj.id); setShowContext(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-amber-400 hover:bg-white/5"><Backpack className="w-3 h-3" /> Send to Inventory</button>
          {isGroup && (<><div className="border-t border-white/5 my-1" /><button onClick={() => { useStudioStore.getState().selectObject(obj.id); useStudioStore.getState().ungroupSelected(); setShowContext(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-amber-400 hover:bg-white/5"><Ungroup className="w-3 h-3" /> Ungroup</button></>)}
          {isPart(obj) && isSelected && useStudioStore.getState().selectedIds.length > 1 && (<><div className="border-t border-white/5 my-1" /><button onClick={() => { useStudioStore.getState().groupSelected(); setShowContext(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-amber-400 hover:bg-white/5"><Group className="w-3 h-3" /> Group Selection</button></>)}
        </div>
      )}
      {expanded && hasChildren && (
        <div className="ml-3 border-l border-white/10">{children.map((child) => (
          <TreeNode key={`${child.id}-${useStudioStore.getState().worldLoadNonce}`} obj={child} depth={depth + 1} isSelected={selectedChildIds.has(child.id)} />
        ))}</div>
      )}
    </div>
  );
});

function CollapsibleFolder({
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
   *  groups (any folder can be a drop target - not just group rows). */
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
      >
        <span className="text-white/30">{open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}</span>
        <span className={accentColor}>{open ? <FolderOpen className="w-3.5 h-3.5" /> : <FolderClosed className="w-3.5 h-3.5" />}</span>
        <span className={`w-3.5 h-3.5 ${accentColor}`}>{icon}</span>
        <span className="text-xs font-medium text-white/70 flex-1">{label}</span>
        <span className="text-[9px] text-white/30">{count}</span>
        {/* Folder-level action buttons (appear on hover) */}
        {(onToggleVisibility || onDelete) && (
          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
            {onToggleVisibility && (
              <button
                onClick={(e) => { e.stopPropagation(); onToggleVisibility(); }}
                className="text-white/30 hover:text-emerald-400 transition-colors"
                title="Toggle visibility for all contents"
              >
                <Eye className="w-3 h-3" />
              </button>
            )}
            {onDelete && (
              <button
                onClick={(e) => { e.stopPropagation(); onDelete(); }}
                className="text-white/30 hover:text-red-400 transition-colors"
                title="Delete all contents"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>
      {open && <div className="ml-2 border-l border-white/5">{children}</div>}
    </div>
  );
}

export function ObjectExplorer() {
  // v13.6 PERF: subscribe to the STRUCTURE version, not the objects map.
  // Add/remove/rename/group bump objectsVersion; position/rotation/size-only
  // writes (gizmo drags, physics sync) don't - so this multi-thousand-node
  // tree no longer re-renders on every drag frame. That re-render was a big
  // part of the "moving/resizing objects is laggy" problem on large maps.
  const objectsVersion = useStudioStore((s) => s.objectsVersion);
  // pass 26.1: bumped on every world (re)load - folded into the node keys
  // below so the whole tree remounts and every folder comes back COLLAPSED.
  const worldLoadNonce = useStudioStore((s) => s.worldLoadNonce);
  const objects = useStudioStore.getState().objects;
  const treeInstances = useStudioStore((s) => s.treeInstances);
  const waterBodies = useStudioStore((s) => s.waterBodies);
  const inventoryItems = useStudioStore((s) => s.inventory);
  const [selectedInventoryItemId, setSelectedInventoryItemId] = useState<string | null>(null);
  const selectedIds = useStudioStore((s) => s.selectedIds);
  // pass 26.1 (user request): search bar.
  const [search, setSearch] = useState('');

  const allObjects = Array.from(objects.values());
  // v1.1 FIX: groups (StudioModel) now appear in the explorer. The old filter
  // required isPart(obj) && parentId === null, which excluded group nodes AND
  // their children (children have parentId === modelId) - after grouping,
  // both the Model and its parts vanished from the tree entirely.
  const rootObjects = allObjects.filter((obj) => {
    if (obj.parentId !== null) return false;
    if (isPart(obj)) return !obj.isCharacterPart && !obj.isScreenUi; // v7.6: screen UI lives in StarterUI only
    return 'children' in obj; // StudioModel group
  });
  // Folder-level batch actions (visibility/delete) operate on PARTS only -
  // groups pass through updateObject untouched and removeObject already
  // cascades groups via collectDescendants, but visibility has no meaning
  // for a group node itself.
  const primitiveObjects = rootObjects.filter((obj) => isPart(obj));
  const characterParts = allObjects.filter((obj) => isPart(obj) && obj.isCharacterPart) as StudioPart[];
  // v7.6: StarterUI = the screen-space 2D elements (isScreenUi), wherever
  // they live in the tree.
  const uiParts = allObjects.filter((obj) => isPart(obj) && obj.isScreenUi) as StudioPart[];
  // v1.3: the CharacterRoot part was deleted (see the Player folder below).
  const charPartOrder = ['head', 'face', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];
  characterParts.sort((a, b) => charPartOrder.indexOf(a.characterPartType || '') - charPartOrder.indexOf(b.characterPartType || ''));

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // pass 26.1 (user request): with an object selected, the vertical
      // arrows move it up/down among its siblings (the editor camera
      // yields the arrows to this while a selection exists). WASD still
      // flies the camera.
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const el = document.activeElement as HTMLElement | null;
        if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
        if (useStudioStore.getState().playState.isPlaying) return;
        if (useStudioStore.getState().selectedIds.length > 0) {
          e.preventDefault();
          useStudioStore.getState().moveSelectionInTree(e.key === 'ArrowUp' ? -1 : 1);
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
        const active = document.activeElement;
        const explorerEl = document.getElementById('object-explorer-panel');
        if (!explorerEl) return;
        if (!explorerEl.contains(active) && active !== document.body) return;
        e.preventDefault();
        const allIds = Array.from(useStudioStore.getState().objects.keys());
        if (allIds.length > 0) { useStudioStore.getState().clearSelection(); allIds.forEach((id) => useStudioStore.getState().selectObject(id, true)); }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [objectsVersion]);

  // pass 26.1: search - a flat, capped results list over ALL objects
  // (parts and groups), each row showing where it lives. Empty query =
  // the normal tree.
  const searchResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const out: Array<{ obj: StudioObject; path: string }> = [];
    objects.forEach((obj) => {
      if (!isPart(obj) && !('children' in obj)) return;
      if (isPart(obj) && (obj as StudioPart).isCharacterPart) return;
      if (!obj.name.toLowerCase().includes(q)) return;
      const parts: string[] = [];
      let p = obj.parentId;
      while (p) {
        const parent = objects.get(p);
        if (!parent) break;
        parts.unshift(parent.name);
        p = parent.parentId;
      }
      out.push({ obj, path: parts.join(' / ') });
      if (out.length >= 80) return; // cap - huge maps stay snappy
    });
    return out;
  }, [search, objectsVersion, worldLoadNonce]);

  const isTreeSelected = (treeId: string) => selectedIds.includes(`tree_${treeId}`);
  const isWaterSelected = (waterId: string) => selectedIds.includes(`water_${waterId}`);
  const selectTree = (treeId: string, additive: boolean) => { const store = useStudioStore.getState(); if (!additive) store.clearSelection(); store.selectObject(`tree_${treeId}`, true); };
  const selectWater = (waterId: string, additive: boolean) => { const store = useStudioStore.getState(); if (!additive) store.clearSelection(); store.selectObject(`water_${waterId}`, true); };
  const selectCharacterPart = (partId: string, additive: boolean) => { const store = useStudioStore.getState(); if (!additive) store.clearSelection(); store.selectObject(partId, true); };
  const isCharacterPartSelected = (partId: string) => selectedIds.includes(partId);

  // ─── Folder-level batch actions ───
  // Toggle showInWorld for all parts in a list
  const toggleVisibilityForParts = (parts: StudioPart[]) => {
    const store = useStudioStore.getState();
    // If any part is hidden, show all. If all are visible, hide all.
    const anyHidden = parts.some((p) => p.showInWorld === false);
    const newState = anyHidden; // if any hidden → show all (true); if all shown → hide all (false)
    parts.forEach((p) => store.updateObject(p.id, { showInWorld: newState } as any));
  };
  // Delete all parts in a list
  const deleteParts = (parts: StudioPart[]) => {
    const store = useStudioStore.getState();
    parts.forEach((p) => store.removeObject(p.id));
  };
  // Delete all trees
  const deleteAllTrees = () => {
    const store = useStudioStore.getState();
    treeInstances.forEach((t) => store.removeTree(t.id));
  };
  // Delete all water bodies
  const deleteAllWater = () => {
    const store = useStudioStore.getState();
    waterBodies.forEach((w) => store.removeWaterBody(w.id));
  };

  return (
    <div id="object-explorer-panel" className="h-full flex flex-col border-r" style={{ background: 'var(--wb-bg-card-solid)', borderColor: 'var(--wb-border-subtle)' }}
      onClick={(e) => { if ((e.target as HTMLElement) === e.currentTarget || (e.target as HTMLElement).closest('.studio-panel')) { const target = e.target as HTMLElement; if (target.tagName !== 'BUTTON' && !target.closest('[data-obj-id]')) useStudioStore.getState().selectObject(null); } }}
    >
      <div className="flex items-center justify-between px-3 py-2 wb-studio-head"><h3 className="text-xs font-semibold uppercase tracking-wider">Explorer</h3></div>
      {/* pass 26.1 (user request): search bar. */}
      <div className="px-2.5 pb-2">
        <div className="flex items-center gap-1.5 h-7 px-2 rounded bg-white/5 border border-white/10 focus-within:border-white/25">
          <Search className="w-3 h-3 text-white/30 shrink-0" />
          <input
            data-testid="wb-explorer-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setSearch('');
              if (e.key === 'Enter' && searchResults && searchResults.length > 0) {
                useStudioStore.getState().selectObject(searchResults[0].obj.id);
              }
            }}
            placeholder="Search objects..."
            className="flex-1 bg-transparent text-[11px] text-white placeholder:text-white/25 outline-none"
          />
          {search && (
            <button onClick={() => setSearch('')} className="text-white/30 hover:text-white/70 text-[10px]">✕</button>
          )}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto studio-panel"><div className="py-1">
        {searchResults ? (
          <div className="px-1">
            <div className="flex items-center gap-1.5 px-2 py-1">
              <span className="text-[10px] font-bold text-white/50 uppercase tracking-wider">Search Results</span>
              <span className="text-[9px] text-white/25">{searchResults.length}{searchResults.length >= 80 ? '+' : ''}</span>
            </div>
            {searchResults.length === 0 ? (
              <div className="px-4 py-6 text-center"><Search className="w-5 h-5 text-white/10 mx-auto mb-1" /><p className="text-[10px] text-white/25">No objects match "{search}"</p></div>
            ) : searchResults.map(({ obj, path }) => (
              <div
                key={obj.id}
                data-obj-id={obj.id}
                onClick={(e) => useStudioStore.getState().selectObject(obj.id, e.shiftKey || e.ctrlKey || e.metaKey)}
                className={`flex items-center gap-1.5 py-1 px-2 mx-1 rounded cursor-pointer transition-colors ${selectedIds.includes(obj.id) ? 'bg-emerald-500/20 text-emerald-300' : 'text-white/60 hover:bg-white/5 hover:text-white/80'}`}
              >
                <span className="text-white/40 shrink-0">{getObjectIcon(obj)}</span>
                <div className="flex-1 min-w-0">
                  <div className="text-xs truncate">{obj.name}</div>
                  {path && <div className="text-[9px] text-white/25 truncate">{path}</div>}
                </div>
              </div>
            ))}
          </div>
        ) : (
        <>
        <CollapsibleFolder
          label="Primitives"
          icon={<Box className="w-3.5 h-3.5" />}
          count={rootObjects.length + treeInstances.length + waterBodies.length}
          accentColor="text-blue-400/70"
          onDropObjects={(ids) => useStudioStore.getState().reparentObjects(ids, null)}
          onToggleVisibility={() => toggleVisibilityForParts(primitiveObjects as StudioPart[])}
          onDelete={() => {
            // Delete every root object (parts directly, groups via cascade).
            const store = useStudioStore.getState();
            rootObjects.forEach((obj) => store.removeObject(obj.id));
            deleteAllTrees();
            deleteAllWater();
          }}
        >
          {/* pass 26.1: drop zone - dragging objects here moves them OUT of
              their group, back to the top level. */}
          <div
            className="wb-root-dropzone"
            onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-wb-objects')) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
            onDrop={(e) => {
              if (!e.dataTransfer.types.includes('application/x-wb-objects')) return;
              e.preventDefault();
              try {
                const ids = JSON.parse(e.dataTransfer.getData('application/x-wb-objects')) as string[];
                if (ids.length > 0) useStudioStore.getState().reparentObjects(ids, null);
              } catch { /* bad payload - ignore */ }
            }}
          >
          {rootObjects.length === 0 && treeInstances.length === 0 && waterBodies.length === 0 ? (
            <div className="px-4 py-6 text-center"><Box className="w-6 h-6 text-white/10 mx-auto mb-1" /><p className="text-[10px] text-white/20">No primitives yet</p><p className="text-[10px] text-white/15">Insert a part to begin</p></div>
          ) : (
            <>
              {rootObjects.map((obj) => {
                const isSel = selectedIds.includes(obj.id);
                // worldLoadNonce in the key: a loaded world remounts the
                // tree so every folder starts collapsed.
                return <TreeNode key={`${obj.id}-${worldLoadNonce}`} obj={obj} depth={1} isSelected={isSel} />;
              })}
              {waterBodies.map((water) => (
                <div key={water.id} data-obj-id={water.id} className={`flex items-center gap-1.5 px-3 py-1 cursor-pointer transition-colors ${isWaterSelected(water.id) ? 'bg-cyan-500/15 text-cyan-300' : 'text-white/60 hover:bg-white/5 hover:text-white/80'}`} style={{ paddingLeft: `${1 * 12 + 12}px` }} onClick={(e) => selectWater(water.id, e.shiftKey)}>
                  <Waves className="w-3.5 h-3.5 text-cyan-400/70 shrink-0" /><span className="text-xs flex-1 truncate">{water.name}</span>
                  <button onClick={(e) => { e.stopPropagation(); useStudioStore.getState().removeWaterBody(water.id); }} className="opacity-0 group-hover:opacity-100 text-white/30 hover:text-red-400 transition-colors" title="Remove water body"><Trash2 className="w-3 h-3" /></button>
                </div>
              ))}
              {treeInstances.map((tree, i) => (
                <div key={tree.id} data-obj-id={tree.id} className={`flex items-center gap-1.5 px-3 py-1 cursor-pointer transition-colors group ${isTreeSelected(tree.id) ? 'bg-green-500/15 text-green-300' : 'text-white/60 hover:bg-white/5 hover:text-white/80'}`} style={{ paddingLeft: `${1 * 12 + 12}px` }} onClick={(e) => selectTree(tree.id, e.shiftKey)}>
                  <TreeDeciduous className="w-3.5 h-3.5 text-green-400/70 shrink-0" /><span className="text-xs flex-1 truncate capitalize">{tree.variant} Tree {i + 1}</span>
                  <button onClick={(e) => { e.stopPropagation(); useStudioStore.getState().removeTree(tree.id); }} className="opacity-0 group-hover:opacity-100 text-white/30 hover:text-red-400 transition-colors" title="Remove tree"><Trash2 className="w-3 h-3" /></button>
                </div>
              ))}
            </>
          )}
          </div>
        </CollapsibleFolder>

        <CollapsibleFolder
          label="Player"
          icon={<User className="w-3.5 h-3.5" />}
          count={characterParts.length + 1}
          accentColor="text-pink-400/70"
          onDelete={() => deleteParts(characterParts)}
        >
          <CollapsibleFolder
            label="Character"
            icon={<User className="w-3.5 h-3.5" />}
            count={characterParts.length + 1}
            accentColor="text-pink-400/60"
            defaultOpen={true}
            onToggleVisibility={() => toggleVisibilityForParts(characterParts)}
            onDelete={() => deleteParts(characterParts)}
          >
            {/* v1.3 (user request): the CharacterRoot part was DELETED. It
                used to be a special hitbox + spawn point part; the character
                now spawns at the Spawn part (or the world's Spawn Position
                setting) and uses the standard hitbox. Only the editable
                character body parts remain here. */}
            {characterParts.length === 0 ? (
              <div className="px-4 py-3 text-center"><p className="text-[10px] text-white/20">No character parts</p><button onClick={() => useStudioStore.getState().addDefaultCharacterParts()} className="mt-1 text-[10px] text-indigo-400 hover:text-indigo-300">+ Add default parts</button></div>
            ) : (
              characterParts.map((part) => (
                <div key={part.id} data-obj-id={part.id} className={`flex items-center gap-1 py-1 px-2 cursor-pointer group transition-colors ${isCharacterPartSelected(part.id) ? 'bg-emerald-500/20 text-emerald-300 border-l-2 border-emerald-400' : 'text-white/60 hover:bg-white/5 hover:text-white/80 border-l-2 border-transparent'}`} style={{ paddingLeft: '52px' }} onClick={(e) => selectCharacterPart(part.id, e.shiftKey)}>
                  <span className="text-pink-400/60"><User className="w-3 h-3" /></span><span className="text-xs truncate flex-1">{part.name}</span>
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    {(part.rules || []).length > 0 && <span className="text-amber-400/60" title={`${(part.rules || []).length} rule(s)`}><Zap className="w-3 h-3" /></span>}
                    <button onClick={(e) => { e.stopPropagation(); useStudioStore.getState().updateObject(part.id, { showInWorld: part.showInWorld === false ? true : false } as any); }} className={`transition-colors ${part.showInWorld === false ? 'text-white/20 hover:text-white/40' : 'text-emerald-400/70 hover:text-emerald-300'}`} title={part.showInWorld === false ? 'Show in World' : 'Hide in World'}>{part.showInWorld === false ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}</button>
                    <button onClick={(e) => { e.stopPropagation(); useStudioStore.getState().removeObject(part.id); }} className="text-white/30 hover:text-red-400 transition-colors" title="Delete part"><Trash2 className="w-3 h-3" /></button>
                  </div>
                </div>
              ))
            )}
          </CollapsibleFolder>
          <CollapsibleFolder
            label="Inventory"
            icon={<Backpack className="w-3.5 h-3.5" />}
            count={inventoryItems.length}
            accentColor="text-white/40"
            defaultOpen={false}
            onDropObjects={(ids) => {
              // v7.5: drop parts OR groups straight into the inventory.
              const store = useStudioStore.getState();
              ids.forEach((id) => store.sendObjectToInventory(id));
              store.addConsoleMessage('success', `[Inventory] Sent ${ids.length} object(s) to the player inventory.`);
            }}
          >
            {inventoryItems.length === 0 && (
              <div className="px-4 py-3 text-center"><Backpack className="w-5 h-5 text-white/10 mx-auto mb-1" /><p className="text-[10px] text-white/20">Right-click a part or group and pick</p><p className="text-[10px] text-white/15">"Send to Inventory" to fill this</p></div>
            )}
            {inventoryItems.map((item) => (
              <div key={item.id}>
                <div
                  onClick={(e) => { e.stopPropagation(); setSelectedInventoryItemId(selectedInventoryItemId === item.id ? null : item.id); }}
                  className={`group flex items-center gap-1.5 px-2 py-1 mx-2 mb-1 rounded border-l-2 cursor-pointer transition-colors ${
                    selectedInventoryItemId === item.id
                      ? 'bg-white/10 border-[#4a86e8]'
                      : 'border-transparent hover:bg-white/5'
                  }`}
                  title={`${item.sourceType} item: click to select, spawn puts it back into the world`}
                >
                  <Backpack className="w-3 h-3 text-white/45 shrink-0" />
                  <span className={`text-xs truncate flex-1 ${selectedInventoryItemId === item.id ? 'text-white/90' : 'text-white/70'}`}>{item.name}</span>
                  <span className="text-[9px] text-white/25">{item.sourceType}</span>
                  <button
                    onClick={(e) => { e.stopPropagation(); useStudioStore.getState().spawnInventoryItem(item.id); }}
                    className="opacity-0 group-hover:opacity-100 text-[9px] px-1.5 py-0.5 rounded bg-white/5 text-emerald-300 hover:bg-white/10 border border-white/10"
                    title="Spawn back into the world"
                  >spawn</button>
                  <button
                    onClick={(e) => { e.stopPropagation(); useStudioStore.getState().removeInventoryItem(item.id); }}
                    className="opacity-0 group-hover:opacity-100 text-white/30 hover:text-red-400"
                    title="Delete item"
                  ><Trash2 className="w-3 h-3" /></button>
                </div>
                {/* pass 27.2: select an item to rename it and edit its hand
                    grip (position / rotation / scale) with a live preview. */}
                {selectedInventoryItemId === item.id && <InventoryItemEditor itemId={item.id} />}
              </div>
            ))}
          </CollapsibleFolder>
        </CollapsibleFolder>

        {/* v7.6: StarterUI REPLACED Interface - the home of every 2D screen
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
        </CollapsibleFolder>

        <CollapsibleFolder label="OverseerTools" icon={<Wrench className="w-3.5 h-3.5" />} count={0} accentColor="text-cyan-400/70" defaultOpen={false}>
          <div className="px-4 py-3 text-center"><Wrench className="w-5 h-5 text-white/10 mx-auto mb-1" /><p className="text-[10px] text-white/20">Advanced tools</p><p className="text-[10px] text-white/15">will appear here</p></div>
        </CollapsibleFolder>
        </>
        )}

      </div></div>
    </div>
  );
}
