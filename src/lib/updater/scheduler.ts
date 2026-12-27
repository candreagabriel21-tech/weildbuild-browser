"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Updater scheduler (calm / panic / delayed)
// ═══════════════════════════════════════════════════════════
// Owns the cadence of the periodic version check. The spec:
//
//   • The app checks once on open and every 2 minutes while open.
//   • If a check fails, retry once per minute until it succeeds.
//   • When the user dismisses an update with "Not Now", switch to
//     Delayed: check every 5 minutes and do NOT re-show the prompt
//     (the user already said no - only a NEWER version can prompt
//     again, or a manual check from Settings).
//
// We model this with three named states:
//
//   calm    → check every 2 minutes, prompt on new version.
//   panic   → check every 1 minute, prompt on new version.
//             Entered when a check FAILS so we keep hunting for the
//             file. Stay here until one check succeeds, then back
//             to calm.
//   delayed → check every 5 minutes, do NOT prompt. Entered when the
//             user clicks "Not Now" on the update card. Stays until
//             a newer version than the one they dismissed appears,
//             or until they click "Check for updates" in Settings.
//
// Hard guarantee: NEVER more than one check in flight. A pending
// timer is replaced (not stacked) when state changes; an in-flight
// check is cancelled by an AbortController before the next one
// starts. This is what prevents the "opening the app + the 2-min
// timer both firing at once" double-check that would waste the
// user's resources.

export type SchedulerState = "calm" | "panic" | "delayed";

export const INTERVAL_MS: Record<SchedulerState, number> = {
  calm: 2 * 60 * 1000, // 2 min
  panic: 1 * 60 * 1000, // 1 min
  delayed: 5 * 60 * 1000, // 5 min
};

export type CheckFn = (signal: AbortSignal) => Promise<void>;

export interface SchedulerHandle {
  /** Current state. */
  state: SchedulerState;
  /** True iff a check is in flight right now. */
  busy: boolean;
  /** Stop the scheduler and cancel any in-flight check. */
  stop: () => void;
  /** Force a state transition (used by Settings → Check for updates). */
  setState: (s: SchedulerState) => void;
  /** Force a one-shot check now (without disturbing the cadence). */
  checkNow: () => Promise<void>;
}

/**
 * Build a scheduler. The `check` callback receives an AbortSignal
 * that is aborted when the scheduler is stopped or a re-check is
 * forced before the previous one returned. The callback MUST
 * observe the signal (fetch() does automatically when passed as
 * `signal`).
 *
 * The scheduler starts in "calm" and fires the first check
 * immediately (the "check once every time the app is opened"
 * requirement).
 */
export function startScheduler(check: CheckFn): SchedulerHandle {
  let state: SchedulerState = "calm";
  let busy = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: AbortController | null = null;
  // Token guards the finally block so an aborted old run() cannot
  // clobber a new run()'s busy/inFlight state (bug 6.3 fix).
  let runToken = 0;

  const arm = () => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      void run();
    }, INTERVAL_MS[state]);
  };

  const run = async () => {
    if (stopped || busy) return; // NEVER more than one in flight
    busy = true;
    const myToken = ++runToken;
    inFlight = new AbortController();
    // NOTE: `state` and `busy` are closure variables exposed on the
    // handle via getters (below). The getters return the LIVE values,
    // so we never need to write back to `handle.state`/`handle.busy`
    // here - that would fail anyway because they're read-only getters.
    try {
      await check(inFlight.signal);
      // Success: any failure-driven panic goes back to calm.
      if (state === "panic") state = "calm";
    } catch {
      // The check itself owns its error UI. The scheduler only
      // reacts to the failure by going panic so we hunt harder.
      // Only flip if this is still the active run - a stale run
      // aborted by checkNow must not change the cadence.
      if (myToken === runToken && state === "calm") state = "panic";
    } finally {
      // Only reset state if WE are still the active run. Otherwise a
      // newer run owns these slots and we must not clobber them.
      if (myToken === runToken) {
        busy = false;
        inFlight = null;
        arm(); // schedule the next tick at the (possibly new) interval
      }
    }
  };

  const stop = () => {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (inFlight) inFlight.abort();
    inFlight = null;
    busy = false;
  };

  const setState = (s: SchedulerState) => {
    if (state === s) return;
    state = s;
    // Reschedule at the new interval. If a check is in flight we let
    // it finish - aborting a running check just to change the cadence
    // wastes the work it has already done.
    if (!busy) arm();
  };

  const checkNow = async () => {
    // If a check is already running, abort it so the forced one is
    // fresh. Bump runToken so the old run's finally is a no-op (it
    // will see myToken !== runToken and skip its cleanup), preventing
    // the old run from clobbering the new run's busy/inFlight (bug 6.3).
    if (inFlight) inFlight.abort();
    inFlight = null;
    busy = false;
    runToken++;
    await run();
  };

  const handle: SchedulerHandle = {
    get state() {
      return state;
    },
    get busy() {
      return busy;
    },
    stop,
    setState,
    checkNow,
  };

  // Fire the first check immediately (app open), then arm the timer.
  void run();

  return handle;
}
