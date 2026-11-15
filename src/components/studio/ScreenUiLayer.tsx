'use client';

// ═══════════════════════════════════════════════════════════════════
// ScreenUiLayer - StarterUI: 2D screen elements (v7.7)
// ═══════════════════════════════════════════════════════════════════
// Renders every isScreenUi part as a real 2D element on an overlay
// (absolutely positioned over the canvas container, pointer-events on).
//
// EDIT mode: click to select (syncs with the 3D selection), drag the
// body to move, drag the corner handle to resize, and with the Rotate
// tool active drag the top handle to rotate (one undo entry per
// gesture via beginTransformGesture/endTransformGesture). Delete key
// and the explorer trash work because these are ordinary parts.
//
// PLAY mode: buttons become live - a click fires the same path a 3D
// part click does (WeildCode when_clicked rules + WeLua welu.onClick).
// Elements are read-only (no drag/resize) while playing.
//
// SIZING (v7.7): the CENTER position stays normalized (0..1 of the
// container = "position on the screen"), but the SIZE is in absolute
// DESIGN PIXELS (rect.w * 1280, rect.h * 720). That is what keeps a
// button the same physical size in the studio viewport and in the
// published game player - the old version scaled both axes with the
// container, so the same element rendered bigger or stretched in the
// game window. Rotation is in degrees (screenRotation).
//
// GESTURES (pass 27.2): move/resize/rotate write the element's DOM
// style DIRECTLY (rAF-coalesced) while dragging and commit ONE store
// write on release. The old version pushed a full zustand update per
// pointermove, which cloned the whole objects Map and reconciled the
// 3D scene per event - that was the visible drag lag.
//
// SNAPPING (pass 27.2): the same Toggle Snapping / Snap Unit settings
// the 3D tools use now apply to StarterUI. 1 grid stud = 10 design
// px; rotation snaps in 15 degree steps while snapping is active
// (hold Shift for 15-degree steps even with snapping off, matching
// the 3D gizmo's fixed rotation snap). Hold G to invert mid-drag.
//
// TEXT VARIABLES (pass 27.2): a label containing $name or $(name)
// renders the live value - built-ins ($username, $hp/$health,
// $maxHealth/$maxhp, $speed), the element's own objectVariables and
// globalVariables. Unknown names stay literal so typos are visible.
//
// Layers (uiLayer, higher renders on top) and corner style
// (uiCorner: "sharp" | "rounded") come from the properties panel.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStudioStore, isPart, StudioPart } from '@/lib/studio-store';
import { weildCodeEngine } from '@/lib/weildcode-engine';
import { weluRuntime } from '@/lib/welu/welu-runtime';
import { reportClick } from '@/lib/netcode-bridge';

/** Design space: rect.w/h are stored as fractions of this. */
export const UI_DESIGN_W = 1280;
export const UI_DESIGN_H = 720;

/** pass 27.2: 1 grid stud maps to this many design pixels for StarterUI
 * snapping - the same Toggle Snapping / Snap Unit the 3D tools use. */
const UI_PX_PER_STUD = 10;
const UI_ROTATE_STEP_DEG = 15;

/** pass 27.2: live $variable interpolation for StarterUI text.
 * Supports both $name and $(name). Resolution order: built-ins
 * (username, hp/health, maxHealth/maxhp, speed) -> the element's own
 * objectVariables -> globalVariables. Unknown names stay literal. */
export function interpolateUiText(
  text: string,
  ctx: {
    username: string;
    health: number;
    maxHealth: number;
    speed: number;
    objectVars?: Record<string, unknown>;
    globals: Record<string, unknown>;
  },
): string {
  if (!text || text.indexOf('$') === -1) return text;
  return text.replace(/\$([A-Za-z_][A-Za-z0-9_]*)|\$\(([^)\s]{1,64})\)/g, (all, bare, paren) => {
    const name = String(bare ?? paren ?? '');
    switch (name) {
      case 'username': return ctx.username;
      case 'hp': case 'health': return String(Math.round(ctx.health));
      case 'maxHealth': case 'maxhp': return String(Math.round(ctx.maxHealth));
      case 'speed': return String(ctx.speed > 0 ? Math.round(ctx.speed * 10) / 10 : 10.8);
      default: break;
    }
    const own = ctx.objectVars?.[name];
    if (own !== undefined) return String(own);
    const g = ctx.globals[name];
    if (g !== undefined) return String(g);
    return all; // unknown: keep the literal
  });
}

/** pass 27.2: the effective StarterUI snap step in design px (0 = off).
 * Honors the same snapToGrid / snapInvert / gridSize state as the 3D
 * tools, including the hold-G invert. */
function uiSnapPx(): number {
  const s = useStudioStore.getState();
  const active = s.snapToGrid !== s.snapInvert;
  return active && s.gridSize > 0 ? s.gridSize * UI_PX_PER_STUD : 0;
}

/** One 2D element. Play mode adds nothing; edit mode adds chrome. */
function ScreenElement({ part, playing, container }: {
  part: StudioPart;
  playing: boolean;
  container: React.RefObject<HTMLDivElement | null>;
}) {
  const selected = useStudioStore((s) => s.selectedIds.includes(part.id));
  const activeTool = useStudioStore((s) => s.activeTool);
  const [dragging, setDragging] = useState(false);
  const gestureRef = useRef(false);
  const elRef = useRef<HTMLDivElement | null>(null);

  const rect = part.screenRect ?? { x: 0.5, y: 0.5, w: 0.18, h: 0.08 };
  const rotation = part.screenRotation ?? 0;
  const layer = part.uiLayer ?? 0;
  const label = part.label ?? '';

  // pass 27.2: subscribe to the slices $variables read so the text is
  // live (rules/WeLua writing variables re-renders just this element).
  const globalVariables = useStudioStore((s) => s.globalVariables);
  const health = useStudioStore((s) => s.playState.characterHealth);
  const maxHealth = useStudioStore((s) => s.playState.characterMaxHealth);
  const speed = useStudioStore((s) => s.playState.characterSpeed);
  const displayLabel = useMemo(() => interpolateUiText(label, {
    username: weildCodeEngine.getLocalUsername(),
    health,
    maxHealth,
    speed,
    objectVars: part.objectVariables as Record<string, unknown> | undefined,
    globals: globalVariables as Record<string, unknown>,
  }), [label, health, maxHealth, speed, part.objectVariables, globalVariables]);

  const pxW = Math.max(24, rect.w * UI_DESIGN_W);
  const pxH = Math.max(16, rect.h * UI_DESIGN_H);
  const isText = part.type === 'Text';
  const sharp = part.uiCorner === 'sharp';
  const style: React.CSSProperties = {
    position: 'absolute',
    left: `${(rect.x - rect.w / 2) * 100}%`,
    top: `${(rect.y - rect.h / 2) * 100}%`,
    width: pxW,
    height: pxH,
    transform: rotation ? `rotate(${rotation}deg)` : undefined,
    zIndex: 100 + layer,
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
    const el = elRef.current;
    if (!el) return;
    const box = container.current?.getBoundingClientRect();
    if (!box) return;
    const startPx = { x: e.clientX, y: e.clientY };
    const startRect = { ...rect };
    let moved = false;
    let raf = 0;
    let finalPos: { x: number; y: number } | null = null;
    let pendingPos: { x: number; y: number } | null = null;
    setDragging(true);
    // pass 27.2: paint straight to the DOM at most once per frame - the
    // store only learns the final rect on release.
    const applyDom = () => {
      raf = 0;
      const p = pendingPos;
      pendingPos = null;
      if (!p) return;
      el.style.left = `${(p.x - startRect.w / 2) * 100}%`;
      el.style.top = `${(p.y - startRect.h / 2) * 100}%`;
    };
    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startPx.x) / box.width;
      const dy = (ev.clientY - startPx.y) / box.height;
      if (!moved && (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002)) {
        moved = true;
        startGesture();
      }
      if (!moved) return;
      let nx = Math.min(1, Math.max(0, startRect.x + dx));
      let ny = Math.min(1, Math.max(0, startRect.y + dy));
      const gPx = uiSnapPx();
      if (gPx > 0) {
        const gx = gPx / UI_DESIGN_W;
        const gy = gPx / UI_DESIGN_H;
        nx = Math.min(1, Math.max(0, Math.round(nx / gx) * gx));
        ny = Math.min(1, Math.max(0, Math.round(ny / gy) * gy));
      }
      finalPos = { x: nx, y: ny };
      pendingPos = finalPos;
      if (!raf) raf = requestAnimationFrame(applyDom);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (finalPos) applyDom(); // final paint from the last computed value
      setDragging(false);
      if (finalPos) {
        useStudioStore.getState().updateObject(part.id, {
          screenRect: { ...startRect, x: finalPos.x, y: finalPos.y },
        } as any);
      }
      endGesture();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [playing, part.id, rect, container]);

  // ── resize: corner handle (the Resize tool for UI elements) ──
  const onPointerDownHandle = useCallback((e: React.PointerEvent) => {
    e.stopPropagation();
    const el = elRef.current;
    if (!el) return;
    const box = container.current?.getBoundingClientRect();
    if (!box) return;
    const startPx = { x: e.clientX, y: e.clientY };
    const startRect = { ...rect };
    let resized = false;
    let raf = 0;
    let finalSize: { w: number; h: number } | null = null;
    let pendingSize: { w: number; h: number } | null = null;
    const applyDom = () => {
      raf = 0;
      const s = pendingSize;
      pendingSize = null;
      if (!s) return;
      el.style.width = `${s.w}px`;
      el.style.height = `${s.h}px`;
    };
    const onMove = (ev: PointerEvent) => {
      const dx = ((ev.clientX - startPx.x) / box.width) * UI_DESIGN_W;
      const dy = ((ev.clientY - startPx.y) / box.height) * UI_DESIGN_H;
      if (!resized) {
        resized = true;
        startGesture();
      }
      let wPx = Math.max(24, startRect.w * UI_DESIGN_W + dx);
      let hPx = Math.max(16, startRect.h * UI_DESIGN_H + dy);
      const gPx = uiSnapPx();
      if (gPx > 0) {
        wPx = Math.max(24, Math.round(wPx / gPx) * gPx);
        hPx = Math.max(16, Math.round(hPx / gPx) * gPx);
      }
      finalSize = { w: wPx, h: hPx };
      pendingSize = finalSize;
      if (!raf) raf = requestAnimationFrame(applyDom);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (finalSize) applyDom();
      if (finalSize) {
        useStudioStore.getState().updateObject(part.id, {
          screenRect: {
            ...startRect,
            w: Math.max(0.02, finalSize.w / UI_DESIGN_W),
            h: Math.max(0.015, finalSize.h / UI_DESIGN_H),
          },
        } as any);
      }
      endGesture();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [part.id, rect, container]);

  // ── rotate: top handle, visible when the Rotate tool is active ──
  const onPointerDownRotate = useCallback((e: React.PointerEvent) => {
    e.stopPropagation();
    const el = elRef.current;
    if (!el) return;
    const box = container.current?.getBoundingClientRect();
    if (!box) return;
    // rotation pivot = the element's center, in screen px
    const cx = box.left + rect.x * box.width;
    const cy = box.top + rect.y * box.height;
    const startAngle = Math.atan2(e.clientY - cy, e.clientX - cx) * (180 / Math.PI);
    const startRot = rotation;
    let rotated = false;
    let raf = 0;
    let finalRot: number | null = null;
    let pendingRot: number | null = null;
    startGesture();
    const applyDom = () => {
      raf = 0;
      const r = pendingRot;
      pendingRot = null;
      if (r === null) return;
      el.style.transform = r ? `rotate(${r}deg)` : 'none';
    };
    const onMove = (ev: PointerEvent) => {
      const angle = Math.atan2(ev.clientY - cy, ev.clientX - cx) * (180 / Math.PI);
      let next = startRot + (angle - startAngle);
      // pass 27.2: snapping active = the 3D gizmo's fixed 15-degree
      // rotation snap; Shift offers the same steps with snapping off.
      if (uiSnapPx() > 0 || ev.shiftKey) next = Math.round(next / UI_ROTATE_STEP_DEG) * UI_ROTATE_STEP_DEG;
      next = ((Math.round(next) % 360) + 360) % 360;
      finalRot = next;
      pendingRot = finalRot;
      if (!raf) raf = requestAnimationFrame(applyDom);
      rotated = true;
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (finalRot !== null) applyDom();
      if (finalRot !== null) {
        useStudioStore.getState().updateObject(part.id, { screenRotation: finalRot } as any);
      }
      endGesture();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [part.id, rect.x, rect.y, rotation, container]);

  // look per type: Button = chunky, Sign = banner, Panel = plate, Text = bare text
  const base = 'absolute inset-0 flex items-center justify-center overflow-hidden user-select-none';
  const look = isText
    ? ''
    : part.type === 'Button'
      ? `${sharp ? 'rounded-none' : 'rounded-xl'} border-b-4`
      : part.type === 'Sign'
        ? `${sharp ? 'rounded-none' : 'rounded-md'} border-2`
        : `${sharp ? 'rounded-none' : 'rounded-lg'} border`;

  // font: fixed pixel size driven by the element's design-px box (no vw,
  // so the text-to-element proportion is identical in studio and game)
  const fontPx = Math.round(Math.min(Math.max(10, pxH * 0.42), (pxW / Math.max(4, displayLabel.length)) * 1.6, 64));

  return (
    <div
      ref={elRef}
      style={style}
      className="group"
      onPointerDown={onPointerDownBody}
      role={playing ? 'button' : undefined}
    >
      <div
        className={`${base} ${look} transition-shadow`}
        style={{
          backgroundColor: isText ? 'transparent' : part.color,
          borderColor: part.type === 'Button' ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.35)',
          opacity: part.transparency > 0 ? Math.max(0.1, 1 - part.transparency) : 1,
          cursor: playing ? 'pointer' : dragging ? 'grabbing' : 'grab',
          boxShadow: selected
            ? '0 0 0 2px #4a86e8'
            : isText
              ? 'none'
              : dragging
                ? '0 6px 18px rgba(0,0,0,0.4)'
                : '0 2px 8px rgba(0,0,0,0.25)',
        }}
      >
        <span
          className="px-2 text-center leading-tight font-bold"
          style={{
            color: isText ? part.color : '#ffffff',
            textShadow: isText ? 'none' : '0 1px 2px rgba(0,0,0,0.6)',
            fontSize: fontPx,
          }}
        >
          {displayLabel}
        </span>
      </div>
      {/* resize handle (edit mode only) */}
      {!playing && (
        <div
          onPointerDown={onPointerDownHandle}
          title="Drag to resize"
          className="absolute -right-1 -bottom-1 w-3.5 h-3.5 rounded-sm bg-[#4a86e8] border-2 border-[#23272a] cursor-nwse-resize opacity-0 group-hover:opacity-100 transition-opacity"
        />
      )}
      {/* rotate handle (edit mode, Rotate tool active) */}
      {!playing && activeTool === 'Rotate' && (
        <div
          onPointerDown={onPointerDownRotate}
          title="Drag to rotate (15 degree steps while snapping is on, or hold Shift)"
          className="absolute left-1/2 -top-5 -translate-x-1/2 w-4 h-4 rounded-full bg-[#f0ad4e] border-2 border-[#23272a] cursor-grab opacity-0 group-hover:opacity-100 transition-opacity"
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
      if (isPart(obj) && obj.isScreenUi && obj.showInWorld !== false) out.push(obj);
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
