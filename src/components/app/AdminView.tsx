'use client';

// ═══════════════════════════════════════════════════════════════════
// WeildBuild v13.9, Admin View (player moderation)
// Visible in the sidebar ONLY when the signed-in user is an admin
// (admin_role = "admin" or "top_admin"). Lets the admin:
//   • search every player account
//   • WARN a player (delivers a warning notification they must see)
//   • BAN a player (kicks all their sessions + blocks login, with reason)
//   • UNBAN a player (restores access + notifies them)
// Warnings are counted server-side from the player's notification
// history, so the count survives restarts.
// ═══════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch, type UserData } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { openLetter } from "@/lib/notifications";
import {
  Shield, Search, RefreshCw, TriangleAlert, Ban, ShieldCheck, ChevronDown, ChevronRight, Loader2, Trash2,
  Mail, Send, Plus, X, Megaphone,
} from "lucide-react";

interface AdminUserRow {
  username: string;
  admin_role: string;
  banned: { is_banned: boolean; reason: string; until?: string };
  warnings: number;
  created: string;
  last_login: string;
}

export function AdminView({ user }: { user: UserData }) {
  const { toast } = useToast();
  const [query, setQuery] = useState("");
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  // Per-action busy flag: `warn:username`, `ban:username`, `unban:username`
  const [busy, setBusy] = useState<string | null>(null);
  const [warnText, setWarnText] = useState("");
  const [banReason, setBanReason] = useState("");
  // v1.2.1: timed ban duration (minutes). Empty = permanent.
  const [banDuration, setBanDuration] = useState("");
  // v1.2.1 (user request): delete confirm is now a simple "Type YES to
  // confirm." for every account (the exact-username check is gone).
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  const isTopAdmin = user.admin_role === "top_admin";

  // ─── v1.0: Announcements - TOP ADMIN ONLY ───
  // Write a message, pick who receives it (one, several or ALL players),
  // pick the TYPE of announcement (v1.9.3: WeildBuild Update, Announcement,
  // Notice, Admin Message, Important Message, or a custom label), then
  // send it as a letter: online players get a small toast they can click
  // to read the whole thing; everyone finds it in their notification inbox.
  const [annTitle, setAnnTitle] = useState("");
  const [annMessage, setAnnMessage] = useState("");
  const [annToAll, setAnnToAll] = useState(true);
  const [annRecipients, setAnnRecipients] = useState<string[]>([]);
  const [annInput, setAnnInput] = useState("");
  const [annSending, setAnnSending] = useState(false);
  // v1.9.3: the announcement category. "custom" frees the label so the
  // admin can type any type they need for the occasion.
  const [annType, setAnnType] = useState("WeildBuild Update");
  const [annCustomType, setAnnCustomType] = useState("");

  // The fixed choices. "Custom..." unlocks the free text input.
  const ANNOUNCEMENT_TYPES = ["WeildBuild Update", "Announcement", "Notice", "Admin Message", "Important Message", "Custom..."];

  // The category that actually gets sent (custom text wins when picked).
  const annCategory = (annType === "Custom..." ? annCustomType.trim() : annType) || "WeildBuild Update";

  const addAnnRecipient = () => {
    const name = annInput.trim();
    if (!name) return;
    if (!annRecipients.some((r) => r.toLowerCase() === name.toLowerCase())) {
      setAnnRecipients((prev) => [...prev, name]);
    }
    setAnnInput("");
  };

  const removeAnnRecipient = (name: string) => {
    setAnnRecipients((prev) => prev.filter((r) => r !== name));
  };

  const sendAnnouncement = async () => {
    const message = annMessage.trim();
    if (!message || annSending) return;
    if (!annToAll && annRecipients.length === 0) {
      toast({ title: "Pick at least one recipient", description: "Add usernames, or switch to All players.", variant: "destructive" });
      return;
    }
    if (annType === "Custom..." && !annCustomType.trim()) {
      toast({ title: "Name your custom type", description: "Write what kind of announcement this is.", variant: "destructive" });
      return;
    }
    setAnnSending(true);
    try {
      const result = await apiFetch("/admin/announce", {
        method: "POST",
        body: JSON.stringify({
          title: annTitle.trim(),
          message,
          category: annCategory,
          recipients: annToAll ? "all" : annRecipients,
        }),
      }) as any;
      if (result?.success) {
        const skipped = Array.isArray(result.skippedUnknown) && result.skippedUnknown.length
          ? ` (unknown skipped: ${result.skippedUnknown.join(", ")})` : "";
        toast({
          title: `Announcement sent to ${result.recipientCount} player${result.recipientCount === 1 ? "" : "s"}`,
          description: `"${result.title}" is on its way as a ${result.category || "WeildBuild Update"}.${skipped}`,
        });
        setAnnTitle("");
        setAnnMessage("");
        setAnnRecipients([]);
        setAnnCustomType("");
      }
    } catch (e: any) {
      toast({ title: "Could not send the announcement", description: e?.message, variant: "destructive" });
    } finally {
      setAnnSending(false);
    }
  };

  const loadUsers = useCallback(async (search?: string) => {
    setLoading(true);
    try {
      const q = search && search.trim() ? `?search=${encodeURIComponent(search.trim())}` : "";
      const result = await apiFetch(`/admin/users${q}`);
      setUsers(Array.isArray((result as any).users) ? (result as any).users : []);
    } catch (e: any) {
      toast({ title: "Could not load players", description: e.message, variant: "destructive" });
      setUsers([]);
    }
    setLoading(false);
  }, [toast]);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  const moderate = async (action: "warn" | "ban" | "unban", username: string, payload?: string) => {
    const key = `${action}:${username}`;
    if (busy) return;
    setBusy(key);
    try {
      const body: Record<string, string | number> = { action, username };
      if (action === "warn" && payload) body.message = payload;
      if (action === "ban" && payload) body.reason = payload;
      // v1.2.1: timed ban - pass the duration when one is set.
      if (action === "ban") {
        const mins = parseInt(banDuration, 10);
        if (Number.isFinite(mins) && mins > 0) body.durationMinutes = mins;
      }
      const result = await apiFetch("/admin/moderate", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if ((result as any).success) {
        if (action === "warn") toast({ title: `Warning sent to ${username}`, description: "They will see it in their notifications." });
        if (action === "ban") toast({ title: `${username} has been banned`, description: "Their sessions were kicked and login is now blocked." });
        if (action === "unban") toast({ title: `${username} has been unbanned`, description: "They can log in again." });
        setWarnText("");
        setBanReason("");
        setBanDuration("");
        setExpanded(null);
        await loadUsers(query);
      }
    } catch (e: any) {
      toast({ title: "Action failed", description: e.message, variant: "destructive" });
    }
    setBusy(null);
  };

  // 1.0.1: permanently delete an account (server v1.4.4+ cascades away
  // every trace: sessions, games, DMs, notifications, friend lists…).
  // The server requires confirm = the exact username, and this UI enforces
  // the same so the button only arms when you typed the name correctly.
  const deleteUser = async (username: string) => {
    const key = `delete:${username}`;
    if (busy) return;
    setBusy(key);
    try {
      const result = await apiFetch("/admin/delete-user", {
        method: "POST",
        body: JSON.stringify({ username, confirm: "YES" }), // v1.2.1: YES confirmation
      });
      if ((result as any).success) {
        toast({
          title: `${username} has been deleted`,
          description: `Account removed permanently${(result as any).gamesRemoved ? ` + ${(result as any).gamesRemoved} game(s)` : ""}.`,
        });
        setDeleteConfirm("");
        setExpanded(null);
        await loadUsers(query);
      }
    } catch (e: any) {
      toast({ title: "Delete failed", description: e.message, variant: "destructive" });
    }
    setBusy(null);
  };

  const formatDate = (iso?: string) => {
    if (!iso) return "-";
    try {
      return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
    } catch {
      return iso;
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h2 className="text-2xl font-bold text-white flex items-center gap-2">
          <Shield className="w-6 h-6 text-red-400" /> Admin
        </h2>
        <Badge variant="outline" className="border-red-500/50 text-red-400 text-sm px-3 py-1">
          {isTopAdmin ? "Top Admin" : "Admin"} - {users.length} shown
        </Badge>
      </div>
      <p className="text-sm text-slate-400 -mt-2">
        Moderate players: send warnings, ban or unban accounts. Bans kick every active session
        immediately and block future logins with the reason shown to the player.
      </p>

      {/* ─── v1.0: Announcements card (WeildBuild Updates) - top admin only ───
          Write a letter to one, several, or all players. Online players get a
          small toast they can click to read the whole letter; everyone gets a
          copy in their notification inbox (clickable there too). */}
      {isTopAdmin && (
        <Card className="bg-slate-800/50 border-amber-500/30" data-testid="wb-announcements-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-lg text-white flex items-center gap-2">
              <Megaphone className="w-5 h-5 text-amber-400" /> Announcements
              <Badge variant="outline" className="border-amber-500/50 text-amber-400 text-[10px] ml-1">Letters to players</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {/* v1.9.3: the announcement TYPE. It becomes the letter's heading,
                so players immediately know what kind of message it is. */}
            <div>
              <label className="text-xs font-medium text-slate-400 mb-1.5 block">Type</label>
              <div className="flex flex-wrap gap-1.5">
                {ANNOUNCEMENT_TYPES.map((type) => (
                  <button
                    key={type}
                    onClick={() => setAnnType(type)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-all ${annType === type ? "bg-amber-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}
                  >
                    {type === "Custom..." ? <span className="inline-flex items-center gap-1"><Plus className="w-3 h-3" /> Custom...</span> : type}
                  </button>
                ))}
              </div>
              {annType === "Custom..." && (
                <Input
                  value={annCustomType}
                  onChange={(e) => setAnnCustomType(e.target.value)}
                  placeholder="e.g. Event Reminder, Maintenance, Contest..."
                  maxLength={40}
                  className="bg-slate-900/60 border-slate-700 text-white placeholder:text-slate-600 h-9 mt-2"
                  data-testid="wb-ann-custom-type"
                />
              )}
            </div>
            <div>
              <label className="text-xs font-medium text-slate-400 mb-1 block">Title (optional)</label>
              <Input
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="e.g. Winter update is live!"
                maxLength={100}
                className="bg-slate-900/60 border-slate-700 text-white placeholder:text-slate-600"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-400 mb-1 block">Message</label>
              <textarea
                value={annMessage}
                onChange={(e) => setAnnMessage(e.target.value)}
                placeholder="Write the letter your players will read..."
                maxLength={2000}
                rows={5}
                className="w-full bg-slate-900/60 border border-slate-700 text-white placeholder:text-slate-600 p-3 rounded-lg text-sm resize-y focus:border-amber-500/60 focus:outline-none"
              />
              <p className={`text-[11px] mt-0.5 text-right ${annMessage.length > 1800 ? "text-amber-400" : "text-slate-500"}`}>{annMessage.length}/2000</p>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-400 mb-1.5 block">Recipients</label>
              <div className="flex gap-2 mb-2">
                <button
                  onClick={() => setAnnToAll(true)}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-all ${annToAll ? "bg-amber-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}
                >
                  All players
                </button>
                <button
                  onClick={() => setAnnToAll(false)}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-all ${!annToAll ? "bg-amber-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}
                >
                  Selected players
                </button>
              </div>
              {!annToAll && (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <Input
                      value={annInput}
                      onChange={(e) => setAnnInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addAnnRecipient(); } }}
                      placeholder="Type a username and press Enter"
                      maxLength={30}
                      className="bg-slate-900/60 border-slate-700 text-white placeholder:text-slate-600 h-9"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-slate-600 text-slate-300 hover:bg-slate-700 shrink-0"
                      onClick={addAnnRecipient}
                      disabled={!annInput.trim()}
                    >
                      <Plus className="w-3.5 h-3.5 mr-1" /> Add
                    </Button>
                  </div>
                  {annRecipients.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {annRecipients.map((name) => (
                        <span key={name} className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-xs text-amber-200">
                          {name}
                          <button onClick={() => removeAnnRecipient(name)} className="text-amber-400/70 hover:text-amber-200" aria-label={`Remove ${name}`}>
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center justify-between gap-3 pt-1 flex-wrap">
              <p className="text-[11px] text-slate-500 max-w-[300px]">
                Online players see a small toast and can open the full letter. Everyone gets a copy in their inbox.
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="border-slate-600 text-slate-300 hover:bg-slate-700"
                  disabled={!annMessage.trim() || (annType === "Custom..." && !annCustomType.trim())}
                  onClick={() => openLetter({
                    title: annTitle.trim() || "WeildBuild Update",
                    message: annMessage.trim() || "(write your message to preview it here)",
                    from: user.username,
                    category: annCategory,
                  })}
                  title="See exactly how the letter will look"
                >
                  <Mail className="w-3.5 h-3.5 mr-1" /> Preview letter
                </Button>
                <Button
                  size="sm"
                  className="bg-amber-600 hover:bg-amber-500 text-white"
                  loading={annSending}
                  disabled={annSending || !annMessage.trim() || (!annToAll && annRecipients.length === 0)}
                  onClick={sendAnnouncement}
                  data-testid="wb-send-announcement"
                >
                  {annSending ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <Send className="w-3.5 h-3.5 mr-1" />}
                  {annSending ? "Sending..." : `Send to ${annToAll ? "all players" : `${annRecipients.length} player${annRecipients.length === 1 ? "" : "s"}`}`}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Search bar */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
          <Input
            ref={searchInputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") loadUsers(query); }}
            placeholder="Search players by username (press Enter)…"
            className="pl-9 bg-slate-800/60 border-slate-700 text-white placeholder:text-slate-500"
          />
        </div>
        <Button
          className="bg-indigo-600 hover:bg-indigo-500 text-white"
          onClick={() => loadUsers(query)}
          disabled={loading}
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />} Search
        </Button>
        <Button
          variant="outline"
          className="border-slate-600 text-slate-300 hover:bg-slate-800"
          onClick={() => { setQuery(""); loadUsers(); }}
          disabled={loading}
          title="Show recent players"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
        </Button>
      </div>

      {/* User list */}
      {loading ? (
        <Card className="bg-slate-800/50 border-slate-700/50">
          <CardContent className="py-16 flex flex-col items-center text-center">
            <Loader2 className="w-8 h-8 text-indigo-400 animate-spin mb-3" />
            <p className="text-sm text-slate-400">Loading players…</p>
          </CardContent>
        </Card>
      ) : users.length === 0 ? (
        <Card className="bg-slate-800/50 border-slate-700/50">
          <CardContent className="py-16 flex flex-col items-center text-center">
            <Search className="w-12 h-12 text-slate-600 mb-3" />
            <h3 className="text-lg font-semibold text-slate-300 mb-1">No players found</h3>
            <p className="text-sm text-slate-500">Try a different username, or clear the search to see recent players.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {users.map((row) => {
            const isBanned = !!row.banned?.is_banned;
            const isSelf = row.username === user.username;
            const isAdminRow = row.admin_role === "admin" || row.admin_role === "top_admin";
            // Guard rails: you can't moderate yourself; only the top admin
            // can moderate other admins (server enforces the same rules).
            const canModerate = !isSelf && (!isAdminRow || isTopAdmin);
            const isOpen = expanded === row.username;
            return (
              <Card key={row.username} className={`bg-slate-800/50 border-slate-700/50 overflow-hidden ${isBanned ? "ring-1 ring-red-500/40" : ""}`}>
                <CardContent className="p-3">
                  {/* Row (click to expand) */}
                  <button
                    className="w-full flex items-center gap-3 text-left"
                    onClick={() => setExpanded(isOpen ? null : row.username)}
                  >
                    {isOpen ? <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" /> : <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-white text-sm truncate">{row.username}</span>
                        {isSelf && <Badge variant="outline" className="border-slate-500/50 text-slate-400 text-[10px]">You</Badge>}
                        {isAdminRow && <Badge className="bg-red-500/20 text-red-400 border border-red-500/30 text-[10px]">{row.admin_role === "top_admin" ? "Top Admin" : "Admin"}</Badge>}
                        {isBanned && <Badge className="bg-red-600 text-white text-[10px]">Banned</Badge>}
                        {row.warnings > 0 && (
                          <Badge variant="outline" className="border-amber-500/50 text-amber-400 text-[10px]">
                            <TriangleAlert className="w-3 h-3 mr-1" /> {row.warnings} warning{row.warnings === 1 ? "" : "s"}
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Joined {formatDate(row.created)} - Last login {formatDate(row.last_login)}
                        {isBanned && row.banned?.reason ? ` - Reason: ${row.banned.reason}` : ""}
                      </p>
                    </div>
                  </button>

                  {/* Expanded action panel */}
                  {isOpen && (
                    <div className="mt-3 pt-3 border-t border-slate-700/60 space-y-3">
                      {!canModerate ? (
                        <p className="text-xs text-slate-500">
                          {isSelf
                            ? "You cannot moderate your own account."
                            : "Only the top admin can moderate other admins."}
                        </p>
                      ) : (
                        <>
                          {/* Warn */}
                          <div className="space-y-1.5">
                            <label className="text-[11px] font-medium text-amber-400 flex items-center gap-1.5">
                              <TriangleAlert className="w-3.5 h-3.5" /> Send a warning
                            </label>
                            <div className="flex gap-2">
                              <Input
                                value={warnText}
                                onChange={(e) => setWarnText(e.target.value)}
                                placeholder="Why are you warning this player?"
                                className="bg-slate-900/60 border-slate-700 text-white text-xs placeholder:text-slate-600"
                                maxLength={200}
                              />
                              <Button
                                size="sm"
                                variant="outline"
                                className="border-amber-500/50 text-amber-400 hover:bg-amber-600/20 shrink-0"
                                disabled={busy !== null || !warnText.trim()}
                                onClick={() => moderate("warn", row.username, warnText.trim())}
                              >
                                {busy === `warn:${row.username}` ? <Loader2 className="w-4 h-4 animate-spin" /> : "Warn"}
                              </Button>
                            </div>
                          </div>

                          {/* Ban / Unban */}
                          {isBanned ? (
                            <div className="flex items-center justify-between gap-3 rounded-md bg-red-950/40 border border-red-500/30 px-3 py-2">
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-red-300">Banned{row.banned?.reason ? `: ${row.banned.reason}` : ""}</p>
                                <p className="text-[10px] text-red-400/60">{row.banned?.until ? `Banned until ${new Date(row.banned.until).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}.` : "Banned permanently until unbanned."}</p>
                              </div>
                              <Button
                                size="sm"
                                variant="outline"
                                className="border-green-500/50 text-green-400 hover:bg-green-600/20 shrink-0"
                                disabled={busy !== null}
                                onClick={() => moderate("unban", row.username)}
                              >
                                {busy === `unban:${row.username}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4 mr-1" />} Unban
                              </Button>
                            </div>
                          ) : (
                            <div className="space-y-1.5">
                              <label className="text-[11px] font-medium text-red-400 flex items-center gap-1.5">
                                <Ban className="w-3.5 h-3.5" /> Ban this player
                              </label>
                              <div className="flex gap-2">
                                <Input
                                  value={banReason}
                                  onChange={(e) => setBanReason(e.target.value)}
                                  placeholder="Reason (shown to the player at login)"
                                  className="bg-slate-900/60 border-slate-700 text-white text-xs placeholder:text-slate-600"
                                  maxLength={200}
                                />
                                {/* v1.2.1 (user request): optional ban duration in
                                    minutes. Empty = permanent ban. */}
                                <Input
                                  value={banDuration}
                                  onChange={(e) => setBanDuration(e.target.value.replace(/[^0-9]/g, ""))}
                                  placeholder="Minutes (empty = permanent)"
                                  className="bg-slate-900/60 border-slate-700 text-white text-xs placeholder:text-slate-600 w-44 shrink-0"
                                  maxLength={7}
                                  inputMode="numeric"
                                  title="How long the ban lasts in minutes. Leave empty for a permanent ban."
                                />
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="border-red-500/60 text-red-400 hover:bg-red-600/20 shrink-0"
                                  disabled={busy !== null || !banReason.trim()}
                                  onClick={() => moderate("ban", row.username, banReason.trim())}
                                >
                                  {busy === `ban:${row.username}` ? <Loader2 className="w-4 h-4 animate-spin" /> : "Ban"}
                                </Button>
                              </div>
                              <p className="text-[10px] text-slate-600">A reason is required. Set a duration in minutes for a timed ban, or leave it empty to ban permanently. The player sees the ban card when they try to log in.</p>
                            </div>
                          )}

                          {/* Delete (1.0.1), permanent, two-step confirm */}
                          <div className="space-y-1.5 pt-1">
                            <label className="text-[11px] font-medium text-red-500 flex items-center gap-1.5">
                              <Trash2 className="w-3.5 h-3.5" /> Delete this account (permanent)
                              </label>
                            <div className="flex gap-2">
                              <Input
                                value={deleteConfirm}
                                onChange={(e) => setDeleteConfirm(e.target.value)}
                                placeholder="Are you sure? Type YES to confirm."
                                className="bg-slate-900/60 border-slate-700 text-white text-xs placeholder:text-slate-600"
                                maxLength={10}
                              />
                              <Button
                                size="sm"
                                variant="outline"
                                className="border-red-600/70 text-red-400 hover:bg-red-700/30 hover:text-red-300 shrink-0"
                                disabled={busy !== null || deleteConfirm.trim().toUpperCase() !== "YES"}
                                onClick={() => deleteUser(row.username)}
                                title={deleteConfirm.trim().toUpperCase() !== "YES" ? "Type YES to confirm" : "Permanently delete this account and every trace of it"}
                              >
                                {busy === `delete:${row.username}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4 mr-1" />} Delete
                              </Button>
                            </div>
                            <p className="text-[10px] text-slate-600">Removes the account, their games, DMs, notifications and their name from everyone's friend lists. This cannot be undone.</p>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
