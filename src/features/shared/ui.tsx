"use client";
// WeildBuild client, shared UI primitives (the Tk identity: square, bevelled, Arial).
// Every view builds from these so the whole app looks and behaves the same.

import { type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, useEffect, useId } from "react";
import { usePlatform } from "@/platform/errors";

type Variant = "blue" | "green" | "yellow" | "pink" | "cyan" | "red" | "gray" | "salmon" | "ghost";

export function Button({ variant = "blue", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button {...props} className={`wb-btn wb-btn-${variant} ${className}`.trim()} />;
}

export function IconButton({ label, className = "", children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button {...props} aria-label={label} title={label} className={`wb-btn wb-btn-ghost wb-btn-icon ${className}`.trim()}>
      {children}
    </button>
  );
}

export function Card({ title, children, className = "", actions }: { title?: ReactNode; children: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <section className={`wb-card ${className}`.trim()}>
      {title !== undefined && (
        <header className="wb-panel-head">
          <h3 className="wb-title m-0 text-[14px]">{title}</h3>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`wb-input ${className}`.trim()} />;
}

export function Select({ className = "", children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...props} className={`wb-input ${className}`.trim()}>
      {children}
    </select>
  );
}

export function Textarea({ className = "", ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`wb-input wb-scroll min-h-[80px] resize-y ${className}`.trim()} />;
}

export function Toggle({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`wb-toggle ${checked ? "wb-toggle-on" : "wb-toggle-off"}`}
    >
      <span className="wb-toggle-knob" />
    </button>
  );
}

export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[12px] font-bold" style={{ color: "var(--wb-text-secondary)" }}>
        {label}
      </span>
      {children}
      {hint && <span className="mt-1 block text-[11px]" style={{ color: "var(--wb-text-muted)" }}>{hint}</span>}
    </label>
  );
}

export function Tag({ tone = "gray", children }: { tone?: "green" | "yellow" | "pink" | "cyan" | "red" | "gray"; children: ReactNode }) {
  return <span className={`wb-tag wb-tag-${tone}`}>{children}</span>;
}

/** Modal dialog with a dimmed backdrop. Esc closes; focus moves into the dialog. */
export function Dialog({ title, onClose, children, footer, width = 460 }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number }) {
  const id = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    const el = document.getElementById(id);
    el?.focus();
  }, [id]);
  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.45)" }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div id={id} tabIndex={-1} role="dialog" aria-modal="true" className="wb-pop wb-rise outline-none" style={{ width, maxWidth: "100%" }}>
        <header className="wb-panel-head">
          <h3 className="wb-title m-0 text-[14px]">{title}</h3>
          <IconButton label="Close" onClick={onClose}>
            ×
          </IconButton>
        </header>
        <div className="p-3">{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t p-3" style={{ borderColor: "var(--wb-border-subtle)" }}>{footer}</footer>}
      </div>
    </div>
  );
}

/** Inline error text under a form. */
export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <div role="alert" className="wb-card-2 px-2 py-1 text-[12px] font-bold" style={{ color: "var(--wb-red)" }}>
      {children}
    </div>
  );
}

/** The toast stack (bottom right). */
export function Toasts() {
  const toasts = usePlatform((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[2000] flex w-[320px] flex-col gap-2">
      {toasts.map((t) => (
        <div key={t.id} className="wb-pop pointer-events-auto wb-rise px-3 py-2" style={{ borderLeft: `4px solid var(--wb-${t.kind === "error" ? "red" : t.kind === "success" ? "green" : t.kind === "warning" ? "yellow" : "blue"})` }}>
          <div className="text-[13px] font-bold" style={{ color: "var(--wb-text-primary)" }}>{t.title}</div>
          {t.message && <div className="text-[12px]" style={{ color: "var(--wb-text-secondary)" }}>{t.message}</div>}
        </div>
      ))}
    </div>
  );
}

/** Spinner + label for loading states. */
export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-3 text-[12px]" style={{ color: "var(--wb-text-muted)" }} role="status">
      <span className="wb-spinner" aria-hidden />
      {label}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="wb-card-2 p-4 text-center text-[12px]" style={{ color: "var(--wb-text-muted)" }}>
      {children}
    </div>
  );
}
