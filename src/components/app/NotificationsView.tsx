'use client';

import { useEffect } from "react";
import type { UserData, NotificationData } from "@/lib/store";
import { moderateText } from "./shared";
import { openLetter } from "@/lib/notifications";
import { Card, CardContent } from "@/components/ui/card";
import { Bell, UserPlus, Heart, ShoppingBag, Gamepad2, Info, TriangleAlert, Ban, ShieldCheck, Mail, Shield, PartyPopper } from "lucide-react";

// ==================== NOTIFICATIONS VIEW ====================
// The inbox. v1.0: announcement rows ("WeildBuild Updates") carry the full
// letter - clicking such a row opens it in the letter overlay. Moderation
// notices keep their dedicated look so a warning or ban reason can't be
// mistaken for a normal notification.
// r12: announcements show their KIND as the eyebrow (WeildBuild Update /
// Announcement / Admin Message / Message / custom), and the automatic
// welcome letters get pink rows + the pink letter.
export function NotificationsView({ user, notifications, unreadCount, onMarkRead }: { user: UserData; notifications: NotificationData[]; unreadCount: number; onMarkRead: () => void }) {
  useEffect(() => { if (unreadCount > 0) onMarkRead(); }, []);
  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <h2 className="text-2xl font-bold text-white flex items-center gap-2"><Bell className="w-6 h-6 text-amber-400" /> Notifications</h2>
      {notifications.length === 0 ? (
        <Card className="bg-slate-800/50 border-slate-700/50"><CardContent className="p-8 text-center">
          <Bell className="w-12 h-12 text-slate-600 mx-auto mb-3" /><p className="text-slate-400">No notifications yet</p>
        </CardContent></Card>
      ) : (
        <div className="space-y-2">
          {notifications.map((n) => {
            // v13.9: moderation notices get their own look so a warning or
            // ban reason can't be mistaken for a normal notification.
            const isModeration = n.type === "warning" || n.type === "banned" || n.type === "unbanned";
            const isAnnouncement = n.type === "announcement";
            const isWelcome = n.type === "welcome";
            // Letters (announcements + welcome letters) open the overlay.
            const isLetter = isAnnouncement || isWelcome;
            const isAdminRole = n.type === "admin_role";
            return (
            <Card
              key={n.id}
              className={`bg-slate-800/50 border-slate-700/50 ${!n.read ? (isModeration ? "border-amber-500/50" : isLetter ? (isWelcome ? "border-pink-500/40" : "border-amber-500/40") : "border-indigo-500/30") : ""} ${n.type === "banned" ? "ring-1 ring-red-500/40" : ""} ${isLetter ? "cursor-pointer hover:bg-slate-800/80 transition-colors" : ""} ${isWelcome ? "hover:border-pink-500/60" : ""}`}
              onClick={isLetter ? () => openLetter({
                title: n.title || (isWelcome ? "Welcome to WeildBuild!" : "WeildBuild Update"),
                message: n.message,
                from: n.from || "WeildBuild Team",
                kind: n.kind || (isWelcome ? "Welcome Letter" : "WeildBuild Update"),
                timestamp: n.timestamp,
              }) : undefined}
              data-testid={isWelcome ? "wb-welcome-row" : isAnnouncement ? "wb-announcement-row" : undefined}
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
                {isWelcome && <PartyPopper className="w-5 h-5 text-pink-400 mt-0.5 shrink-0" />}
                <div className="flex-1 min-w-0">
                  {n.type === "warning" && <p className="text-[10px] font-bold uppercase tracking-wide text-amber-400 mb-0.5">Official warning</p>}
                  {n.type === "banned" && <p className="text-[10px] font-bold uppercase tracking-wide text-red-400 mb-0.5">Account banned</p>}
                  {n.type === "unbanned" && <p className="text-[10px] font-bold uppercase tracking-wide text-green-400 mb-0.5">Ban lifted</p>}
                  {isAnnouncement && <p className="text-[10px] font-bold uppercase tracking-wide text-amber-400 mb-0.5">{n.kind || "WeildBuild Update"}</p>}
                  {isWelcome && <p className="text-[10px] font-bold uppercase tracking-wide text-pink-400 mb-0.5">Welcome Letter</p>}
                  {isAdminRole && <p className="text-[10px] font-bold uppercase tracking-wide text-red-400 mb-0.5">Admin role</p>}
                  {isLetter && (n.title || "").trim() !== "" && (
                    <p className="text-sm font-semibold text-white">{n.title}</p>
                  )}
                  <p className={`text-sm text-slate-200 ${isLetter ? "line-clamp-2" : ""}`}>{moderateText(n.message)}</p>
                  {isLetter && <p className={`text-[11px] mt-1 ${isWelcome ? "text-pink-300/80" : "text-amber-300/80"}`}>Click to read the letter</p>}
                  <p className="text-xs text-slate-500 mt-1">{new Date(n.timestamp).toLocaleString()}</p>
                </div>
                {!n.read && <div className={`w-2 h-2 rounded-full mt-1.5 ${isWelcome ? "bg-pink-500" : isModeration || isAnnouncement ? "bg-amber-500" : "bg-indigo-500"}`} />}
              </CardContent>
            </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
