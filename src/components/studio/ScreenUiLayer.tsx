'use client';

// ═══════════════════════════════════════════════════════════════════
// ScreenUiLayer — StarterUI: 2D screen elements (v7.6)
// ═══════════════════════════════════════════════════════════════════
// Renders every isScreenUi part as a real 2D element on an overlay
// (absolutely positioned over the canvas container, pointer-events on).
//
// EDIT mode: click to select (syncs with the 3D selection), drag the
// body to move, drag the corner handle to resize (one undo entry per
// gesture via beginTransformGesture/endTransformGesture). Delete key
// and the explorer trash work because these are ordinary parts.
//
// PLAY mode: buttons become live - a click fires the same path a 3D
// part click does (WeildCode when_clicked rules + WeLua welu.onClick).
// Elements are read-only (no drag/resize) while playing.
//
// Rects are normalized (0..1 of the container) so layouts scale with
// the window. Colors follow the part color; labels are plain DOM text.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStudioStore, isPart, StudioPart } from '@/lib/studio-store';
import { weildCodeEngine } from '@/lib/weildcode-engine';
import { weluRuntime } from '@/lib/welu/welu-runtime';
import { reportClick } from '@/lib/netcode-bridge';

/** One 2D element. Play mode adds nothing; edit mode adds chrome. */
function ScreenElement({ part, playing, container }: {
  part: StudioPart;
  playing: boolean;
  container: React.RefObject<HTMLDivElement | null>;
}) {
  const selected = useStudioStore((s) => s.selectedIds.includes(part.id));
  const [dragging, setDragging] = useState(false);
  const gestureRef = useRef(false);

  const rect = part.screenRect ?? { x: 0.5, y: 0.5, w: 0.18, h: 0.08 };
  const label = part.label ?? '';
  const style: React.CSSProperties = {
    position: 'absolute',
    left: `${(rect.x - rect.w / 2) * 100}%`,
    top: `${(rect.y - rect.h / 2) * 100}%`,
    width: `${rect.w * 100}%`,
    height: `${rect.h * 100}%`,
    // the element opts into pointer events (its container passes them through)
    pointerEvents: 'auto',
  };

  const startGesture = () => {
    if (gestureRef.current) return;
    gestureRef.current = true;
    useStudioStore.getState().beginTransformGesture();
  };
  const endGesture = () => {
    if (!gestureRef.current) return;
    gestureRef.current = false;
    useStudioStore.getState().endTransformGesture();
  };
  useEffect(() => endGesture, []); // safety: never leave a gesture open

  // ── move: pointer drag on the body ──
  const onPointerDownBody = useCallback((e: React.PointerEvent) => {
    if (playing) {
      // PLAY: this is a CLICK - fire the same pipeline as a 3D part click.
      e.stopPropagation();
      const store = useStudioStore.getState();
      if (store.netcode.mode === 'server') {
        reportClick(part.id);
        weluRuntime.handleClick(part.id);
      } else {
        weildCodeEngine.handleClick(part.id);
        weluRuntime.handleClick(part.id);
      }
      return;
    }
    // EDIT: select + begin a move drag
    e.stopPropagation();
    const store = useStudioStore.getState();
    if (!store.selectedIds.includes(part.id)) store.selectObject(part.id, e.shiftKey || e.ctrlKey || e.metaKey);
    const el = container.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const startPx = { x: e.clientX, y: e.clientY };
    const startRect = { ...rect };
    let moved = false;
    setDragging(true);
    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startPx.x) / box.width;
      const dy = (ev.clientY - startPx.y) / box.height;
      if (!moved && (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002)) {
        moved = true;
        startGesture();
      }
      if (!moved) return;
      useStudioStore.getState().updateObject(part.id, {
        screenRect: {
          ...startRect,
          x: Math.min(1, Math.max(0, startRect.x + dx)),
          y: Math.min(1, Math.max(0, startRect.y + dy)),
        },
      } as any);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDragging(false);
      endGesture();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [playing, part.id, rect, container]);

  // ── resize: corner handle ──
  const onPointerDownHandle = useCallback((e: React.PointerEvent) => {
    e.stopPropagation();
    const el = container.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    const startPx = { x: e.clientX, y: e.clientY };
    const startRect = { ...rect };
    let resized = false;
    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startPx.x) / box.width;
      const dy = (ev.clientY - startPx.y) / box.height;
      if (!resized) {
        resized = true;
        startGesture();
      }
      useStudioStore.getState().updateObject(part.id, {
        screenRect: {
          ...startRect,
          w: Math.min(1, Math.max(0.04, startRect.w + dx)),
          h: Math.min(1, Math.max(0.03, startRect.h + dy)),
        },
      } as any);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      endGesture();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [part.id, rect, container]);

  // look per type: Button = chunky rounded, Sign = banner, Panel = plate
  const base = 'absolute inset-0 flex items-center justify-center overflow-hidden user-select-none';
  const look =
    part.type === 'Button'
      ? 'rounded-xl border-b-4'
      : part.type === 'Sign'
        ? 'rounded-md border-2'
        : 'rounded-lg border';

  return (
    <div
      style={style}
      className="group"
      onPointerDown={onPointerDownBody}
      role={playing ? 'button' : undefined}
    >
      <div
        className={`${base} ${look} transition-shadow`}
        style={{
          backgroundColor: part.color,
          borderColor: part.type === 'Button' ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.35)',
          opacity: part.transparency > 0 ? Math.max(0.1, 1 - part.transparency) : 1,
          cursor: playing ? 'pointer' : dragging ? 'grabbing' : 'grab',
          boxShadow: selected
            ? '0 0 0 2px #a3e635, 0 4px 14px rgba(0,0,0,0.35)'
            : dragging
              ? '0 6px 18px rgba(0,0,0,0.4)'
              : '0 2px 8px rgba(0,0,0,0.25)',
        }}
      >
        <span
          className="px-2 text-center leading-tight font-bold"
          style={{
            color: '#ffffff',
            textShadow: '0 1px 2px rgba(0,0,0,0.6)',
            fontSize: `clamp(10px, ${Math.max(rect.w, 0.08) * 3.2}vw, 42px)`,
          }}
        >
          {label}
        </span>
      </div>
      {/* resize handle (edit mode only) */}
      {!playing && (
        <div
          onPointerDown={onPointerDownHandle}
          title="Drag to resize"
          className="absolute -right-1 -bottom-1 w-3.5 h-3.5 rounded-sm bg-lime-400 border-2 border-[#0f1522] cursor-nwse-resize opacity-0 group-hover:opacity-100 transition-opacity"
        />
      )}
    </div>
  );
}

/**
 * The overlay. Mount INSIDE the canvas container (absolute inset-0).
 * `playing` picks edit chrome vs live behaviour.
 */
export function ScreenUiLayer({ playing = false }: { playing?: boolean }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  // subscribe to the objects MAP (stable reference), then derive - a
  // selector returning a fresh [] on every snapshot causes React's
  // "getSnapshot should be cached" infinite re-render loop.
  const objects = useStudioStore((s) => s.objects);
  const uiParts = useMemo(() => {
    const out: StudioPart[] = [];
    objects.forEach((obj) => {
      if (isPart(obj) && obj.isScreenUi) out.push(obj);
    });
    return out;
  }, [objects]);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (!mounted) return null;

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 z-20 overflow-hidden"
      // pointer-events NONE on the container: the 3D canvas underneath keeps
      // every click/drag (camera, tools, gizmos). Only the elements themselves
      // opt back in with pointerEvents: 'auto'.
      style={{ pointerEvents: 'none' }}
    >
      {uiParts.map((p) => (
        <ScreenElement key={p.id} part={p} playing={playing} container={containerRef} />
      ))}
    </div>
  );
}
