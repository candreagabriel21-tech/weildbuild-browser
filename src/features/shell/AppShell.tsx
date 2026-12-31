"use client";
// WeildBuild client, feature: app shell.
// Header (page name, WeBuy, bell), navigation (top / bottom / left / right per device setting,
// bottom bar on phones) and the view switch. The studio and the game player take over the whole
// window when open.

import { useEffect, type ReactNode } from "react";
import { useShell, type View } from "./shellStore";
import { useAuth } from "@/features/auth/authStore";
import { useNotifications } from "@/features/notifications/notificationsStore";
import { useSettings } from "@/features/settings/settingsStore";
import { useGames } from "@/features/lobby/gamesStore";
import { Button } from "@/features/shared/ui";
import { CharacterPreview } from "@/features/shared/Character";
import { BRAND } from "@/platform/config";
import { LobbyView } from "@/features/lobby/LobbyView";
import { SocialView } from "@/features/social/SocialView";
import { NotificationsView } from "@/features/notifications/NotificationsView";
import { SettingsView } from "@/features/settings/SettingsView";
import { AvatarView } from "@/features/avatar/AvatarView";
import { AdminView } from "@/features/admin/AdminView";
import { StudioPage } from "@/features/studio/StudioPage";
import { AuthPage } from "@/features/auth/AuthPage";
import { GamePlayer } from "@/features/game/GamePlayer";
import { AllPopups } from "./Popups";
import { Toasts } from "@/features/shared/ui";

const NAV: Array<{ view: View; label: string; icon: string }> = [
  { view: "lobby", label: "Lobby", icon: "⌂" },
  { view: "avatar", label: "Avatar", icon: "☺" },
  { view: "create", label: "Create", icon: "✚" },
  { view: "social", label: "Social", icon: "☻" },
  { view: "notifications", label: "Notifications", icon: "🔔" },
  { view: "settings", label: "Settings", icon: "⚙" },
];

function NavButton({ view, label, icon, badge, onClick, horizontal }: { view: View; label: string; icon: string; badge?: ReactNode; onClick: () => void; horizontal: boolean }) {
  const active = useShell((s) => s.view === view);
  return (
    <button type="button" onClick={onClick} className={`wb-nav-btn ${active ? "wb-active" : ""} ${horizontal ? "" : "w-full justify-start"}`} aria-current={active ? "page" : undefined}>
      <span aria-hidden className="mr-2 inline-block w-4 text-center">{icon}</span>
      <span>{label}</span>
      {badge}
    </button>
  );
}

function Nav({ horizontal }: { horizontal: boolean }) {
  const open = useShell((s) => s.open);
  const user = useAuth((s) => s.user);
  const unread = useNotifications((s) => s.unread);
  const items = NAV.filter((n) => n.view !== "admin" && (n.view !== "create" || !user?.is_guest));
  return (
    <nav className={horizontal ? "flex flex-wrap items-center gap-1" : "flex flex-col gap-1"} aria-label="Main">
      {items.map((n) => (
        <NavButton
          key={n.view}
          view={n.view}
          label={n.label}
          icon={n.icon}
          horizontal={horizontal}
          onClick={() => open(n.view)}
          badge={n.view === "notifications" && unread > 0 ? <span className="wb-notif-badge ml-2">{unread > 9 ? "9+" : unread}</span> : undefined}
        />
      ))}
      {user && user.admin_role !== "none" && <NavButton view="admin" label="Admin" icon="★" horizontal={horizontal} onClick={() => open("admin")} />}
    </nav>
  );
}

function Header() {
  const view = useShell((s) => s.view);
  const user = useAuth((s) => s.user);
  const open = useShell((s) => s.open);
  const unread = useNotifications((s) => s.unread);
  const label = NAV.find((n) => n.view === view)?.label ?? (view === "admin" ? "Admin" : "Lobby");
  return (
    <header className="wb-hblue flex items-center gap-3 px-3 py-2">
      <span className="wb-title text-[14px] text-white">{label}</span>
      <span className="flex-1" />
      <Button variant="yellow" className="!py-[2px] !text-[12px]" onClick={() => open("lobby")}>
        {BRAND.currency}: {user?.webuy ?? 0}
      </Button>
      <button type="button" className={`wb-nav-btn ${unread > 0 ? "wb-nav-attention" : ""}`} onClick={() => open("notifications")} aria-label={`Notifications${unread ? ` (${unread} unread)` : ""}`}>
        🔔{unread > 0 && <span className="wb-notif-badge ml-1">{unread > 9 ? "9+" : unread}</span>}
      </button>
      <a href={BRAND.discord} target="_blank" rel="noreferrer" className="wb-nav-btn" title="WeildBuild on Discord">Discord</a>
    </header>
  );
}

function UserFooter() {
  const user = useAuth((s) => s.user);
  if (!user) return null;
  return (
    <div className="mt-2 flex items-center gap-2 border-t p-2" style={{ borderColor: "var(--wb-border-subtle)" }}>
      <div style={{ width: 40, height: 40, background: "var(--wb-avatar-bg)" }}>
        <CharacterPreview avatar={user.avatar} height={40} rotate={false} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12px] font-bold">{user.username}</div>
        <div className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>{user.is_guest ? "Guest" : user.admin_role !== "none" ? "Admin" : "Builder"}</div>
      </div>
    </div>
  );
}

function ViewRouter() {
  const view = useShell((s) => s.view);
  switch (view) {
    case "avatar": return <AvatarView />;
    case "create": return <StudioPage />;
    case "social": return <SocialView />;
    case "notifications": return <NotificationsView />;
    case "settings": return <SettingsView />;
    case "admin": return <AdminView />;
    default: return <LobbyView />;
  }
}

export function AppShell() {
  const user = useAuth((s) => s.user);
  const ready = useAuth((s) => s.ready);
  const boot = useShell((s) => s.boot);
  const view = useShell((s) => s.view);
  const position = useSettings((s) => s.visual.sidebar_position);
  const playingId = useGames((s) => s.playingId);

  useEffect(() => {
    void boot();
  }, [boot]);

  const block = useShell((s) => s.block);
  if (block) {
    return (
      <div className="wb-app-bg flex min-h-screen items-center justify-center p-4">
        <div className="wb-card p-4 text-center" style={{ width: 380 }}>
          <img src="/logos/logo.png" alt="WeildBuild" width={64} height={64} className="mx-auto mb-2 wb-swoosh" />
          <h1 className="text-[16px] font-bold">{block.title}</h1>
          <p className="mt-2 text-[12px]" style={{ color: "var(--wb-text-muted)" }}>{block.message}</p>
          <button className="wb-btn wb-btn-blue mt-3" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
  if (!ready) {
    return (
      <div className="wb-app-bg flex min-h-screen items-center justify-center">
        <img src="/logos/logo.png" alt="" width={72} height={72} className="wb-swoosh" />
      </div>
    );
  }
  if (!user) return <AuthPage />;
  if (playingId) return <GamePlayer gameId={playingId} />;
  if (view === "create") return <StudioPage />;

  const vertical = position === "left" || position === "right";
  return (
    <div className="wb-app-bg wb-app flex min-h-screen flex-col">
      <Header />
      <div className="flex flex-1">
        {vertical && (
          <aside className="wb-chrome hidden w-[224px] shrink-0 flex-col p-2 md:flex" style={{ borderRight: position === "left" ? "1px solid var(--wb-border)" : undefined, borderLeft: position === "right" ? "1px solid var(--wb-border)" : undefined, order: position === "right" ? 2 : 0 }}>
            <img src="/logos/text_logo_retro.png" alt="WeildBuild" className="wb-pixel mb-3 w-full" />
            <Nav horizontal={false} />
            <div className="flex-1" />
            <UserFooter />
          </aside>
        )}
        <main className="wb-scroll flex-1 overflow-y-auto p-3 md:p-4">
          {!vertical && position === "top" && (
            <div className="mb-3">
              <Nav horizontal />
            </div>
          )}
          <div className="mx-auto" style={{ maxWidth: 1100 }}>
            <ViewRouter />
          </div>
          {!vertical && position === "bottom" && (
            <div className="mt-3">
              <Nav horizontal />
            </div>
          )}
        </main>
      </div>
      {/* phones: fixed bottom bar */}
      <nav className="wb-chrome fixed inset-x-0 bottom-0 z-[500] flex justify-around border-t p-1 md:hidden" style={{ borderColor: "var(--wb-border)" }} aria-label="Main (mobile)">
        <Nav horizontal />
      </nav>
      <AllPopups />
      <Toasts />
    </div>
  );
}
