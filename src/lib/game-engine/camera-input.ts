// WeildBuild camera input - THE pointer binding for both camera modes
//
// One implementation of every camera gesture (the editor rig and the play camera
// used to carry two of each, with different constants, different touch handling
// and opposite wheel rules). Pointer events throughout: a pointer only counts
// when it STARTED on the canvas, so the on-screen joystick and the HUD buttons
// (separate DOM elements) never end up steering the camera.
//
//   drag   `lookButton` drags to look / orbit (editor: left, play: right)
//   pan    `panButton` drags to slide in screen space (editor: right)
//   wheel  over the canvas only (a wheel over a pop-up scrolls the pop-up)
//   touch  one finger looks, two fingers pinch
//   menu   the context menu is suppressed over the canvas only
//
// bindCameraInput() returns the cleanup function.

export interface CameraInputOptions {
  canvas: HTMLCanvasElement;
  /** Mouse button that looks / orbits. */
  lookButton: 0 | 2;
  /** Mouse button that pans in screen space (omit for none). */
  panButton?: 0 | 2;
  /** Radians of turn per pixel of drag (already includes the user's sensitivity). */
  radiansPerPixel: () => number;
  onLook: (dx: number, dy: number) => void;
  onPan?: (dx: number, dy: number) => void;
  /** Two fingers: ratio = new finger distance / previous (> 1 = spreading). */
  onPinch?: (ratio: number) => void;
  onWheel: (deltaY: number) => void;
  /** False while a transform gizmo drags or the editor is in play mode. */
  enabled: () => boolean;
  /** Extra guard for a press (the editor's gizmo corner / overlay handles). */
  canStart?: (e: PointerEvent) => void | boolean;
  /** Called when a look drag begins, so the host can cancel an animation. */
  onGestureStart?: () => void;
}

type Drag = { kind: 'look' | 'pan'; pointerId: number; lastX: number; lastY: number };

export function bindCameraInput(opts: CameraInputOptions): () => void {
  const canvasEl = opts.canvas;

  let drag: Drag | null = null;
  // Touch pointers that started on the canvas, by pointerId.
  const touches = new Map<number, { x: number; y: number }>();
  let pinchDist: number | null = null;

  const overCanvas = (target: EventTarget | null): boolean =>
    target === canvasEl || (target instanceof Node && canvasEl.contains(target));

  const touchDistance = (): number => {
    const pts = [...touches.values()];
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  };

  const cancelAnims = (): void => { opts.onGestureStart?.(); };

  const onDown = (e: PointerEvent): void => {
    if (!opts.enabled()) return;
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size >= 2) {
        // Second finger: the pinch takes priority over the look drag.
        drag = null;
        pinchDist = touchDistance();
        cancelAnims();
        return;
      }
    } else {
      if (e.button !== opts.lookButton && e.button !== opts.panButton) return;
      if (opts.canStart && !opts.canStart(e)) return;
      if (e.button === opts.lookButton) drag = { kind: 'look', pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
      else if (e.button === opts.panButton && opts.onPan) drag = { kind: 'pan', pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
      else return;
      cancelAnims();
      if (e.button === 2) e.preventDefault();
      return;
    }
    // One touch finger: look, unless a look pointer is already claimed.
    if (!drag && touches.size === 1 && opts.canStart && !opts.canStart(e)) return;
    if (!drag) {
      drag = { kind: 'look', pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
      cancelAnims();
    }
  };

  const onMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    // Pinch: multiplicative, exactly like the editor and the play camera.
    if (e.pointerType === 'touch' && touches.size >= 2 && pinchDist !== null) {
      const d = touchDistance();
      if (d > 1 && pinchDist > 1 && opts.onPinch) opts.onPinch(d / pinchDist);
      pinchDist = d;
      return;
    }
    if (!drag || e.pointerId !== drag.pointerId || !opts.enabled()) return;
    const dx = e.clientX - drag.lastX;
    const dy = e.clientY - drag.lastY;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    if (drag.kind === 'look') opts.onLook(dx, dy);
    else opts.onPan?.(dx, dy);
  };

  const onUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') touches.delete(e.pointerId);
    if (touches.size < 2) pinchDist = null;
    if (drag && e.pointerId !== drag.pointerId) return;
    drag = null;
    // A lifted pinch may leave one finger: hand it the look role so the
    // player keeps looking without lifting and touching again.
    if (touches.size === 1) {
      const first = touches.entries().next().value as [number, { x: number; y: number }] | undefined;
      if (first) drag = { kind: 'look', pointerId: first[0], lastX: first[1].x, lastY: first[1].y };
    }
  };

  const onWheel = (e: WheelEvent): void => {
    if (!opts.enabled()) return;
    if (!overCanvas(e.target)) return; // a wheel over a pop-up scrolls the pop-up
    e.preventDefault();
    cancelAnims();
    opts.onWheel(e.deltaY);
  };

  const onContextMenu = (e: MouseEvent): void => {
    // Right-click stays free inside pop-ups (copy a username...); it is only
    // suppressed over the canvas, where it would fight the camera drag.
    if (!overCanvas(e.target)) return;
    e.preventDefault();
  };

  const onBlur = (): void => { drag = null; touches.clear(); pinchDist = null; };

  canvasEl.style.touchAction = 'none'; // the canvas owns its touches (no browser pan/zoom)
  canvasEl.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  window.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('blur', onBlur);

  return () => {
    canvasEl.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    window.removeEventListener('wheel', onWheel);
    window.removeEventListener('contextmenu', onContextMenu);
    window.removeEventListener('blur', onBlur);
  };
}
