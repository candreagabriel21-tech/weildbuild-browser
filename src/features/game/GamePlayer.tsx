"use client";
// WeildBuild client, feature: game player.
// Plays one game: loads the world, joins the server room when the game is multiplayer, runs the session and
// shows the HUD (players, chat, touch controls, messages). Leaving — by button, Escape menu, or an error —
// always disposes the session and releases the mouse, which is the fix for the old "leave and the world
// is gone until the server restarts" class of bugs.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, ErrorText } from "@/features/shared/ui";
import { api } from "@/platform/api";
import { realtime, type ClientEvent } from "@/platform/realtime";
import { reportError } from "@/platform/errors";
import { useAuth } from "@/features/auth/authStore";
import { useGames, TEST_GAME_ID } from "@/features/lobby/gamesStore";
import { GameSession, type PlayerInfo, type SessionEvent, type SessionTransport } from "@/engine/session/GameSession";
import { initPhysics } from "@/engine/physics/PhysicsWorld";
import { worldFromGame } from "@/engine/world/codec";
import { normalizeWorld } from "@/engine/world/normalize";
import { BUILD_TO_SURVIVE_ARENA } from "@/data/buildToSurviveArena";
import { TOWER_SWORD_FIGHT_ARENA } from "@/data/towerSwordFightArena";
import type { StudioProjectState } from "@/engine/world/types";
import { GameCanvas } from "./GameCanvas";
import { GameInput } from "./GameInput";
import { GameHud, type HudState } from "./GameHud";

type Phase = { kind: "loading"; label: string } | { kind: "playing" } | { kind: "error"; message: string };

const JOIN_TIMEOUT_MS = 12_000;

/** A connection that talks to nobody: solo games and studio test plays run entirely on this device. */
const localTransport: SessionTransport = {
  send: () => undefined,
  on: () => () => undefined,
  socketId: null,
};

export function GamePlayer({ gameId }: { gameId: string }) {
  const close = useGames((s) => s.close);
  const testWorld = useGames((s) => s.testWorld);
  const user = useAuth((s) => s.user);
  const [phase, setPhase] = useState<Phase>({ kind: "loading", label: "Loading the world…" });
  const [session, setSession] = useState<GameSession | null>(null);
  const [gameName, setGameName] = useState("");
  const [hud, setHud] = useState<HudState>({ players: [], chat: [], logs: [], grounded: true, inWater: false, occluded: false });
  const [chatOpen, setChatOpen] = useState(false);
  const [hudRoot, setHudRoot] = useState<HTMLDivElement | null>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const input = useMemo(() => new GameInput(), []);
  const sessionRef = useRef<GameSession | null>(null);
  sessionRef.current = session;

  // Read-only hook for the end-to-end checks (position of the local character).
  useEffect(() => {
    const w = window as unknown as { __wbDebug?: { position: { x: number; y: number; z: number } | null } };
    w.__wbDebug = { get position() { return sessionRef.current?.position ?? null; } };
    return () => {
      delete w.__wbDebug;
    };
  }, []);

  const leave = useCallback(() => {
    input.clear();
    if (document.pointerLockElement) document.exitPointerLock();
    sessionRef.current?.leave();
    sessionRef.current = null;
    close();
  }, [close, input]);

  // Load + join once per game.
  useEffect(() => {
    let cancelled = false;
    let created: GameSession | null = null;
    void (async () => {
      try {
        await initPhysics();
        // 1. Which world?
        let world: StudioProjectState;
        let name = "Test play";
        let multiplayer = false;
        let maxPlayers = 1;
        if (gameId === TEST_GAME_ID) {
          if (!testWorld) throw new Error("There is no world to test.");
          world = normalizeWorld(testWorld);
        } else if (gameId === "preadded-build-to-survive") {
          world = normalizeWorld(BUILD_TO_SURVIVE_ARENA);
          name = "Build to Survive";
          multiplayer = true;
          maxPlayers = 4;
        } else if (gameId === "preadded-tower-sword-fight") {
          world = normalizeWorld(TOWER_SWORD_FIGHT_ARENA);
          name = "Tower Sword Fight";
        } else {
          setPhase({ kind: "loading", label: "Loading the world…" });
          const game = await api.request<Record<string, unknown>>(`/games?id=${encodeURIComponent(gameId)}`);
          if (cancelled) return;
          world = worldFromGame(game);
          name = String(game.name ?? "Game");
          maxPlayers = Number(game.max_players ?? world.worldSettings.maxPlayers) || 1;
          multiplayer = maxPlayers > 1;
        }

        // 2. Join the room (multiplayer only) before building the session.
        let transport: SessionTransport = localTransport;
        let roomId = `local-${gameId}`;
        let isAuthority = true;
        let players: PlayerInfo[] = [];
        if (multiplayer) {
          setPhase({ kind: "loading", label: "Joining the game…" });
          const joined = new Promise<Record<string, unknown>>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("The server did not answer. Please try again.")), JOIN_TIMEOUT_MS);
            const off = realtime.on("room:joined" as ClientEvent, (p) => {
              clearTimeout(timer);
              off();
              resolve(p as Record<string, unknown>);
            });
            const offErr = realtime.on("room:error" as ClientEvent, (p) => {
              const e = p as { message?: string };
              clearTimeout(timer);
              off();
              offErr();
              reject(new Error(e.message || "Could not join the game."));
            });
          });
          if (realtime.getStatus() !== "connected") throw new Error("You are not connected to the server. Check your connection and try again.");
          const res = await api.request<{ roomId: string; created: boolean; players: number; maxPlayers: number }>("/instances/join", { method: "POST", body: { gameId } });
          if (cancelled) return;
          roomId = res.roomId;
          realtime.send("room:join", { roomId, avatar: user?.avatar ?? null });
          const payload = await joined;
          if (cancelled) {
            realtime.send("room:leave", { roomId });
            return;
          }
          isAuthority = payload.isAuthority === true;
          players = Array.isArray(payload.players) ? (payload.players as PlayerInfo[]) : [];
          transport = {
            send: (event, payload2) => realtime.send(event, payload2),
            on: (event, handler) => realtime.on(event as ClientEvent, handler),
            get socketId() {
              return realtime.socketId;
            },
          };
        }

        // 3. Build and start the session.
        setPhase({ kind: "loading", label: "Starting…" });
        created = new GameSession({ world, transport, roomId, username: user?.username ?? "Guest", avatar: user?.avatar ?? null, isAuthority, solo: !multiplayer });
        created.spawn();
        for (const p of players) created.addPlayer(p);
        if (cancelled) {
          created.dispose();
          return;
        }
        sessionRef.current = created;
        setGameName(name);
        setSession(created);
        setPhase({ kind: "playing" });
      } catch (e) {
        if (cancelled) return;
        created?.dispose();
        const message = e instanceof Error ? e.message : "Could not start the game.";
        reportError("game.start", e, message);
        setPhase({ kind: "error", message });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId]);

  // Movement keys reach the game only while it is on screen.
  useEffect(() => {
    if (phase.kind !== "playing") return;
    const detach = input.attach();
    return () => {
      detach();
      input.clear();
    };
  }, [phase.kind, input]);

  // Keyboard: Escape opens the menu (releases the mouse), Enter focuses chat.
  useEffect(() => {
    if (phase.kind !== "playing") return;
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.tagName;
      if (e.code === "Escape" && document.pointerLockElement) {
        document.exitPointerLock();
      } else if (e.code === "Enter" && typing !== "INPUT" && typing !== "TEXTAREA") {
        e.preventDefault();
        input.suspended = true;
        setChatOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase.kind, input]);

  // Session events -> HUD.
  useEffect(() => {
    if (!session) return;
    const refresh = () => setHud((h) => ({ ...h, players: [...session.players.values()] }));
    refresh();
    return session.on((event: SessionEvent) => {
      if (event.type === "playerJoined" || event.type === "playerLeft") refresh();
      else if (event.type === "chat") setHud((h) => ({ ...h, chat: [...h.chat.slice(-60), { username: event.username, message: event.message, id: event.id }] }));
      else if (event.type === "log") setHud((h) => ({ ...h, logs: [...h.logs.slice(-30), { kind: event.kind, text: event.text, id: `${Date.now()}-${h.logs.length}` }] }));
      else if (event.type === "error") setHud((h) => ({ ...h, logs: [...h.logs.slice(-30), { kind: "error", text: event.message, id: `${Date.now()}-${h.logs.length}` }] }));
      else if (event.type === "closed") {
        setPhase({ kind: "error", message: event.message });
        session.leave();
      } else if (event.type === "left" && sessionRef.current) {
        sessionRef.current = null;
        close();
      }
    });
  }, [session, close]);

  useEffect(() => {
    input.suspended = chatOpen;
    if (!chatOpen) input.clear();
  }, [chatOpen, input]);

  const onHud = useCallback((frame: { grounded: boolean; inWater: boolean; camera: { occluded: boolean } }) => {
    setHud((h) => (h.grounded === frame.grounded && h.inWater === frame.inWater && h.occluded === frame.camera.occluded ? h : { ...h, grounded: frame.grounded, inWater: frame.inWater, occluded: frame.camera.occluded }));
  }, []);

  // The HUD layer is always mounted (the canvas and scripts attach to it); its contents depend on the phase.
  let content: React.ReactNode;
  if (phase.kind === "error") {
    content = (
      <div className="wb-app-bg absolute inset-0 flex items-center justify-center p-4">
        <div className="wb-card p-4 text-[13px]" style={{ width: 420 }}>
          <h2 className="mb-2 text-[16px] font-bold">Could not play this game</h2>
          <ErrorText>{phase.message}</ErrorText>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => useGames.getState().open(gameId)}>Try again</Button>
            <Button variant="blue" onClick={leave}>Back to lobby</Button>
          </div>
        </div>
      </div>
    );
  } else if (phase.kind === "loading" || !session || !hudRoot) {
    content = (
      <div className="wb-app-bg absolute inset-0 flex items-center justify-center">
        <div className="wb-card-2 flex items-center gap-3 p-4 text-[13px]">
          <span className="wb-spinner" />
          <span>{phase.kind === "loading" ? phase.label : "Starting…"}</span>
        </div>
      </div>
    );
  } else {
    content = (
      <>
        <GameCanvas session={session} input={input} look={user?.avatar ?? null} hudRoot={hudRoot!} onHud={onHud} />
        <GameHud
          name={gameName}
          state={hud}
          chatOpen={chatOpen}
          onChatOpen={setChatOpen}
          onChatSend={(text) => session.sendChat(text)}
          onLeave={leave}
          input={input}
          onTouch={(x, y, jump) => input.setTouch(x, y, jump)}
        />
      </>
    );
  }

  return (
    <div
      ref={viewRef}
      className="relative h-screen w-screen select-none overflow-hidden bg-black"
      onContextMenu={(e) => e.preventDefault()}
      onPointerMove={(e) => {
        const r = viewRef.current?.getBoundingClientRect();
        if (r && session) session.pointer = { ...session.pointer, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
      }}
      onPointerDown={() => {
        if (session) session.pointer = { ...session.pointer, down: true };
      }}
      onPointerUp={() => {
        if (session) session.pointer = { ...session.pointer, down: false };
      }}
    >
      <div ref={setHudRoot} className="pointer-events-none absolute inset-0" />
      {content}
    </div>
  );
}
