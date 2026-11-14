'use client';

// ═══════════════════════════════════════════════════════════════════
// Player item bar (hotbar) + backpack overlay + 3D item previews
// ═══════════════════════════════════════════════════════════════════
// Rendered OUTSIDE the play Canvas as DOM (same pattern as the Tower
// Sword Fight / Build to Survive HUDs). 4 slots, each showing a live
// 3D preview (offscreen render → cached PNG, like BtsToolPreview) and
// the item's name. Clicking a slot selects the item (the player holds
// it); clicking the SELECTED slot deselects it. When more than 4 items
// exist, a small expand button (same style) opens the backpack where
// items can be dragged into the bar (Roblox-style).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Backpack, X, PackageOpen, Hand } from 'lucide-react';
import { useStudioStore, isPart, StudioObject, HOTBAR_SLOT_COUNT } from '@/lib/studio-store';
import { playerInventory, InventorySnapshot } from '@/lib/player-inventory';
import { createPartGeometry } from '@/lib/game-engine/parts';

// ─── 3D preview (offscreen render, cached by content hash) ───

const previewCache = new Map<string, string>();

function hashObjects(objects: StudioObject[]): string {
  let h = '';
  for (const o of objects) {
    if (!isPart(o)) continue;
    h += `${o.type}|${o.size.x},${o.size.y},${o.size.z}|${o.color}|${Math.round(o.position.x * 10)},${Math.round(o.position.y * 10)},${Math.round(o.position.z * 10)};`;
  }
  return h;
}

function renderPreview(objects: StudioObject[]): string | null {
  try {
    const scene = new THREE.Scene();
    scene.add(new THREE.DirectionalLight(0xffffff, 1.6));
    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const holder = new THREE.Group();
    for (const o of objects) {
      if (!isPart(o)) continue;
      const { geometry } = createPartGeometry(o.type, o.size);
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(o.color),
        roughness: 0.6,
        metalness: 0.1,
        transparent: o.transparency > 0,
        opacity: o.transparency > 0 ? Math.max(0.15, 1 - o.transparency) : 1,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(o.position.x, o.position.y, o.position.z);
      mesh.rotation.set(
        THREE.MathUtils.degToRad(o.rotation.x),
        THREE.MathUtils.degToRad(o.rotation.y),
        THREE.MathUtils.degToRad(o.rotation.z),
      );
      holder.add(mesh);
    }
    scene.add(holder);
    // auto-fit camera (the BTS technique)
    const box = new THREE.Box3().setFromObject(holder);
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(0.3, box.getBoundingSphere(new THREE.Sphere()).radius);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 600);
    const dir = new THREE.Vector3(0.9, 0.6, 1.1).normalize();
    const dist = (radius / Math.sin((35 * Math.PI) / 360)) * 1.15;
    camera.position.copy(center).addScaledVector(dir, dist);
    camera.lookAt(center);
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setSize(96, 96);
    renderer.render(scene, camera);
    const url = renderer.domElement.toDataURL('image/png');
    scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) (mesh.material as THREE.Material).dispose();
    });
    renderer.dispose();
    return url;
  } catch {
    return null;
  }
}

function InventoryItemPreview({ objects, size = 48 }: { objects: StudioObject[] | null; size?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!objects || objects.length === 0) return;
    const hash = hashObjects(objects);
    const cached = previewCache.get(hash);
    if (cached) { setUrl(cached); return; }
    const rendered = renderPreview(objects);
    if (rendered) {
      previewCache.set(hash, rendered);
      setUrl(rendered);
    }
  }, [objects]);
  if (!url) {
    return (
      <span
        className="rounded border border-white/10"
        style={{ width: size, height: size, display: 'inline-block', background: 'linear-gradient(135deg,#2a3550,#1a2236)' }}
      />
    );
  }
  return <img src={url} width={size} height={size} alt="" style={{ objectFit: 'contain' }} draggable={false} />;
}

// ─── snapshot polling hook ───

export function useInventorySnapshot(active: boolean): InventorySnapshot | null {
  const [snap, setSnap] = useState<InventorySnapshot | null>(null);
  useEffect(() => {
    if (!active) { setSnap(null); return; }
    let lastRev = -1;
    const iv = setInterval(() => {
      const s = playerInventory.getSnapshot();
      if (s.rev !== lastRev) { lastRev = s.rev; setSnap(s); }
    }, 100);
    return () => clearInterval(iv);
  }, [active]);
  return snap;
}

// ─── the hotbar ───

export function PlayerInventoryHotbar({ active }: { active: boolean }) {
  const snap = useInventorySnapshot(active);
  const isPlaying = useStudioStore((s) => s.playState.isPlaying);
  const live = active && isPlaying && !!snap && snap.items.length > 0;
  const [backpackOpen, setBackpackOpen] = useState(false);
  const [barDragging, setBarDragging] = useState<string | null>(null);
  const showExpand = live && snap!.items.length > HOTBAR_SLOT_COUNT;

  if (!live) return null;

  const itemById = new Map(snap!.items.map((i) => [i.itemId, i]));

  return (
    <>
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-end gap-1.5">
        {Array.from({ length: HOTBAR_SLOT_COUNT }).map((_, i) => {
          const itemId = snap!.slots[i];
          const item = itemId ? itemById.get(itemId) : undefined;
          const selected = snap!.selectedSlot === i;
          return (
            <button
              key={i}
              onClick={() => playerInventory.selectSlot(i)}
              draggable={!!item}
              onDragStart={(e) => { if (item) { e.dataTransfer.setData('text/wb-item', item.itemId); setBarDragging(item.itemId); } }}
              onDragEnd={() => setBarDragging(null)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData('text/wb-item') || barDragging;
                if (!id) return;
                if (itemId && id !== itemId) playerInventory.swapSlotWithItem(i, id); // object onto object = switch
                else if (!itemId) playerInventory.assignSlot(id, i);
              }}
              className={`wb-btn w-16 h-20 flex flex-col items-center justify-center relative overflow-hidden ${selected ? 'wb-btn-yellow' : ''}`}
              style={{ opacity: item ? 1 : 0.4 }}
              title={item ? `${item.name} (click to ${selected ? 'deselect' : 'hold'}, drag to move)` : 'Empty slot'}
            >
              <span className="absolute top-0.5 left-1 text-[9px] text-white/50 font-bold">{i + 1}</span>
              {item ? (
                <>
                  <span className="w-12 h-12 mt-1"><InventoryItemPreview objects={playerInventory.getItemObjects(item.itemId)} /></span>
                  <span className="text-[9px] mt-0.5 font-bold max-w-full truncate px-1">{item.name}</span>
                </>
              ) : (
                <span className="text-[9px] text-white/25">empty</span>
              )}
            </button>
          );
        })}
        {showExpand && (
          <button
            onClick={() => setBackpackOpen(true)}
            className="wb-btn w-11 h-11 flex flex-col items-center justify-center relative"
            title="Open inventory (drag items into the bar)"
          >
            <Backpack className="w-5 h-5" />
            <span className="text-[9px] text-white/60 mt-0.5">{snap!.items.length}</span>
          </button>
        )}
      </div>
      {backpackOpen && (
        <PlayerBackpackOverlay snap={snap!} barDragging={barDragging} onBarDragging={setBarDragging} onClose={() => setBackpackOpen(false)} />
      )}
    </>
  );
}

// ─── the backpack (drag & drop items into the bar, Roblox-style) ───

function PlayerBackpackOverlay({ snap, barDragging, onBarDragging, onClose }: {
  snap: InventorySnapshot;
  /** Item currently dragged out of the REAL hotbar below (the dialog has no hotbar of its own). */
  barDragging: string | null;
  onBarDragging: (id: string | null) => void;
  onClose: () => void;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const itemById = new Map(snap.items.map((i) => [i.itemId, i]));

  return (
    <div className="absolute inset-0 z-40 bg-black/40 flex items-center justify-center" onClick={onClose}>
      <div
        className="wb-chrome rounded-xl p-4 w-[min(92vw,560px)] max-h-[80vh] overflow-y-auto studio-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 mb-3">
          <Backpack className="w-4 h-4 text-amber-400" />
          <h3 className="text-sm font-bold text-white/90 flex-1">Inventory</h3>
          <button onClick={onClose} className="text-white/40 hover:text-white" title="Close"><X className="w-4 h-4" /></button>
        </div>

        {/* the backpack grid */}
        <p className="text-[10px] text-white/40 mb-2">
          {dragging
            ? 'Drop it on a slot in the bar below (or on another item to switch them).'
            : 'Drag items to the hotbar below. Dropping one item onto another switches them.'}
        </p>
        <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
          {snap.items.map((item) => {
            const inBar = snap.slots.includes(item.itemId);
            const isHeld = snap.slots[snap.selectedSlot ?? -1] === item.itemId;
            return (
              <div
                key={item.itemId}
                draggable
                onDragStart={(e) => { e.dataTransfer.setData('text/wb-item', item.itemId); if (barDragging) onBarDragging(null); setDragging(item.itemId); }}
                onDragEnd={() => setDragging(null)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  // Dropping a hotbar item onto a backpack item switches them:
                  // the backpack item takes the slot, the hotbar item falls back.
                  e.preventDefault();
                  const id = e.dataTransfer.getData('text/wb-item') || barDragging;
                  if (!id || id === item.itemId) return;
                  const slot = playerInventory.slotOf(id);
                  if (slot >= 0) playerInventory.swapSlotWithItem(slot, item.itemId);
                  onBarDragging(null);
                }}
                onClick={() => setDragging(dragging === item.itemId ? null : item.itemId)}
                className={`wb-btn p-2 flex flex-col items-center cursor-grab active:cursor-grabbing ${dragging === item.itemId ? 'ring-2 ring-amber-400' : ''}`}
              >
                <InventoryItemPreview objects={playerInventory.getItemObjects(item.itemId)} size={44} />
                <span className="text-[9px] font-bold text-white/80 mt-1 max-w-full truncate">{item.name}</span>
                <span className="text-[8px] text-white/35">{inBar ? (isHeld ? 'held' : 'in bar') : 'backpack'}</span>
                <div className="flex gap-1 mt-1">
                  <button
                    onClick={(e) => { e.stopPropagation(); playerInventory.dropItem(item.itemId); }}
                    className="text-[8px] flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white/5 text-white/50 hover:text-amber-300 border border-white/10"
                    title="Drop into the world"
                  ><PackageOpen className="w-3 h-3" />drop</button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
