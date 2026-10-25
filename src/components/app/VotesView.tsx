'use client';

// ═══════════════════════════════════════════════════════════
// WeildBuild - Votes view (r12)
// ═══════════════════════════════════════════════════════════
// The idea board: players post feature ideas for WeildBuild and
// upvote the ones they want most. Admins answer each idea with a
// status (Approved / Considering / Not Approved / Already Planned)
// and may set a CLOSE DATE after which nobody can vote anymore.
//
//  • "Search Idea" bar — find ideas by title or description
//  • Status filter chips + Most Votes / Newest sorting
//  • Guests can browse everything; posting/voting asks them to
//    create a free account (onSignUp)

import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { type UserData, type IdeaData, useIdeas } from "@/lib/store";
import { moderateText, isTextClean } from "./shared";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Vote as VoteIcon, Search, Lightbulb, ChevronUp, Check, XCircle,
  Hourglass, CalendarClock, CircleHelp, Trash2, Lock, Plus, Send,
} from "lucide-react";

// ─── Status metadata (labels + colors shared by badges & buttons) ───
const STATUS_META: Record<string, { label: string; badge: string; btn: string; icon: any }> = {
  open: {
    label: "Open",
    badge: "bg-slate-500/15 text-slate-300 border-slate-500/30",
    btn: "hover:bg-slate-500/20 text-slate-400 border-slate-600/50",
    icon: CircleHelp,
  },
  approved: {
    label: "Approved",
    badge: "bg-green-500/15 text-green-300 border-green-500/30",
    btn: "hover:bg-green-500/20 text-green-300 border-green-600/50",
    icon: Check,
  },
  considering: {
    label: "Considering",
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    btn: "hover:bg-amber-500/20 text-amber-300 border-amber-600/50",
    icon: Hourglass,
  },
  not_approved: {
    label: "Not Approved",
    badge: "bg-red-500/15 text-red-300 border-red-500/30",
    btn: "hover:bg-red-500/20 text-red-300 border-red-600/50",
    icon: XCircle,
  },
  already_planned: {
    label: "Already Planned",
    badge: "bg-blue-500/15 text-blue-300 border-blue-500/30",
    btn: "hover:bg-blue-500/20 text-blue-300 border-blue-600/50",
    icon: CalendarClock,
  },
};

const STATUS_ORDER = ["open", "approved", "considering", "not_approved", "already_planned"];

function statusMeta(status: string) {
  return STATUS_META[status] || STATUS_META.open;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  } catch {
    return "";
  }
}

export function VotesView({ user, onSignUp }: { user: UserData; onSignUp?: () => void }) {
  const { toast } = useToast();
  const { ideas, loading, fetchIdeas, submitIdea, voteIdea, updateIdea, removeIdea } = useIdeas();

  const isAdmin = user.admin_role === "admin" || user.admin_role === "top_admin";
  const isGuest = !!onSignUp;

  // ─── idea board state ───
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sort, setSort] = useState<string>("most_votes");
  // ─── submit form state ───
  const [showForm, setShowForm] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [posting, setPosting] = useState(false);
  // ─── per-card busy flags ───
  const [voteBusy, setVoteBusy] = useState<string | null>(null);
  const [adminBusy, setAdminBusy] = useState<string | null>(null);
  // ─── admin close-date drafts (ideaId → datetime-local string) ───
  const [closeDrafts, setCloseDrafts] = useState<Record<string, string>>({});

  useEffect(() => { fetchIdeas(); }, [fetchIdeas]);

  // ─── filtering / search / sort (all local — the list is small) ───
  const displayIdeas = useMemo(() => {
    let list = [...ideas];
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (i) => i.title.toLowerCase().includes(q) || (i.description || "").toLowerCase().includes(q)
      );
    }
    if (statusFilter !== "all") list = list.filter((i) => i.status === statusFilter);
    if (sort === "most_votes") list.sort((a, b) => (b.votes || 0) - (a.votes || 0));
    else list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    return list;
  }, [ideas, search, statusFilter, sort]);

  const myIdeaCount = ideas.filter((i) => i.creator === user.username).length;

  // ─── actions ───
  const handlePost = async () => {
    if (isGuest) { onSignUp?.(); return; }
    const title = newTitle.trim();
    if (!title || posting) return;
    if (!isTextClean(title) || !isTextClean(newDesc)) {
      toast({ title: "Inappropriate content", description: "Please keep your idea friendly.", variant: "destructive" });
      return;
    }
    setPosting(true);
    const result = await submitIdea(moderateText(title), moderateText(newDesc.trim()));
    setPosting(false);
    if (result.success) {
      setNewTitle(""); setNewDesc(""); setShowForm(false);
      toast({ title: "Idea posted!", description: "Other players can vote on it now." });
    } else {
      toast({ title: "Could not post the idea", description: result.error, variant: "destructive" });
    }
  };

  const handleVote = async (idea: IdeaData) => {
    if (isGuest) { onSignUp?.(); return; }
    if (idea.closed || voteBusy) return;
    setVoteBusy(idea.id);
    const result = await voteIdea(idea.id);
    setVoteBusy(null);
    if (!result.success) {
      toast({ title: "Vote failed", description: result.error, variant: "destructive" });
      fetchIdeas(); // resync (e.g. it closed a moment ago)
    }
  };

  const handleStatus = async (idea: IdeaData, status: string) => {
    if (adminBusy) return;
    setAdminBusy(idea.id);
    const result = await updateIdea(idea.id, { status });
    setAdminBusy(null);
    if (result.success) {
      toast({ title: `Status set: ${statusMeta(status).label}`, description: `"${idea.title}"` });
    } else {
      toast({ title: "Could not set the status", description: result.error, variant: "destructive" });
    }
  };

  const handleSetCloseDate = async (idea: IdeaData, value: string | null) => {
    if (adminBusy) return;
    setAdminBusy(idea.id);
    // datetime-local → ISO (local time interpreted)
    const iso = value ? new Date(value).toISOString() : null;
    const result = await updateIdea(idea.id, { closesAt: iso });
    setAdminBusy(null);
    if (result.success) {
      toast({
        title: iso ? "Voting close date set" : "Voting reopened",
        description: iso ? `Nobody can vote on "${idea.title}" after ${formatDate(iso)}.` : `"${idea.title}" accepts votes again.`,
      });
      setCloseDrafts((d) => ({ ...d, [idea.id]: "" }));
    } else {
      toast({ title: "Could not set the close date", description: result.error, variant: "destructive" });
    }
  };

  const handleRemove = async (idea: IdeaData) => {
    if (adminBusy) return;
    setAdminBusy(idea.id);
    const result = await removeIdea(idea.id);
    setAdminBusy(null);
    if (result.success) {
      toast({ title: "Idea removed", description: `"${idea.title}" and its votes were deleted.` });
    } else {
      toast({ title: "Could not remove the idea", description: result.error, variant: "destructive" });
    }
  };

  const toLocalInputValue = (iso: string | null): string => {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    } catch { return ""; }
  };

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-2xl font-bold text-white flex items-center gap-2">
            <VoteIcon className="w-6 h-6 text-emerald-400" /> Votes
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Share your ideas for WeildBuild and vote on what we should build next!
          </p>
        </div>
        <Button
          onClick={() => (isGuest ? onSignUp?.() : setShowForm((s) => !s))}
          className="bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-400 hover:to-green-500 text-white font-semibold gap-1.5"
          data-testid="wb-share-idea"
        >
          {showForm ? <Plus className="w-4 h-4 rotate-45" /> : <Lightbulb className="w-4 h-4" />}
          {showForm ? "Cancel" : "Share an Idea"}
        </Button>
      </div>

      {/* Submit form */}
      {showForm && !isGuest && (
        <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}>
          <Card className="bg-slate-800/60 border-emerald-500/30">
            <CardContent className="p-4 space-y-3">
              <div>
                <Input
                  placeholder="Idea title (3-100 characters)"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  maxLength={100}
                  className="bg-slate-900 border-slate-700 text-white placeholder:text-slate-500"
                  data-testid="wb-idea-title"
                />
                <div className="flex items-center justify-between mt-1">
                  <p className="text-[11px] text-slate-500">{myIdeaCount}/5 ideas posted (the cap keeps the board tidy)</p>
                  <p className={`text-[11px] ${newTitle.length > 100 ? "text-red-400" : "text-slate-500"}`}>{newTitle.length}/100</p>
                </div>
              </div>
              <Textarea
                placeholder="Describe your idea — what would it add to WeildBuild? (optional, max 500 characters)"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                maxLength={500}
                className="bg-slate-900 border-slate-700 text-white placeholder:text-slate-500 min-h-[80px]"
                data-testid="wb-idea-desc"
              />
              <div className="flex justify-end">
                <Button
                  onClick={handlePost}
                  disabled={posting || newTitle.trim().length < 3}
                  className="bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-400 hover:to-green-500 text-white font-semibold gap-1.5"
                  data-testid="wb-post-idea"
                >
                  <Send className="w-4 h-4" /> {posting ? "Posting..." : "Post Idea"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      )}

      {/* Search + sort + status filters */}
      <div className="space-y-3">
        <div className="flex gap-2 flex-wrap">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-2.5 top-2.5 w-4 h-4 text-slate-400" />
            <Input
              placeholder="Search Idea..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="bg-slate-800 border-slate-700 text-white text-sm h-9 pl-8"
              data-testid="wb-search-idea"
            />
          </div>
          <Select value={sort} onValueChange={setSort}>
            <SelectTrigger className="bg-slate-800 border-slate-700 text-white text-sm h-9 w-[150px]">
              <SelectValue placeholder="Sort by" />
            </SelectTrigger>
            <SelectContent className="bg-slate-800 border-slate-700">
              <SelectItem value="most_votes">Most Votes</SelectItem>
              <SelectItem value="newest">Newest</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex gap-1.5 flex-wrap">
          {[{ key: "all", label: "All" }, ...STATUS_ORDER.map((s) => ({ key: s, label: statusMeta(s).label }))].map(({ key, label }) => (
            <button
              key={key}
              onClick={() => setStatusFilter(key)}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                statusFilter === key
                  ? key === "all" ? "bg-indigo-500/25 text-indigo-200 border-indigo-500/50" : statusMeta(key).badge
                  : "bg-slate-800/50 text-slate-400 border-slate-700 hover:text-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Idea list */}
      {loading && ideas.length === 0 ? (
        <Card className="bg-slate-800/30 border-slate-700/50"><CardContent className="p-8 text-center text-slate-400">
          Loading ideas...
        </CardContent></Card>
      ) : displayIdeas.length === 0 ? (
        <Card className="bg-slate-800/30 border-slate-700/50"><CardContent className="p-8 text-center">
          <Lightbulb className="w-12 h-12 text-slate-600 mx-auto mb-3" />
          <p className="text-slate-400">{search.trim() || statusFilter !== "all" ? "No ideas match — try another search or filter." : "No ideas yet! Be the first to share one."}</p>
        </CardContent></Card>
      ) : (
        <div className="space-y-3">
          {displayIdeas.map((idea, i) => {
            const meta = statusMeta(idea.status);
            const StatusIcon = meta.icon;
            return (
              <motion.div key={idea.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * 0.03, 0.3) }}>
                <Card className="bg-slate-800/50 border-slate-700/50">
                  <CardContent className="p-4">
                    <div className="flex gap-4">
                      {/* Vote button */}
                      <button
                        onClick={() => handleVote(idea)}
                        disabled={idea.closed || !!voteBusy}
                        className={`flex flex-col items-center justify-center gap-0.5 w-14 shrink-0 rounded-xl border transition-all ${
                          idea.closed
                            ? "border-slate-700 bg-slate-800/60 text-slate-500 cursor-not-allowed"
                            : idea.voted
                              ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                              : "border-slate-600 bg-slate-800 text-slate-300 hover:border-emerald-500/50 hover:text-emerald-300"
                        }`}
                        aria-label={idea.closed ? "Voting closed" : idea.voted ? "Remove my vote" : "Vote for this idea"}
                        data-testid={`wb-vote-${idea.id}`}
                      >
                        {idea.closed ? <Lock className="w-4 h-4" /> : <ChevronUp className={`w-5 h-5 ${idea.voted ? "text-emerald-300" : ""}`} />}
                        <span className="text-lg font-bold leading-none">{idea.votes || 0}</span>
                        <span className="text-[9px] uppercase tracking-wide opacity-70">{idea.closed ? "closed" : "votes"}</span>
                      </button>

                      {/* Body */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <h4 className="font-semibold text-white leading-snug break-words">{moderateText(idea.title)}</h4>
                          {idea.status !== "open" && (
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border shrink-0 ${meta.badge}`}>
                              <StatusIcon className="w-3 h-3" /> {meta.label}
                            </span>
                          )}
                        </div>
                        {idea.description && (
                          <p className="text-sm text-slate-300/90 mt-1 whitespace-pre-wrap break-words">{moderateText(idea.description)}</p>
                        )}
                        <div className="flex items-center gap-3 mt-2 text-[11px] text-slate-500 flex-wrap">
                          <span>by <span className="text-slate-400">{moderateText(idea.creator)}</span></span>
                          <span>{formatDate(idea.createdAt)}</span>
                          {idea.closesAt && !idea.closed && (
                            <span className="text-amber-400/80 inline-flex items-center gap-1"><CalendarClock className="w-3 h-3" /> Voting closes {formatDate(idea.closesAt)}</span>
                          )}
                          {idea.closed && (
                            <span className="text-red-400/80 inline-flex items-center gap-1"><Lock className="w-3 h-3" /> Voting closed</span>
                          )}
                        </div>

                        {/* Admin controls */}
                        {isAdmin && (
                          <div className="mt-3 pt-3 border-t border-slate-700/50 space-y-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[10px] font-bold uppercase tracking-wide text-red-400/80 mr-1">Admin</span>
                              {STATUS_ORDER.map((s) => {
                                const sm = statusMeta(s);
                                const SIcon = sm.icon;
                                return (
                                  <button
                                    key={s}
                                    onClick={() => handleStatus(idea, s)}
                                    disabled={adminBusy === idea.id || idea.status === s}
                                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors disabled:opacity-40 ${
                                      idea.status === s ? `${sm.badge} opacity-100` : `bg-slate-800/60 ${sm.btn}`
                                    }`}
                                    data-testid={`wb-status-${s}-${idea.id}`}
                                  >
                                    <SIcon className="w-3 h-3" /> {sm.label}
                                  </button>
                                );
                              })}
                            </div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <input
                                type="datetime-local"
                                value={closeDrafts[idea.id] ?? toLocalInputValue(idea.closesAt)}
                                onChange={(e) => setCloseDrafts((d) => ({ ...d, [idea.id]: e.target.value }))}
                                className="bg-slate-900 border border-slate-700 rounded-md px-2 py-1 text-[11px] text-slate-300"
                                aria-label="Voting close date"
                              />
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-[11px] border-slate-600 text-slate-300"
                                disabled={adminBusy === idea.id || !(closeDrafts[idea.id] ?? toLocalInputValue(idea.closesAt))}
                                onClick={() => handleSetCloseDate(idea, closeDrafts[idea.id] ?? toLocalInputValue(idea.closesAt))}
                              >
                                Set Close Date
                              </Button>
                              {idea.closesAt && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-[11px] border-amber-600/50 text-amber-300 hover:bg-amber-500/10"
                                  disabled={adminBusy === idea.id}
                                  onClick={() => handleSetCloseDate(idea, null)}
                                >
                                  Reopen Voting
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-[11px] border-red-600/50 text-red-300 hover:bg-red-500/10 ml-auto"
                                disabled={adminBusy === idea.id}
                                onClick={() => handleRemove(idea)}
                              >
                                <Trash2 className="w-3 h-3 mr-1" /> Remove
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Guest hint */}
      {isGuest && (
        <Card className="bg-emerald-500/5 border-emerald-500/30">
          <CardContent className="p-4 text-center">
            <p className="text-sm text-slate-300">
              You're browsing as a guest — <button onClick={() => onSignUp?.()} className="text-emerald-300 font-semibold hover:underline">create a free account</button> to post ideas and vote!
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
