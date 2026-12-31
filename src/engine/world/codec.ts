// WeildBuild engine, world codec.
// What goes over the wire when publishing (the body of POST/PUT /api/games) and what comes back.

import { findSpawn, normalizeWorld } from "./normalize";
import type { StudioProjectState } from "./types";

export interface PublishBody {
  name: string;
  description: string;
  max_players: number;
  multiplayer: boolean;
  spawn_point: number[];
  studioState: StudioProjectState;
  thumbnail?: string;
  game_mode?: string;
}

/** Build the publish body from a world. The server takes the creator from the session. */
export function buildPublishBody(world: StudioProjectState, name: string, description: string, thumbnail?: string | null): PublishBody {
  const maxPlayers = world.worldSettings.maxPlayers;
  const spawn = findSpawn(world);
  return {
    name: name.trim() || "Untitled Game",
    description: description.trim().slice(0, 200),
    max_players: maxPlayers,
    multiplayer: maxPlayers > 1,
    spawn_point: [spawn.x, spawn.y, spawn.z],
    studioState: world,
    ...(thumbnail ? { thumbnail } : {}),
    ...(world.gameMode ? { game_mode: world.gameMode } : {}),
  };
}

/** Extract a world from a game record returned by the server (handles old shapes). */
export function worldFromGame(game: Record<string, unknown>): StudioProjectState {
  if (game.studioState && typeof game.studioState === "object") return normalizeWorld(game.studioState);
  return normalizeWorld({ objects: [] });
}

/** JSON for local drafts (plain, versioned). */
export function serializeDraft(world: StudioProjectState, meta: { name: string; description: string }): string {
  return JSON.stringify({ format: "weildbuild-draft", version: 2, savedAt: new Date().toISOString(), name: meta.name, description: meta.description, studioState: world });
}

export function parseDraft(text: string): { name: string; description: string; world: StudioProjectState } | null {
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    if (j.format === "weildbuild-draft" && j.studioState) {
      return { name: String(j.name || "Draft"), description: String(j.description || ""), world: normalizeWorld(j.studioState) };
    }
    // A legacy .json export: the whole object is the studio state.
    if (j && typeof j === "object" && (Array.isArray(j.objects) || j.worldSettings)) {
      return { name: String(j.name || "Imported world"), description: "", world: normalizeWorld(j) };
    }
    return null;
  } catch {
    return null;
  }
}
