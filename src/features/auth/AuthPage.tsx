"use client";
// WeildBuild client, feature: authentication (page).
// The landing page IS the login card: Login / Register tabs, Continue as Guest, agreement checkbox.

import { useState, type FormEvent } from "react";
import { Button, Input, Field, ErrorText, Tag } from "@/features/shared/ui";
import { useAuth } from "./authStore";
import { BRAND } from "@/platform/config";

type Tab = "login" | "register";

export function AuthPage() {
  const [tab, setTab] = useState<Tab>("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const auth = useAuth();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (tab === "register") {
      if (password.length < 6) return setError("Password must be at least 6 characters.");
      if (password !== confirm) return setError("The two passwords do not match.");
      if (!agree) return setError("Please agree to the rules to create an account.");
    }
    setBusy(true);
    const r = tab === "login" ? await auth.login(username, password) : await auth.register(username, password);
    setBusy(false);
    if (!r.ok) setError(r.error);
  };

  const guest = async () => {
    setError(null);
    setBusy(true);
    const r = await auth.loginAsGuest();
    setBusy(false);
    if (!r.ok) setError(r.error);
  };

  return (
    <main className="wb-app-bg flex min-h-screen items-center justify-center p-4" style={{ backgroundImage: "radial-gradient(circle at 50% 0%, rgba(74,134,232,0.12), transparent 60%)" }}>
      <div className="w-full" style={{ maxWidth: 420 }}>
        <div className="wb-pop">
          <header className="wb-hblue flex-col gap-0 px-4 py-3 text-center">
            <h1 className="wb-title m-0 text-[20px] text-white">{tab === "login" ? "WeildBuild" : "Register"}</h1>
            <p className="m-0 text-[12px]" style={{ color: "rgba(255,255,255,0.85)" }}>{BRAND.tagline}</p>
          </header>
          <div className="p-4">
            <div className="wb-tabs mb-4 grid grid-cols-2">
              <button type="button" className={`wb-nav-btn ${tab === "login" ? "wb-active" : ""}`} onClick={() => { setTab("login"); setError(null); }}>
                Login
              </button>
              <button type="button" className={`wb-nav-btn ${tab === "register" ? "wb-active" : ""}`} onClick={() => { setTab("register"); setError(null); }}>
                Register
              </button>
            </div>
            <form onSubmit={submit} className="flex flex-col gap-3" aria-busy={busy}>
              <Field label="Username">
                <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" maxLength={20} autoFocus />
              </Field>
              <Field label="Password" hint={tab === "register" ? "At least 6 characters." : undefined}>
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={tab === "login" ? "current-password" : "new-password"} maxLength={128} />
              </Field>
              {tab === "register" && (
                <>
                  <Field label="Confirm password">
                    <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" maxLength={128} />
                  </Field>
                  <label className="flex items-start gap-2 text-[12px]">
                    <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-[2px]" />
                    <span>I agree to build and play responsibly and to treat other players with respect.</span>
                  </label>
                </>
              )}
              <ErrorText>{error}</ErrorText>
              <Button type="submit" variant="green" disabled={busy || !username || !password} className="w-full">
                {busy ? "Please wait…" : tab === "login" ? "Login" : "Create Account"}
              </Button>
            </form>
            <div className="my-3 h-px" style={{ background: "var(--wb-border-subtle)" }} />
            <Button variant="ghost" className="w-full" onClick={guest} disabled={busy}>
              Continue as Guest
            </Button>
            <p className="mt-3 text-center text-[11px]" style={{ color: "var(--wb-text-muted)" }}>
              <Tag tone="cyan">v1.0.0 Alpha</Tag> {BRAND.copyright}
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
