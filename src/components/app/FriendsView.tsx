'use client';

import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { io, Socket } from "socket.io-client";
import type { UserData } from "@/lib/store";
import { useFriends, apiFetch } from "@/lib/store";
import { moderateText, DEFAULT_AVATAR, getItemColor } from "./shared";
import { AvatarIcon, AvatarIcon3D, UserAvatarIcon, FacePreview } from "./AvatarComponents";
import { setActiveDmChat } from "@/lib/notifications";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import {
  Users, UserPlus, UserMinus, Search, Eye, Send, Ban, X, Check,
  Coins, Palette, Shield, User
} from "lucide-react";

// ==================== FRIENDS VIEW ====================
export function FriendsView({ user, socket, onUpdate, openChatWith, onChatOpened }: {
  user: UserData;
  socket: Socket | null;
  onUpdate: (updates: Partial<UserData>) => Promise<void>;
  /** v1.0: a DM notification click asked to open this conversation. */
  openChatWith?: string | null;
  /** Called after openChatWith was consumed (so it can be re-requested). */
  onChatOpened?: () => void;
}) {
  const [friendTab, setFriendTab] = useState<"friends" | "requests" | "search" | "chat" | "blocked">("friends");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [sentRequests, setSentRequests] = useState<Set<string>>(new Set());
  const [viewingProfile, setViewingProfile] = useState<string | null>(null);
  const [chatWith, setChatWith] = useState<string | null>(null);
  // 1.0.1: the server returns { from, to, content, timestamp } per DM (the
  // old code only handled the optimistic local shape { sender }).
  const [dmMessages, setDmMessages] = useState<{ id?: string; from?: string; sender?: string; to?: string; content: string; timestamp?: string }[]>([]);
  const [dmInput, setDmInput] = useState("");
  const dmScrollRef = useRef<HTMLDivElement>(null);
  const { unblockUser } = useFriends();
  const { toast } = useToast();

  // ─── Per-target pending action tracking ───
  // Tracks which target usernames have an in-flight async action. Buttons
  // for that target render a spinner + are disabled until the action
  // resolves, preventing spam-clicks from creating duplicate friend
  // requests / double-charges / corrupting both users' friend lists.
  // Key format: `${actionType}:${targetUsername}` (e.g. "request:alice",
  // "block:bob") so different actions on the same target are independent.
  const [pendingActions, setPendingActions] = useState<Set<string>>(new Set());
  const setPending = (key: string) => setPendingActions(prev => new Set(prev).add(key));
  const clearPending = (key: string) => setPendingActions(prev => { const next = new Set(prev); next.delete(key); return next; });
  const isPending = (key: string) => pendingActions.has(key);

  const handleSearch = async () => {
    if (!searchQuery.trim()) return;
    setSearchLoading(true);
    try {
      const data = await apiFetch(`/friends?search=${encodeURIComponent(searchQuery.trim())}`);
      setSearchResults(Array.isArray(data) ? data : []);
    } catch {} finally { setSearchLoading(false); }
  };

  // 1.0.1: every friend action surfaces failures. The old code swallowed
  // ALL errors (empty catch) - when the session had silently expired, the
  // buttons just did nothing, which looked like "the friend system is
  // bugged". Now the server's reason (or the network error) is always
  // shown, and "session expired" gets a dedicated, actionable message.
  const showActionError = (e: any, fallback: string) => {
    const msg = String(e?.message || "");
    if (msg.includes("Session expired") || msg.includes("Authentication required") || msg.includes("log in")) {
      toast({ title: "Please log in again", description: "Your session expired - log out and back in, then retry.", variant: "destructive" });
    } else {
      toast({ title: msg || fallback, variant: "destructive" });
    }
  };

  const handleSendRequest = async (to: string) => {
    const key = `request:${to}`;
    if (isPending(key)) return;
    setPending(key);
    try {
      const data = await apiFetch("/friends", { method: "POST",
        body: JSON.stringify({ action: "request", from: user.username, to }) });
      if (data.success) {
        if (data.autoAccepted) {
          toast({ title: `You and ${to} are now friends!` });
          await onUpdate({});
        } else {
          setSentRequests(prev => new Set(prev).add(to));
          if (socket) socket.emit("friend:request", { from: user.username, to });
          toast({ title: "Friend request sent!" });
        }
      } else if (data.error) {
        toast({ title: data.error });
      }
    } catch (e: any) { showActionError(e, `Couldn't send a request to ${to}`); } finally { clearPending(key); }
  };

  const handleCancelRequest = async (to: string) => {
    const key = `cancel:${to}`;
    if (isPending(key)) return;
    setPending(key);
    try {
      const data = await apiFetch("/friends", { method: "POST",
        body: JSON.stringify({ action: "cancel", from: user.username, to }) });
      if (data.success) {
        setSentRequests(prev => { const next = new Set(prev); next.delete(to); return next; });
        toast({ title: "Friend request cancelled" });
        // 1.0.1: refresh the user so the Sent list (sent_requests) updates
        // immediately instead of waiting for the next full reload.
        if (data.user) await onUpdate(data.user);
        else await onUpdate({});
      } else if (data.error) {
        toast({ title: data.error });
      }
    } catch (e: any) { showActionError(e, "Couldn't cancel the request"); } finally { clearPending(key); }
  };

  const handleAcceptRequest = async (friend: string) => {
    const key = `accept:${friend}`;
    if (isPending(key)) return;
    setPending(key);
    try {
      const data = await apiFetch("/friends", { method: "POST",
        body: JSON.stringify({ action: "accept", username: user.username, friend }) });
      if (data.success && data.user) { await onUpdate(data.user); if (socket) socket.emit("friend:accepted", { username: user.username, friend }); }
      else if (data.error) toast({ title: data.error });
    } catch (e: any) { showActionError(e, "Couldn't accept the request"); } finally { clearPending(key); }
  };

  const handleDeclineRequest = async (friend: string) => {
    const key = `decline:${friend}`;
    if (isPending(key)) return;
    setPending(key);
    try {
      const data = await apiFetch("/friends", { method: "POST",
        body: JSON.stringify({ action: "decline", username: user.username, friend }) });
      if (data.success && data.user) await onUpdate(data.user);
      else if (data.error) toast({ title: data.error });
    } catch (e: any) { showActionError(e, "Couldn't decline the request"); } finally { clearPending(key); }
  };

  const handleRemoveFriend = async (friend: string) => {
    const key = `remove:${friend}`;
    if (isPending(key)) return;
    setPending(key);
    try {
      const data = await apiFetch("/friends", { method: "POST",
        body: JSON.stringify({ action: "remove", username: user.username, friend }) });
      if (data.success && data.user) { toast({ title: `Removed ${friend} from friends` }); await onUpdate(data.user); }
      else if (data.error) toast({ title: data.error });
    } catch (e: any) { showActionError(e, "Couldn't remove that friend"); } finally { clearPending(key); }
  };

  const handleBlockUser = async (target: string) => {
    const key = `block:${target}`;
    if (isPending(key)) return;
    setPending(key);
    try {
      const data = await apiFetch("/friends", { method: "POST",
        body: JSON.stringify({ action: "block", username: user.username, target }) });
      if (data.success) { toast({ title: `Blocked ${target}` }); await onUpdate(data.user || {}); }
      else if (data.error) toast({ title: data.error });
    } catch (e: any) { showActionError(e, `Couldn't block ${target}`); } finally { clearPending(key); }
  };

  const handleUnblockUser = async (target: string) => {
    const key = `unblock:${target}`;
    if (isPending(key)) return;
    setPending(key);
    try {
      const result = await unblockUser(user.username, target);
      if (result.success) { toast({ title: `Unblocked ${target}` }); await onUpdate({}); }
      else if (result.error) toast({ title: result.error });
      else toast({ title: "Failed to unblock", variant: "destructive" });
    } catch (e: any) { showActionError(e, "Couldn't unblock"); } finally { clearPending(key); }
  };

  const loadDMs = async (friend: string) => {
    setChatWith(friend);
    try {
      const data = await apiFetch(`/friends?action=get_messages&user1=${user.username}&user2=${friend}`);
      setDmMessages(Array.isArray(data) ? data : []);
    } catch { setDmMessages([]); }
  };

  // Live DM push: when the other player sends us a DM, the realtime
  // server emits dm:new - refresh the conversation if it's open.
  useEffect(() => {
    if (!socket) return;
    const handleDm = (data: { from: string; to: string }) => {
      if (chatWith && data.from === chatWith) {
        apiFetch(`/friends?action=get_messages&user1=${user.username}&user2=${chatWith}`)
          .then(d => setDmMessages(Array.isArray(d) ? d : []))
          .catch(() => {});
      }
    };
    socket.on("dm:new", handleDm);
    return () => { socket.off("dm:new", handleDm); };
  }, [socket, chatWith, user.username]);

  // v1.0 (a): tell the notification system which conversation is on screen
  // right now. While this chat is active, new DMs from that person refresh
  // the thread silently instead of popping up ("no pop-up while I'm already
  // texting them"). Covers tab switches; clears when FriendsView unmounts.
  useEffect(() => {
    const active = friendTab === "chat" && chatWith ? chatWith : null;
    setActiveDmChat(active);
    return () => { setActiveDmChat(null); };
  }, [friendTab, chatWith]);

  // v1.0 (b): a DM notification was clicked - open that exact conversation.
  useEffect(() => {
    if (!openChatWith) return;
    setFriendTab("chat");
    void loadDMs(openChatWith);
    onChatOpened?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openChatWith]);

  // v1.0 (r12): guests can SEARCH and VIEW people ("view people"), but
  // can't add friends, chat or see messages. The Chat tab and every friend
  // action button are hidden; the server blocks the calls anyway.
  const isGuest = !!user.is_guest;

  const sendDM = async () => {
    if (!dmInput.trim() || !chatWith) return;
    // v13.10: same as in-game chat - the DM is ALWAYS sent, bad words just
    // become same-length asterisks. No more silent drops.
    const moderated = moderateText(dmInput.trim());
    if (moderated !== dmInput.trim()) {
      toast({ title: "Watch your language!", description: "Your message was sent, but some words were censored." });
    }
    // 1.0.1: the optimistic message now carries BOTH the local `sender`
    // shape and the server's `from` shape, so the sent-side rendering stays
    // correct even before/after a refresh.
    const msg = { sender: user.username, from: user.username, to: chatWith, content: moderated, timestamp: new Date().toISOString() };
    setDmMessages(prev => [...prev, msg]);
    setDmInput("");
    try {
      await apiFetch("/friends", { method: "POST",
        body: JSON.stringify({ action: "send_message", from: user.username, to: chatWith, content: moderated }) });
      // Push a real-time ping so the recipient sees the DM instantly
      if (socket) socket.emit("dm:new", { from: user.username, to: chatWith });
    } catch {}
  };

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <h2 className="text-2xl font-bold text-white flex items-center gap-2"><Users className="w-6 h-6 text-violet-400" /> Friends</h2>
      {isGuest && (
        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3" data-testid="wb-guest-friends-banner">
          <Users className="w-4 h-4 text-emerald-400 shrink-0" />
          <p className="text-sm text-emerald-200">You can find and view people as a guest. <span className="text-emerald-300/80">Create a free account to add friends and chat.</span></p>
        </div>
      )}
      <Tabs value={friendTab} onValueChange={(v) => setFriendTab(v as any)}>
        <TabsList className="bg-slate-800 w-full">
          <TabsTrigger value="friends" className="flex-1 data-[state=active]:bg-indigo-600">Friends ({user.friends.length})</TabsTrigger>
          <TabsTrigger value="requests" className="flex-1 data-[state=active]:bg-indigo-600 relative">
            Requests {(user.friend_requests?.length || 0) > 0 && <Badge className="ml-1 bg-red-500 text-[10px]">{user.friend_requests.length}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="search" className="flex-1 data-[state=active]:bg-indigo-600">Find</TabsTrigger>
          {!isGuest && <TabsTrigger value="chat" className="flex-1 data-[state=active]:bg-indigo-600">Chat</TabsTrigger>}
          <TabsTrigger value="blocked" className="flex-1 data-[state=active]:bg-indigo-600">Blocked</TabsTrigger>
        </TabsList>
      </Tabs>

      {friendTab === "friends" && (
        <div className="space-y-2">
          {[...new Set(user.friends)].length === 0 ? <p className="text-slate-500 text-center py-8">No friends yet. Use Find to search for users!</p> : [...new Set(user.friends)].map((f) => (
            <Card key={f} className="bg-slate-800/50 border-slate-700/50">
              <CardContent className="p-3 flex items-center justify-between">
                <div className="flex items-center gap-2 cursor-pointer" onClick={() => setViewingProfile(f)}>
                  <UserAvatarIcon username={f} size={28} />
                  <span className="text-sm text-slate-200">{moderateText(f)}</span>
                </div>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" className="text-slate-400 h-7 w-7 p-0" onClick={() => setViewingProfile(f)}><Eye className="w-3.5 h-3.5" /></Button>
                  <Button size="sm" variant="ghost" className="text-red-400 hover:text-red-300 h-7 w-7 p-0" loading={isPending(`remove:${f}`)} onClick={() => handleRemoveFriend(f)}><UserMinus className="w-4 h-4" /></Button>
                  <Button size="sm" variant="ghost" className="text-slate-500 hover:text-red-400 h-7 w-7 p-0" loading={isPending(`block:${f}`)} onClick={() => handleBlockUser(f)}><Ban className="w-3.5 h-3.5" /></Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {friendTab === "requests" && (
        <div className="space-y-4">
          {/* ── Incoming: usernames in MY friend_requests ── */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Incoming</p>
            {(!user.friend_requests || user.friend_requests.length === 0) ? <p className="text-slate-500 text-center py-4 text-sm">No incoming requests</p> : user.friend_requests.map((f) => (
              <Card key={f} className="bg-slate-800/50 border-slate-700/50">
                <CardContent className="p-3 flex items-center justify-between">
                  <div className="flex items-center gap-2"><UserPlus className="w-4 h-4 text-violet-400" /><span className="text-sm text-slate-200">{moderateText(f)}</span></div>
                  <div className="flex gap-1">
                    <Button size="sm" className="bg-indigo-600 hover:bg-indigo-500 h-7 text-xs px-2" loading={isPending(`accept:${f}`)} onClick={() => handleAcceptRequest(f)}><Check className="w-3 h-3" /></Button>
                    <Button size="sm" variant="ghost" className="text-red-400 h-7 text-xs px-2" loading={isPending(`decline:${f}`)} onClick={() => handleDeclineRequest(f)}><X className="w-3 h-3" /></Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
          {/* ── 1.0.1 Sent: requests I sent out (sent_requests from the
                server v1.4.5+). Before this, a request the OTHER person sent
                me showed up as if I had sent it (the direction glitch). ── */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Sent</p>
            {(() => {
              const sentList = [...new Set([...(user.sent_requests || []), ...sentRequests])];
              return sentList.length === 0
                ? <p className="text-slate-500 text-center py-4 text-sm">No sent requests</p>
                : sentList.map((f) => (
                  <Card key={f} className="bg-slate-800/50 border-slate-700/50">
                    <CardContent className="p-3 flex items-center justify-between">
                      <div className="flex items-center gap-2"><Send className="w-4 h-4 text-indigo-400" /><span className="text-sm text-slate-200">{moderateText(f)}</span></div>
                      <Button size="sm" variant="ghost" className="text-red-400 h-7 text-xs" loading={isPending(`cancel:${f}`)} onClick={() => handleCancelRequest(f)}><X className="w-3 h-3 mr-1" /> Cancel</Button>
                    </CardContent>
                  </Card>
                ));
            })()}
          </div>
        </div>
      )}

      {friendTab === "search" && (
        <div className="space-y-3">
          <div className="flex gap-2">
            <Input placeholder="Search by username..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSearch()} className="bg-slate-700 border-slate-600 text-white text-sm h-9" />
            <Button size="sm" className="bg-indigo-600 h-9" onClick={handleSearch} disabled={searchLoading}><Search className="w-4 h-4" /></Button>
          </div>
          <div className="space-y-2">
            {searchResults.map((u: any) => {
              const isMe = u.username === user.username;
              const isFriend = user.friends.includes(u.username);
              const isBlocked = (user.blocked_users || []).includes(u.username);
              // 1.0.1 direction fix: check BOTH directions separately.
              // hasIncoming = THEY sent ME a request (it's in MY friend_requests).
              // isSent = I sent THEM a request: my server-tracked sent_requests,
              // the optimistic local set, or (old-server fallback) my username
              // appears in THEIR public friend_requests list.
              const hasIncoming = (user.friend_requests || []).includes(u.username);
              const isSent = (user.sent_requests || []).includes(u.username)
                || sentRequests.has(u.username)
                || (Array.isArray(u.friend_requests) && u.friend_requests.includes(user.username));
              return (
                <Card key={u.username} className="bg-slate-800/50 border-slate-700/50">
                  <CardContent className="p-3 flex items-center justify-between">
                    <div className="flex items-center gap-2 cursor-pointer" onClick={() => setViewingProfile(u.username)}>
                      {u.avatar ? <AvatarIcon avatar={u.avatar} size={28} /> : <div className="w-7 h-7 rounded-full bg-slate-600" />}
                      <span className="text-sm text-slate-200">{moderateText(u.username)}</span>
                    </div>
                    {isMe ? <Badge variant="outline" className="text-slate-500 text-[10px]">You</Badge> :
                     isFriend ? <Badge className="bg-indigo-600 text-[10px]">Friends</Badge> :
                     isBlocked ? <Badge className="bg-red-600 text-[10px]">Blocked</Badge> :
                     hasIncoming ? (
                       <div className="flex gap-1">
                         <Button size="sm" className="bg-indigo-600 hover:bg-indigo-500 h-7 text-xs" loading={isPending(`accept:${u.username}`)} onClick={() => handleAcceptRequest(u.username)}><Check className="w-3 h-3 mr-1" /> Accept</Button>
                         <Button size="sm" variant="ghost" className="text-red-400 h-7 text-xs" loading={isPending(`decline:${u.username}`)} onClick={() => handleDeclineRequest(u.username)}><X className="w-3 h-3" /></Button>
                       </div>
                     ) :
                     isSent ? <Button size="sm" variant="ghost" className="text-red-400 h-7 text-xs" loading={isPending(`cancel:${u.username}`)} onClick={() => handleCancelRequest(u.username)}><X className="w-3 h-3 mr-1" /> Cancel</Button> :
                     isGuest ? <span className="text-[10px] text-emerald-300/80">Free accounts can add friends</span> :
                     <div className="flex gap-1">
                       <Button size="sm" className="bg-violet-600 hover:bg-violet-500 h-7 text-xs" loading={isPending(`request:${u.username}`)} onClick={() => handleSendRequest(u.username)}><UserPlus className="w-3 h-3 mr-1" /> Add</Button>
                       <Button size="sm" variant="ghost" className="text-slate-500 h-7 w-7 p-0" loading={isPending(`block:${u.username}`)} onClick={() => handleBlockUser(u.username)}><Ban className="w-3.5 h-3.5" /></Button>
                     </div>}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {/* DM Chat Tab */}
      {friendTab === "chat" && (
        <div className="flex gap-3 h-[500px]">
          <div className="w-1/3 space-y-1 max-h-full overflow-y-auto">
            <p className="text-sm text-slate-400 mb-2">Friends</p>
            {user.friends.length === 0 ? <p className="text-xs text-slate-500">No friends yet</p> : user.friends.map((f) => (
              <button key={f} onClick={() => loadDMs(f)}
                className={`w-full flex items-center gap-2 p-2 rounded-lg transition-all text-left ${chatWith === f ? "bg-indigo-600/20 ring-1 ring-indigo-500" : "bg-slate-800/50 hover:bg-slate-700/50"}`}>
                <UserAvatarIcon username={f} size={24} />
                <span className="text-xs text-slate-200 truncate">{moderateText(f)}</span>
              </button>
            ))}
          </div>
          <div className="flex-1 flex flex-col border-l border-slate-700/50 pl-3">
            {chatWith ? (
              <>
                <div className="flex items-center gap-2 pb-2 border-b border-slate-700/50 mb-2">
                  <UserAvatarIcon username={chatWith} size={24} />
                  <span className="text-sm font-medium text-white">{moderateText(chatWith)}</span>
                </div>
                <div ref={dmScrollRef} className="flex-1 overflow-y-auto space-y-2 mb-2">
                  {dmMessages.length === 0 && <p className="text-xs text-slate-500 text-center py-8">No messages yet. Say hi!</p>}
                  {dmMessages.map((m, i) => {
                    // 1.0.1 DM DIRECTION FIX: the server stores from/to - the
                    // old code only checked `m.sender`, which is undefined on
                    // server-loaded messages, so after a refresh EVERY message
                    // (even your own) rendered as "received".
                    const isMine = (m.from ?? m.sender) === user.username;
                    return (
                      <div key={i} className={`flex ${isMine ? "justify-end" : "justify-start"}`}>
                        <div className={`max-w-[75%] px-3 py-1.5 rounded-lg text-xs ${isMine ? "bg-indigo-600 text-white" : "bg-slate-700 text-slate-200"}`}>
                          {moderateText(m.content)}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex gap-2">
                  <Input value={dmInput} onChange={(e) => setDmInput(e.target.value)} placeholder="Type a message..." maxLength={500}
                    onKeyDown={(e) => e.key === "Enter" && sendDM()} className="bg-slate-700 border-slate-600 text-white text-xs h-8" />
                  <Button size="sm" className="bg-indigo-600 h-8 w-8 p-0" onClick={sendDM}><Send className="w-3 h-3" /></Button>
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center">
                <p className="text-sm text-slate-500">Select a friend to chat</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Blocked Users Tab */}
      {friendTab === "blocked" && (
        <div className="space-y-2">
          {(!user.blocked_users || user.blocked_users.length === 0) ? (
            <p className="text-slate-500 text-center py-8">No blocked users</p>
          ) : [...new Set(user.blocked_users)].map((b, i) => (
            <Card key={`${b}-${i}`} className="bg-slate-800/50 border-slate-700/50">
              <CardContent className="p-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <UserAvatarIcon username={b} size={28} />
                  <span className="text-sm text-slate-200">{moderateText(b)}</span>
                </div>
                <Button size="sm" variant="outline" className="border-slate-600 text-slate-300 hover:text-white hover:bg-indigo-600 h-7 text-xs"
                  loading={isPending(`unblock:${b}`)} onClick={() => handleUnblockUser(b)}>
                  <Check className="w-3 h-3 mr-1" /> Unblock
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* View Profile Modal */}
      <AnimatePresence>
        {viewingProfile && (
          <ViewProfileModal
            targetUsername={viewingProfile}
            currentUser={user}
            onClose={() => setViewingProfile(null)}
            onSendRequest={handleSendRequest}
            onCancelRequest={handleCancelRequest}
            onAcceptRequest={handleAcceptRequest}
            onRemoveFriend={handleRemoveFriend}
            onBlockUser={handleBlockUser}
            sentRequests={sentRequests}
            pendingActions={pendingActions}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

// ==================== VIEW PROFILE MODAL ====================
export function ViewProfileModal({ targetUsername, currentUser, onClose, onSendRequest, onCancelRequest, onAcceptRequest, onRemoveFriend, onBlockUser, sentRequests, pendingActions }: {
  targetUsername: string;
  currentUser: UserData;
  onClose: () => void;
  onSendRequest: (to: string) => void;
  onCancelRequest: (to: string) => void;
  onAcceptRequest?: (from: string) => void;
  onRemoveFriend: (friend: string) => void;
  onBlockUser: (target: string) => void;
  sentRequests: Set<string>;
  pendingActions: Set<string>;
}) {
  const [targetData, setTargetData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); // eslint-disable-line react-hooks/set-state-in-effect
    apiFetch(`/users?username=${encodeURIComponent(targetUsername)}`)
      .then(data => { if (!cancelled) { setTargetData(data); setLoading(false); } })
      .catch(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [targetUsername]);

  const isMe = targetUsername === currentUser.username;
  const isFriend = currentUser.friends.includes(targetUsername);
  const isBlocked = (currentUser.blocked_users || []).includes(targetUsername);
  // v1.0 (r12): the VIEWER is a guest - profile viewing is allowed, but
  // every friend action button is replaced with a signup hint.
  const isGuestViewer = !!currentUser.is_guest;
  // 1.0.1 direction fix (same as the search list):
  //   hasIncoming = they sent ME a request (their name is in MY friend_requests)
  //   isSent = I sent THEM one (my sent_requests, the optimistic set, or -
  //   old-server fallback - my username appears in THEIR friend_requests)
  const hasIncoming = (currentUser.friend_requests || []).includes(targetUsername);
  const isSent = (currentUser.sent_requests || []).includes(targetUsername)
    || sentRequests.has(targetUsername)
    || (Array.isArray(targetData?.friend_requests) && targetData.friend_requests.includes(currentUser.username));
  const profileVisible = targetData?.profile_visible !== false;

  const targetAvatar = targetData?.avatar || DEFAULT_AVATAR;
  const shirtName = targetAvatar.shirt ? targetAvatar.shirt : "None";
  const pantsName = targetAvatar.left_leg ? targetAvatar.left_leg : "None";
  const faceName = targetAvatar.face ? targetAvatar.face : "None";
  const shirtColor = targetAvatar.shirt ? getItemColor(targetAvatar.shirt) : null;
  const pantsColor = targetAvatar.left_leg ? getItemColor(targetAvatar.left_leg) : null;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}>
      <motion.div initial={{ scale: 0.9, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.9, y: 20 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <Card className="bg-slate-900 border-indigo-500/30">
          {loading ? (
            <CardContent className="p-8 flex items-center justify-center">
              <div className="w-8 h-8 border-3 border-indigo-400 border-t-transparent rounded-full animate-spin" />
            </CardContent>
          ) : !targetData || targetData.error ? (
            <CardContent className="p-8 text-center">
              <p className="text-slate-400">User not found</p>
              <Button size="sm" variant="outline" className="mt-4 border-slate-600 text-slate-300" onClick={onClose}>Close</Button>
            </CardContent>
          ) : (!profileVisible && !isMe) ? (
            <>
              <CardHeader className="pb-2">
                <div className="flex items-center gap-3">
                  <AvatarIcon avatar={targetData.avatar || DEFAULT_AVATAR} size={64} />
                  <div>
                    <CardTitle className="text-lg text-white">{moderateText(targetUsername)}</CardTitle>
                    <p className="text-sm text-slate-500 mt-1">{moderateText(targetUsername)}&apos;s profile is disabled</p>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <Button size="sm" variant="outline" className="border-slate-600 text-slate-300 text-xs w-full" onClick={onClose}>Close</Button>
              </CardContent>
            </>
          ) : (
            <>
              <div className="relative overflow-hidden rounded-t-xl bg-gradient-to-r from-indigo-600/20 via-violet-600/20 to-purple-600/20 border-b border-indigo-500/20 p-6">
                <button onClick={onClose} className="absolute top-3 right-3 p-1.5 rounded-lg hover:bg-slate-700/50 text-slate-400 hover:text-white transition-colors z-10">
                  <X className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-5">
                  <div className="w-28 h-28 shrink-0">
                    <AvatarIcon3D avatar={targetAvatar} size={112} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h2 className="text-3xl font-bold text-white">{moderateText(targetUsername)}</h2>
                    {targetData.description ? (
                      <p className="text-slate-300 text-sm mt-1 line-clamp-3">{moderateText(targetData.description)}</p>
                    ) : (
                      <p className="text-slate-500 text-sm italic mt-1">No description</p>
                    )}
                    <p className="text-slate-500 text-xs mt-1">Joined {targetData.created ? new Date(targetData.created).toLocaleDateString() : "Unknown"}</p>
                  </div>
                </div>
              </div>

              <CardContent className="p-5 space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {[
                    { label: "WeBuy", value: targetData.webuy ?? 0, icon: Coins, color: "text-amber-400" },
                    { label: "Items", value: (targetData.items_owned || []).length, icon: Palette, color: "text-purple-400" },
                    { label: "Friends", value: (targetData.friends || []).length, icon: Users, color: "text-violet-400" },
                    { label: "Role", value: targetData.admin_role === "admin" || targetData.admin_role === "top_admin" ? "Admin" : "Player", icon: Shield, color: "text-indigo-400" },
                  ].map((stat) => (
                    <div key={stat.label} className="bg-slate-800/50 rounded-lg p-3 flex items-center gap-2">
                      <stat.icon className={`w-6 h-6 ${stat.color}`} />
                      <div><p className="text-lg font-bold text-white">{stat.value}</p><p className="text-[10px] text-slate-400">{stat.label}</p></div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <Card className="bg-slate-800/50 border-slate-700/50">
                    <CardHeader className="pb-2 pt-3 px-4"><CardTitle className="text-sm text-white flex items-center gap-2"><User className="w-4 h-4 text-indigo-400" /> Account Info</CardTitle></CardHeader>
                    <CardContent className="space-y-2 text-sm px-4 pb-3">
                      <div className="flex justify-between"><span className="text-slate-400">Username</span><span className="text-white font-medium">{moderateText(targetUsername)}</span></div>
                      <div className="flex justify-between"><span className="text-slate-400">Role</span><span className="text-indigo-400 font-medium capitalize">{targetData.admin_role || "player"}</span></div>
                      <div className="flex justify-between"><span className="text-slate-400">Joined</span><span className="text-white">{targetData.created ? new Date(targetData.created).toLocaleDateString() : "Unknown"}</span></div>
                      <div className="flex justify-between"><span className="text-slate-400">Last Login</span><span className="text-white">{targetData.last_login ? new Date(targetData.last_login).toLocaleDateString() : "Today"}</span></div>
                      <div className="flex justify-between"><span className="text-slate-400">Profile Visible</span><span className="text-white">{targetData.profile_visible !== false ? "Yes" : "No"}</span></div>
                    </CardContent>
                  </Card>

                  <Card className="bg-slate-800/50 border-slate-700/50">
                    <CardHeader className="pb-2 pt-3 px-4"><CardTitle className="text-sm text-white flex items-center gap-2"><Palette className="w-4 h-4 text-purple-400" /> Avatar Info</CardTitle></CardHeader>
                    <CardContent className="space-y-2 text-sm px-4 pb-3">
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400">Skin Color</span>
                        <div className="flex items-center gap-2">
                          <div className="w-4 h-4 rounded" style={{ backgroundColor: targetAvatar.skin || "#f8ff6d" }} />
                          <span className="text-white">{targetAvatar.skin || "Default"}</span>
                        </div>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400">Face</span>
                        <div className="flex items-center gap-2">
                          {targetAvatar.face && <FacePreview faceId={targetAvatar.face} size={18} />}
                          <span className="text-white">{faceName}</span>
                        </div>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400">Shirt</span>
                        <div className="flex items-center gap-2">
                          {shirtColor && <div className="w-4 h-4 rounded" style={{ backgroundColor: shirtColor }} />}
                          <span className="text-white">{shirtName}</span>
                        </div>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400">Pants</span>
                        <div className="flex items-center gap-2">
                          {pantsColor && <div className="w-4 h-4 rounded" style={{ backgroundColor: pantsColor }} />}
                          <span className="text-white">{pantsName}</span>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {isMe ? (
                    <Badge variant="outline" className="text-slate-500">This is you</Badge>
                  ) : isGuestViewer ? (
                    <span className="text-[11px] text-emerald-300/80">Create a free account to add friends.</span>
                  ) : (
                    <>
                      {isFriend && (
                        <Button size="sm" variant="outline" className="border-violet-500/30 text-violet-400 text-xs hover:bg-violet-500/10" loading={pendingActions.has(`remove:${targetUsername}`)} onClick={() => { onRemoveFriend(targetUsername); onClose(); }}>
                          <UserMinus className="w-3 h-3 mr-1" /> Remove Friend
                        </Button>
                      )}
                      {!isFriend && hasIncoming && (
                        <Button size="sm" className="bg-indigo-600 hover:bg-indigo-500 text-xs" loading={pendingActions.has(`accept:${targetUsername}`)} onClick={() => { if (onAcceptRequest) onAcceptRequest(targetUsername); onClose(); }}>
                          <Check className="w-3 h-3 mr-1" /> Accept Request
                        </Button>
                      )}
                      {!isFriend && isSent && (
                        <Button size="sm" variant="outline" className="border-red-500/30 text-red-400 text-xs hover:bg-red-500/10" loading={pendingActions.has(`cancel:${targetUsername}`)} onClick={() => { onCancelRequest(targetUsername); onClose(); }}>
                          <X className="w-3 h-3 mr-1" /> Cancel Request
                        </Button>
                      )}
                      {!isFriend && !isSent && !hasIncoming && !isBlocked && (
                        <Button size="sm" className="bg-indigo-600 hover:bg-indigo-500 text-xs" loading={pendingActions.has(`request:${targetUsername}`)} onClick={() => { onSendRequest(targetUsername); onClose(); }}>
                          <UserPlus className="w-3 h-3 mr-1" /> Add Friend
                        </Button>
                      )}
                      {!isBlocked && (
                        <Button size="sm" variant="ghost" className="text-red-400 text-xs hover:bg-red-500/10" loading={pendingActions.has(`block:${targetUsername}`)} onClick={() => { onBlockUser(targetUsername); onClose(); }}>
                          <Ban className="w-3 h-3 mr-1" /> Block
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </CardContent>
            </>
          )}
        </Card>
      </motion.div>
    </motion.div>
  );
}
