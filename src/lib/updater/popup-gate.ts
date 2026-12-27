"use client";

// ═══════════════════════════════════════════════════════════════════
// WeildBuild - update pop-up gate
// ═══════════════════════════════════════════════════════════════════
// While an update pop-up (prompt / wizard / error / success) is on
// screen, EVERY other in-app pop-up is blocked and delayed until the
// update pop-up closes. Pop-ups call holdWhileUpdating() with a
// "release" closure that re-fires whatever they were about to show;
// the gate replays all held releases, in order, the moment the update
// pop-up closes.

type ReleaseFn = () => void;

let active = false;
const held: ReleaseFn[] = [];

/** Toggle: update pop-up on screen = every other pop-up is held. */
export function setUpdatePopupActive(value: boolean): void {
  if (active === value) return;
  active = value;
  if (!value) {
    const queue = [...held];
    held.length = 0;
    queue.forEach((fn) => {
      try { fn(); } catch {}
    });
  }
}

export function isUpdatePopupActive(): boolean {
  return active;
}

/**
 * v1.2.2 (fix): the updater pop-up itself acquires the same gate every
 * other pop-up respects. Returns the release closure to call when the
 * update pop-up closes. This used to be imported from here by the
 * updater store but was never exported, so the first update prompt
 * crashed with "acquireUpdateGate is not a function".
 */
export function acquireUpdateGate(): ReleaseFn {
  setUpdatePopupActive(true);
  return () => setUpdatePopupActive(false);
}

/** True while an update pop-up owns the screen. */
export function isUpdateGateHeld(): boolean {
  return active;
}

/**
 * A pop-up asks to show. Returns false = go ahead and show. Returns
 * true = an update pop-up owns the screen: hand in a closure that
 * re-shows it, and it will run as soon as the update pop-up closes.
 */
export function holdWhileUpdating(release: ReleaseFn): boolean {
  if (!active) return false;
  held.push(release);
  return true;
}
