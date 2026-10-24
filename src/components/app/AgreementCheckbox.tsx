'use client';

// ═══════════════════════════════════════════════════════════
// WeildBuild - Signup agreement checkbox
// ═══════════════════════════════════════════════════════════
// A small checkbox shown on the Register tab of every signup
// form (the app AuthScreen and the landing page dialog):
//
//   [ ] I agree to the Terms, Rules and Privacy Policy.
//
// The words "Terms", "Rules" and "Privacy Policy" are links so
// the docs can be read BEFORE creating an account. On the web
// they open in a new tab (the half-filled signup form keeps its
// text); in the desktop app new windows aren't available for
// internal pages, so we navigate in the same window instead -
// the info pages have a "Back to Home" link to return.
//
// The Create Account button stays disabled until the box is
// ticked (each signup form enforces that itself).

import { Checkbox } from "@/components/ui/checkbox";

/** Open one of the info pages without losing the form if possible. */
export function openDocPage(path: string): void {
  try {
    // Browsers: new tab, the half-filled signup form keeps its text.
    // NOTE: no "noopener" feature here - with it, window.open ALWAYS
    // returns null (even on success), which would wrongly trigger the
    // same-window fallback below and navigate this tab too. We detach
    // the opener manually instead.
    const win = window.open(path, "_blank");
    if (win) {
      try { win.opener = null; } catch { /* some browsers lock it */ }
      return;
    }
  } catch { /* fall through to same-window navigation */ }
  // Desktop app (Tauri webview) or popup blocker: same window.
  window.location.href = path;
}

export function AgreementCheckbox({ checked, onChange, id = "wb-agree" }: {
  checked: boolean;
  onChange: (v: boolean) => void;
  /** Unique id when two forms could be on one page. */
  id?: string;
}) {
  const link = "text-indigo-400 hover:text-indigo-300 underline underline-offset-2 transition-colors";
  return (
    <div className="flex items-start gap-2.5">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(v) => onChange(v === true)}
        className="mt-0.5 border-slate-600 data-[state=checked]:bg-indigo-600 data-[state=checked]:border-indigo-600"
        aria-label="I agree to the Terms, Rules and Privacy Policy"
      />
      <label htmlFor={id} className="text-[11px] leading-relaxed text-slate-400 cursor-pointer select-none">
        I agree to the{" "}
        <a
          href="/terms"
          onClick={(e) => { e.preventDefault(); openDocPage("/terms"); }}
          className={link}
        >Terms</a>,{" "}
        <a
          href="/rules"
          onClick={(e) => { e.preventDefault(); openDocPage("/rules"); }}
          className={link}
        >Rules</a>{" "}
        and{" "}
        <a
          href="/privacy"
          onClick={(e) => { e.preventDefault(); openDocPage("/privacy"); }}
          className={link}
        >Privacy Policy</a>.
      </label>
    </div>
  );
}
