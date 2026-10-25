'use client';

// ═══════════════════════════════════════════════════════════════════
// WeildBuild v1.0.1 — Vote View (update ideas)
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
} from "lucide-react";

interface VoteIdea {
  id: string;
  title: string;
  message: string;
  createdBy: string;
  closed: boolean;
  createdAt: string;
  yes: number;
  no: number;
  myVote: number; // 1 = Yes, -1 = No, 0 = none
}

const formatDate = (iso: string) => {
  try {
    return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  } catch {
    return "";
  }
};

export function VoteView({ user }: { user: UserData }) {
  const { toast } = useToast();
  const [ideas, setIdeas] = useState<VoteIdea[]>([]);
  const [loading, setLoading] = useState(true);
  // Per-idea busy flag so double clicks can't double-vote
  const [votingBusy, setVotingBusy] = useState<string | null>(null);

  const isAdmin = user.admin_role === "admin" || user.admin_role === "top_admin";
  const isTopAdmin = user.admin_role === "top_admin";
  // v1.0 (r12): guests can READ the ideas; voting needs a real account.
  // The server enforces the same rule on POST /votes/vote.
  const isGuest = !!user.is_guest;

  // ─── Admin compose card state ───
  const [ideaTitle, setIdeaTitle] = useState("");
  const [ideaMessage, setIdeaMessage] = useState("");
  const [posting, setPosting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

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
        body: JSON.stringify({ title, message }),
      }) as any;
      if (result?.success) {
        toast({ title: "Idea posted!", description: `Players can now vote on "${result.idea.title}".` });
        setIdeaTitle("");
        setIdeaMessage("");
        setIdeas((prev) => [result.idea, ...prev]);
      }
    } catch (e: any) {
      toast({ title: "Could not post the idea", description: e?.message, variant: "destructive" });
    } finally {
      setPosting(false);
    }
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
      ) : ideas.length === 0 ? (
        <Card className="bg-slate-800/30 border-slate-700/50">
          <CardContent className="p-8 text-center">
            <Vote className="w-12 h-12 text-slate-600 mx-auto mb-3" />
            <p className="text-slate-400">
              {isAdmin ? "No ideas yet. Post the first one above!" : "No update ideas right now. Check back soon!"}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {ideas.map((idea) => {
            const iVoted = idea.myVote !== 0;
            return (
              <Card key={idea.id} className="bg-slate-800/50 border-slate-700/50" data-testid="wb-vote-idea-card">
                <CardContent className="p-4">
                  {/* Title + meta */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-white leading-snug break-words">{moderateText(idea.title)}</h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        From <span className="text-slate-400">{moderateText(idea.createdBy)}</span>
                        {formatDate(idea.createdAt) ? <> on {formatDate(idea.createdAt)}</> : null}
                      </p>
                    </div>
                    {/* Delete (admin: own ideas; top admin: any) */}
                    {(isAdmin && (idea.createdBy === user.username || isTopAdmin)) && (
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

                  {/* The idea itself */}
                  <p className="text-sm text-slate-300 leading-relaxed mt-2 whitespace-pre-wrap break-words">
                    {moderateText(idea.message)}
                  </p>

                  {/* The vote bar */}
                  <div className="flex items-center gap-3 mt-4 pt-3 border-t border-slate-700/50">
                    {/* YES */}
                    <button
                      onClick={() => void castVote(idea, 1)}
                      disabled={isGuest || votingBusy === idea.id}
                      data-testid={`wb-vote-yes-${idea.id}`}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all disabled:opacity-50 ${
                        idea.myVote === 1
                          ? "bg-green-600 text-white shadow shadow-green-500/30"
                          : "bg-slate-900/60 text-slate-300 hover:bg-green-600/20 hover:text-green-300 border border-slate-700"
                      }`}
                      title={isGuest ? "Create a free account to vote" : (idea.myVote === 1 ? "Remove your Yes vote" : "Vote Yes")}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" /> Yes · {idea.yes}
                    </button>
                    {/* NO */}
                    <button
                      onClick={() => void castVote(idea, -1)}
                      disabled={isGuest || votingBusy === idea.id}
                      data-testid={`wb-vote-no-${idea.id}`}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all disabled:opacity-50 ${
                        idea.myVote === -1
                          ? "bg-red-600 text-white shadow shadow-red-500/30"
                          : "bg-slate-900/60 text-slate-300 hover:bg-red-600/20 hover:text-red-300 border border-slate-700"
                      }`}
                      title={isGuest ? "Create a free account to vote" : (idea.myVote === -1 ? "Remove your No vote" : "Vote No")}
                    >
                      <ThumbsDown className="w-3.5 h-3.5" /> No · {idea.no}
                    </button>
                    <div className="flex-1" />
                    {iVoted ? (
                      <Badge className="bg-indigo-500/20 text-indigo-300 border-indigo-500/30 text-[10px]">
                        Your vote: {idea.myVote === 1 ? "Yes" : "No"}
                      </Badge>
                    ) : (
                      <span className="text-[10px] text-slate-500">{isGuest ? "Free accounts can vote" : "Tap a thumb to vote"}</span>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
