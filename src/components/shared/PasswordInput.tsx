'use client';

// ═══════════════════════════════════════════════════════════════════
// v6.4 (user request): PASSWORD FIELD WITH A "SHOW PASSWORD" EYE BUTTON
// ═══════════════════════════════════════════════════════════════════
// One tap toggles between the masked dots and the plain text, so a typo can
// be spotted before submitting (Caps Lock accidents, saved autofills for a
// different account...). Used by the landing page's login/signup cards and
// the Settings > Change Password card. Details that make it feel right:
//   • The eye button sits INSIDE the field on the right, with enough
//     right-padding on the input that no text ever runs under it.
//   • onPointerDown(preventDefault) keeps the typing caret in the input -
//     toggling never steals focus mid-word.
//   • The toggle plays the platform's click sound like every other button.
//   • aria-label + title flip with the state ("Show password" / "Hide
//     password"), so screen readers announce what it does.

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "@/components/ui/input";
import { playClickSound } from "@/lib/sounds";

export function PasswordInput({
  value,
  onChange,
  placeholder,
  className,
  onKeyDown,
  maxLength,
  autoComplete = "current-password",
  id,
  disabled,
  testId,
  style,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  maxLength?: number;
  autoComplete?: string;
  id?: string;
  disabled?: boolean;
  testId?: string;
  /** WEBUILD MERGE: inline sizing for the Tk login table cells. */
  style?: React.CSSProperties;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        id={id}
        type={show ? "text" : "password"}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        maxLength={maxLength}
        autoComplete={autoComplete}
        disabled={disabled}
        className={`${className ?? ""} pr-11`}
        data-testid={testId ? `${testId}-input` : undefined}
      />
      <button
        type="button"
        onPointerDown={(e) => e.preventDefault()} // keep the caret in the input
        onClick={() => { playClickSound(); setShow((s) => !s); }}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-[var(--wb-text-muted)] hover:text-[var(--wb-text-primary)] hover:bg-[var(--wb-bg-hover)] transition-colors"
        aria-label={show ? "Hide password" : "Show password"}
        title={show ? "Hide password" : "Show password"}
        data-testid={testId ?? "wb-password-toggle"}
      >
        {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
}
