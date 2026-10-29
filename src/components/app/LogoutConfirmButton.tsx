"use client";

// ═══════════════════════════════════════════════════════════
// WeildBuild - Sign out confirmation (v1.9.3)
// ═══════════════════════════════════════════════════════════
// Clicking Sign Out used to end the session INSTANTLY, and one
// accidental tap was enough to log yourself out (and for guests,
// to delete the whole session). Both sign out buttons (the big
// one in Settings and the small one in the top bar) now open a
// confirmation dialog first.

import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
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
  /** "full" = the big Sign Out button in Settings, "icon" = the small top bar button. */
  variant?: "full" | "icon";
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
          onClick={() => setOpen(true)}
          className="w-full border-red-500/30 text-red-400 hover:bg-red-500/10 h-12"
          data-testid="wb-sign-out-btn"
        >
          {/* v1.9.4: warning sign instead of the door — signing out is
              destructive (guest sessions are deleted), so the card now
              shows a caution icon like the other destructive cards. */}
          <AlertTriangle className="w-5 h-5 mr-2" /> Sign Out
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setOpen(true)}
          className="text-slate-400 hover:text-red-400 h-8 w-8 p-0"
          title="Sign out"
          aria-label="Sign out"
        >
          <AlertTriangle className="w-4 h-4" />
        </Button>
      )}

      <AlertDialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{isGuest ? "Sign out and delete this guest session?" : "Sign out of WeildBuild?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {isGuest
                ? "Signing out deletes the guest session and everything in it. This cannot be undone. Create a free account to keep your progress."
                : "You will be logged out. You can log back in any time with your username and password."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirm}
              className="bg-red-600 hover:bg-red-500 text-white"
              data-testid="wb-sign-out-confirm"
            >
              <AlertTriangle className="w-3.5 h-3.5 mr-1.5" /> {busy ? "Signing out..." : "Yes, sign out"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
