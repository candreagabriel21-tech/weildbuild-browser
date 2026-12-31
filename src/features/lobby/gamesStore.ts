// WeildBuild client, feature: games list (lobby store).
// The public catalog plus create/update/delete for the signed-in creator. The list is refetched
// when the server reports a change and never silently fails: errors surface as toasts.

import { create } from "zustand";
import { api } from "@/platform/api";
import { reportError } from "@/platform/errors";
import type { StudioProjectState } from "@/engine/world/types";

/** Pseudo game id for playing an unpublished world from the studio. */
export const TEST_GAME_ID = "__test__";

export interface GameSummary {
  id: string;
  name: string;
  description: string;
  creator: string;
  plays: number;
  created: string;
  last_update: string;
  thumbnail?: string;
  max_players?: number;
  multiplayer?: boolean;
  game_mode?: string;
  public?: boolean;
}

export interface GameDetail extends GameSummary {
  studioState: unknown;
}

export type SortMode = "played" | "newest" | "oldest" | "az";
export type FilterMode = "all" | "multiplayer" | "singleplayer";

interface GamesState {
  games: GameSummary[];
  loading: boolean;
  loaded: boolean;
  /** The game currently being played (full detail, with the world). */
  current: GameDetail | null;
  /** Set to a game id to open the player; null closes it. */
  playingId: string | null;
  /** The world being test-play from the studio (when playingId is TEST_GAME_ID). */
  testWorld: StudioProjectState | null;
  fetch(force?: boolean): Promise<GameSummary[]>;
  fetchOne(id: string): Promise<GameDetail | null>;
  create(body: Record<string, unknown>): Promise<GameDetail | null>;
  update(id: string, body: Record<string, unknown>): Promise<GameDetail | null>;
  remove(id: string): Promise<boolean>;
  open(id: string): Promise<GameDetail | null>;
  /** Play an unpublished world straight from the studio (no server room). */
  startTest(world: StudioProjectState): void;
  close(): void;
}

export const useGames = create<GamesState>((set, get) => ({
  games: [],
  loading: false,
  loaded: false,
  current: null,
  playingId: null,
  testWorld: null,
  fetch: async (force) => {
    if (get().loading) return get().games;
    if (get().loaded && !force) return get().games;
    set({ loading: true });
    try {
      const games = await api.request<GameSummary[]>("/games");
      set({ games, loading: false, loaded: true });
      return games;
    } catch (e) {
      set({ loading: false });
      reportError("games.fetch", e, "Could not load games");
      return get().games;
    }
  },
  fetchOne: async (id) => {
    try {
      const game = await api.request<GameDetail>(`/games?id=${encodeURIComponent(id)}`);
      set({ current: game });
      return game;
    } catch (e) {
      reportError("games.fetchOne", e, "Could not load this game");
      return null;
    }
  },
  create: async (body) => {
    try {
      const game = await api.request<GameDetail>("/games", { method: "POST", body });
      set((s) => ({ games: [game, ...s.games.filter((g) => g.id !== game.id)] }));
      return game;
    } catch (e) {
      reportError("games.create", e, "Could not publish");
      return null;
    }
  },
  update: async (id, body) => {
    try {
      const game = await api.request<GameDetail>("/games", { method: "PUT", body: { id, ...body } });
      set((s) => ({ games: s.games.map((g) => (g.id === id ? { ...g, ...game, studioState: undefined } : g)), current: game }));
      return game;
    } catch (e) {
      reportError("games.update", e, "Could not save");
      return null;
    }
  },
  remove: async (id) => {
    try {
      await api.request(`/games?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      set((s) => ({ games: s.games.filter((g) => g.id !== id) }));
      return true;
    } catch (e) {
      reportError("games.remove", e, "Could not delete");
      return false;
    }
  },
  open: async (id) => {
    // The pre-added games ship with the client: no server row to fetch.
    const preadded = PREADDED_GAMES.find((g) => g.id === id);
    if (preadded) {
      const detail: GameDetail = { ...preadded, studioState: null };
      set({ playingId: id, current: detail });
      return detail;
    }
    const game = await get().fetchOne(id);
    if (game) set({ playingId: id });
    return game;
  },
  startTest: (world) => set({ testWorld: world, playingId: TEST_GAME_ID, current: null }),
  close: () => set({ playingId: null, current: null, testWorld: null }),
}));

/** Built-in games the client ships with (no database row). */
export const PREADDED_GAMES: GameSummary[] = [
  { id: "preadded-tower-sword-fight", name: "Tower Sword Fight", description: "Climb the tower and duel the guards.", creator: "WeildBuild", plays: 1240, created: "2026-01-01T00:00:00.000Z", last_update: "2026-01-01T00:00:00.000Z", thumbnail: "/images/tower-sword-fight-thumb.jpg", max_players: 1, multiplayer: false },
  { id: "preadded-build-to-survive", name: "Build to Survive", description: "Build a shelter before the disaster hits, then survive it with friends.", creator: "WeildBuild", plays: 3180, created: "2026-01-01T00:00:00.000Z", last_update: "2026-01-01T00:00:00.000Z", thumbnail: "/images/build-to-survive-thumb.jpg", max_players: 4, multiplayer: true },
];

export function sortGames(games: GameSummary[], sort: SortMode): GameSummary[] {
  const out = [...games];
  switch (sort) {
    case "newest": return out.sort((a, b) => b.created.localeCompare(a.created));
    case "oldest": return out.sort((a, b) => a.created.localeCompare(b.created));
    case "az": return out.sort((a, b) => a.name.localeCompare(b.name));
    default: return out.sort((a, b) => b.plays - a.plays);
  }
}

export function filterGames(games: GameSummary[], filter: FilterMode, search: string): GameSummary[] {
  const q = search.trim().toLowerCase();
  return games.filter((g) => {
    if (filter === "multiplayer" && !(g.multiplayer || (g.max_players ?? 1) > 1)) return false;
    if (filter === "singleplayer" && (g.multiplayer || (g.max_players ?? 1) > 1)) return false;
    if (q && !`${g.name} ${g.creator} ${g.description}`.toLowerCase().includes(q)) return false;
    return true;
  });
}
