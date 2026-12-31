"use client";
// WeildBuild client, feature: lobby (view).
// Welcome card, the two built-in games, the published games (search / filter / sort), join by
// game or session id, and the game info dialog.

import { useEffect, useMemo, useState } from "react";
import { useGames, PREADDED_GAMES, sortGames, filterGames, type GameSummary, type SortMode, type FilterMode } from "./gamesStore";
import { useAuth } from "@/features/auth/authStore";
import { useShell } from "@/features/shell/shellStore";
import { useAvatar } from "@/features/avatar/avatarStore";
import { Card, Button, Input, Select, Dialog, Loading, Empty, IconButton } from "@/features/shared/ui";
import { CharacterPreview } from "@/features/shared/Character";
import { api, fetchJson } from "@/platform/api";

const THUMBS = ["wb-thumb-1", "wb-thumb-2", "wb-thumb-3", "wb-thumb-4", "wb-thumb-5", "wb-thumb-6"];

function thumbClass(id: string): string {
  return THUMBS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % THUMBS.length];
}

function GameCard({ game, onPlay, onInfo, hot, showEdit }: { game: GameSummary; onPlay: () => void; onInfo: () => void; hot?: boolean; showEdit?: boolean }) {
  const user = useAuth((s) => s.user);
  const open = useShell((s) => s.open);
  return (
    <div className={`wb-card wb-card-lift relative flex flex-col overflow-hidden ${thumbClass(game.id)}`} style={{ minHeight: 190 }}>
      <div className="relative h-[96px] w-full overflow-hidden" style={{ background: "var(--wb-bg-elevated)" }}>
        {game.thumbnail ? (
          <img src={game.thumbnail} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-[28px] font-bold" style={{ color: "var(--wb-text-muted)" }}>{game.name.slice(0, 2).toUpperCase()}</div>
        )}
        {hot && <span className="wb-tag wb-tag-red absolute left-1 top-1">HOT</span>}
        {game.multiplayer && <span className="wb-tag wb-tag-cyan absolute right-1 top-1">Multi</span>}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2">
        <div className="truncate text-[13px] font-bold" style={{ color: "var(--wb-text-primary)" }}>{game.name}</div>
        <div className="truncate text-[11px]" style={{ color: "var(--wb-text-muted)" }}>by {game.creator}</div>
        <div className="text-[11px]" style={{ color: "var(--wb-text-secondary)" }}>{game.plays} play{game.plays === 1 ? "" : "s"}</div>
        <div className="mt-auto flex gap-1 pt-1">
          <Button variant="green" className="flex-1 !py-[3px] !text-[12px]" onClick={onPlay}>Play</Button>
          <IconButton label="Game info" onClick={onInfo}>i</IconButton>
          {showEdit && user && user.username === game.creator && !user.is_guest && (
            <IconButton label="Edit in studio" onClick={() => open("create")}>✎</IconButton>
          )}
        </div>
      </div>
    </div>
  );
}

function GameInfoDialog({ game, onClose }: { game: GameSummary; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const open = useGames((s) => s.open);
  return (
    <Dialog title={game.name} onClose={onClose} width={440}>
      {game.thumbnail && <img src={game.thumbnail} alt="" className="mb-2 w-full object-cover" style={{ maxHeight: 160 }} />}
      <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-[12px]">
        <dt className="font-bold">Creator</dt><dd>{game.creator}</dd>
        <dt className="font-bold">Uploaded</dt><dd>{new Date(game.created).toLocaleDateString()}</dd>
        <dt className="font-bold">Plays</dt><dd>{game.plays}</dd>
        <dt className="font-bold">Players</dt><dd>up to {game.max_players ?? 10}</dd>
        <dt className="font-bold">Game ID</dt>
        <dd>
          <code className="wb-card-2 px-1">{game.id}</code>{" "}
          <button type="button" className="wb-btn wb-btn-ghost !py-0 !text-[11px]" onClick={() => { void navigator.clipboard?.writeText(game.id); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
            {copied ? "Copied" : "Copy"}
          </button>
        </dd>
      </dl>
      <p className="mt-2 whitespace-pre-wrap text-[12px]" style={{ color: "var(--wb-text-secondary)" }}>{game.description || "No description."}</p>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="gray" onClick={onClose}>Close</Button>
        <Button variant="green" onClick={() => { onClose(); void open(game.id); }}>Play</Button>
      </div>
    </Dialog>
  );
}

export function LobbyView() {
  const user = useAuth((s) => s.user);
  const open = useShell((s) => s.open);
  const games = useGames((s) => s.games);
  const loading = useGames((s) => s.loading);
  const fetchGames = useGames((s) => s.fetch);
  const openGame = useGames((s) => s.open);
  const loadAvatar = useAvatar((s) => s.load);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [sort, setSort] = useState<SortMode>("played");
  const [joinId, setJoinId] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [info, setInfo] = useState<GameSummary | null>(null);

  useEffect(() => {
    // Always refresh: games published (by anyone) since the last visit must appear.
    void fetchGames(true);
    void loadAvatar();
  }, [fetchGames, loadAvatar]);

  const visible = useMemo(() => sortGames(filterGames(games, filter, search), sort), [games, filter, search, sort]);

  const play = (id: string) => {
    void openGame(id);
  };

  const joinById = async () => {
    setJoinError(null);
    const raw = joinId.trim();
    if (!raw) return;
    let id = raw;
    const m = raw.match(/\/play\/([A-Za-z0-9_-]+)/);
    if (m) id = m[1];
    // A session id resolves to the game that session runs.
    try {
      const r = await fetchJson<{ instances: Array<{ id: string; gameId: string }> }>("/api/instances");
      const session = r.instances.find((i) => i.id === id);
      if (session) id = session.gameId;
    } catch {
      // the list is optional; fall through with the id as given
    }
    if (!id.startsWith("preadded-")) {
      const game = await api.request<GameSummary>(`/games?id=${encodeURIComponent(id)}`).catch(() => null);
      if (!game) {
        setJoinError("No game or session with that ID was found.");
        return;
      }
    }
    setJoinId("");
    play(id);
  };

  return (
    <div className="flex flex-col gap-3">
      {/* welcome */}
      <Card>
        <div className="flex items-center gap-4 p-2">
          <div style={{ width: 96 }}>
            <CharacterPreview avatar={user?.avatar} height={120} />
          </div>
          <div className="flex-1">
            <h2 className="wb-title m-0 text-[18px]">Welcome back, {user?.username}!</h2>
            <p className="m-0 text-[13px]" style={{ color: "var(--wb-text-secondary)" }}>Ready to create something amazing?</p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <Button variant="green" onClick={() => open("create")}>Create Game</Button>
            {user?.is_guest && <span className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>Guests can build and test but not publish.</span>}
          </div>
        </div>
      </Card>

      {/* built-in games */}
      <Card title="Pre-added Games">
        <div className="grid grid-cols-2 gap-3 p-2 md:grid-cols-4">
          {PREADDED_GAMES.map((g) => (
            <GameCard key={g.id} game={g} onPlay={() => play(g.id)} onInfo={() => setInfo(g)} />
          ))}
        </div>
      </Card>

      {/* join by id */}
      <Card title="Join by game or session ID">
        <form
          className="flex gap-2 p-2"
          onSubmit={(e) => {
            e.preventDefault();
            void joinById();
          }}
        >
          <Input value={joinId} onChange={(e) => setJoinId(e.target.value)} placeholder="Paste a game ID, a session ID or a /play/<id> link" className="flex-1" />
          <Button type="submit" variant="blue" disabled={!joinId.trim()}>Join</Button>
        </form>
        {joinError && <div className="px-2 pb-2 text-[12px]" style={{ color: "var(--wb-red)" }}>{joinError}</div>}
      </Card>

      {/* published games */}
      <Card
        title={`Featured Games (${visible.length})`}
        actions={
          <IconButton label="Refresh" onClick={() => void fetchGames(true)}>⟳</IconButton>
        }
      >
        <div className="flex flex-wrap items-center gap-2 p-2">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search games or creators" className="min-w-[180px] flex-1" />
          <Select value={filter} onChange={(e) => setFilter(e.target.value as FilterMode)} className="w-[140px]">
            <option value="all">All</option>
            <option value="multiplayer">Multiplayer</option>
            <option value="singleplayer">Singleplayer</option>
          </Select>
          <Select value={sort} onChange={(e) => setSort(e.target.value as SortMode)} className="w-[130px]">
            <option value="played">Most Played</option>
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
            <option value="az">Alphabetical</option>
          </Select>
        </div>
        <div className="p-2">
          {loading && games.length === 0 ? (
            <Loading label="Loading games…" />
          ) : visible.length === 0 ? (
            <Empty>{games.length === 0 ? "No games have been published yet. Be the first!" : "No games match your search."}</Empty>
          ) : (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
              {visible.map((g, i) => (
                <GameCard key={g.id} game={g} hot={i === 0 && sort === "played" && !search} showEdit onPlay={() => play(g.id)} onInfo={() => setInfo(g)} />
              ))}
            </div>
          )}
        </div>
      </Card>

      {info && <GameInfoDialog game={info} onClose={() => setInfo(null)} />}
    </div>
  );
}
