'use client';

// ═══════════════════════════════════════════════════════════════════
// WeildBuild v1.0.1: Vote View (update ideas)
// ═══════════════════════════════════════════════════════════════════
// The "Vote" page (sidebar, right under Settings). Admins post
// update ideas; EVERY player views them and votes Yes or No with
// a thumb button:
//   • Thumb up    = Yes (click again to remove your vote)
//   • Thumb down  = No  (click again to remove your vote)
//   • Switching   = clicking the other thumb moves your vote
// Votes are ANONYMOUS: only the total counts are shown. Nobody,
// not even admins, can see who voted what - the server only ever
// returns counts plus your OWN current vote.
// Deleting an idea is limited to the admin who posted it (and
// the top admin can remove any).
//
// v1.9.3:
//   • SEARCH: a "Search Ideas..." bar filters the list live (title
//     and message, case insensitive).
//   • STAMPS: admins stamp ideas (Approved, Not Approved,
//     Considering, Already Implemented). Every stamp chip sits next
//     to an "Also close voting" checkbox: tick it and the stamp
//     closes voting in the same action, untick it and voting keeps
//     running. The stamp alone NEVER closes anything.
//   • VOTING WINDOW: "open until" date. After it passes the idea
//     shows a "Voting closed" badge with the final counts and the
//     server rejects any new vote. Admins can also close or reopen
//     an idea manually any time, and edit the date afterwards.

import { useCallback, useEffect, useState } from "react";
import { apiFetch, type UserData } from "@/lib/store";
import { moderateText } from "./shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import {
  Vote, ThumbsUp, ThumbsDown, Lightbulb, RefreshCw, Trash2, Loader2, Megaphone,
  Search, CheckCircle2, XCircle, Clock3, PackageCheck, CalendarClock, Lock, LockOpen,
  ChevronDown, ChevronRight,
} from "lucide-react";

interface VoteIdea {
  id: string;
  title: string;
  message: string;
  createdBy: string;
  closed: boolean; // effective (manual close OR the open until date passed)
  createdAt: string;
  yes: number;
  no: number;
  myVote: number; // 1 = Yes, -1 = No, 0 = none
  // v1.9.3
  stamp: string; // "" | approved | not_approved | considering | implemented
  stampedBy: string;
  stampedAt: string | null;
  openUntil: string | null; // ISO date or null = open ended
  closedAt: string | null;
}

const formatDate = (iso: string) => {
  try {
    return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  } catch {
    return "";
  }
};

// Stamp metadata: label, classes, icon. One place, so the admin
// chips and the player badges can never drift apart.
const STAMPS: { key: string; label: string; chip: string; badge: string; icon: any }[] = [
  { key: "approved", label: "Approved", icon: CheckCircle2,
    chip: "hover:bg-green-600/20 hover:text-green-300 hover:border-green-500/50",
    badge: "bg-green-500/15 text-green-300 border-green-500/40" },
  { key: "not_approved", label: "Not Approved", icon: XCircle,
    chip: "hover:bg-red-600/20 hover:text-red-300 hover:border-red-500/50",
    badge: "bg-red-500/15 text-red-300 border-red-500/40" },
  { key: "considering", label: "Considering", icon: Clock3,
    chip: "hover:bg-amber-600/20 hover:text-amber-300 hover:border-amber-500/50",
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/40" },
  { key: "implemented", label: "Already Implemented", icon: PackageCheck,
    chip: "hover:bg-indigo-600/20 hover:text-indigo-300 hover:border-indigo-500/50",
    badge: "bg-indigo-500/15 text-indigo-300 border-indigo-500/40" },
];
const stampOf = (key: string) => STAMPS.find((s) => s.key === key);

export function VoteView({ user }: { user: UserData }) {
  const { toast } = useToast();
  const [ideas, setIdeas] = useState<VoteIdea[]>([]);
  const [loading, setLoading] = useState(true);
  // Per-idea busy flag so double clicks can't double-vote
  const [votingBusy, setVotingBusy] = useState<string | null>(null);
  // v1.9.3: the search bar text
  const [search, setSearch] = useState("");

  const isAdmin = user.admin_role === "admin" || user.admin_role === "top_admin";
  const isTopAdmin = user.admin_role === "top_admin";
  // v1.0 (r12): guests can READ the ideas; voting needs a real account.
  // The server enforces the same rule on POST /votes/vote.
  const isGuest = !!user.is_guest;

  // ─── Admin compose card state ───
  const [ideaTitle, setIdeaTitle] = useState("");
  const [ideaMessage, setIdeaMessage] = useState("");
  // v1.9.3: optional voting window ("open until") when posting
  const [ideaOpenUntil, setIdeaOpenUntil] = useState("");
  const [posting, setPosting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  // v1.9.3: which idea has its admin "Manage" panel expanded
  const [manageOpen, setManageOpen] = useState<string | null>(null);
  // v1.9.3: the "Also close voting" checkbox next to the stamp chips
  const [stampAlsoClose, setStampAlsoClose] = useState(false);

  const loadIdeas = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const result = await apiFetch("/votes");
      setIdeas(Array.isArray(result) ? result : []);
    } catch (e: any) {
      if (!silent) toast({ title: "Could not load ideas", description: e?.message, variant: "destructive" });
      setIdeas([]);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  // Initial load. Every setState happens AFTER the await, so nothing
  // is set synchronously during the effect (cascading-render lint).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await apiFetch("/votes");
        if (!cancelled) setIdeas(Array.isArray(result) ? result : []);
      } catch {
        if (!cancelled) setIdeas([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ─── Vote: 1 = Yes, -1 = No. Clicking the thumb you already
  // picked REMOVES your vote (toggle). Everything updates from the
  // server's response so counts can't drift. ───
  const castVote = async (idea: VoteIdea, value: 1 | -1) => {
    if (votingBusy) return;
    if (isGuest) {
      toast({ title: "Guests can't vote", description: "Create a free account to vote on update ideas!" });
      return;
    }
    if (idea.closed) {
      toast({ title: "Voting is closed", description: "This idea's voting window has ended." });
      return;
    }
    const next = idea.myVote === value ? 0 : value; // toggle off?
    setVotingBusy(idea.id);
    // Optimistic flip for a snappy feel
    setIdeas((prev) => prev.map((i) => {
      if (i.id !== idea.id) return i;
      const yes = i.yes - (i.myVote === 1 ? 1 : 0) + (next === 1 ? 1 : 0);
      const no = i.no - (i.myVote === -1 ? 1 : 0) + (next === -1 ? 1 : 0);
      return { ...i, yes, no, myVote: next };
    }));
    try {
      const result = await apiFetch("/votes/vote", {
        method: "POST",
        body: JSON.stringify({ ideaId: idea.id, value: next }),
      }) as any;
      if (result?.success) {
        setIdeas((prev) => prev.map((i) => i.id === idea.id
          ? { ...i, yes: result.yes, no: result.no, myVote: result.myVote } : i));
      }
    } catch (e: any) {
      // Revert the optimistic flip and tell the player why
      setIdeas((prev) => prev.map((i) => i.id === idea.id
        ? { ...i, yes: idea.yes, no: idea.no, myVote: idea.myVote } : i));
      toast({ title: "Vote failed", description: e?.message, variant: "destructive" });
    } finally {
      setVotingBusy(null);
    }
  };

  // ─── Admin: post a new update idea ───
  const postIdea = async () => {
    const title = ideaTitle.trim();
    const message = ideaMessage.trim();
    if (!title || !message || posting) return;
    if (moderateText(title) !== title || moderateText(message) !== message) {
      toast({ title: "Watch your language!", description: "Please rephrase the idea.", variant: "destructive" });
      return;
    }
    setPosting(true);
    try {
      const result = await apiFetch("/votes", {
        method: "POST",
        body: JSON.stringify({
          title,
          message,
          // datetime-local gives "2026-11-02T15:30"; the server parses
          // it as a local deadline. Empty string = open ended.
          ...(ideaOpenUntil ? { openUntil: new Date(ideaOpenUntil).toISOString() } : {}),
        }),
      }) as any;
      if (result?.success) {
        toast({ title: "Idea posted!", description: `Players can now vote on "${result.idea.title}".` });
        setIdeaTitle("");
        setIdeaMessage("");
        setIdeaOpenUntil("");
        setIdeas((prev) => [result.idea, ...prev]);
      }
    } catch (e: any) {
      toast({ title: "Could not post the idea", description: e?.message, variant: "destructive" });
    } finally {
      setPosting(false);
    }
  };

  // ─── Admin: update an idea (stamp / close / window) ───
  const updateIdea = async (idea: VoteIdea, body: Record<string, unknown>, successTitle: string) => {
    try {
      const result = await apiFetch(`/votes/${encodeURIComponent(idea.id)}/update`, {
        method: "POST",
        body: JSON.stringify(body),
      }) as any;
      if (result?.success) {
        setIdeas((prev) => prev.map((i) => i.id === idea.id ? { ...i, ...result.idea } : i));
        toast({ title: successTitle });
        return true;
      }
    } catch (e: any) {
      toast({ title: "Could not update the idea", description: e?.message, variant: "destructive" });
    }
    return false;
  };

  // ─── Admin: delete an idea (two-step confirm) ───
  const deleteIdea = async (idea: VoteIdea) => {
    if (confirmDelete !== idea.id) {
      setConfirmDelete(idea.id);
      return;
    }
    try {
      const result = await apiFetch(`/votes/${encodeURIComponent(idea.id)}`, { method: "DELETE" }) as any;
      if (result?.success) {
        setIdeas((prev) => prev.filter((i) => i.id !== idea.id));
        toast({ title: "Idea deleted" });
      }
    } catch (e: any) {
      toast({ title: "Could not delete the idea", description: e?.message, variant: "destructive" });
    } finally {
      setConfirmDelete(null);
    }
  };

  // v1.9.3: live search over the loaded ideas (title + message).
  const searchTrimmed = search.trim().toLowerCase();
  const visibleIdeas = searchTrimmed
    ? ideas.filter((i) => i.title.toLowerCase().includes(searchTrimmed) || i.message.toLowerCase().includes(searchTrimmed))
    : ideas;

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold text-white flex items-center gap-2">
          <Vote className="w-6 h-6 text-indigo-400" /> Vote
        </h2>
        <Button variant="ghost" size="sm" className="text-slate-400" onClick={() => void loadIdeas()} title="Refresh">
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
        </Button>
      </div>

      <p className="text-sm text-slate-400">
        Update ideas from the team. Vote with the thumbs: click again to take your vote back.
        Votes are <span className="text-slate-200 font-medium">anonymous</span> and only the totals are shown.
      </p>

      {isGuest && (
        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3" data-testid="wb-guest-vote-banner">
          <Vote className="w-4 h-4 text-emerald-400 shrink-0" />
          <p className="text-sm text-emerald-200">You can read every idea as a guest. <span className="text-emerald-300/80">Create a free account to vote.</span></p>
        </div>
      )}

      {/* ─── Search bar (v1.9.3) ─── */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
        <Input
          placeholder="Search Ideas..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="bg-slate-800/70 border-slate-700 text-white placeholder:text-slate-500 h-10 pl-9"
          data-testid="wb-vote-search"
        />
        {search && (
          <button
            onClick={() => setSearch("")}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-slate-500 hover:text-slate-300"
          >
            clear
          </button>
        )}
      </div>
      {searchTrimmed && (
        <p className="text-xs text-slate-500 -mt-3">
          {visibleIdeas.length} idea{visibleIdeas.length === 1 ? "" : "s"} match &quot;{search.trim()}&quot;
        </p>
      )}

      {/* ─── Admin compose card ─── */}
      {isAdmin && (
        <Card className="bg-slate-800/50 border-indigo-500/30">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg text-white flex items-center gap-2">
              <Lightbulb className="w-5 h-5 text-amber-400" /> Post an update idea
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Input
              placeholder="Idea title (e.g. Add pets to the studio)"
              value={ideaTitle}
              onChange={(e) => setIdeaTitle(e.target.value)}
              maxLength={100}
              className="bg-slate-900/60 border-slate-700 text-white placeholder:text-slate-500"
            />
            <textarea
              placeholder="Describe the idea. What should it do? Why would players love it?"
              value={ideaMessage}
              onChange={(e) => setIdeaMessage(e.target.value)}
              maxLength={2000}
              rows={4}
              className="w-full bg-slate-900/60 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-500/50 focus:ring-1 focus:ring-indigo-500/30 resize-y"
            />
            {/* v1.9.3: optional voting window. Empty = open ended. */}
            <div className="flex flex-wrap items-center gap-2">
              <CalendarClock className="w-4 h-4 text-slate-400 shrink-0" />
              <span className="text-xs text-slate-400">Voting open until (optional)</span>
              <input
                type="datetime-local"
                value={ideaOpenUntil}
                onChange={(e) => setIdeaOpenUntil(e.target.value)}
                className="bg-slate-900/60 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500/50"
              />
              {ideaOpenUntil && (
                <button onClick={() => setIdeaOpenUntil("")} className="text-[11px] text-slate-500 hover:text-slate-300">
                  clear
                </button>
              )}
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-slate-500">{ideaMessage.length}/2000</span>
              <Button
                className="bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white"
                onClick={postIdea}
                disabled={posting || !ideaTitle.trim() || !ideaMessage.trim()}
              >
                {posting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Megaphone className="w-4 h-4 mr-2" />}
                Post idea
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── The ideas ─── */}
      {loading ? (
        <Card className="bg-slate-800/30 border-slate-700/50">
          <CardContent className="p-8 flex items-center justify-center gap-2 text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin" /> Loading ideas...
          </CardContent>
        </Card>
      ) : visibleIdeas.length === 0 ? (
        <Card className="bg-slate-800/30 border-slate-700/50">
          <CardContent className="p-8 text-center">
            <Vote className="w-12 h-12 text-slate-600 mx-auto mb-3" />
            <p className="text-slate-400">
              {searchTrimmed
                ? "No ideas match your search."
                : isAdmin ? "No ideas yet. Post the first one above!" : "No update ideas right now. Check back soon!"}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {visibleIdeas.map((idea) => {
            const iVoted = idea.myVote !== 0;
            const stamp = stampOf(idea.stamp);
            const manageExpanded = manageOpen === idea.id;
            const canManage = isAdmin && (idea.createdBy === user.username || isTopAdmin);
            return (
              <Card key={idea.id} className="bg-slate-800/50 border-slate-700/50" data-testid="wb-vote-idea-card">
                <CardContent className="p-4">
                  {/* Title + meta + stamp + delete */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-white leading-snug break-words">{moderateText(idea.title)}</h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        From <span className="text-slate-400">{moderateText(idea.createdBy)}</span>
                        {formatDate(idea.createdAt) ? <> on {formatDate(idea.createdAt)}</> : null}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {/* v1.9.3: the stamp badge */}
                      {stamp && (
                        <Badge className={`${stamp.badge} border text-[10px] font-semibold whitespace-nowrap`} data-testid={`wb-vote-stamp-${idea.id}`}>
                          <stamp.icon className="w-3 h-3 mr-1" /> {stamp.label}
                        </Badge>
                      )}
                      {/* v1.9.3: voting state badge */}
                      {idea.closed ? (
                        <Badge className="bg-slate-500/20 text-slate-300 border-slate-500/40 text-[10px] font-semibold whitespace-nowrap">
                          <Lock className="w-3 h-3 mr-1" /> Voting closed
                        </Badge>
                      ) : idea.openUntil ? (
                        <Badge className="bg-sky-500/10 text-sky-300 border-sky-500/40 text-[10px] font-semibold whitespace-nowrap" title="After this date voting closes">
                          <CalendarClock className="w-3 h-3 mr-1" /> Until {formatDate(idea.openUntil)}
                        </Badge>
                      ) : null}
                      {/* Delete (admin: own ideas; top admin: any) */}
                      {canManage && (
                        <button
                          onClick={() => void deleteIdea(idea)}
                          className={`shrink-0 p-1.5 rounded-lg transition-colors ${confirmDelete === idea.id
                            ? "bg-red-600 text-white hover:bg-red-500"
                            : "text-slate-500 hover:text-red-400 hover:bg-red-500/10"}`}
                          title={confirmDelete === idea.id ? "Click again to confirm" : "Delete idea"}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* The idea itself */}
                  <p className="text-sm text-slate-300 leading-relaxed mt-2 whitespace-pre-wrap break-words">
                    {moderateText(idea.message)}
                  </p>

                  {/* The vote bar */}
                  <div className="flex items-center gap-3 mt-4 pt-3 border-t border-slate-700/50 flex-wrap">
                    {/* YES */}
                    <button
                      onClick={() => void castVote(idea, 1)}
                      disabled={isGuest || idea.closed || votingBusy === idea.id}
                      data-testid={`wb-vote-yes-${idea.id}`}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all disabled:opacity-50 ${
                        idea.myVote === 1
                          ? "bg-green-600 text-white shadow shadow-green-500/30"
                          : "bg-slate-900/60 text-slate-300 hover:bg-green-600/20 hover:text-green-300 border border-slate-700"
                      }`}
                      title={isGuest ? "Create a free account to vote" : idea.closed ? "Voting is closed on this idea" : (idea.myVote === 1 ? "Remove your Yes vote" : "Vote Yes")}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" /> Yes · {idea.yes}
                    </button>
                    {/* NO */}
                    <button
                      onClick={() => void castVote(idea, -1)}
                      disabled={isGuest || idea.closed || votingBusy === idea.id}
                      data-testid={`wb-vote-no-${idea.id}`}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all disabled:opacity-50 ${
                        idea.myVote === -1
                          ? "bg-red-600 text-white shadow shadow-red-500/30"
                          : "bg-slate-900/60 text-slate-300 hover:bg-red-600/20 hover:text-red-300 border border-slate-700"
                      }`}
                      title={isGuest ? "Create a free account to vote" : idea.closed ? "Voting is closed on this idea" : (idea.myVote === -1 ? "Remove your No vote" : "Vote No")}
                    >
                      <ThumbsDown className="w-3.5 h-3.5" /> No · {idea.no}
                    </button>
                    <div className="flex-1" />
                    {idea.closed ? (
                      <span className="text-[10px] text-slate-500">Final counts</span>
                    ) : iVoted ? (
                      <Badge className="bg-indigo-500/20 text-indigo-300 border-indigo-500/30 text-[10px]">
                        Your vote: {idea.myVote === 1 ? "Yes" : "No"}
                      </Badge>
                    ) : (
                      <span className="text-[10px] text-slate-500">{isGuest ? "Free accounts can vote" : "Tap a thumb to vote"}</span>
                    )}
                  </div>

                  {/* ─── Admin manage panel (v1.9.3): stamp + close + window ─── */}
                  {canManage && (
                    <div className="mt-3 rounded-lg bg-slate-900/40 border border-slate-700/50">
                      <button
                        onClick={() => setManageOpen(manageExpanded ? null : idea.id)}
                        className="w-full flex items-center gap-1.5 px-3 py-2 text-[11px] font-semibold text-slate-400 hover:text-slate-200 transition-colors"
                        data-testid={`wb-vote-manage-toggle-${idea.id}`}
                      >
                        {manageExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        Manage idea
                      </button>
                      {manageExpanded && (
                        <div className="px-3 pb-3 space-y-3">
                          {/* Stamp row + the "also close" checkbox that
                              applies to whichever stamp you click. */}
                          <div>
                            <p className="text-[11px] text-slate-500 mb-1.5">
                              Stamp this idea. Tick the box to also close voting when you stamp.
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {STAMPS.map((s) => (
                                <button
                                  key={s.key}
                                  onClick={() => void updateIdea(idea, { stamp: s.key, ...(stampAlsoClose ? { closeVoting: true } : {}) },
                                    idea.stamp === s.key ? `Stamp stays: ${s.label}` : `Stamped: ${s.label}${stampAlsoClose ? " (voting closed)" : ""}`)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all ${
                                    idea.stamp === s.key
                                      ? s.badge
                                      : `bg-slate-800 text-slate-400 border-slate-700 ${s.chip}`
                                  }`}
                                  data-testid={`wb-vote-stamp-btn-${s.key}-${idea.id}`}
                                >
                                  <s.icon className="w-3 h-3" /> {s.label}
                                </button>
                              ))}
                              {idea.stamp && (
                                <button
                                  onClick={() => void updateIdea(idea, { stamp: "" }, "Stamp removed")}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-800 text-slate-400 border border-slate-700 hover:bg-slate-700 hover:text-slate-200 transition-all"
                                >
                                  Clear
                                </button>
                              )}
                              <label className="inline-flex items-center gap-1.5 ml-1 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={stampAlsoClose}
                                  onChange={(e) => setStampAlsoClose(e.target.checked)}
                                  className="w-3.5 h-3.5 rounded border-slate-600 bg-slate-800 accent-indigo-600 cursor-pointer"
                                  data-testid="wb-vote-stamp-also-close"
                                />
                                <span className="text-[11px] text-slate-400">Also close voting</span>
                              </label>
                            </div>
                          </div>

                          {/* Voting window + manual close */}
                          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-700/40">
                            <span className="text-[11px] text-slate-500">Voting window</span>
                            <WindowEditor
                              key={idea.id}
                              initial={idea.openUntil}
                              onApply={(isoOrNull) => void updateIdea(idea, isoOrNull ? { openUntil: isoOrNull } : { openUntil: null },
                                isoOrNull ? "Voting window set" : "Voting window cleared")}
                            />
                            <button
                              onClick={() => void updateIdea(idea, { closed: !idea.closed }, !idea.closed ? "Voting closed" : "Voting reopened")}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                                idea.closed
                                  ? "bg-emerald-600/15 text-emerald-300 border-emerald-500/40 hover:bg-emerald-600/25"
                                  : "bg-slate-800 text-slate-400 border-slate-700 hover:bg-slate-700 hover:text-slate-200"
                              }`}
                              data-testid={`wb-vote-close-toggle-${idea.id}`}
                            >
                              {idea.closed ? <LockOpen className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                              {idea.closed ? "Reopen voting" : "Close voting"}
                            </button>
                          </div>
                        </div>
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

/** Tiny controlled input for the "open until" date of one idea. */
function WindowEditor({ initial, onApply }: { initial: string | null; onApply: (iso: string | null) => void }) {
  // datetime-local wants "YYYY-MM-DDTHH:mm"; take it from the ISO value.
  const toLocal = (iso: string | null) => {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    } catch {
      return "";
    }
  };
  const [value, setValue] = useState(() => toLocal(initial));
  // Adjust state DURING render when the idea's window changes from the
  // server (the React sanctioned "reset state when a prop changes"
  // pattern; no effect needed). Local typing is never overwritten.
  const [prevInitial, setPrevInitial] = useState(initial);
  if (prevInitial !== initial) {
    setPrevInitial(initial);
    setValue(toLocal(initial));
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <input
        type="datetime-local"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="bg-slate-900/60 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-white focus:outline-none focus:border-indigo-500/50"
      />
      <button
        onClick={() => onApply(value ? new Date(value).toISOString() : null)}
        disabled={!value}
        className="text-[11px] font-semibold text-indigo-400 hover:text-indigo-300 disabled:opacity-40"
      >
        Set
      </button>
      {initial && (
        <button onClick={() => { setValue(""); onApply(null); }} className="text-[11px] text-slate-500 hover:text-slate-300">
          clear
        </button>
      )}
    </span>
  );
}
