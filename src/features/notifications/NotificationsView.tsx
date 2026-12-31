"use client";
// WeildBuild client, feature: notifications (view). Opening the tab marks everything read.

import { useEffect } from "react";
import { useNotifications, type Notification } from "./notificationsStore";
import { Card, Empty, Button, Tag } from "@/features/shared/ui";
import { usePlatform } from "@/platform/errors";
import { useGames } from "@/features/lobby/gamesStore";
import { useShell } from "@/features/shell/shellStore";

const ICONS: Record<string, string> = { welcome: "★", friend_request: "☺", friend_accept: "♥", game_invite: "▶", announcement: "✉", moderation: "⚠" };

function actionFor(n: Notification): { label: string; run: () => void } | null {
  if (n.type === "announcement") return { label: "Read letter", run: () => usePlatform.getState().openPopup("letter", { title: n.title, message: n.message, from: n.from_user, category: n.category }) };
  if (n.type === "game_invite" && n.game_id) return { label: "Join", run: () => void useGames.getState().open(n.game_id) };
  if ((n.type === "friend_request" || n.type === "friend_accept") && n.from_user) return { label: "Social", run: () => useShell.getState().open("social") };
  return null;
}

export function NotificationsView() {
  const items = useNotifications((s) => s.items);
  const loaded = useNotifications((s) => s.loaded);
  const markRead = useNotifications((s) => s.markRead);

  useEffect(() => {
    void markRead();
  }, [markRead]);

  return (
    <Card title={`Notifications (${items.length})`}>
      <div className="flex flex-col gap-2 p-2">
        {!loaded ? null : items.length === 0 ? (
          <Empty>No notifications yet.</Empty>
        ) : (
          items.map((n) => {
            const action = actionFor(n);
            return (
              <div key={n.id} className="wb-card-2 relative flex items-start gap-3 p-2" style={n.type === "moderation" && /banned/i.test(n.message) ? { boxShadow: "inset 0 0 0 2px var(--wb-red)" } : undefined}>
                {!n.read && <span className="absolute left-0 top-0 h-full w-[3px]" style={{ background: "var(--wb-blue)" }} />}
                <span className="mt-[2px] inline-block w-5 text-center text-[16px]" aria-hidden>{ICONS[n.type] ?? "•"}</span>
                <div className="flex-1">
                  {n.title && <div className="text-[13px] font-bold">{n.title}</div>}
                  <div className="text-[12px]" style={{ color: "var(--wb-text-secondary)" }}>{n.message}</div>
                  <div className="mt-[2px] text-[11px]" style={{ color: "var(--wb-text-muted)" }}>{new Date(n.timestamp).toLocaleString()}</div>
                </div>
                {action && <Button variant="blue" className="!py-[2px] !text-[11px]" onClick={action.run}>{action.label}</Button>}
                {n.type === "moderation" && <Tag tone="red">Moderation</Tag>}
              </div>
            );
          })
        )}
      </div>
    </Card>
  );
}
