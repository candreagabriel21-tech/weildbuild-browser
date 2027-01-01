'use client';

import { useState, useEffect, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { type UserData, type GameData, type View, useGames, apiFetch } from "@/lib/store";
import { API_URL } from "@/lib/server-config";
import { playClickSound } from "@/lib/sounds";
import { moderateText, isTextClean } from "./shared";
import { AvatarIcon } from "./AvatarComponents";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Gamepad2, Users, Star, Play, Eye,
  Search, Sparkles, Hammer, Info, Calendar, User as UserIcon, RefreshCw,
  Lock, Hash, Copy, Check, AlertTriangle,
} from "lucide-react";
import {
  TOWER_SWORD_FIGHT_ARENA,
  TOWER_SWORD_FIGHT_NAME,
  TOWER_SWORD_FIGHT_DESC,
  TOWER_SWORD_FIGHT_SPAWN,
  TOWER_SWORD_FIGHT_BASE_PLAYS,
  TOWER_SWORD_FIGHT_THUMB,
} from "@/data/towerSwordFightArena";
import {
  BUILD_TO_SURVIVE_ARENA,
  BUILD_TO_SURVIVE_NAME,
  BUILD_TO_SURVIVE_DESC,
  BUILD_TO_SURVIVE_SPAWN,
  BUILD_TO_SURVIVE_MAX_PLAYERS,
  BUILD_TO_SURVIVE_BASE_PLAYS,
  BUILD_TO_SURVIVE_THUMB,
} from "@/data/buildToSurviveArena";

// v7.1: PRE-ADDED GAMES
// 4 official games hard-coded into the platform so people can
// quickly play something even if they don't want to build. The
// user will provide the actual game definitions (studio state,
// thumbnail, name, description, max players) to replace the
// placeholder slots below. When `studioState` is null the card
// shows a "Coming Soon" badge and the Play button is disabled.
//
// TO ADD A REAL GAME: replace the matching entry's fields with
// real data. `studioState` should be a StudioProjectState object
// (the same shape the studio publishes). `thumbnail` is an image
// URL or data URL. `multiplayer` toggles the Multi badge.
type PreAddedGame = {
  id: string;
  name: string;
  description: string;
  thumbnail?: string;
  multiplayer: boolean;
  maxPlayers: number;
  // null = not yet provided (card shows "Coming Soon").
  studioState: any | null;
  // The in-game mode this pre-added game runs. 'tower-sword-fight'
  // activates the embedded combat / NPC / inventory systems in
  // StudioPlayViewport; 'build-to-survive' activates the building +
  // disaster-survival system. Undefined = a plain world.
  gameMode?: 'tower-sword-fight' | 'build-to-survive';
  // The world's spawn point (passed through to GamePlayer as spawn_point).
  spawnPoint?: [number, number, number];
  // Pass 6: the starting play count for this game's LIVE counter (the
  // owner's spec: Tower Sword Fight starts at 189). 0/undefined = the
  // card hides the count (placeholder "Coming Soon" slots).
  basePlays?: number;
};

const PRE_ADDED_GAMES: PreAddedGame[] = [
  {
    id: 'preadded-tower-sword-fight',
    name: TOWER_SWORD_FIGHT_NAME,
    description: TOWER_SWORD_FIGHT_DESC,
    // Pass 6 (owner's spec): a real photo of the map - side profile of
    // the towers, same treatment user-published games get.
    thumbnail: TOWER_SWORD_FIGHT_THUMB,
    multiplayer: false,
    maxPlayers: 1,
    studioState: TOWER_SWORD_FIGHT_ARENA,
    gameMode: 'tower-sword-fight',
    spawnPoint: TOWER_SWORD_FIGHT_SPAWN,
    basePlays: TOWER_SWORD_FIGHT_BASE_PLAYS,
  },
  {
    id: 'preadded-build-to-survive',
    name: BUILD_TO_SURVIVE_NAME,
    description: BUILD_TO_SURVIVE_DESC,
    thumbnail: BUILD_TO_SURVIVE_THUMB,
    // pass 12 (fix 3): real multiplayer - up to 4 players share one
    // server-run arena (phases/disasters/zombies are server-authoritative).
    multiplayer: true,
    maxPlayers: BUILD_TO_SURVIVE_MAX_PLAYERS,
    studioState: BUILD_TO_SURVIVE_ARENA,
    gameMode: 'build-to-survive',
    spawnPoint: BUILD_TO_SURVIVE_SPAWN,
    basePlays: BUILD_TO_SURVIVE_BASE_PLAYS,
  },
  // pass 13 (bug 12): the placeholder "Coming Soon" cards (preadded-2/3/4)
  // are removed - only real, playable pre-added games are shown now.
];

// Pass 6: LIVE pre-added play counters
// The owner's spec: the card starts at 189 plays AND actually changes.
// User games get their count from the server (recordPlay increments it
// there); pre-added games have no server record, so their count lives
// here: BASE (189) + one tick per entry. The tick happens in
// recordedPreAdded (every Play press of a pre-added game), and every
// consumer of the count goes through preAddedPlays(id) so the card,
// the info popup and re-renders all agree.
const preAddedPlayCounters: Record<string, number> = {};
function recordPreAddedPlay(id: string, base: number) {
  preAddedPlayCounters[id] = (preAddedPlayCounters[id] ?? base - 1) + 1;
  return preAddedPlayCounters[id];
}
function preAddedPlays(id: string, base: number): number {
  return preAddedPlayCounters[id] ?? base;
}

/** Pass 6: tick the live counter for THIS Play press and hand back the
 *  game unchanged (the count is read live by every consumer). Every
 *  Play press = one entry = +1, starting from the game's own base
 *  (189 for Tower Sword Fight). */
function recordedPreAdded(game: PreAddedGame): PreAddedGame {
  recordPreAddedPlay(game.id, game.basePlays ?? 0);
  return game;
}

// ==================== LOBBY VIEW ====================
export function LobbyView({ user, games, onPlayGame, onCreateGame, onOpenCreate }: { user: UserData; games: GameData[]; onPlayGame: (game: GameData, opts?: { instanceId?: string; invitedBy?: string }) => void; onCreateGame: (game: Partial<GameData>) => Promise<GameData | null>; onOpenCreate: () => void }) {
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newPublic, setNewPublic] = useState(true);
  const [newMulti, setNewMulti] = useState(false);
  const [creating, setCreating] = useState(false);
  const [gameSearch, setGameSearch] = useState("");
  const [gameSort, setGameSort] = useState<string>("most_played");
  // v1.0 (r12): mode filter (All / Multiplayer / Singleplayer) next to the
  // sort dropdown. `multiplayer` is set at creation time: Quick Create's
  // toggle, or derived from max players > 1 on studio publish. Legacy
  // games saved without the field count as singleplayer.
  const [gameFilter, setGameFilter] = useState<string>("all");
  // v2.1: the game whose details are open in the info pop-up (the tiny
  // "i" button on a game card, who made it, when it was uploaded, the
  // description, plays, and a big green Play button). Pre-added games
  // can open here too (v7.1): the same popup, fed the GameData object
  // their Play button launches with.
  const [infoGame, setInfoGame] = useState<GameData | null>(null);
  // v1.2.2: the info popup shows the game's id with a copy button, so
  // "join by id" has a source of ids players can actually copy.
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyGameId = useCallback(async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
    } catch { /* clipboard blocked; the id text is still selectable */ }
  }, []);
  const { toast } = useToast();

  // v7.1: build the GameData a pre-added game card launches. Shared by
  // the Play button AND the info button so both launch identical state.
  // `created` is the platform release date (the games list never carries
  // pre-added games, so this is the only "uploaded" date they can show).
  // Pass 6: `plays` is the LIVE session count (base + entries), so the
  // card and the info popup show a count that changes as you play.
  // v7.1 pass 7: `thumbnail` MUST be carried through, or the info popup
  // (which renders `infoGame.thumbnail`) shows the fallback icon instead
  // of the game's photo even though the card itself has it.
  const buildPreAddedGameData = (game: PreAddedGame): GameData => ({
    id: game.id,
    name: game.name,
    description: game.description,
    thumbnail: game.thumbnail,
    creator: 'WeildBuild',
    plays: preAddedPlays(game.id, game.basePlays ?? 0),
    created: '2026-10-31',
    last_update: '2026-10-31',
    multiplayer: game.multiplayer,
    max_players: game.maxPlayers,
    public: true,
    studioState: game.studioState,
    spawn_point: game.spawnPoint,
    game_mode: game.gameMode,
  } as GameData);

  // v6.4 FRESH HOME TAB (user report: "when you delete a game or edit
  // it, it doesn't update in the home tab unless you refresh")
  // The Home tab now refetches the list by itself, three ways:
  //   1. ON MOUNT: this component unmounts whenever you leave Home (the
  //      studio, a game, another tab), so every return to Home is a fresh
  //      fetch - edits and deletions show up immediately.
  //   2. SCROLL TO REFRESH (user request): scrolling down to the bottom of
  //      Home refreshes the list. A wheel nudge AT the bottom counts too
  //      (short pages never fire a scroll event). A cooldown keeps
  //      browsing from spamming the API.
  //   3. The little refresh button next to the game count (always works).
  const fetchGames = useGames((s) => s.fetchGames);
  // Set when the list could not be LOADED (server unreachable, database
  // offline). The previous list stays on screen and this explains itself,
  // instead of an outage looking like "No games yet!".
  const gamesError = useGames((s) => s.gamesError);
  const [refreshing, setRefreshing] = useState(false);
  const lastRefreshAtRef = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);

  const refreshGames = useCallback(async () => {
    const now = Date.now();
    if (now - lastRefreshAtRef.current < 3500) return; // cooldown
    lastRefreshAtRef.current = now;
    setRefreshing(true);
    try { await fetchGames(); } catch { /* the old list stays */ }
    // hold the spinner a beat so it never just flickers
    setTimeout(() => setRefreshing(false), 400);
  }, [fetchGames]);

  // While the list could not be loaded, keep trying quietly every 10 s so
  // the games come back on their own the moment the server answers again.
  useEffect(() => {
    if (!gamesError) return;
    const t = setInterval(() => { lastRefreshAtRef.current = 0; void refreshGames(); }, 10000);
    return () => clearInterval(t);
  }, [gamesError, refreshGames]);

  // v1.2.2: Join by ID
  // One box that takes either kind of id:
  //   • a GAME id (what the info pop-up and /play/<id> links show) launches
  //     that game like clicking its card;
  //   • a SESSION id (the instanceId a running room gets when it is placed
  //     on a host) drops you straight into that exact room.
  // Pasting a full /play/<id> or /game/<id> link also works: the id is the
  // last path segment. The lookup is one GET /instances + at most one
  // GET /games?id=, so a wrong id fails fast with a clear message.
  const [joinId, setJoinId] = useState("");
  const [joining, setJoining] = useState(false);

  const handleJoinById = useCallback(async () => {
    const raw = joinId.trim();
    if (!raw || joining) return;
    const value = raw.includes("/") ? raw.split("?")[0].split("/").filter(Boolean).pop() || "" : raw;
    if (!value) {
      toast({ title: "Nothing to join", description: "Paste a game id, a session id, or a share link." });
      return;
    }
    setJoining(true);
    try {
      playClickSound();
      // 1. Built-in games are not on the server; the id starts with "preadded-".
      const pre = PRE_ADDED_GAMES.find((g) => g.id === value);
      if (pre) {
        onPlayGame(buildPreAddedGameData(pre));
        setJoinId("");
        return;
      }
      // 2. A game in the lobby list (already fetched) or by direct fetch.
      const listed = games.find((g) => g.id === value);
      if (listed) {
        onPlayGame(listed);
        setJoinId("");
        return;
      }
      // 3. A live session: the public instance list maps session id -> game.
      const instances = await apiFetch("/instances").catch(() => null);
      const found = instances?.instances?.find?.((i: { id: string }) => i.id === value);
      if (found?.gameId) {
        const game = await apiFetch(`/games?id=${encodeURIComponent(found.gameId)}`).catch(() => null);
        onPlayGame((game?.id ? game : { id: found.gameId, name: found.gameId } as GameData), { instanceId: value });
        setJoinId("");
        return;
      }
      // 4. Not listed but a real game on the server (fresh publish, another page).
      const game = await apiFetch(`/games?id=${encodeURIComponent(value)}`).catch(() => null);
      if (game?.id) {
        onPlayGame(game as GameData);
        setJoinId("");
        return;
      }
      toast({
        title: "Nothing found",
        description: "No game or session matches that id. The session may have closed. Ask for a fresh one.",
      });
    } catch (e: any) {
      toast({ title: "Could not join", description: e?.message || "Check the id and try again.", variant: "destructive" });
    } finally {
      setJoining(false);
    }
  }, [joinId, joining, games, onPlayGame, toast]);

  // (1) fresh fetch every time Home is entered.
  useEffect(() => {
    void refreshGames();
  }, [refreshGames]);

  // (2) scroll-to-bottom + wheel-nudge-at-bottom refresh.
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    // The scroll container depends on the layout: the app shell's <main>
    // has overflow-y-auto, but in the lobby layout the whole DOCUMENT
    // grows and scrolls (min-h-screen shell) - main never overflows.
    // Measure whichever one actually scrolls, and listen on both.
    const scroller = (el.closest("main") as HTMLElement | null)
      ?? (document.scrollingElement as HTMLElement | null);
    if (!scroller) return;

    const atBottom = () => {
      // Case 1: the inner container itself scrolls (overflow-y-auto).
      if (scroller.scrollHeight - scroller.clientHeight > 8) {
        return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 40;
      }
      // Case 2: the document scrolls (the normal lobby layout).
      const doc = document.scrollingElement as HTMLElement | null;
      if (doc && doc.scrollHeight - window.innerHeight > 8) {
        return doc.scrollHeight - window.scrollY - window.innerHeight <= 40;
      }
      // Case 3: the page fits entirely - "the bottom" is everywhere.
      return true;
    };
    const onScroll = () => { if (atBottom()) void refreshGames(); };
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY > 0 && atBottom()) void refreshGames();
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", onWheel);
    };
  }, [refreshGames]);

  // Filter & sort games
  let displayGames = games.filter((g) => g.public !== false);
  if (gameSearch.trim()) {
    const q = gameSearch.toLowerCase();
    displayGames = displayGames.filter((g) => g.name.toLowerCase().includes(q) || (g.description || "").toLowerCase().includes(q));
  }
  // v1.0 (r12): apply the mode filter BEFORE the sort + featured slice.
  if (gameFilter === "multiplayer") displayGames = displayGames.filter((g) => g.multiplayer === true);
  else if (gameFilter === "singleplayer") displayGames = displayGames.filter((g) => g.multiplayer !== true);
  if (gameSort === "most_played") displayGames = [...displayGames].sort((a, b) => (b.plays || 0) - (a.plays || 0));
  else if (gameSort === "newest") displayGames = [...displayGames].sort((a, b) => new Date(b.created || 0).getTime() - new Date(a.created || 0).getTime());
  // v1.0 (r12): Oldest - the platform's very first games surface again.
  else if (gameSort === "oldest") displayGames = [...displayGames].sort((a, b) => new Date(a.created || 0).getTime() - new Date(b.created || 0).getTime());
  else if (gameSort === "alpha") displayGames = [...displayGames].sort((a, b) => a.name.localeCompare(b.name));
  const featuredGames = displayGames.slice(0, 8);

  const handleCreate = async () => {
    if (!newName.trim()) return;
    if (!isTextClean(newName)) { toast({ title: "Inappropriate name", variant: "destructive" }); return; }
    setCreating(true);
    const result = await onCreateGame({
      name: moderateText(newName.trim()),
      description: moderateText(newDesc.trim()) || "A WeildBuild game",
      public: newPublic,
      multiplayer: newMulti,
      primitives: [],
      sky_color_top: [0.4, 0.6, 0.9],
      sky_color_bottom: [0.7, 0.8, 0.95],
      baseplate_color: [0.24, 0.4, 0.4],
      baseplate_size: 50,
      spawn_point: [0, 0, 0],
      max_players: newMulti ? 10 : 1,
    });
    setCreating(false);
    if (result) {
      setShowCreate(false); setNewName(""); setNewDesc("");
      toast({ title: "Game created!", description: `"${result.name}" is ready to play` });
    } else {
      toast({ title: "Failed to create game", variant: "destructive" });
    }
  };

  return (
    <div className="space-y-8" ref={rootRef}>
      {/* v2.0 RETRO: the welcome banner is a chunky "player card" - white
          panel, ink border, hard shadow, a sunshine sticker greeting and
          a big beveled Create button. */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
        className="wb-card relative overflow-hidden p-6 sm:p-8">
        {/* candy corner blobs */}
        <div className="absolute -top-10 -right-10 w-40 h-40 rounded-full bg-gradient-to-br from-[#ff9bc8] to-[#ff6b6b] opacity-25 pointer-events-none" />
        <div className="absolute -bottom-14 -left-10 w-44 h-44 rounded-full bg-gradient-to-br from-[#7ad9ff] to-[#4a86e8] opacity-20 pointer-events-none" />
        <div className="relative flex items-center gap-6 flex-wrap">
          <div className="hidden md:flex items-center justify-center shrink-0">
            <AvatarIcon avatar={user.avatar} size={112} />
          </div>
          <div className="flex-1 min-w-[220px]">
            {/* (user request) the "HELLO AGAIN!" sticker above the name is removed. */}
            <h2 className="wb-title text-2xl sm:text-3xl">Welcome back, <span className="text-[#4a86e8]">{moderateText(user.username)}</span>!</h2>
            <p className="text-[var(--wb-text-secondary)] mt-2 text-base sm:text-lg font-semibold">Ready to create something amazing?</p>
          </div>
          <div className="flex gap-2">
            <Button onClick={onOpenCreate} className="wb-btn wb-btn-green gap-2 h-11 px-5">
              <Hammer className="w-4 h-4" /> Create Game
            </Button>
          </div>
        </div>
      </motion.div>

      {/* Quick Create */}
      <AnimatePresence>
        {showCreate && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a1a1a]/60 backdrop-blur-sm"
            onClick={() => setShowCreate(false)}>
            <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}>
              <Card className="wb-card w-[400px] max-w-[90vw] overflow-hidden">
                <div className="wb-panel-head px-4 py-3 text-lg flex items-center gap-2"><Sparkles className="w-5 h-5" /> Quick Create</div>
                <CardContent className="space-y-4 p-4">
                  <div><label className="text-sm font-bold text-[var(--wb-text-secondary)] mb-1 block">Game Name</label>
                    <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="My awesome game" className="wb-input h-10" /></div>
                  <div><label className="text-sm font-bold text-[var(--wb-text-secondary)] mb-1 block">Description</label>
                    <Input value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="Describe your game..." className="wb-input h-10" /></div>
                  <div className="flex items-center justify-between p-3 wb-card-2">
                    <div><p className="text-sm font-bold">Public Game</p></div>
                    <button onClick={() => setNewPublic(!newPublic)} className={`w-11 h-6 rounded-full transition-all wb-toggle ${newPublic ? "wb-toggle-on" : "wb-toggle-off"}`}>
                      <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: newPublic ? "translateX(22px)" : "translateX(2px)" }} />
                    </button>
                  </div>
                  <div className="flex items-center justify-between p-3 wb-card-2">
                    <div><p className="text-sm font-bold">Multiplayer</p></div>
                    <button onClick={() => setNewMulti(!newMulti)} className={`w-11 h-6 rounded-full transition-all wb-toggle ${newMulti ? "wb-toggle-on" : "wb-toggle-off"}`}>
                      <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: newMulti ? "translateX(22px)" : "translateX(2px)" }} />
                    </button>
                  </div>
                  <div className="flex gap-3 pt-2">
                    <Button variant="outline" className="wb-btn wb-btn-ghost flex-1" onClick={() => setShowCreate(false)}>Cancel</Button>
                    <Button className="wb-btn flex-1" onClick={handleCreate} disabled={creating || !newName.trim()}>{creating ? "Creating..." : "Create"}</Button>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* v7.1: PRE-ADDED GAMES. 4 official games hard-coded into the
          platform so people can quickly play something even if they
          don't want to build. The placeholder slots show a "Coming
          Soon" badge until the real game data is filled in. */}
      <section>
        <div className="flex items-center justify-between mb-4">
          {/* (user request) the icons next to the pre-added games (gift icon on the
              heading, people icon on each card's "max" stat) are removed. */}
          <h3 className="wb-title text-xl sm:text-2xl">
            Pre-added Games
          </h3>
          <span className="wb-tag wb-tag-cyan hidden sm:inline-flex">
            Official picks
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {PRE_ADDED_GAMES.map((game, i) => {
            const ready = game.studioState !== null;
            return (
              <motion.div
                key={game.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05 }}
              >
                <Card className="wb-card wb-card-lift group overflow-hidden flex flex-col">
                  <div
                    className={`h-32 wb-thumb-${(i % 6) + 1} flex items-center justify-center relative overflow-hidden border-b-[2.5px] border-[var(--wb-ink)]`}
                  >
                    {game.thumbnail ? (
                      <img
                        src={game.thumbnail}
                        alt={game.name}
                        className="absolute inset-0 w-full h-full object-cover"
                        loading="lazy"
                        onError={(e) => {
                          (e.target as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    ) : (
                      <Gamepad2 className="w-10 h-10 text-white/70 drop-shadow-[0_2px_0_rgba(36,30,99,0.4)]" />
                    )}
                    {game.multiplayer && (
                      <span className="wb-tag wb-tag-cyan absolute top-2 right-2">
                        <Users className="w-3 h-3" /> Multi
                      </span>
                    )}
                    {!ready && (
                      <span className="wb-tag wb-tag-yellow absolute top-2 left-2">
                        <Lock className="w-3 h-3" /> Soon
                      </span>
                    )}
                    {/* v7.1: the tiny "i" button, same as Featured Games cards.
                        Opens the SAME info popup (creator, uploaded, description
                        + a big Play button) fed the GameData the Play button
                        launches with. Only shows once the game is playable -
                        "Coming Soon" cards have nothing to say. */}
                    {ready && (
                      <button
                        onClick={() => setInfoGame(buildPreAddedGameData(game))}
                        className="absolute bottom-2 right-2 w-7 h-7 rounded-lg bg-[#1a1a1a]/85 border-2 border-[#1a1a1a] text-white flex items-center justify-center hover:bg-[#4a4d50] transition-colors shadow-[0_2px_0_#1a1a1a]"
                        title="Game info"
                        aria-label={`Info about ${game.name}`}
                        data-testid={`wb-game-info-${game.id}`}
                      >
                        <Info className="w-3.5 h-3.5 text-[#ffffff]" />
                      </button>
                    )}
                  </div>
                  <CardContent className="p-3 flex-1 flex flex-col">
                    <h4
                      className="font-extrabold truncate"
                      style={{ fontFamily: "var(--font-display)" }}
                    >
                      {moderateText(game.name)}
                    </h4>
                    <p className="text-xs text-[var(--wb-text-secondary)] mt-1">
                      by WeildBuild
                    </p>
                    <div className="flex items-center gap-3 mt-2 text-xs text-[var(--wb-text-muted)] font-semibold">
                      <span>
                        {game.maxPlayers} max
                      </span>
                      {/* Pass 6: the LIVE play count (base + this session's
                          entries) - only real games have a base; the
                          Coming Soon slots hide it. */}
                      {ready && (game.basePlays ?? 0) > 0 && (
                        <span className="flex items-center gap-1">
                          <Eye className="w-3.5 h-3.5" /> {preAddedPlays(game.id, game.basePlays ?? 0)} plays
                        </span>
                      )}
                    </div>
                    <Button
                      onClick={() => {
                        if (!ready) {
                          toast({
                            title: "Coming soon!",
                            description: "This official game isn't ready yet.",
                          });
                          return;
                        }
                        // v7.1: launch via the same onPlayGame path the
                        // Featured Games use. gameMode + spawn_point flow
                        // through to the play viewport so a pre-added game
                        // can activate its own embedded systems (e.g.
                        // tower-sword-fight turns on combat / NPCs /
                        // inventory).
                        playClickSound();
                        // Pass 6: a Play press is an entry - the live
                        // counter ticks here (recordPreAddedPlay), then
                        // the fresh count rides the GameData out.
                        onPlayGame(buildPreAddedGameData(recordedPreAdded(game)));
                      }}
                      className="wb-btn wb-btn-green w-full mt-3 h-9 gap-1.5"
                      disabled={!ready}
                    >
                      <Play className="w-4 h-4 fill-current" /> Play
                    </Button>
                  </CardContent>
                </Card>
              </motion.div>
            );
          })}
        </div>
      </section>

      {/* The old webuy/items/games/friends stat cards are gone (declutter).
          The page jumps straight to Featured Games. */}

      <section>
        <div className="flex items-center justify-between mb-4">
          <h3 className="wb-title text-xl sm:text-2xl flex items-center gap-2"><Star className="w-5 h-5 text-[#f0ad4e] fill-[#f0ad4e]" /> Featured Games</h3>
          <div className="flex items-center gap-2">
            {/* v6.4: a tiny manual refresh button - the spinner doubles as
                the "refreshing" indicator for the scroll-to-refresh above. */}
            <button
              onClick={() => { playClickSound(); void refreshGames(); }}
              className="wb-btn wb-btn-blue wb-btn-icon"
              title="Refresh the game list (or scroll to the bottom of the page)"
              aria-label="Refresh games"
              data-testid="wb-refresh-games"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
            </button>
            <span className={`wb-tag ${refreshing ? "wb-tag-cyan" : "wb-tag-pink"} hidden sm:inline-flex`}>
              {refreshing ? "Refreshing..." : `${displayGames.length} games`}
            </span>
          </div>
        </div>
        {/* Game Search, Sort + Mode filter */}
        <div className="flex gap-2 mb-4 flex-wrap">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--wb-text-muted)]" />
            <Input placeholder="Search games..." value={gameSearch} onChange={(e) => setGameSearch(e.target.value)}
              className="wb-input text-sm h-9 pl-9" />
          </div>
          <Select value={gameFilter} onValueChange={setGameFilter}>
            <SelectTrigger className="wb-input text-sm h-9 w-[150px] font-semibold" data-testid="wb-game-filter">
              <SelectValue placeholder="All games" />
            </SelectTrigger>
            <SelectContent className="wb-pop">
              <SelectItem value="all">All Games</SelectItem>
              <SelectItem value="multiplayer">Multiplayer</SelectItem>
              <SelectItem value="singleplayer">Singleplayer</SelectItem>
            </SelectContent>
          </Select>
          <Select value={gameSort} onValueChange={setGameSort}>
            <SelectTrigger className="wb-input text-sm h-9 w-[160px] font-semibold">
              <SelectValue placeholder="Sort by" />
            </SelectTrigger>
            <SelectContent className="wb-pop">
              <SelectItem value="most_played">Most Played</SelectItem>
              <SelectItem value="newest">Newest</SelectItem>
              <SelectItem value="oldest">Oldest</SelectItem>
              <SelectItem value="alpha">Alphabetical</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {/* v1.2.2: Join by ID. One box for BOTH ids: a game id launches the
            game, a session id (from a running room) joins that exact room.
            Pasting a /play/<id> share link works too. */}
        <div className="flex gap-2 mb-4 flex-wrap items-stretch">
          <div className="relative flex-1 min-w-[220px]">
            <Hash className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--wb-text-muted)]" />
            <Input
              placeholder="Join by game or session ID (or paste a share link)"
              value={joinId}
              onChange={(e) => setJoinId(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void handleJoinById(); }}
              className="wb-input text-sm h-9 pl-9 font-mono"
              data-testid="wb-join-id-input"
            />
          </div>
          <Button
            onClick={() => void handleJoinById()}
            disabled={joining || !joinId.trim()}
            className="wb-btn wb-btn-green h-9 px-5 gap-1.5 font-bold"
            data-testid="wb-join-id-btn"
          >
            <Gamepad2 className="w-4 h-4" /> {joining ? "Joining..." : "Join"}
          </Button>
        </div>
        {gamesError && (
          <Card className="wb-card mb-4" data-testid="wb-games-error">
            <CardContent className="p-4 flex flex-wrap items-center gap-3">
              <AlertTriangle className="w-5 h-5 text-[#ffb347] shrink-0" />
              <div className="flex-1 min-w-[200px]">
                <p className="font-semibold">The game list could not be loaded</p>
                <p className="text-sm text-[var(--wb-text-secondary)]">{moderateText(gamesError)}</p>
              </div>
              <Button
                onClick={() => { lastRefreshAtRef.current = 0; void refreshGames(); }}
                className="wb-btn wb-btn-blue h-9 px-4 gap-1.5"
                data-testid="wb-games-retry"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} /> Retry
              </Button>
            </CardContent>
          </Card>
        )}
        {featuredGames.length === 0 ? (
          <Card className="wb-card"><CardContent className="p-8 text-center">
            <Gamepad2 className="w-12 h-12 text-[#6f9fe8] mx-auto mb-3" />
            <p className="text-[var(--wb-text-secondary)] font-semibold">{gamesError ? "Your games are safe. This clears up as soon as the server answers again." : games.length === 0 ? "No games yet! Create one to get started." : "No games match your search or filters."}</p>
          </CardContent></Card>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {featuredGames.map((game, i) => (
              <motion.div key={game.id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
                {/* v2.1: the CARD itself no longer auto-plays on click, the
                    big green PLAY button does (new players always know what
                    to press), and the tiny "i" button opens the game's
                    details (creator, upload date, description, plays). */}
                <Card className="wb-card wb-card-lift group overflow-hidden flex flex-col">
                  <div className={`h-32 wb-thumb-${(i % 6) + 1} flex items-center justify-center relative overflow-hidden border-b-[2.5px] border-[var(--wb-ink)]`}>
                    {/* 1.0.2 GAME THUMBNAILS: games saved with the new studio
                        carry a studio-view photo of the project (same 3/4
                        angle as the editor's load-in view); older games
                        (and any capture failure) keep the classic icon. */}
                    {game.thumbnail ? (
                      <img
                        src={game.thumbnail}
                        alt={game.name}
                        className="absolute inset-0 w-full h-full object-cover"
                        loading="lazy"
                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                      />
                    ) : (
                      <Gamepad2 className="w-10 h-10 text-white/70 drop-shadow-[0_2px_0_rgba(36,30,99,0.4)]" />
                    )}
                    {game.multiplayer && <span className="wb-tag wb-tag-cyan absolute top-2 right-2"><Users className="w-3 h-3" /> Multi</span>}
                    {i === 0 && <span className="wb-tag wb-tag-yellow absolute top-2 left-2"><Star className="w-3 h-3 fill-current" /> HOT</span>}
                    {/* tiny info button, who made it, when, description.
                        v2.0.1: the ICON gets an explicit arbitrary white
                        (NOT the .text-white class) - the Classic light-mode
                        remap re-inks .text-white elements, which left the
                        glyph nearly invisible on the navy button. */}
                    <button
                      onClick={() => setInfoGame(game)}
                      className="absolute bottom-2 right-2 w-7 h-7 rounded-lg bg-[#1a1a1a]/85 border-2 border-[#1a1a1a] text-white flex items-center justify-center hover:bg-[#4a4d50] transition-colors shadow-[0_2px_0_#1a1a1a]"
                      title="Game info"
                      aria-label={`Info about ${game.name}`}
                      data-testid={`wb-game-info-${game.id}`}
                    >
                      <Info className="w-3.5 h-3.5 text-[#ffffff]" />
                    </button>
                  </div>
                  <CardContent className="p-3 flex-1 flex flex-col">
                    <h4 className="font-extrabold truncate" style={{ fontFamily: "var(--font-display)" }}>{moderateText(game.name)}</h4>
                    <p className="text-xs text-[var(--wb-text-secondary)] mt-1">by {moderateText(game.creator)}</p>
                    <div className="flex items-center gap-3 mt-2 text-xs text-[var(--wb-text-muted)] font-semibold"><span className="flex items-center gap-1"><Eye className="w-3.5 h-3.5" /> {game.plays || 0} plays</span></div>
                    <Button onClick={() => { playClickSound(); onPlayGame(game); }} className="wb-btn wb-btn-green w-full mt-3 h-9 gap-1.5" data-testid={`wb-game-play-${game.id}`}>
                      <Play className="w-4 h-4 fill-current" /> Play
                    </Button>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
          </div>
        )}
      </section>

      {/* v2.1: GAME INFO pop-up, the tiny "i" button's payload. Who made
          it, when it was uploaded, the description and plays, plus the big
          green Play button so you can jump straight in from here. */}
      <AnimatePresence>
        {infoGame && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a1a1a]/60 backdrop-blur-sm p-4"
            onClick={() => setInfoGame(null)}>
            <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }}
              onClick={(e) => e.stopPropagation()} className="w-full max-w-sm">
              <Card className="wb-card overflow-hidden">
                {/* v7.1: pre-added games are not in featuredGames, so
                    indexOf returns -1 and the old `wb-thumb-${(i % 6) + 1}`
                    produced `wb-thumb-0` (no such class -> no background).
                    Normalize with a proper modulo so every game gets one of
                    the 6 thumb gradients. */}
                <div className={`h-28 wb-thumb-${(((featuredGames.indexOf(infoGame) % 6) + 6) % 6) + 1} relative flex items-center justify-center`}>
                  {infoGame.thumbnail ? (
                    <img src={infoGame.thumbnail} alt={infoGame.name} className="absolute inset-0 w-full h-full object-cover" />
                  ) : (
                    <Gamepad2 className="w-10 h-10 text-white/70" />
                  )}
                  {infoGame.multiplayer && <span className="wb-tag wb-tag-cyan absolute top-2 right-2"><Users className="w-3 h-3" /> Multiplayer</span>}
                </div>
                <CardContent className="p-4 space-y-3">
                  <h4 className="text-xl text-[#1a1a1a]" style={{ fontFamily: "var(--font-display)", fontWeight: 800 }}>{moderateText(infoGame.name)}</h4>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="wb-card-2 p-2.5 flex items-center gap-2">
                      <UserIcon className="w-4 h-4 text-[#4a86e8] shrink-0" />
                      <div className="min-w-0"><p className="text-xs font-extrabold truncate">{moderateText(infoGame.creator)}</p><p className="text-[10px] text-[var(--wb-text-muted)] font-bold uppercase">Creator</p></div>
                    </div>
                    <div className="wb-card-2 p-2.5 flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-[#ff6b6b] shrink-0" />
                      <div className="min-w-0"><p className="text-xs font-extrabold truncate">{infoGame.created ? new Date(infoGame.created).toLocaleDateString() : "Unknown"}</p><p className="text-[10px] text-[var(--wb-text-muted)] font-bold uppercase">Uploaded</p></div>
                    </div>
                  </div>
                  <div>
                    <p className="text-[10px] text-[var(--wb-text-muted)] font-bold uppercase tracking-wide mb-1">Description</p>
                    <p className="text-sm text-[var(--wb-text-secondary)] font-semibold leading-relaxed">{infoGame.description || "No description"}</p>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[var(--wb-text-muted)] font-semibold">
                    <Eye className="w-3.5 h-3.5" /> {infoGame.plays || 0} plays
                  </div>
                  {/* v1.2.2: the id a friend can paste into the lobby's
                      "Join by ID" box (works for the game AND, when a
                      room is live, as a shortcut to its session). */}
                  <button
                    onClick={() => void copyGameId(infoGame.id)}
                    className="wb-card-2 p-2.5 flex items-center gap-2 w-full text-left hover:opacity-80 transition-opacity"
                    title="Copy the game id"
                    data-testid="wb-copy-game-id"
                  >
                    <Hash className="w-4 h-4 text-[#6f9fe8] shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-extrabold truncate font-mono">{infoGame.id}</p>
                      <p className="text-[10px] text-[var(--wb-text-muted)] font-bold uppercase">Game id: click to copy</p>
                    </div>
                    {copiedId === infoGame.id
                      ? <Check className="w-4 h-4 text-[#28a745] shrink-0" />
                      : <Copy className="w-4 h-4 text-[var(--wb-text-muted)] shrink-0" />}
                  </button>
                  <div className="flex gap-2 pt-1">
                    <Button variant="outline" className="wb-btn wb-btn-ghost flex-1" onClick={() => setInfoGame(null)}>Close</Button>
                    <Button className="wb-btn wb-btn-green flex-1 gap-1.5" onClick={() => {
                      // Pass 6: entries tick from here too (the popup's
                      // Play is the same launch path as the card's).
                      const g = (infoGame.id || '').startsWith('preadded-')
                        ? buildPreAddedGameData(recordedPreAdded(PRE_ADDED_GAMES.find((p) => p.id === infoGame.id)!))
                        : infoGame;
                      setInfoGame(null);
                      onPlayGame(g);
                    }}>
                      <Play className="w-4 h-4 fill-current" /> Play
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
