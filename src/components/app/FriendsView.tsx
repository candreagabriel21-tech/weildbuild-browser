'use client';

import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { io, Socket } from "socket.io-client";
import type { UserData } from "@/lib/store";
import { useFriends, apiFetch } from "@/lib/store";
import { moderateText, DEFAULT_AVATAR, getItemColor, isGuestUsername } from "./shared";
import { AvatarIcon, AvatarIcon3D, UserAvatarIcon, FacePreview } from "./AvatarComponents";
import { SIMPLE_MODE } from "@/lib/simple-mode";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Users, UserPlus, UserMinus, Search, Eye, Send, Ban, X, Check,
  Coins, Palette, Shield, User
} from "lucide-react";

// ==================== FRIENDS VIEW ====================
// WEBUILD MERGE: the DM/Chat tab is DELETED (user spec: "Delete DMs").
// Friends, Requests, Find and Blocked remain.
export function FriendsView({ user, socket, onUpdate }: {
  user: UserData;
  socket: Socket | null;
  onUpdate: (updates: Partial<UserData>) => Promise<void>;
}) {
  const [friendTab, setFriendTab] = useState<"friends" | "requests" | "search" | "blocked">("friends");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [sentRequests, setSentRequests] = useState<Set<string>>(new Set());
  const [viewingProfile, setViewingProfile] = useState<string | null>(null);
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

  // v7.1 pass 9 (owner's bug): the search-results list is a CACHED snapshot
  // from handleSearch - it is never re-fetched when a friend action happens.
  // The search card's isSent check reads the target's public friend_requests
  // array from that snapshot, so after a cancel the "Cancel" button lingered
  // on the card (until a refresh / re-search). Patching the cached entry
  // locally on send/cancel keeps the card in sync instantly, no re-search.
  const patchSearchResultFriendRequests = (username: string, mutator: (arr: string[]) => string[]) => {
    setSearchResults(prev => prev.map(u => {
      if (u.username !== username) return u;
      const arr = Array.isArray(u.friend_requests) ? [...u.friend_requests] : [];
      return { ...u, friend_requests: mutator(arr) };
    }));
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
          // pass 9: reflect the outgoing request on the cached search card.
          patchSearchResultFriendRequests(to, arr => arr.includes(user.username) ? arr : [...arr, user.username]);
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
        // pass 9: clear the outgoing request from the cached search card so
        // the "Cancel" button stops lingering after a cancel.
        patchSearchResultFriendRequests(to, arr => arr.filter(x => x !== user.username));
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

  // v1.0 (r12): guests can SEARCH and VIEW people ("view people"), but
  // can't add friends or see messages. Every friend action button is
  // hidden; the server blocks the calls anyway.
  const isGuest = !!user.is_guest;

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <h2 className="wb-title text-2xl flex items-center gap-2"><Users className="w-6 h-6 text-[#4a86e8]" /> Friends</h2>
      {isGuest && (
        <div className="flex items-center gap-2.5 wb-card-2 px-4 py-3" data-testid="wb-guest-friends-banner">
          <Users className="w-4 h-4 text-[#28a745] shrink-0" />
          <p className="text-sm font-semibold text-[var(--wb-text-secondary)]">You can find and view people as a guest. <span className="text-[var(--wb-text-muted)]">Create a free account to add friends.</span></p>
        </div>
      )}
      <Tabs value={friendTab} onValueChange={(v) => setFriendTab(v as any)}>
        <TabsList className="wb-tabs w-full">
          <TabsTrigger value="friends" className="flex-1 text-xs font-bold">Friends ({user.friends.length})</TabsTrigger>
          <TabsTrigger value="requests" className="flex-1 text-xs font-bold relative">
            Requests {(user.friend_requests?.length || 0) > 0 && <span className="wb-tag wb-tag-pink ml-1" style={{ fontSize: 10 }}>{user.friend_requests.length}</span>}
          </TabsTrigger>
          <TabsTrigger value="search" className="flex-1 text-xs font-bold">Find</TabsTrigger>
          <TabsTrigger value="blocked" className="flex-1 text-xs font-bold">Blocked</TabsTrigger>
        </TabsList>
      </Tabs>

      {friendTab === "friends" && (
        <div className="space-y-2">
          {[...new Set(user.friends)].length === 0 ? <p className="text-slate-500 text-center py-8">No friends yet. Use Find to search for users!</p> : [...new Set(user.friends)].map((f) => (
            <Card key={f} className="wb-card">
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
              <Card key={f} className="wb-card">
                <CardContent className="p-3 flex items-center justify-between">
                  <div className="flex items-center gap-2"><UserPlus className="w-4 h-4 text-[#4a86e8]" /><span className="text-sm font-semibold text-[var(--wb-text-secondary)]">{moderateText(f)}</span></div>
                  <div className="flex gap-1">
                    <Button size="sm" className="wb-btn wb-btn-green h-7 text-xs px-2" loading={isPending(`accept:${f}`)} onClick={() => handleAcceptRequest(f)}><Check className="w-3 h-3" /></Button>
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
                  <Card key={f} className="wb-card">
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
              onKeyDown={(e) => e.key === "Enter" && handleSearch()} className="wb-input text-sm h-9" />
            <Button size="sm" className="wb-btn h-9" onClick={handleSearch} disabled={searchLoading}><Search className="w-4 h-4" /></Button>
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
                <Card key={u.username} className="wb-card">
                  <CardContent className="p-3 flex items-center justify-between">
                    <div className="flex items-center gap-2 cursor-pointer" onClick={() => setViewingProfile(u.username)}>
                      {u.avatar ? <AvatarIcon avatar={u.avatar} size={28} /> : <div className="w-7 h-7 rounded-full bg-[#6f9fe8]" />}
                      <span className="text-sm font-semibold text-[var(--wb-text-secondary)]">{moderateText(u.username)}</span>
                    </div>
                    {isMe ? <span className="wb-tag">You</span> :
                     isFriend ? <span className="wb-tag wb-tag-green">Friends</span> :
                     isBlocked ? <span className="wb-tag wb-tag-red">Blocked</span> :
                     hasIncoming ? (
                       <div className="flex gap-1">
                         <Button size="sm" className="wb-btn wb-btn-green h-7 text-xs" loading={isPending(`accept:${u.username}`)} onClick={() => handleAcceptRequest(u.username)}><Check className="w-3 h-3 mr-1" /> Accept</Button>
                         <Button size="sm" variant="ghost" className="text-red-400 h-7 text-xs" loading={isPending(`decline:${u.username}`)} onClick={() => handleDeclineRequest(u.username)}><X className="w-3 h-3" /></Button>
                       </div>
                     ) :
                     isSent ? <Button size="sm" variant="ghost" className="text-red-400 h-7 text-xs" loading={isPending(`cancel:${u.username}`)} onClick={() => handleCancelRequest(u.username)}><X className="w-3 h-3 mr-1" /> Cancel</Button> :
                     isGuest ? <span className="text-[10px] text-emerald-300/80">Free accounts can add friends</span> :
                     <div className="flex gap-1">
                       <Button size="sm" className="wb-btn h-7 text-xs" loading={isPending(`request:${u.username}`)} onClick={() => handleSendRequest(u.username)}><UserPlus className="w-3 h-3 mr-1" /> Add</Button>
                       <Button size="sm" variant="ghost" className="text-slate-500 h-7 w-7 p-0" loading={isPending(`block:${u.username}`)} onClick={() => handleBlockUser(u.username)}><Ban className="w-3.5 h-3.5" /></Button>
                     </div>}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {/* WEBUILD MERGE: the DM Chat tab was removed entirely ("Delete DMs"). */}

      {/* Blocked Users Tab */}
      {friendTab === "blocked" && (
        <div className="space-y-2">
          {(!user.blocked_users || user.blocked_users.length === 0) ? (
            <p className="text-slate-500 text-center py-8">No blocked users</p>
          ) : [...new Set(user.blocked_users)].map((b, i) => (
            <Card key={`${b}-${i}`} className="wb-card">
              <CardContent className="p-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <UserAvatarIcon username={b} size={28} />
                  <span className="text-sm text-slate-200">{moderateText(b)}</span>
                </div>
                <Button size="sm" variant="outline" className="wb-btn wb-btn-ghost h-7 text-xs"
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
  // v2.1: the TARGET is a guest account (Guest-NNNN). Viewing stays open,
  // but the social buttons (add friend / block / message) are hidden.
  // those actions are meaningless on an ephemeral account that is
  // deleted on sign-out.
  const targetIsGuest = !!targetData?.is_guest || isGuestUsername(targetUsername);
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
        <Card className="wb-card overflow-hidden">
          {loading ? (
            <CardContent className="p-8 flex items-center justify-center">
              <div className="w-8 h-8 border-4 border-[#4a86e8] border-t-transparent rounded-full animate-spin" />
            </CardContent>
          ) : !targetData || targetData.error ? (
            <CardContent className="p-8 text-center">
              <p className="text-[var(--wb-text-secondary)] font-semibold">User not found</p>
              <Button size="sm" variant="outline" className="wb-btn wb-btn-ghost mt-4" onClick={onClose}>Close</Button>
            </CardContent>
          ) : (!profileVisible && !isMe) ? (
            <>
              <div className="wb-panel-head px-4 py-3">
                <div className="flex items-center gap-3">
                  <AvatarIcon avatar={targetData.avatar || DEFAULT_AVATAR} size={64} />
                  <div>
                    <h3 className="text-lg">{moderateText(targetUsername)}</h3>
                    <p className="text-sm text-white/80 mt-1">{moderateText(targetUsername)}&apos;s profile is disabled</p>
                  </div>
                </div>
              </div>
              <CardContent className="p-4">
                <Button size="sm" variant="outline" className="wb-btn wb-btn-ghost text-xs w-full" onClick={onClose}>Close</Button>
              </CardContent>
            </>
          ) : (
            <>
              <div className="relative overflow-hidden p-6">
                <div className="absolute inset-0 wb-thumb-1" />
                <button onClick={onClose} className="absolute top-3 right-3 p-1.5 rounded-lg bg-white/20 hover:bg-white/30 text-white transition-colors z-10">
                  <X className="w-4 h-4" />
                </button>
                <div className="relative flex items-center gap-5">
                  <div className="w-28 h-28 shrink-0">
                    <AvatarIcon3D avatar={targetAvatar} size={112} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h2 className="text-3xl font-extrabold text-white" style={{ fontFamily: "var(--font-display)", textShadow: "0 2px 0 rgba(36,30,99,0.5)" }}>{moderateText(targetUsername)}</h2>
                    {targetData.description ? (
                      <p className="text-white/90 text-sm mt-1 line-clamp-3 font-semibold">{moderateText(targetData.description)}</p>
                    ) : (
                      <p className="text-white/70 text-sm italic mt-1">No description</p>
                    )}
                    <p className="text-white/80 text-xs mt-1 font-semibold">Joined {targetData.created ? new Date(targetData.created).toLocaleDateString() : "Unknown"}</p>
                  </div>
                </div>
              </div>

              <CardContent className="p-5 space-y-4">
                {/* v2.1: the social buttons moved ABOVE the cards (easy to
                    reach, they used to live under two tall info cards).
                    Also hidden entirely when the TARGET is a guest
                    account: add friend / block are meaningless there. */}
                <div className="flex flex-wrap gap-2">
                  {isMe ? (
                    <span className="wb-tag">This is you</span>
                  ) : isGuestViewer ? (
                    <span className="text-[11px] text-[var(--wb-text-muted)] font-semibold">Create a free account to add friends.</span>
                  ) : targetIsGuest ? (
                    <span className="wb-tag wb-tag-cyan">Guest player</span>
                  ) : (
                    <>
                      {isFriend && (
                        <Button size="sm" variant="outline" className="wb-btn wb-btn-ghost text-xs" loading={pendingActions.has(`remove:${targetUsername}`)} onClick={() => { onRemoveFriend(targetUsername); onClose(); }}>
                          <UserMinus className="w-3 h-3 mr-1" /> Remove Friend
                        </Button>
                      )}
                      {!isFriend && hasIncoming && (
                        <Button size="sm" className="wb-btn wb-btn-green text-xs" loading={pendingActions.has(`accept:${targetUsername}`)} onClick={() => { if (onAcceptRequest) onAcceptRequest(targetUsername); onClose(); }}>
                          <Check className="w-3 h-3 mr-1" /> Accept Request
                        </Button>
                      )}
                      {!isFriend && isSent && (
                        <Button size="sm" variant="outline" className="wb-btn wb-btn-red text-xs" loading={pendingActions.has(`cancel:${targetUsername}`)} onClick={() => { onCancelRequest(targetUsername); onClose(); }}>
                          <X className="w-3 h-3 mr-1" /> Cancel Request
                        </Button>
                      )}
                      {!isFriend && !isSent && !hasIncoming && !isBlocked && (
                        <Button size="sm" className="wb-btn text-xs" loading={pendingActions.has(`request:${targetUsername}`)} onClick={() => { onSendRequest(targetUsername); onClose(); }}>
                          <UserPlus className="w-3 h-3 mr-1" /> Add Friend
                        </Button>
                      )}
                      {!isBlocked && (
                        <Button size="sm" variant="ghost" className="text-[#dc3545] hover:bg-[#dc3545]/10 text-xs" loading={pendingActions.has(`block:${targetUsername}`)} onClick={() => { onBlockUser(targetUsername); onClose(); }}>
                          <Ban className="w-3 h-3 mr-1" /> Block
                        </Button>
                      )}
                    </>
                  )}
                </div>

                {/* v2.1: the ITEMS stat is gone (user request), Friends and
                    Role stay, two per row, with truncation-safe sizing (the
                    old 4-column grid clipped the numbers against the icon). */}
                <div className="grid grid-cols-2 gap-3">
                  {[
                    // SIMPLE MODE: WeBuy stat hidden (currency decluttered)
                    ...(SIMPLE_MODE ? [] : [
                      { label: "WeBuy", value: targetData.webuy ?? 0, icon: Coins, chip: "from-[#ffda7a] to-[#f0ad4e]" },
                    ] as { label: string; value: any; icon: any; chip: string }[]),
                    { label: "Friends", value: (targetData.friends || []).length, icon: Users, chip: "from-[#7be3a0] to-[#28a745]" },
                    { label: "Role", value: targetData.admin_role === "admin" || targetData.admin_role === "top_admin" ? "Admin" : "Player", icon: Shield, chip: "from-[#6f9fe8] to-[#4a86e8]" },
                  ].map((stat) => (
                    <div key={stat.label} className="wb-card-2 p-3 flex items-center gap-2.5 min-w-0">
                      <div className={`w-9 h-9 rounded-lg bg-gradient-to-br ${stat.chip} border-2 border-[var(--wb-ink)] flex items-center justify-center text-white shrink-0`}>
                        <stat.icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0"><p className="text-lg font-extrabold truncate" style={{ fontFamily: "var(--font-display)" }}>{stat.value}</p><p className="text-[10px] text-[var(--wb-text-muted)] font-bold uppercase">{stat.label}</p></div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <Card className="wb-card overflow-hidden">
                    <div className="wb-panel-head px-4 py-2.5 text-sm flex items-center gap-2"><User className="w-4 h-4" /> Account Info</div>
                    <CardContent className="space-y-2 text-sm p-4">
                      <div className="flex justify-between"><span className="text-[var(--wb-text-muted)]">Username</span><span className="font-bold">{moderateText(targetUsername)}</span></div>
                      <div className="flex justify-between"><span className="text-[var(--wb-text-muted)]">Role</span><span className="text-[#4a86e8] font-bold capitalize">{targetData.admin_role || "player"}</span></div>
                      <div className="flex justify-between"><span className="text-[var(--wb-text-muted)]">Joined</span><span className="font-semibold">{targetData.created ? new Date(targetData.created).toLocaleDateString() : "Unknown"}</span></div>
                      <div className="flex justify-between"><span className="text-[var(--wb-text-muted)]">Last Login</span><span className="font-semibold">{targetData.last_login ? new Date(targetData.last_login).toLocaleDateString() : "Today"}</span></div>
                      <div className="flex justify-between"><span className="text-[var(--wb-text-muted)]">Profile Visible</span><span className="font-semibold">{targetData.profile_visible !== false ? "Yes" : "No"}</span></div>
                    </CardContent>
                  </Card>

                  <Card className="wb-card overflow-hidden">
                    <div className="wb-panel-head px-4 py-2.5 text-sm flex items-center gap-2"><Palette className="w-4 h-4" /> Avatar Info</div>
                    <CardContent className="space-y-2 text-sm p-4">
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
              </CardContent>
            </>
          )}
        </Card>
      </motion.div>
    </motion.div>
  );
}
