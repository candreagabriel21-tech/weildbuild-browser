'use client';

import { useEffect } from "react";
import type { UserData, NotificationData } from "@/lib/store";
import { moderateText } from "./shared";
import { openLetter, requestNavigation } from "@/lib/notifications";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Bell, UserPlus, Heart, ShoppingBag, Gamepad2, Info, TriangleAlert, Ban, ShieldCheck, Mail, Shield, Sparkles } from "lucide-react";

// ==================== NOTIFICATIONS VIEW ====================
// The inbox. v1.0: announcement rows ("WeildBuild Updates") carry the full
// letter - clicking such a row opens it in the letter overlay. Moderation
// notices keep their dedicated look so a warning or ban reason can't be
// mistaken for a normal notification.
export function NotificationsView({ user, notifications, unreadCount, onMarkRead }: { user: UserData; notifications: NotificationData[]; unreadCount: number; onMarkRead: () => void }) {
  useEffect(() => { if (unreadCount > 0) onMarkRead(); }, []);
  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <h2 className="wb-title text-2xl flex items-center gap-2"><Bell className="w-6 h-6 text-[#f0ad4e] fill-[#f0ad4e]" /> Notifications</h2>
      {notifications.length === 0 ? (
        <Card className="wb-card"><CardContent className="p-8 text-center">
          <Bell className="w-12 h-12 text-[#6f9fe8] mx-auto mb-3" /><p className="text-[var(--wb-text-secondary)] font-semibold">No notifications yet</p>
        </CardContent></Card>
      ) : (
        <div className="space-y-2">
          {notifications.map((n) => {
            // v13.9: moderation notices get their own look so a warning or
            // ban reason can't be mistaken for a normal notification.
            const isModeration = n.type === "warning" || n.type === "banned" || n.type === "unbanned";
            const isAnnouncement = n.type === "announcement";
            const isAdminRole = n.type === "admin_role";
            // v1.9.3: the welcome keepsake new accounts receive.
            const isWelcome = n.type === "welcome";
            const isGameInvite = n.type === "game_invite";
            // v1.9.3: the category the admin picked (WeildBuild Update,
            // Announcement, Notice, Admin Message, Important Message,
            // custom text). Older letters fall back to the classic label.
            const annCategory = (n.category || "WeildBuild Update").trim() || "WeildBuild Update";
            return (
            <Card
              key={n.id}
              className={`wb-card ${!n.read ? (isModeration ? "border-l-8 !border-l-[#f0ad4e]" : isAnnouncement ? "border-l-8 !border-l-[#f0ad4e]" : isWelcome ? "border-l-8 !border-l-[#4a86e8]" : "border-l-8 !border-l-[#4a86e8]") : "opacity-80"} ${n.type === "banned" ? "ring-4 ring-[#dc3545]/40" : ""} ${isAnnouncement ? "cursor-pointer hover:-translate-y-0.5 transition-transform" : ""}`}
              onClick={isAnnouncement ? () => openLetter({
                title: n.title || "WeildBuild Update",
                message: n.message,
                from: n.from || "WeildBuild Team",
                timestamp: n.timestamp,
                category: n.category,
              }) : undefined}
              data-testid={isAnnouncement ? "wb-announcement-row" : undefined}
            >
              <CardContent className="p-4 flex items-start gap-3">
                {n.type === "friend_request" && <UserPlus className="w-5 h-5 text-violet-400 mt-0.5 shrink-0" />}
                {n.type === "friend_accepted" && <Heart className="w-5 h-5 text-pink-400 mt-0.5 shrink-0" />}
                {n.type === "item_purchased" && <ShoppingBag className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />}
                {n.type === "game_created" && <Gamepad2 className="w-5 h-5 text-indigo-400 mt-0.5 shrink-0" />}
                {n.type === "system" && <Info className="w-5 h-5 text-slate-400 mt-0.5 shrink-0" />}
                {n.type === "warning" && <TriangleAlert className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />}
                {n.type === "banned" && <Ban className="w-5 h-5 text-red-400 mt-0.5 shrink-0" />}
                {n.type === "unbanned" && <ShieldCheck className="w-5 h-5 text-green-400 mt-0.5 shrink-0" />}
                {n.type === "admin_role" && <Shield className="w-5 h-5 text-red-400 mt-0.5 shrink-0" />}
                {isAnnouncement && <Mail className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />}
                {isWelcome && <Sparkles className="w-5 h-5 text-indigo-400 mt-0.5 shrink-0" />}
                {isGameInvite && <Gamepad2 className="w-5 h-5 text-green-400 mt-0.5 shrink-0" />}
                <div className="flex-1 min-w-0">
                  {n.type === "warning" && <p className="text-[10px] font-bold uppercase tracking-wide text-amber-400 mb-0.5">Official warning</p>}
                  {n.type === "banned" && <p className="text-[10px] font-bold uppercase tracking-wide text-red-400 mb-0.5">Account banned</p>}
                  {n.type === "unbanned" && <p className="text-[10px] font-bold uppercase tracking-wide text-green-400 mb-0.5">Ban lifted</p>}
                  {isAnnouncement && <p className="text-[10px] font-bold uppercase tracking-wide text-amber-400 mb-0.5">{annCategory}</p>}
                  {isAdminRole && <p className="text-[10px] font-bold uppercase tracking-wide text-red-400 mb-0.5">Admin role</p>}
                  {isWelcome && <p className="text-[10px] font-bold uppercase tracking-wide text-indigo-400 mb-0.5">Welcome</p>}
                  {isGameInvite && <p className="text-[10px] font-bold uppercase tracking-wide text-green-400 mb-0.5">Game invite</p>}
                  {(isAnnouncement || isWelcome || isGameInvite) && (n.title || "").trim() !== "" && (
                    <p className="text-sm font-semibold text-white">{n.title}</p>
                  )}
                  <p className={`text-sm text-slate-200 ${isAnnouncement ? "line-clamp-2" : ""}`}>{moderateText(n.message)}</p>
                  {/* v1.2.2: a saved invite carries its game (and the exact
                      session), so the inbox row can join straight away -
                      the realtime pop-up always could, the inbox could not. */}
                  {isGameInvite && n.gameId && (
                    <Button
                      className="mt-2 h-7 px-3 text-[11px] font-bold text-white gap-1.5"
                      style={{ background: 'linear-gradient(180deg, #34d058 0%, #28a745 100%)', border: '1px solid #1e7e34' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        requestNavigation({
                          view: "lobby",
                          joinGame: { id: n.gameId!, name: "", instanceId: n.instanceId || undefined, invitedBy: n.from },
                        });
                      }}
                      data-testid="wb-inbox-invite-join"
                    >
                      <Gamepad2 className="w-3.5 h-3.5" /> Join
                    </Button>
                  )}
                  {isAnnouncement && <p className="text-[11px] text-amber-300/80 mt-1">Click to read the letter</p>}
                  {/* Announcements and the welcome keepsake show the date
                      only - players in different time zones shouldn't be
                      confused by a clock time. */}
                  <p className="text-xs text-slate-500 mt-1">{isAnnouncement || isWelcome
                    ? new Date(n.timestamp).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })
                    : new Date(n.timestamp).toLocaleString()}</p>
                </div>
                {!n.read && <div className={`w-2 h-2 rounded-full mt-1.5 ${isModeration || isAnnouncement ? "bg-amber-500" : "bg-indigo-500"}`} />}
              </CardContent>
            </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
