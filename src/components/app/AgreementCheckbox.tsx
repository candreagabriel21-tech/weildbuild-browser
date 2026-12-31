'use client';

// WeildBuild - Signup agreement checkbox
// A small checkbox shown on the Register tab of every signup
// form (the app AuthScreen and the landing page dialog):
//
//   [ ] I agree to the Terms, Rules and Privacy Policy.
//
//
// The Create Account button stays disabled until the box is
// ticked (each signup form enforces that itself).

import { Checkbox } from "@/components/ui/checkbox";

export function AgreementCheckbox({ checked, onChange, id = "wb-agree" }: {
  checked: boolean;
  onChange: (v: boolean) => void;
  /** Unique id when two forms could be on one page. */
  id?: string;
}) {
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
        I agree to the Terms, Rules and Privacy Policy.
      </label>
    </div>
  );
}
