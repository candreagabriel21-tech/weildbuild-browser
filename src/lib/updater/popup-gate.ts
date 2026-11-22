"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild — Update pop-up gate
// ═══════════════════════════════════════════════════════════
// While the update pop-up is open, EVERY OTHER in-app pop-up must
// be blocked and queued for when it closes (per the spec). This
// module is the single switch every pop-up checks before showing
// itself.
//
// How it's used:
//   • The update pop-up calls `acquireUpdateGate()` on open and
//     `releaseUpdateGate()` on close.
//   • Every other pop-up (announcement letters, notification cards,
//     server-connection pop-ups, moderation pop-ups, etc.) checks
//     `isUpdateGateHeld()` before rendering and, if held, defers
//     the show until the gate is released.
//
// Deferral is implemented with a window event the gated pop-up
// listens for; when the gate releases, every queued pop-up gets
// a `wb:gate-released` event and decides on its own whether to
// finally show. This keeps the gate module decoupled from any
// specific pop-up component.

export const GATE_RELEASED_EVENT = "wb:gate-released";
export const GATE_ACQUIRED_EVENT = "wb:gate-acquired";

let held = false;

/** True iff the update pop-up is currently open (and other pop-ups should hold). */
export function isUpdateGateHeld(): boolean {
  return held;
}

/** Called by the update pop-up on open. Returns a release fn. */
export function acquireUpdateGate(): () => void {
  if (held) {
    // Already open (shouldn't happen — the pop-up is singletons). Just
    // return a no-op release so the caller can still treat us idempotently.
    return () => {};
  }
  held = true;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(GATE_ACQUIRED_EVENT));
  }
  return () => releaseUpdateGate();
}

/** Called by the update pop-up on close. Notifies waiting pop-ups. */
export function releaseUpdateGate(): void {
  if (!held) return;
  held = false;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(GATE_RELEASED_EVENT));
  }
}

/**
 * Convenience hook helper (no React import — pure event subscribe).
 * Calls `cb` once, after the next gate release. Used by deferred
 * pop-ups that want to "fire when the update pop-up closes".
 */
export function onceGateReleased(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const h = () => {
    window.removeEventListener(GATE_RELEASED_EVENT, h);
    cb();
  };
  window.addEventListener(GATE_RELEASED_EVENT, h);
  return () => window.removeEventListener(GATE_RELEASED_EVENT, h);
}
