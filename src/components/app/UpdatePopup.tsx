"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild — Auto-update pop-up card
// ═══════════════════════════════════════════════════════════
// The single in-app card that drives the whole update flow. Four
// visual states live in one component, all sharing the same
// dimensions and chrome (so transitions between states don't
// reflow the screen):
//
//   prompt       "Update Available" + version + Install now / Not Now
//                (Not Now hidden in launch context)
//   installing   "Installing..." + current action + blue XP-style bar
//                + "Don't close the app yet, please!"
//   success      "Success!" + "Update <v> complete." + Restart /
//                Restart later (Restart later hidden in launch context)
//   error        "Oh snap-" + code + reason + Restart / Cancel
//
// Z-index sits above the announcement letter (z-[105]) and the
// notification cards, but BELOW moderation/connection pop-ups
// (z-[110]) — a warning or ban still wins. The updater store owns
// the gate so no other pop-up can appear while this one is open.
//
// Sound: install_success.mp3 plays when state → success,
//        install_error.mp3   plays when state → error.

import type { ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Download, X, CheckCircle2, AlertTriangle, RotateCw, Loader2, Ban } from "lucide-react";
import { useUpdater } from "@/lib/updater/store";

/**
 * The progress bar is a single solid blue line that grows left→right,
 * inspired by the Windows XP loading bar but WITHOUT the chunked
 * blocks. A subtle highlight travels along it so a near-full bar
 * still looks alive (matches the spec's "single colored line" but
 * keeps the user's eye on the leading edge).
 */
function XpBar({ progress, paused }: { progress: number; paused?: boolean }) {
  const pct = Math.max(0, Math.min(1, progress)) * 100;
  return (
    <div className="w-full h-3 rounded-full bg-slate-800/80 border border-slate-700/60 overflow-hidden relative">
      <div
        className="h-full rounded-full bg-gradient-to-r from-blue-600 to-blue-400 transition-[width] duration-200 ease-out relative"
        style={{ width: `${pct}%` }}
      >
        {/* Animated traveling highlight — keeps the bar alive at any width. */}
        {!paused && (
          <div
            className="absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/40 to-transparent"
            style={{ animation: "wb-upd-shimmer 1.2s linear infinite" }}
          />
        )}
      </div>
      <style>{`@keyframes wb-upd-shimmer { 0% { left: -40%; } 100% { left: 110%; } }`}</style>
    </div>
  );
}

export function UpdatePopup() {
  const stage = useUpdater((s) => s.popupStage);
  // Don't render anything if there's nothing to show.
  if (stage === "idle") return null;
  return (
    <AnimatePresence>
      <motion.div
        key="wb-update-overlay"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[108] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
        role="dialog"
        aria-modal="true"
        aria-label="WeildBuild update"
      >
        <UpdateCard />
      </motion.div>
    </AnimatePresence>
  );
}

function UpdateCard() {
  const stage = useUpdater((s) => s.popupStage);
  return (
    <motion.div
      initial={{ scale: 0.94, y: 16 }}
      animate={{ scale: 1, y: 0 }}
      exit={{ scale: 0.94, y: 16, opacity: 0 }}
      transition={{ type: "spring", stiffness: 320, damping: 28 }}
      className="w-full max-w-md"
    >
      <div className="rounded-xl shadow-2xl shadow-indigo-950/50 overflow-hidden border border-indigo-500/30 bg-slate-900/95 backdrop-blur-xl flex flex-col">
        {stage === "prompt" && <PromptBody />}
        {stage === "installing" && <InstallingBody />}
        {stage === "success" && <SuccessBody />}
        {stage === "error" && <ErrorBody />}
      </div>
    </motion.div>
  );
}

// ─── Header helper (the big centered title) ──────────────────

function Header({
  icon,
  iconTone,
  title,
  subtitle,
  showClose,
  onClose,
}: {
  icon: ReactNode;
  iconTone: string; // tailwind class for the icon's container
  title: string;
  subtitle?: string;
  showClose?: boolean;
  onClose?: () => void;
}) {
  return (
    <div className="px-6 pt-6 pb-4 border-b border-indigo-500/20 relative">
      {showClose && onClose && (
        <button
          className="absolute right-3 top-3 p-1.5 rounded-full text-slate-500 hover:text-white hover:bg-slate-800 transition-colors"
          onClick={onClose}
          aria-label="Close"
        >
          <X className="w-4 h-4" />
        </button>
      )}
      <div className="flex flex-col items-center text-center pt-1">
        <div className={`w-14 h-14 rounded-2xl flex items-center justify-center mb-3 ${iconTone}`}>
          {icon}
        </div>
        <h2 className="text-xl font-bold bg-gradient-to-r from-indigo-400 to-violet-400 bg-clip-text text-transparent">
          {title}
        </h2>
        {subtitle && (
          <p className="text-sm text-slate-400 mt-1.5 font-mono">{subtitle}</p>
        )}
      </div>
    </div>
  );
}

// ─── PROMPT ───────────────────────────────────────────────────

function PromptBody() {
  const version = useUpdater((s) => s.popupVersion);
  const ctx = useUpdater((s) => s.popupContext);
  const startInstall = useUpdater((s) => s.startInstall);
  const dismiss = useUpdater((s) => s.dismissPrompt);
  const isLaunch = ctx === "launch";

  const onInstall = () => {
    // The store's install builder turns the version into a manifest;
    // in the real Tauri flow, the desktop shell hands us one.
    void startInstall(makeManifest(version));
  };

  return (
    <>
      <Header
        icon={<Download className="w-7 h-7 text-white" />}
        iconTone="bg-gradient-to-br from-indigo-600 to-violet-600 shadow-lg shadow-indigo-950/40 ring-1 ring-indigo-400/30"
        title="Update Available"
        subtitle={`Version ${version}`}
      />
      <div className="px-6 py-5">
        <p className="text-sm text-slate-300 text-center leading-relaxed">
          A new WeildBuild update is available to be installed! Click here to install it:
        </p>
      </div>
      <div className="px-6 py-4 border-t border-indigo-500/20 flex items-center justify-center gap-3">
        <button
          onClick={onInstall}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white shadow transition-transform hover:scale-[1.02] active:scale-[0.98] bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-500 hover:to-emerald-500"
        >
          <Download className="w-4 h-4" /> Install now
        </button>
        {!isLaunch && (
          <button
            onClick={dismiss}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white shadow transition-transform hover:scale-[1.02] active:scale-[0.98] bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500"
          >
            <Ban className="w-4 h-4" /> Not Now
          </button>
        )}
      </div>
    </>
  );
}

// ─── INSTALLING ───────────────────────────────────────────────

function InstallingBody() {
  const progress = useUpdater((s) => s.progress);
  const label = progress?.label ?? "Preparing…";
  const pct = progress?.progress ?? 0;
  // The phase tells us whether the bar is mid-fetch or mid-install —
  // useful for colour; we keep it blue throughout per the spec.
  return (
    <>
      <Header
        icon={<Loader2 className="w-7 h-7 text-white animate-spin" />}
        iconTone="bg-gradient-to-br from-blue-600 to-indigo-600 shadow-lg shadow-blue-950/40 ring-1 ring-blue-400/30"
        title="Installing…"
      />
      <div className="px-6 py-5">
        <p className="text-sm text-slate-200 text-center font-mono break-words min-h-[1.25rem]">
          {label}
        </p>
        <div className="mt-4">
          <XpBar progress={pct} />
          <div className="mt-1.5 flex justify-between text-[10px] text-slate-500 font-mono">
            <span>{Math.round(pct * 100)}%</span>
            <span>WeildBuild updater</span>
          </div>
        </div>
      </div>
      <div className="px-6 py-3 border-t border-indigo-500/20">
        <p className="text-[11px] text-slate-500 text-center italic">
          Don&apos;t close the app yet, please!
        </p>
      </div>
    </>
  );
}

// ─── SUCCESS ──────────────────────────────────────────────────

function SuccessBody() {
  const version = useUpdater((s) => s.popupVersion);
  const ctx = useUpdater((s) => s.popupContext);
  const restart = useUpdater((s) => s.restartNow);
  const closeSuccess = useUpdater((s) => s.closeSuccess);
  const isLaunch = ctx === "launch";

  return (
    <>
      <Header
        icon={<CheckCircle2 className="w-7 h-7 text-white" />}
        iconTone="bg-gradient-to-br from-green-600 to-emerald-600 shadow-lg shadow-emerald-950/40 ring-1 ring-emerald-400/30"
        title="Success!"
        subtitle={`Update ${version} complete.`}
      />
      <div className="px-6 py-5">
        <p className="text-sm text-slate-300 text-center leading-relaxed">
          Now it&apos;s safe to restart or close the app.
        </p>
      </div>
      <div className="px-6 py-4 border-t border-indigo-500/20 flex items-center justify-center gap-3">
        <button
          onClick={() => void restart()}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white shadow transition-transform hover:scale-[1.02] active:scale-[0.98] bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-500 hover:to-emerald-500"
        >
          <RotateCw className="w-4 h-4" /> Restart
        </button>
        {!isLaunch && (
          <button
            onClick={closeSuccess}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white shadow transition-transform hover:scale-[1.02] active:scale-[0.98] bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500"
          >
            <RotateCw className="w-4 h-4" /> Restart later
          </button>
        )}
      </div>
    </>
  );
}

// ─── ERROR ────────────────────────────────────────────────────

function ErrorBody() {
  const err = useUpdater((s) => s.installError);
  const version = useUpdater((s) => s.popupVersion);
  const ctx = useUpdater((s) => s.popupContext);
  const restart = useUpdater((s) => s.restartNow);
  const closeError = useUpdater((s) => s.closeError);
  const isLaunch = ctx === "launch";

  // The "Restart" button re-runs the whole flow after a restart —
  // useful for transient errors. "Cancel" closes the card and lets
  // the user continue; in launch context there is no Cancel (you
  // can't "continue" with an app that won't install).
  const code = err?.code ?? "SYS-003";
  const message = err?.message ?? "Unexpected error.";
  const detail = err?.detail;

  return (
    <>
      <Header
        icon={<AlertTriangle className="w-7 h-7 text-white" />}
        iconTone="bg-gradient-to-br from-red-600 to-rose-600 shadow-lg shadow-red-950/40 ring-1 ring-red-400/30"
        title="Oh snap-"
        subtitle={`The update was not installed. Error: ${code}`}
      />
      <div className="px-6 py-5">
        <p className="text-sm text-slate-200 text-center leading-relaxed">{message}</p>
        {detail && (
          <p className="text-[11px] text-slate-500 text-center mt-2 font-mono break-words">
            {detail}
          </p>
        )}
        {version && (
          <p className="text-[10px] text-slate-600 text-center mt-1">
            Target version: {version}
          </p>
        )}
      </div>
      <div className="px-6 py-4 border-t border-indigo-500/20 flex items-center justify-center gap-3">
        <button
          onClick={() => void restart()}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white shadow transition-transform hover:scale-[1.02] active:scale-[0.98] bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-500 hover:to-emerald-500"
        >
          <RotateCw className="w-4 h-4" /> Restart
        </button>
        {!isLaunch && (
          <button
            onClick={closeError}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white shadow transition-transform hover:scale-[1.02] active:scale-[0.98] bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500"
          >
            <Ban className="w-4 h-4" /> Cancel
          </button>
        )}
      </div>
    </>
  );
}

// ─── Manifest builder (mock flow) ────────────────────────────

// In the real Tauri desktop build, the store is handed a manifest
// from the GitHub Release's `latest.json`. In the web/mock flow we
// synthesize one here so the install UI has files to show. Keep the
// builder in the component so the UI is self-contained for testing.
function makeManifest(version: string) {
  const repo = "candreagabriel21-tech/weildbuild-browser";
  const sample = [
    { path: "index.html", size: 32_000 },
    { path: "_next/static/chunk/main.js", size: 1_200_000 },
    { path: "_next/static/css/app.css", size: 80_000 },
    { path: "manifest.webmanifest", size: 1_500 },
  ];
  return {
    version,
    files: sample.map((f) => ({
      ...f,
      url: `https://cdn.jsdelivr.net/gh/${repo}@v${version}/${f.path}`,
    })),
  };
}

// ─── Truncation sanity (exported for tests) ─────────────────
// The truncation + formatBytes helpers live in src/lib/updater/errors.ts
// (the source of truth for every "Couldn't fetch file(s): foo, bar and 3
// more." line). Re-export them from here is unnecessary — components
// that need them import directly from errors.ts.
