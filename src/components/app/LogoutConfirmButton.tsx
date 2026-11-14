"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Sign out confirmation (v1.9.3 / v2.0 retro)
// ═══════════════════════════════════════════════════════════
// Clicking Sign Out used to end the session INSTANTLY, and one
// accidental tap was enough to log yourself out (and for guests,
// to delete the whole session). Both sign out buttons (the big
// one in Settings and the small one in the top bar) now open a
// confirmation dialog first.
//
// v2.0 RETRO: the dialog is a chunky candy card now, white
// panel, ink border, hard offset shadow, a "sticker" heading and
// beveled buttons, matching the rest of the Fun & Games theme.

import { useState } from "react";
import { LogOut, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { playClickSound } from "@/lib/sounds";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export function LogoutConfirmButton({
  isGuest,
  onConfirm,
  variant = "full",
}: {
  isGuest: boolean;
  onConfirm: () => void;
  /** "full" = the big Sign Out button in Settings, "icon" = the small top bar button,
   * "header" = the red Logout Tk button in the WeBuild blue header bar. */
  variant?: "full" | "icon" | "header";
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const confirm = () => {
    if (busy) return;
    setBusy(true);
    setOpen(false);
    // Small delay so the dialog closes before the view unmounts.
    setTimeout(() => onConfirm(), 50);
  };

  return (
    <>
      {variant === "full" ? (
        <Button
          variant="outline"
          onClick={() => { playClickSound(); setOpen(true); }}
          className="w-full wb-btn wb-btn-red h-12"
          data-testid="wb-sign-out-btn"
        >
          <LogOut className="w-5 h-5" /> Sign Out
        </Button>
      ) : variant === "header" ? (
        <button
          onClick={() => { playClickSound(); setOpen(true); }}
          className="wb-btn wb-btn-red"
          title="Sign out"
          data-testid="wb-sign-out-header-btn"
        >
          Logout
        </button>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => { playClickSound(); setOpen(true); }}
          className="text-[var(--wb-text-secondary)] hover:text-[#dc3545] hover:bg-[#dc3545]/15 h-8 w-8 p-0"
          title="Sign out"
          aria-label="Sign out"
        >
          <LogOut className="w-4 h-4" />
        </Button>
      )}

      <AlertDialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <AlertDialogContent className="wb-card p-0 overflow-hidden gap-0 border-2.5 border-[var(--wb-ink)] rounded-2xl shadow-[0_6px_0_var(--wb-ink)] max-w-md">
          <AlertDialogHeader className="sr-only">
            <AlertDialogTitle>{isGuest ? "Sign out and delete this guest session?" : "Sign out of WeildBuild?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {isGuest
                ? "Signing out deletes the guest session and everything in it."
                : "You will be logged out."}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="p-6 text-center">
            {/* Chunky warning sticker (v2.1 user request: the door icon
                became a warning sign - signing out is a destructive-ish
                action, the triangle reads instantly at any size) */}
            <div className="w-14 h-14 mx-auto mb-4 rounded-xl bg-gradient-to-b from-[#f0ad4e] to-[#f0ad4e] border-2.5 border-[#1a1a1a] shadow-[0_4px_0_#1a1a1a] flex items-center justify-center">
              <TriangleAlert className="w-7 h-7 text-[#1a1a1a]" strokeWidth={2.5} />
            </div>

            <h3 className="text-xl text-[#1a1a1a]" style={{ fontFamily: "var(--font-display)", fontWeight: 800 }}>
              {isGuest ? "Delete this guest session?" : "Sign out of WeildBuild?"}
            </h3>
            <p className="text-sm text-[var(--wb-text-secondary)] font-semibold mt-2 leading-relaxed">
              {isGuest
                ? "Signing out deletes the guest session and everything in it. This cannot be undone. Create a free account to keep your progress."
                : "You will be logged out. You can log back in any time with your username and password."}
            </p>

            <div className="flex gap-3 mt-6">
              <AlertDialogCancel
                disabled={busy}
                className="wb-btn wb-btn-ghost flex-1 mt-0 h-11"
                data-testid="wb-sign-out-cancel"
              >
                Cancel
              </AlertDialogCancel>
              <button
                onClick={() => { playClickSound(); confirm(); }}
                disabled={busy}
                data-testid="wb-sign-out-confirm"
                className="wb-btn wb-btn-red flex-1 h-11 gap-1.5 disabled:opacity-60 inline-flex items-center justify-center"
              >
                <LogOut className="w-4 h-4 shrink-0" /> {busy ? "Signing out..." : "Yes, sign out"}
              </button>
            </div>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
