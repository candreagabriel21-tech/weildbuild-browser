"use client";
// WeildBuild client, feature: shell popups.
// Connection problems, expired sessions, bans, the welcome card and announcement letters.
// Each popup is driven ONLY by the platform store so any part of the app can open one.

import { useEffect, useState } from "react";
import { Button, Dialog } from "@/features/shared/ui";
import { usePlatform } from "@/platform/errors";
import { fetchJson } from "@/platform/api";
import { useAuth } from "@/features/auth/authStore";

export function ConnectionPopup() {
  const popup = usePlatform((s) => s.popup);
  const data = usePlatform((s) => s.popupData);
  const close = usePlatform((s) => s.closePopup);
  const setConnection = usePlatform((s) => s.setConnection);
  const [checking, setChecking] = useState(false);
  const [silent, setSilent] = useState(false);
  const open = popup === "connection";

  const check = async () => {
    setChecking(true);
    setConnection("checking");
    try {
      await fetchJson("/health", 12_000);
      setConnection("ok");
      close();
      setSilent(false);
    } catch {
      setConnection("failed");
    } finally {
      setChecking(false);
    }
  };

  // While the popup is open (and not silenced) keep retrying every 10 s; also retry when the browser comes back online.
  useEffect(() => {
    if (!open || silent) return;
    const t = setInterval(() => void check(), 10_000);
    const online = () => void check();
    window.addEventListener("online", online);
    return () => {
      clearInterval(t);
      window.removeEventListener("online", online);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, silent]);

  if (!open || silent) return null;
  return (
    <Dialog title="No Internet Connection!" onClose={() => setSilent(true)} width={420}>
      <p className="text-[13px]" style={{ color: "var(--wb-text-primary)" }}>
        WeildBuild can&apos;t reach its server right now. {String(data.message || "")}
      </p>
      <p className="mt-2 text-[12px]" style={{ color: "var(--wb-text-muted)" }}>
        If the server that stores the data (the computer running the Laptop Bridge) is off, logins and saves wait until it is back. Nothing you do meanwhile is lost on this device.
      </p>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="gray" onClick={() => setSilent(true)}>Continue anyway</Button>
        <Button variant="blue" onClick={check} disabled={checking}>{checking ? "Checking…" : "Retry"}</Button>
      </div>
    </Dialog>
  );
}

export function SessionExpiredPopup() {
  const open = usePlatform((s) => s.popup === "sessionExpired");
  const close = usePlatform((s) => s.closePopup);
  if (!open) return null;
  return (
    <Dialog title="You've been signed out" onClose={close} width={380}>
      <p className="text-[13px]">Your session is no longer valid. This happens after a password change, a sign-out on another device, or when an admin ends a session.</p>
      <div className="mt-3 flex justify-end">
        <Button variant="blue" onClick={() => { useAuth.getState().clear(); close(); }}>Back to login</Button>
      </div>
    </Dialog>
  );
}

export function BannedPopup() {
  const open = usePlatform((s) => s.popup === "banned");
  const data = usePlatform((s) => s.popupData);
  useEffect(() => {
    if (!open) return;
    useAuth.getState().clear();
  }, [open]);
  if (!open) return null;
  const until = typeof data.until === "string" && data.until ? new Date(data.until).toLocaleString() : null;
  return (
    <Dialog title="Account suspended" onClose={() => undefined} width={400}>
      <p className="text-[13px] font-bold" style={{ color: "var(--wb-red)" }}>
        This account is banned{until ? ` until ${until}` : " permanently"}.
      </p>
      <p className="mt-2 text-[12px]" style={{ color: "var(--wb-text-secondary)" }}>Reason: {String(data.reason || "No reason given")}</p>
      <p className="mt-2 text-[11px]" style={{ color: "var(--wb-text-muted)" }}>If you think this is a mistake, contact the WeildBuild team on Discord.</p>
    </Dialog>
  );
}

export function WelcomePopup() {
  const open = usePlatform((s) => s.popup === "welcome");
  const data = usePlatform((s) => s.popupData);
  const close = usePlatform((s) => s.closePopup);
  if (!open) return null;
  return (
    <Dialog title="Welcome to WeildBuild!" onClose={close} width={380}>
      <p className="text-[13px]">Welcome <b>{String(data.username || "")}</b>! Head to <b>Create</b> to build your first world, or play a game from the lobby.</p>
      <div className="mt-3 flex justify-end">
        <Button variant="green" onClick={close}>Let&apos;s build</Button>
      </div>
    </Dialog>
  );
}

export function LetterPopup() {
  const open = usePlatform((s) => s.popup === "letter");
  const data = usePlatform((s) => s.popupData);
  const close = usePlatform((s) => s.closePopup);
  if (!open) return null;
  return (
    <Dialog title={String(data.title || "WeildBuild Update")} onClose={close} width={520}>
      <p className="text-[11px] uppercase tracking-wide" style={{ color: "var(--wb-text-muted)" }}>{String(data.category || "Announcement")} · from {String(data.from || "WeildBuild Team")}</p>
      <p className="mt-2 whitespace-pre-wrap text-[13px]" style={{ color: "var(--wb-text-primary)" }}>{String(data.message || "")}</p>
    </Dialog>
  );
}

export function WarningPopup() {
  const open = usePlatform((s) => s.popup === "warning");
  const data = usePlatform((s) => s.popupData);
  const close = usePlatform((s) => s.closePopup);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(close, 2500);
    return () => clearTimeout(t);
  }, [open, close]);
  if (!open) return null;
  return (
    <div className="pointer-events-none fixed left-1/2 top-4 z-[1500] -translate-x-1/2 wb-pop wb-rise px-4 py-2" role="alert" style={{ borderLeft: "4px solid var(--wb-yellow)", width: 360 }}>
      <div className="text-[13px] font-bold">Warning from the WeildBuild team</div>
      <div className="text-[12px]">{String(data.message || "")}</div>
    </div>
  );
}

export function AllPopups() {
  return (
    <>
      <ConnectionPopup />
      <SessionExpiredPopup />
      <BannedPopup />
      <WelcomePopup />
      <LetterPopup />
      <WarningPopup />
    </>
  );
}
