'use client';

import { useEffect, useState, useRef, useCallback, Suspense } from "react";
import { io, Socket } from "socket.io-client";
import { motion, AnimatePresence } from "framer-motion";
import { apiFetch, type UserData, type GameData } from "@/lib/store";
import { mapSocketUrl } from "@/lib/server-config";
import {
  DEFAULT_AVATAR,
  moderateText, mobileInputRef,
  isGuestUsername,
  type RemotePlayerData,
  type PlayerAnimState,
} from "./shared";
import { ViewProfileModal } from "./FriendsView";
import { AvatarIcon } from "./AvatarComponents";
import { MobileControls } from "./GameWorld";
import { StudioPlayViewport } from "@/components/studio/StudioPlayViewport";
import { useStudioStore, isPart } from "@/lib/studio-store";
import {
  snapshotStudioState,
  restoreStudioState,
  findSpawnPosition,
  isValidStudioState,
  type StudioProjectState,
} from "@/lib/studio-project";
import { gameDataToStudioState } from "@/components/WeildCreateStudio";
import { decodeGameWorld } from "@/lib/wbworld";
import { weildCodeEngine } from "@/lib/weildcode-engine";
import { weluRuntime } from '@/lib/welu/welu-runtime';
import { playerInventory } from '@/lib/player-inventory';
import {
  setStateSender, setClickSender, setKillSelfSender, pushSnapshot, resetNetcodeBridge,
} from "@/lib/netcode-bridge";
import { attachBtsSocket, detachBtsSocket } from "@/lib/bts-net";
import { playSound, playClickSound } from "@/lib/sounds";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { loadMobileControlStyle, mobileControlsStartEnabled, saveVisualSettings, loadVisualSettings, loadLookSensitivity, VISUAL_SETTINGS_CHANGED } from "@/lib/visual-settings";
import { isMusicMuted, onMusicMuteChange, toggleMusicMuted } from "@/lib/music-mute";
import { setActiveDmChat } from "@/lib/notifications";
import {
  Users, Settings, ArrowLeft, Heart, MessageCircle, Send,
  Eye, UserPlus, Menu, Smartphone, Keyboard, Shield,
  Ban, TriangleAlert, SquareTerminal, X, RotateCcw,
  Music, Music2,
} from "lucide-react";


// ==================== GAME PLAYER ====================

// pass 27.2: apply the host's live sky settings (WeLua time-of-day /
// weather) to the local store. Guards keep malformed payloads harmless.
function applyHostWorldSettings(ws: unknown): void {
  if (!ws || typeof ws !== 'object') return;
  const w = ws as { timeOfDay?: unknown; weatherType?: unknown };
  const upd: Record<string, unknown> = {};
  if (typeof w.timeOfDay === 'number' && Number.isFinite(w.timeOfDay)) upd.timeOfDay = w.timeOfDay;
  if (typeof w.weatherType === 'string' && ['clear', 'rain', 'snow'].includes(w.weatherType)) upd.weatherType = w.weatherType;
  if (Object.keys(upd).length > 0) {
    try { useStudioStore.getState().setWorldSettings(upd as any); } catch { /* ignore */ }
  }
}

export function GamePlayer({ game, user, socket, onExit, onUpdateGame, isTestPlay }: { game: GameData; user: UserData; socket: Socket | null; onExit: () => void; onUpdateGame: (id: string, updates: any) => void; isTestPlay?: boolean }) {
  // Chat state - each message gets a unique id for dedup.
  // Round 7: `system` marks admin-command feedback lines (amber, no sender).
  const [chatMessages, setChatMessages] = useState<{ id: string; sender: string; content: string; timestamp: number; system?: boolean }[]>([]);
  // v1.0 (r12): GUEST SESSIONS in-game. Guests can play, move, be seen and
  // open profiles, but the in-game chat + DMs are real-account features:
  // the chat panel/DM buttons are hidden and the functions no-op. The game
  // host ALSO drops guest chat server-side (tampered clients).
  const isGuest = !!user.is_guest;
  const [chatInput, setChatInput] = useState("");
  const [showMenu, setShowMenu] = useState(false);
  // (user request) "Invite friend" - in the menu, multiplayer games only.
  const [showInvite, setShowInvite] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [showChat, setShowChat] = useState(true);
  const [showPlayers, setShowPlayers] = useState(false);
  const [showInGameSettings, setShowInGameSettings] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const [cameraZoom, setCameraZoom] = useState(12);
  const [viewingPlayerProfile, setViewingPlayerProfile] = useState<string | null>(null);
  // ─── v1.0.1: in-game DM chat pop-up ───
  // Click a player in the Players panel and a TINY chat card opens on
  // top of the game - text them without leaving. Uses the exact same DM
  // pipeline as the friends view (GET/POST /friends), so both screens
  // show the same conversation.
  const [dmChatWith, setDmChatWith] = useState<string | null>(null);
  const [dmMessages, setDmMessages] = useState<{ from?: string; sender?: string; to?: string; content: string; timestamp?: string }[]>([]);
  const [dmInput, setDmInput] = useState("");
  const dmScrollRef = useRef<HTMLDivElement>(null);
  // v1.9.3 FIX (Volume setting): the in-game volume slider starts where
  // the Settings volume left off (persisted on this device). It used to
  // hard start at 80 every game, which made the Settings slider look
  // broken: set 20% in Settings, join a game, get 80% again.
  // v1.9.4 (user request): the default volume is 100%, not 80%.
  const [gameVolume, setGameVolume] = useState(() => (typeof window === "undefined" ? 100 : loadVisualSettings().volume));
  // pass 13 (UI): the "music toggle" button next to the menu mutes/unmutes the
  // background music (Build to Survive + Tower Sword Fight). The shared flag
  // is the source of truth; this state just re-renders the button icon.
  const [musicMuted, setMusicMutedState] = useState(() => (typeof window === "undefined" ? false : isMusicMuted()));
  useEffect(() => onMusicMuteChange((m) => setMusicMutedState(m)), []);
  // v6.2.2: floating HP bars over other players' heads (user setting;
  // defaults on, lives in the device's visual settings so it also has a
  // home in the main Settings screen).
  const [showHpBars, setShowHpBars] = useState(() => (typeof window === "undefined" ? true : loadVisualSettings().show_player_hp_bars !== false));
  // pass 13 (perf): in-game graphics tunables (mirror the Settings screen).
  const [gfxShadows, setGfxShadows] = useState<0 | 1 | 2>(() => (typeof window === "undefined" ? 1 : (loadVisualSettings().shadows as 0 | 1 | 2) ?? 1));
  const [gfxRenderDist, setGfxRenderDist] = useState<number>(() => (typeof window === "undefined" ? 320 : loadVisualSettings().render_distance ?? 320));
  useEffect(() => {
    const onVisualSettings = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail && typeof detail.show_player_hp_bars === "boolean") {
        setShowHpBars(detail.show_player_hp_bars);
      }
    };
    window.addEventListener(VISUAL_SETTINGS_CHANGED, onVisualSettings);
    return () => window.removeEventListener(VISUAL_SETTINGS_CHANGED, onVisualSettings);
  }, []);
  const [gameWorldHP, setGameWorldHP] = useState(100);
  const [gameWorldMaxHP, setGameWorldMaxHP] = useState(100);
  const gamePrimitives = game.primitives || [];
  const [animationsEnabled, setAnimationsEnabled] = useState(true);
  const controlsEnabled = showControls;
  const { toast } = useToast();
  const chatEndRef = useRef<HTMLDivElement>(null);

  // ─── (user request) Invite friend (multiplayer games only) ───
  // PERSISTS a notification for the recipient (so they see it even offline,
  // in their inbox) via POST /friends action=game_invite, THEN emits the
  // realtime game:invite push for instant delivery if they are online.
  const sendGameInvite = useCallback(async (toRaw: string) => {
    const to = (toRaw || "").trim();
    if (!to || inviteBusy) return;
    if (to === user.username) { toast({ title: "That's you!", description: "You can't invite yourself." }); return; }
    if (isGuest) { toast({ title: "Create a free account", description: "Guests can't invite friends to games." }); return; }
    if (!socket) { toast({ title: "Not connected", description: "The realtime connection is down - try again in a moment.", variant: "destructive" }); return; }
    setInviteBusy(true);
    try {
      // 1. persist the invite as a notification for the recipient (inbox)
      try {
        await apiFetch("/friends", {
          method: "POST",
          body: JSON.stringify({
            action: "game_invite",
            to,
            gameId: game.id,
            gameName: game.name || "a game",
            link: `${window.location.origin}/play/${game.id}`,
            // (user request) the inviter's instanceId so the recipient's
            // Join button drops them into THIS session.
            instanceId: instanceRef.current?.instanceId,
          }),
        });
      } catch (e: any) {
        // non-fatal: the realtime push below still works for online friends
        console.warn("[game:invite] persist failed:", e?.message);
      }
      // 2. instant push if the friend is online
      socket.emit("game:invite", { to, gameId: game.id, gameName: game.name || "a game", instanceId: instanceRef.current?.instanceId });
      toast({ title: "Invite sent!", description: `${to} will get a notification to join "${game.name || "your game"}".` });
      setShowInvite(false);
      setInviteName("");
    } finally {
      setInviteBusy(false);
    }
  }, [inviteBusy, isGuest, socket, game.id, game.name, toast, user.username]);

  // ─── Round 7: admin chat commands ───
  // /ban <username> <reason>  , ban a player (server pushes the instant
  //                              ban pop-up + kicks their sessions)
  // /warn <username> <reason> , warn a player (instant warning pop-up)
  // /show char-hitbox         , toggle the collider debug view
  // v1.0 (TOP ADMIN ONLY):
  // /admin <username>         , make that player an admin
  // /removeadmin <username>   , remove their admin role
  //                              (both also work as "/remove admin <user>")
  // /removeban <username>     , remove a ban (unban)
  //                              (also works as "/remove ban <user>")
  // Commands are parsed client-side and NEVER broadcast to the room (a
  // "/ban X reason" must not leak into chat). The REAL permission check
  // happens server-side on /admin/moderate, the client-side check is UX
  // so non-admins get a clean message instead of a raw 403.
  const isAdminUser = user.admin_role === "admin" || user.admin_role === "top_admin";
  const isTopAdminUser = user.admin_role === "top_admin";
  const [showHitboxes, setShowHitboxes] = useState(false);
  const commandBusyRef = useRef(false);

  // ─── Round 8: admin commands button + quick-moderate box ───
  // The Round 7 chat-panel command hint is gone: a small RED button next to
  // Players/Menu (admins only) pops out a collapsible list of the commands,
  // and the players panel gets per-player warn/ban buttons with a tiny
  // reason box ("quick ban someone without typing the command").
  const [showCommands, setShowCommands] = useState(false);
  const [moderating, setModerating] = useState<{ username: string; action: "ban" | "warn" } | null>(null);
  const [modReason, setModReason] = useState("");

  const addSystemMessage = useCallback((content: string) => {
    setChatMessages(prev => [...prev, {
      id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sender: "SYSTEM",
      content,
      timestamp: Date.now(),
      system: true,
    }]);
  }, []);

  const runModerationCommand = useCallback(async (action: "warn" | "ban" | "unban" | "make_admin" | "remove_admin", username: string, reason: string) => {
    if (commandBusyRef.current) return;
    commandBusyRef.current = true;
    try {
      const body: Record<string, string> = { action, username };
      if (action === "warn") body.message = reason;
      else if (action === "ban") body.reason = reason;
      const result = await apiFetch("/admin/moderate", { method: "POST", body: JSON.stringify(body) }) as any;
      if (result?.success) {
        if (action === "warn") addSystemMessage(`Warning sent to ${username}: "${reason}"`);
        else if (action === "ban") addSystemMessage(`${username} has been banned. Reason: ${reason}`);
        else if (action === "unban") addSystemMessage(`${username}'s ban has been removed. They can log in again.`);
        else if (action === "make_admin") addSystemMessage(`${username} is now an admin! They got the Admin panel + a notification.`);
        else if (action === "remove_admin") addSystemMessage(`${username}'s admin role has been removed. They are a regular player again.`);
      } else {
        addSystemMessage(`Command failed: ${result?.error || "unknown error"}`);
      }
    } catch (e: any) {
      addSystemMessage(`Command failed: ${e?.message || "could not reach the server"}`);
    } finally {
      commandBusyRef.current = false;
    }
  }, [addSystemMessage]);

  const handleChatCommand = useCallback((raw: string) => {
    const parts = raw.slice(1).trim().split(/\s+/);
    const cmd = (parts[0] || "").toLowerCase();
    const args = parts.slice(1);

    if (cmd === "ban" || cmd === "warn") {
      if (!isAdminUser) {
        addSystemMessage("You don't have permission to use admin commands.");
        return;
      }
      const username = args[0];
      const reason = args.slice(1).join(" ").trim();
      if (!username || !reason) {
        addSystemMessage(`Usage: /${cmd} <username> <reason>`);
        return;
      }
      void runModerationCommand(cmd, username, reason);
      return;
    }

    // ─── v1.0: top-admin commands ───
    // "/remove admin <user>" / "/remove ban <user>" arrive as TWO words;
    // normalize them into their single-word forms, then handle everything
    // in one place. All three are TOP ADMIN ONLY (the server enforces it
    // too - this is just the friendly UX check).
    let topCmd = cmd;
    let topArgs = args;
    if (cmd === "remove" && args[0]) {
      const sub = args[0].toLowerCase();
      if (sub === "admin") { topCmd = "removeadmin"; topArgs = args.slice(1); }
      else if (sub === "ban") { topCmd = "removeban"; topArgs = args.slice(1); }
    }
    if (topCmd === "admin" || topCmd === "removeadmin" || topCmd === "removeban") {
      if (!isAdminUser) {
        addSystemMessage("You don't have permission to use admin commands.");
        return;
      }
      if (!isTopAdminUser) {
        addSystemMessage("Only the top admin can use this command.");
        return;
      }
      const username = topArgs[0];
      if (!username) {
        addSystemMessage(`Usage: /${topCmd} <username>`);
        return;
      }
      const action = topCmd === "admin" ? "make_admin" : topCmd === "removeadmin" ? "remove_admin" : "unban";
      void runModerationCommand(action, username, "");
      return;
    }

    if (cmd === "show" && args[0]?.toLowerCase() === "char-hitbox") {
      if (!isAdminUser) {
        addSystemMessage("You don't have permission to use admin commands.");
        return;
      }
      setShowHitboxes(prev => {
        const next = !prev;
        addSystemMessage(next
          ? "Character hitboxes are now VISIBLE (green = you, cyan = other players). Type /show char-hitbox again to hide them."
          : "Character hitboxes are now hidden.");
        return next;
      });
      return;
    }

    addSystemMessage(`Unknown command: /${cmd}`);
    if (isAdminUser) {
      addSystemMessage("Open the red commands button (top right) for the list of admin commands.");
    }
  }, [isAdminUser, isTopAdminUser, runModerationCommand, addSystemMessage]);

  // Round 8: confirm the players-panel quick-moderate box (ban/warn with a
  // typed reason, same pipeline as the chat commands).
  const confirmModerate = useCallback(() => {
    if (!moderating) return;
    const reason = modReason.trim();
    if (!reason) return;
    const { username, action } = moderating;
    setModerating(null);
    setModReason("");
    void runModerationCommand(action, username, reason);
  }, [moderating, modReason, runModerationCommand]);

  // ═══════════════════════════════════════════════════════════════════
  // STUDIO ENGINE LIFECYCLE - the heart of the 1:1 editor↔game fix.
  //
  // On mount, we make the global studio store contain EXACTLY the scene
  // the user wants to play, then call startTestPlayMode(spawn). The
  // studio's PhysicsSimulation + PlayCharacter + WeildCode engine then
  // run identically to how they run inside the WeildCreate editor's
  // own Test Play button. Whatever the editor shows, the game shows.
  //
  // Two cases:
  //   • Test Play (launched from WeildCreate): the user's work-in-progress
  //     is ALREADY in the store. We just call startTestPlayMode.
  //   • Published game (launched from lobby): we save the current store
  //     state (so the user's editor work isn't lost), load the game's
  //     studioState into the store, then startTestPlayMode.
  //
  // On unmount, stopPlayMode restores the in-play snapshot, and if we
  // saved a pre-game editor state, we restore that too.
  // ═══════════════════════════════════════════════════════════════════
  const savedEditorStateRef = useRef<StudioProjectState | null>(null);
  const playStartedRef = useRef(false);

  // ─── v1.1: netcode mode lifecycle ───
  // Published multiplayer games are SERVER-AUTHORITATIVE: the gamehost runs
  // physics + WeildCode rules for everyone; this client predicts locally
  // and gets corrected by snapshots (see netcode-bridge). Test Play and
  // singleplayer stay 100% local, exactly as before.
  // v7.1: EMBEDDED PRE-ADDED GAMES (game_mode set, e.g. Tower Sword Fight)
  // are also 100% local - they have no DB row, so no instance can ever be
  // placed for them; the join POST would 404 and the player would hang on
  // the loading curtain. They run the full local engine path instead.
  // v7.1 pass 12 (fix 3): BUILD TO SURVIVE is the exception - it is now a
  // REAL multiplayer game. The Main Server places instances for its
  // preadded id and the gamehost runs the BTS room sim (phases, disasters,
  // zombies, hp, claims); this client connects exactly like a published
  // game and the BTS manager switches to network mode (see lib/bts-net).
  useEffect(() => {
    weluRuntime.setGameId(game.id);
    return () => weluRuntime.setGameId('studio');
  }, [game.id]);

  const isBtsMultiplayer = !isTestPlay && game.id === "preadded-build-to-survive";
  const isEmbeddedGame = (!!game.game_mode || (game.id || "").startsWith("preadded-")) && !isBtsMultiplayer;
  const isMultiplayerSession = !isTestPlay && !isEmbeddedGame;
  useEffect(() => {
    if (!isMultiplayerSession) return;
    useStudioStore.getState().setNetcodeMode('server');
    return () => {
      useStudioStore.getState().setNetcodeMode('local');
      resetNetcodeBridge();
    };
  }, [isMultiplayerSession]);

  // ─── Multiplayer: placement on a game-host mini server (v6.2.4: declared BEFORE the heavy
  // world-load effect on purpose - effects run in declaration order, so the
  // placement request is already on the wire while the main thread is still
  // restoring the studio state; the loading screen curtain and the connection
  // now start together) ───
  //
  //  1. POST /instances/join on the Main Server → it picks an existing
  //     instance of this game with room left (fullest first, Server 1
  //     before Server 2) or spins up a fresh one, and returns
  //     { instanceId, socketUrl, token }.
  //  2. We connect DIRECTLY to that game host with our session ticket -
  //     the host verifies the ticket locally (same AUTH_SECRET).
  //
  // Test Play skips all of this and stays fully local. So do embedded
  // pre-added games (v7.1): no DB row -> no instance to join.
  useEffect(() => {
    if (isTestPlay || isEmbeddedGame) { setServerStatus("solo"); return; }

    let cancelled = false;
    let s: Socket | null = null;
    let attempts = 0;

    const join = async () => {
      try {
        setServerStatus("connecting");
        // 1. Ask the Main Server where this game is running
        const placement = await apiFetch("/instances/join", {
          method: "POST",
          body: JSON.stringify({ gameId: game.id, ...(game.instanceId ? { instanceId: game.instanceId } : {}) }),
        });
        if (cancelled) return;
        const { instanceId, socketUrl, token } = placement as { instanceId: string; socketUrl: string; token?: string };
        instanceRef.current = { instanceId };

        // 2. Connect straight to that game host with our ticket
        // (mapSocketUrl: in the sandbox web preview the absolute localhost
        // URL is rewritten to the gateway's ?XTransformPort form; anywhere
        // else it passes through untouched.)
        //
        // v1.11.1 LATENCY FIX:
        //   • reconnectionAttempts: 20 → Infinity. The old limit gave up
        //     after ~3-5 minutes on a cold-starting free-tier host (each
        //     retry backs off up to 10 s, so 20 attempts ≈ 3-5 min). The
        //     honest status pop-up already shows "waking server…" to the
        //     user, so let the connection keep retrying until the user
        //     gives up (they have a Leave button). This never makes a
        //     healthy connection slower; it just refuses to give up on a
        //     slow-booting game host.
        //   • transports stays ["websocket", "polling"]. Socket.IO
        //     negotiates the upgrade automatically: it tries websocket
        //     first and falls back to long-polling only if ws is blocked.
        //     We do NOT force websocket-only here because some corporate
        //     networks block ws:// and the polling fallback is the only
        //     way those users can play. The upgrade dance costs ~one
        //     extra HTTP request on a healthy ws connection, which is
        //     negligible next to the 30 s cold-start cost it sidesteps.
        s = io(mapSocketUrl(socketUrl), {
          transports: ["websocket", "polling"],
          auth: token ? { token } : undefined,
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 10000,
          timeout: 30000, // v13.11: a waking free-tier host can take 30s+ to answer the handshake
        });
        if (cancelled) { s.close(); return; }
        setGameSocket(s);
        // v13.11 HONEST STATUS: "offline" used to flash on the very FIRST
        // connect_error, but during a free-tier cold start the first
        // handshake attempts are EXPECTED to fail while the host boots.
        // Show "waking server…" (connecting) until the socket has either
        // connected once, failed several times in a row, or given up.
        let everConnected = false;
        let initialErrors = 0;
        s.on("connect", () => {
          everConnected = true;
          initialErrors = 0;
          setServerStatus("connected");
        });
        s.on("disconnect", () => setServerStatus("connecting"));
        s.on("connect_error", (err) => {
          console.warn("[gamehost] connection error:", err.message);
          if (everConnected || ++initialErrors >= 3) setServerStatus("offline");
          // else: still the initial handshake (host may be cold-booting).
          // keep showing "waking server…" instead of scaring everyone.
        });
        s.io.on("reconnect_failed", () => setServerStatus("offline"));
        // Mini server full or gone (e.g. it emptied and got deleted) →
        // ask the Main Server for a fresh placement.
        s.on("game:error", (err: { code?: string; message?: string }) => {
          // v6.2.2: this account is already playing in another window. The
          // server kicks this socket; show a clear warning (no auto-retry,
          // no reconnect loop - the popup's Leave button exits the game).
          if (err.code === "duplicate_session") {
            setDuplicateWarning(
              err.message || "You are already playing this game in another window. Close that one, then join again."
            );
            setServerStatus("offline");
            try { s?.close(); } catch { /* already gone */ }
            return;
          }
          if ((err.code === "room_full" || err.code === "instance_not_found") && attempts < 3 && !cancelled) {
            attempts++;
            s?.close();
            setGameSocket(null);
            setTimeout(() => { if (!cancelled) void join(); }, 1000);
          } else {
            toast({ title: "Server issue", description: err.message || "Could not join the game server" });
          }
        });
      } catch (e: any) {
        if (cancelled) return;
        console.warn("[gameplayer] placement failed:", e.message);
        setServerStatus("offline");
        // Free-tier game hosts can be waking up (cold start) - retry gently.
        if (attempts < 2) {
          attempts++;
          setTimeout(() => { if (!cancelled) void join(); }, 3000);
        } else {
          // v13.11: after the retries are exhausted, SHOW the server's own
          // message, v1.4.2 join errors name the exact fix (e.g. "No game
          // hosts are registered... set MAIN_SERVER_URL..."), and that
          // belongs in front of the user, not just the console.
          toast({ title: "Could not reach the game server", description: e.message || "Please try again in a minute." });
        }
      }
    };
    void join();

    return () => {
      cancelled = true;
      if (s) {
        if (instanceRef.current) s.emit("game:leave", { instanceId: instanceRef.current.instanceId, gameId: game.id });
        s.disconnect();
      }
      setGameSocket(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.id, isTestPlay]);

  // ─── v2.0: resolve the game's world before play starts ───
  // Games ship their studio state as PLAIN JSON (`studioState`) - the
  // fast path reads it synchronously. Games fetched from a v1.x server
  // (pre-migration) may still carry an encrypted .wbworld blob
  // (`world_b64`); decodeGameWorld decrypts those asynchronously, so the
  // play effect below just waits for `decodedState` and never cares
  // which storage generation the game came from. Test Play skips this
  // entirely (state already in the store).
  const [decodedState, setDecodedState] = useState<StudioProjectState | null | undefined>(
    isTestPlay || !game.world_b64 ? (game.studioState && isValidStudioState(game.studioState) ? game.studioState as StudioProjectState : null) : undefined,
  );
  const [decodeFailed, setDecodeFailed] = useState(false);
  // Run counter: if the effect ever re-runs (same game, refetched blob), a
  // stale in-flight decode result is discarded instead of applied. The
  // component itself remounts per game (key includes playingGame.id), so the
  // useState initializers above already start every decode in the "waiting"
  // state - no synchronous state reset is needed here.
  const decodeRunRef = useRef(0);
  useEffect(() => {
    if (isTestPlay || !game.world_b64) return; // nothing to decrypt
    const run = ++decodeRunRef.current;
    let cancelled = false;
    decodeGameWorld(game).then((state) => {
      if (cancelled || run !== decodeRunRef.current) return;
      if (state) setDecodedState(state);
      else { setDecodedState(null); setDecodeFailed(true); }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.id, game.world_b64]);

  useEffect(() => {
    // Reset refs on each (re)mount
    savedEditorStateRef.current = null;
    playStartedRef.current = false;

    // Always sync the user's avatar into the store so the right character
    // shows up in play mode (the studio's PlayCharacter reads from store.avatar).
    useStudioStore.getState().setAvatar(user.avatar);

    if (isTestPlay) {
      // ─── Test Play: state is already in the store from the editor ───
      // The WeildCreateStudio component left the user's WIP scene in the
      // store before calling onTestPlay. We just need to start play mode.
    } else if (game.world_b64 && decodedState === undefined && !decodeFailed) {
      // ─── v1.x row: still decrypting the .wbworld blob ───
      // Bail for this frame; the effect re-runs the moment decoding
      // finishes (decodedState flips from undefined to a state or null).
      return;
    } else if (decodedState && isValidStudioState(decodedState)) {
      // ─── Published game with full studio state ───
      // (v2.0: plain JSON, or decrypted from a v1.x world_b64 blob)
      // Save current editor state so we can restore it when the user exits.
      savedEditorStateRef.current = snapshotStudioState();
      // Load the published game's full state into the store. This replaces
      // objects, joints, worldSettings, terrain, WeildCode rules, etc.
      restoreStudioState(decodedState);
      // CRITICAL: restoreStudioState also restores the SAVED avatar (the
      // creator's equipped face/shirt/pants). For play mode, the live
      // player's avatar must win - they should see THEIR face, THEIR shirt,
      // THEIR pants, not the creator's. Re-apply user.avatar AFTER the
      // restore so CharacterPartsRenderer reads the current player's IDs.
      useStudioStore.getState().setAvatar(user.avatar);
    } else {
      // ─── Legacy game (saved before this fix) ───
      // Convert the downgraded primitives array back into studio parts.
      // We won't have WeildCode rules, terrain, sky settings, etc., but
      // at least the basic geometry will show up and be playable.
      savedEditorStateRef.current = snapshotStudioState();
      const studioObjects = gameDataToStudioState(game);
      useStudioStore.getState().loadProject({ objects: studioObjects });
      // Round 7 (VLM-caught): legacy games never saved the studio's character
      // BODY PARTS (they predate the studio-state format) - without them the
      // joining player renders as NOTHING (an invisible hitbox walking
      // around). Create the default rig; no-op when parts already exist.
      useStudioStore.getState().addDefaultCharacterParts();
      // Re-apply user avatar here too - same reason as above.
      useStudioStore.getState().setAvatar(user.avatar);
    }

    // v1.3 (user request): the CharacterRoot part was DELETED - nothing to
    // ensure anymore. The character spawns at the Spawn part (or the world's
    // Spawn Position setting, via findSpawnPosition) with the standard hitbox.

    // Find spawn position from the (now-loaded) studio state
    const currentState = snapshotStudioState();
    const spawn = findSpawnPosition(currentState);

    // Start test play mode - this snapshots the current state and sets
    // isPlaying=true, isTestPlay=true. The PhysicsSimulation component
    // (rendered by StudioPlayViewport) will pick this up and start the
    // physics world + WeildCode engine on the next frame.
    useStudioStore.getState().startTestPlayMode(spawn);
    playStartedRef.current = true;

    // v1.5: game rules fire locally in singleplayer (in multiplayer the
    // gamehost worker fires them authoritatively for every player).
    // v7: our username feeds the rules engine either way - it powers
    // $(username) text, "this player" target selectors and the
    // on_player_damaged / on_player_died events in solo mode.
    try { weildCodeEngine.setLocalUsername(user.username); } catch { /* rules must never break play */ }
    try { weluRuntime.setLocalUsername(user.username); } catch { /* ignore */ }
    if (useStudioStore.getState().netcode.mode === 'local') {
      try { weildCodeEngine.handlePlayerJoined(user.username); } catch { /* rules must never break play */ }
      try { weluRuntime.handlePlayerJoined(user.username); } catch { /* ignore */ }
    }

    // v13.6: this page mounts a FRESH canvas - restart progressive mounting
    // so big maps (like the 5,801-part city) load in smooth batches with the
    // loading screen instead of one frozen React commit. The physics world is
    // built in batches too (see PhysicsSimulation), and the loading screen
    // stays up until both are done.
    useStudioStore.getState().restartPartReveal();

    // Cleanup: runs on unmount
    return () => {
      // Stop play mode - restores the in-play snapshot taken by startTestPlayMode.
      // Safe to call even if startTestPlayMode failed.
      if (playStartedRef.current) {
        // v1.5: game rules - on_player_leave (local singleplayer session).
        if (useStudioStore.getState().netcode.mode === 'local') {
          try { weildCodeEngine.handlePlayerLeft(user.username); } catch { /* ignore */ }
          try { weluRuntime.handlePlayerLeft(user.username); } catch { /* ignore */ }
        }
        // (user request) fully tear down the play engines so a buggy script
        // can never leave state running into the next game / the editor:
        // WeLua threads+timers+window listeners, the rules engine, and the
        // inventory runtime. Mirrors the studio Stop button (RibbonToolbar).
        try { weildCodeEngine.stop(); } catch { /* ignore */ }
        try { weluRuntime.stop(); } catch { /* ignore */ }
        try { playerInventory.stop(); } catch { /* ignore */ }
        useStudioStore.getState().stopPlayMode();
        playStartedRef.current = false;
      }

      // If we saved the user's editor state before playing a published game,
      // restore it now so the user returns to their work-in-progress.
      if (savedEditorStateRef.current) {
        restoreStudioState(savedEditorStateRef.current);
        savedEditorStateRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.id, isTestPlay, decodedState, decodeFailed]);

  // 1.0.1: the classic game loading screen now lives INSIDE
  // StudioPlayViewport (loadingTitle/loadingSubtitle props) - one screen,
  // every play path, with fade-in + fade-out.

  // ─── 1.0: mobile control style (joystick | dpad), shared with Settings ───
  const [mobileControls, setMobileControls] = useState<"joystick" | "dpad">(() => loadMobileControlStyle());
  // v7.1 pass 8: look sensitivity (mirrors the Settings slider so it can
  // be tweaked mid-game). The live value the camera reads comes from the
  // device settings directly (lookSensRef in StudioPlayViewport), so this
  // state is only for the slider's own display.
  const [lookSensitivity, setLookSensitivity] = useState<number>(() => loadLookSensitivity());

  // 1.0.1: on-screen controls start state comes from Settings
  // (Mobile Controls > "When joining a game"): Auto = on for touch devices
  // only (the old behavior), Always on, or Always off.
  useEffect(() => {
    if (mobileControlsStartEnabled()) {
      setShowControls(true); // eslint-disable-line react-hooks/set-state-in-effect
    }
  }, []);

  // Multiplayer state - track remote players by socketId
  const [remotePlayers, setRemotePlayers] = useState<RemotePlayerData[]>([]);
  const remotePlayersRef = useRef<Map<string, RemotePlayerData>>(new Map());
  // 1.0.1 MULTIPLAYER LAG FIX: movement updates (game:playerMoved, ~15Hz per
  // player) used to call setRemotePlayers on EVERY packet, re-rendering the
  // ENTIRE GamePlayer tree (viewport + HUD + chat + hundreds of parts)
  // 30-45x/second with just 2-3 players - "playing with people is a little
  // laggy". Position/rotation/anim updates now flow through this subscriber
  // registry straight into the remote characters' refs - ZERO React
  // re-renders. The remotePlayers LIST state only changes on join/leave.
  const remoteUpdateSubsRef = useRef<Map<string, (d: {
    position: [number, number, number]; rotation: number[]; anim?: RemotePlayerData["anim"]; hp?: number; tp?: boolean; btsTool?: 'hammer' | 'pickaxe' | 'wrench' | null;
  }) => void>>(new Map());
  const subscribeRemoteUpdates = useCallback((socketId: string, cb: (d: {
    position: [number, number, number]; rotation: number[]; anim?: RemotePlayerData["anim"]; hp?: number; tp?: boolean; btsTool?: 'hammer' | 'pickaxe' | 'wrench' | null;
  }) => void) => {
    remoteUpdateSubsRef.current.set(socketId, cb);
    return () => { remoteUpdateSubsRef.current.delete(socketId); };
  }, []);
  // v6.2.2: the last time each remote player appeared in a game:state
  // snapshot. Snapshots are DELTAS now (unchanged players are simply not
  // listed), so "missing from this snapshot" no longer means "gone"; a
  // player is only dropped after being unseen for several keyframe
  // periods while snapshots keep arriving.
  const rosterLastSeenRef = useRef<Map<string, number>>(new Map());
  // Track online player usernames
  const [onlinePlayers, setOnlinePlayers] = useState<string[]>([user.username]);
  // Chat bubbles for players (socketId -> last message, auto-fade)
  const [chatBubbles, setChatBubbles] = useState<Record<string, string>>({});
  const chatBubbleTimers = useRef<Record<string, NodeJS.Timeout>>({});
  // Track our own sent messages to dedup server echoes
  const sentMessageIds = useRef<Set<string>>(new Set());

  // ─── Mini-server connection state ───
  // Real games connect through the Main Server's placement endpoint
  // (POST /instances/join), which finds or creates a mini-server
  // instance for this game and hands us the game host's socket URL.
  // We then connect DIRECTLY to that game host with our session ticket.
  const [gameSocket, setGameSocket] = useState<Socket | null>(null);
  const instanceRef = useRef<{ instanceId: string } | null>(null);
  const [serverStatus, setServerStatus] = useState<"connecting" | "connected" | "offline" | "solo">("connecting");
  // v6.2.2: shown when the game host kicks us for a duplicate session
  // (same account already playing in another window / our window was
  // taken over by a newer one).
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);

  // ─── v6.2.7: the JOIN HANDSHAKE ("until the player fully loads the server") ───
  // The loading curtain now stays up until ALL of this is true:
  //   1. serverStatus === "connected" (the game host answered),
  //   2. the roster arrived (game:players - who is in the room),
  //   3. our OWN snapshot entry arrived (our spawn slot tp + hp),
  //   4. the live world state was synced (game:worldState - objects,
  //      rules/variables, positions) or skipped (a FRESH instance whose
  //      published state is the truth - nothing to sync).
  // A 15 s give-up timer protects against a dead or slow-waking host:
  // movement is client-owned (v6.2.6), so the fallback to solo play is
  // smooth: the world syncs whenever the server comes alive.
  const [rosterSeen, setRosterSeen] = useState(false);
  const [selfSeen, setSelfSeen] = useState(false);
  const [worldSyncPhase, setWorldSyncPhase] = useState<"waiting" | "syncing" | "done" | "fresh">("waiting");
  const [handshakeTimedOut, setHandshakeTimedOut] = useState(false);
  // Chunked game:worldState reassembly buffer (750 parts per message).
  const worldSyncAccRef = useRef<{ objects: any[]; joints?: any[]; vars?: Record<string, any> }>({ objects: [] });

  useEffect(() => {
    if (isTestPlay) return;
    const t = setTimeout(() => setHandshakeTimedOut(true), 15000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // v6.2.7: apply the synced world state to the local store. New parts
  // are ADDED (rule-created while we were away - updateObject alone would
  // no-op on unknown ids), changed records are merged, parts the server
  // no longer has are removed, and joints + global variables (rule
  // variables - scores etc.) are replaced wholesale. Character parts are
  // always ours (the local avatar rig).
  const applyWorldSync = useCallback((acc: { objects: any[]; joints?: any[]; vars?: Record<string, any> }) => {
    const keep = new Set<string>();
    for (const part of acc.objects) {
      if (!part || typeof part.id !== "string") continue;
      keep.add(part.id);
      if (part.isCharacterPart) continue;
      try {
        const store = useStudioStore.getState();
        const existing = store.objects.get(part.id);
        if (!existing) store.addObject(part as any);
        else store.updateObject(part.id, part as any);
      } catch { /* never break the sync on one bad record */ }
    }
    const removed: string[] = [];
    useStudioStore.getState().objects.forEach((obj: any, id: string) => {
      if (obj && isPart(obj) && !obj.isCharacterPart && !keep.has(id)) removed.push(id);
    });
    for (const id of removed) {
      try { useStudioStore.getState().removeObject(id); } catch { /* ignore */ }
    }
    if (Array.isArray(acc.joints)) useStudioStore.setState({ joints: acc.joints as any });
    if (acc.vars) useStudioStore.setState({ globalVariables: acc.vars as any });
  }, []);

  // ─── Per-target pending action tracking ───
  // Prevents spam-clicking in-game social buttons (Add Friend, Cancel,
  // Remove, Block) from creating duplicate friend requests or corrupting
  // both users' friend lists. Keyed by `${action}:${targetUsername}` so
  // different actions on the same target are independent.
  const [pendingSocial, setPendingSocial] = useState<Set<string>>(new Set());
  const setSocialPending = (key: string) => setPendingSocial(prev => new Set(prev).add(key));
  const clearSocialPending = (key: string) => setPendingSocial(prev => { const next = new Set(prev); next.delete(key); return next; });
  const isSocialPending = (key: string) => pendingSocial.has(key);

  // Auto-scroll chat to bottom
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages]);

  // ─── v1.0.1: in-game DM chat wiring ───
  // Open/close helpers: the message list is cleared on OPEN (in the
  // click handler) so the previous conversation never flashes while
  // the new one loads - keeping every setState out of the effect body.
  const openDmChat = useCallback((p: string) => {
    if (isGuest) return; // v1.0 (r12): no DMs for guests
    // v2.1: normal players also can't DM a GUEST account, the ephemeral
    // account can never answer (and is deleted on sign-out), so the
    // button simply isn't offered for Guest-NNNN targets.
    if (isGuestUsername(p)) return;
    setDmMessages([]);
    setDmInput("");
    setDmChatWith(p);
    setShowPlayers(false);
    setShowCommands(false);
  }, [isGuest]);
  const closeDmChat = useCallback(() => setDmChatWith(null), []);

  // Load the DM history when a conversation opens.
  useEffect(() => {
    if (!dmChatWith) return;
    let cancelled = false;
    apiFetch(`/friends?action=get_messages&user1=${encodeURIComponent(user.username)}&user2=${encodeURIComponent(dmChatWith)}`)
      .then((d) => { if (!cancelled) setDmMessages(Array.isArray(d) ? d : []); })
      .catch(() => { if (!cancelled) setDmMessages([]); });
    return () => { cancelled = true; };
  }, [dmChatWith, user.username]);

  // Live refresh: when the other player replies, the realtime server
  // pings dm:new and the open thread updates in place.
  useEffect(() => {
    if (!socket || !dmChatWith) return;
    const handleDm = (data: { from: string; to: string }) => {
      if (data.from === dmChatWith) {
        apiFetch(`/friends?action=get_messages&user1=${encodeURIComponent(user.username)}&user2=${encodeURIComponent(dmChatWith)}`)
          .then((d) => setDmMessages(Array.isArray(d) ? d : []))
          .catch(() => {});
      }
    };
    socket.on("dm:new", handleDm);
    return () => { socket.off("dm:new", handleDm); };
  }, [socket, dmChatWith, user.username]);

  // While this conversation is on screen, new DMs from this player must
  // NOT pop up (the r10 notification fix, extended to the in-game card).
  useEffect(() => {
    setActiveDmChat(dmChatWith);
    return () => { setActiveDmChat(null); };
  }, [dmChatWith]);

  // Keep the little thread scrolled to the newest message.
  useEffect(() => {
    dmScrollRef.current?.scrollTo({ top: dmScrollRef.current.scrollHeight, behavior: "smooth" });
  }, [dmMessages]);

  const sendDmInGame = async () => {
    if (!dmInput.trim() || !dmChatWith) return;
    // Same rule as the friends chat: the message always sends, bad words
    // just become same-length asterisks.
    const moderated = moderateText(dmInput.trim());
    if (moderated !== dmInput.trim()) {
      toast({ title: "Watch your language!", description: "Your message was sent, but some words were censored." });
    }
    const msg = { sender: user.username, from: user.username, to: dmChatWith, content: moderated, timestamp: new Date().toISOString() };
    setDmMessages((prev) => [...prev, msg]);
    setDmInput("");
    try {
      await apiFetch("/friends", { method: "POST",
        body: JSON.stringify({ action: "send_message", from: user.username, to: dmChatWith, content: moderated }) });
      if (socket) socket.emit("dm:new", { from: user.username, to: dmChatWith });
    } catch { /* the optimistic copy stays; a refresh reconciles */ }
  };

  const handleSendFriendRequest = async (to: string) => {
    if (isGuest) return; // v1.0 (r12): guests can't add friends
    const key = `request:${to}`;
    if (isSocialPending(key)) return;
    setSocialPending(key);
    try {
      const data = await apiFetch("/friends", {
        method: "POST",
        body: JSON.stringify({ action: "request", from: user.username, to }),
      });
      if (data.success) {
        toast({ title: "Friend request sent to " + to + "!" });
        if (socket) socket.emit("friend:request", { from: user.username, to });
      }
    } catch {} finally { clearSocialPending(key); }
  };

  const handleInGameCancelRequest = async (to: string) => {
    const key = `cancel:${to}`;
    if (isSocialPending(key)) return;
    setSocialPending(key);
    try {
      const data = await apiFetch("/friends", { method: "POST", body: JSON.stringify({ action: "cancel", from: user.username, to }) });
      if (data.success) toast({ title: "Friend request cancelled" });
    } catch {} finally { clearSocialPending(key); }
  };

  // 1.0.1: accept an incoming friend request from the in-game profile modal
  // (previously only Cancel/Remove/Block existed in-game - a request you
  // received showed an "Add Friend" button that errored with "Already
  // requested" because the direction was treated backwards).
  const handleInGameAcceptRequest = async (from: string) => {
    const key = `accept:${from}`;
    if (isSocialPending(key)) return;
    setSocialPending(key);
    try {
      const data = await apiFetch("/friends", {
        method: "POST",
        body: JSON.stringify({ action: "accept", username: user.username, friend: from }),
      });
      if (data.success) {
        toast({ title: `You and ${from} are now friends!` });
        if (socket) socket.emit("friend:accepted", { username: user.username, friend: from });
      }
    } catch {} finally { clearSocialPending(key); }
  };

  const handleInGameRemoveFriend = async (friend: string) => {
    const key = `remove:${friend}`;
    if (isSocialPending(key)) return;
    setSocialPending(key);
    try {
      await apiFetch("/friends", { method: "POST", body: JSON.stringify({ action: "remove", from: user.username, friend }) });
      toast({ title: "Friend removed" });
    } catch {} finally { clearSocialPending(key); }
  };

  const handleInGameBlockUser = async (target: string) => {
    const key = `block:${target}`;
    if (isSocialPending(key)) return;
    setSocialPending(key);
    try {
      await apiFetch("/friends", { method: "POST", body: JSON.stringify({ action: "block", from: user.username, target }) });
      toast({ title: "User blocked" });
    } catch {} finally { clearSocialPending(key); }
  };

  const showChatBubble = useCallback((socketId: string, message: string) => {
    setChatBubbles(prev => ({ ...prev, [socketId]: message }));
    // Clear previous timer
    if (chatBubbleTimers.current[socketId]) {
      clearTimeout(chatBubbleTimers.current[socketId]);
    }
    // Auto-remove bubble after 4 seconds
    chatBubbleTimers.current[socketId] = setTimeout(() => {
      setChatBubbles(prev => {
        const next = { ...prev };
        delete next[socketId];
        return next;
      });
    }, 4000);
  }, []);

  const sendMessage = () => {
    if (isGuest) return; // v1.0 (r12): guests can't chat in-game
    if (!chatInput.trim()) return;
    const raw = chatInput.trim();
    // Round 7: chat commands start with "/", they are handled locally and
    // NEVER broadcast to the room (a "/ban X reason" must not leak to chat).
    if (raw.startsWith("/")) {
      handleChatCommand(raw);
      setChatInput("");
      return;
    }
    // v13.10: bad words no longer block the message. The message is ALWAYS
    // sent - banned words just become asterisks (same length: "fucking" ->
    // "*******"). The sender gets a heads-up toast when masking kicked in,
    // so it's clear why the chat shows stars instead of what they typed.
    const moderated = moderateText(raw);
    if (moderated !== raw) {
      toast({ title: "Watch your language!", description: "Your message was sent, but some words were censored." });
    }
    const msgId = `${user.username}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    // Optimistic local display - add immediately
    setChatMessages(prev => [...prev, { id: msgId, sender: user.username, content: moderated, timestamp: Date.now() }]);
    // Mark as sent for dedup
    sentMessageIds.current.add(msgId);
    // Send to the game host (our mini server instance)
    if (gameSocket && instanceRef.current) {
      gameSocket.emit("game:chat", { instanceId: instanceRef.current.instanceId, gameId: game.id, username: user.username, message: moderated });
    }
    // v7.4: chat events also fire LOCALLY (the gamehost fires them for
    // everyone; this makes the player's own onChat rules/scripts run with
    // zero latency - and works in singleplayer/Test Play too).
    try { weildCodeEngine.handleChatMessage(user.username, moderated); } catch { /* never break chat */ }
    try { weluRuntime.handleChat(user.username, moderated); } catch { /* never break chat */ }
    setChatInput("");
  };

  // Position update callback - called from the play viewport's useFrame.
  // 1.0.1: now also carries the ANIMATION STATE (walking/jumping/dying/
  // sprint) so other players see the same body animations - the old payload
  // was position+rotation only, which made remote characters teleport
  // upwards on jumps and skip the death animation entirely.
  // v1.1: the old client-authoritative game:move broadcast is GONE. The
  // server simulates every character from game:input (below) and broadcasts
  // authoritative game:state snapshots; the local prediction reconciles
  // against them (netcode-bridge). onPositionUpdate remains only as the
  // viewport's play-state sync callback (no network).
  const handlePositionUpdate = useCallback((_pos: [number, number, number], _rot: number, _anim?: PlayerAnimState) => {
    /* server-authoritative: nothing to send */
  }, []);


  // Socket event handlers for multiplayer + chat - bound to the
  // game-host socket once placement succeeded
  useEffect(() => {
    if (!gameSocket) return;
    const instanceId = instanceRef.current?.instanceId;

    // Join the mini server instance (also re-joins after reconnects)
    const doJoin = () => {
      gameSocket.emit("game:join", { instanceId, gameId: game.id, username: user.username, avatar: user.avatar });
      // v6.2.7: ask for the instance's CURRENT world state right after the
      // join (socket order is preserved): a lived-in instance answers with
      // every part's live record + joints + rule variables; a fresh one
      // answers "skip" (our published state is the truth). The loading
      // curtain waits for the answer.
      setWorldSyncPhase("syncing");
      worldSyncAccRef.current = { objects: [] };
      gameSocket.emit("game:syncWorld", {});
    };
    if (gameSocket.connected) doJoin();
    gameSocket.on("connect", doJoin);

    // Receive current player list when joining
    const handlePlayers = (data: any[]) => {
      // v6.2.7: the roster is one of the handshake gates - the curtain
      // may not fade before we know who is in the room.
      setRosterSeen(true);
      const players: string[] = [user.username];
      const prevMap = remotePlayersRef.current;
      const newRemoteMap = new Map<string, RemotePlayerData>();
      const now = Date.now();
      for (const p of data) {
        if (p.username !== user.username) {
          players.push(p.username);
          // v6.2.2: keep the last known hp + seed the seen-at stamp so
          // the delta-snapshot pruner never eats a player that simply
          // has not changed since the roster was rebuilt.
          rosterLastSeenRef.current.set(p.socketId, now);
          newRemoteMap.set(p.socketId, {
            socketId: p.socketId,
            username: p.username,
            position: p.position || [0, 0, 0],
            rotation: p.rotation || [0, 0, 0],
            avatar: p.avatar || prevMap.get(p.socketId)?.avatar || DEFAULT_AVATAR,
            anim: p.anim,
            hp: prevMap.get(p.socketId)?.hp,
            btsTool: p.btsTool ?? prevMap.get(p.socketId)?.btsTool,
          });
        }
      }
      remotePlayersRef.current = newRemoteMap;
      setRemotePlayers(Array.from(newRemoteMap.values()));
      setOnlinePlayers(players);
    };

    // Another player joined
    const handlePlayerJoined = (data: any) => {
      if (data.username === user.username) return;
      const map = new Map(remotePlayersRef.current);
      rosterLastSeenRef.current.set(data.socketId, Date.now());
      map.set(data.socketId, {
        socketId: data.socketId,
        username: data.username,
        position: data.position || [0, 0, 0],
        rotation: data.rotation || [0, 0, 0],
        avatar: data.avatar || DEFAULT_AVATAR,
        anim: data.anim,
        hp: map.get(data.socketId)?.hp,
        btsTool: data.btsTool ?? map.get(data.socketId)?.btsTool,
      });
      remotePlayersRef.current = map;
      setRemotePlayers(Array.from(map.values()));
      setOnlinePlayers(prev => prev.includes(data.username) ? prev : [...prev, data.username]);
    };

    // A player moved (position + rotation + broadcast animation state)
    // 1.0.1: NO setState here - the update is pushed straight to the
    // remote character through the subscriber registry (see the lag-fix
    // note above). The mutable ref copy keeps the LATEST data available
    // for chat-bubble lookups and late-mounting characters.
    const handlePlayerMoved = (data: any) => {
      const map = remotePlayersRef.current;
      const existing = map.get(data.socketId);
      if (existing) {
        map.set(data.socketId, {
          ...existing,
          position: data.position,
          rotation: data.rotation,
          // Keep the last anim state when this update doesn't carry one
          // (older game hosts don't relay anim at all).
          anim: data.anim ?? existing.anim,
        });
        // Fan out to the subscribed character component (no re-render)
        remoteUpdateSubsRef.current.get(data.socketId)?.({
          position: data.position,
          rotation: data.rotation,
          anim: data.anim ?? existing.anim,
        });
      }
    };

    // A player left
    const handlePlayerLeft = (data: any) => {
      const map = new Map(remotePlayersRef.current);
      const leaving = map.get(data.socketId);
      map.delete(data.socketId);
      remotePlayersRef.current = map;
      setRemotePlayers(Array.from(map.values()));
      if (leaving) {
        setOnlinePlayers(prev => prev.filter(p => p !== leaving.username));
        // (user request) the friend who invited you into this session left.
        if (game.invitedBy && leaving.username === game.invitedBy) {
          toast({ title: "Your friend left!", description: "Invite them again!" });
        }
      }
    };

    // Chat message from server
    const handleChat = (msg: any) => {
      // Dedup: skip our own messages (we already added them optimistically)
      if (msg.username === user.username || msg.sender === user.username) return;

      const msgId = `server-${msg.username}-${msg.timestamp || Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const content = moderateText(msg.message || msg.content || "");
      setChatMessages(prev => [...prev, { id: msgId, sender: msg.username || msg.sender, content, timestamp: Date.now() }]);

      // Show chat bubble above the player who sent it
      const rp = remotePlayersRef.current;
      for (const [socketId, player] of rp) {
        if (player.username === (msg.username || msg.sender)) {
          showChatBubble(socketId, content);
          break;
        }
      }
    };

    // ─── v1.1: SERVER-AUTHORITATIVE state snapshots ───
    // The gamehost simulates physics + rules for everyone and broadcasts
    // game:state at ~15 Hz: changed player transforms, changed part
    // transforms, sound cues relayed from the rules engine, and (for the
    // local player) authoritative health/death.
    // v6.2.2: snapshots are DELTAS - a player that has not changed since
    // its last broadcast is simply NOT LISTED (the server re-sends
    // everyone every couple of seconds as a keyframe). A missing entry
    // means "unchanged", never "gone"; game:playerLeft / game:players own
    // the roster, and the pruner below is only a safety net for missed
    // events.
    const handleState = (snap: any) => {
      if (!snap || typeof snap !== 'object') return;
      const mySocketId = gameSocket.id;
      const self = Array.isArray(snap.players)
        ? snap.players.find((p: any) => p.socketId === mySocketId)
        : undefined;
      // v6.2.7: our own entry = the server knows us (spawn slot tp + hp)
      // - one of the handshake gates.
      if (self) setSelfSeen(true);
      // Remote players: everyone except me, fed into the same rendering
      // path game:playerMoved used (position/rotation/anim per socket id).
      // v6.2.1 LAG FIX: positions flow through the subscriber registry
      // (ZERO re-renders); setRemotePlayers fires ONLY when the roster
      // itself changes (a player joined/left).
      if (Array.isArray(snap.players)) {
        const map = remotePlayersRef.current;
        const lastSeen = rosterLastSeenRef.current;
        const now = Date.now();
        let rosterChanged = false;
        for (const p of snap.players) {
          if (!p || typeof p.socketId !== 'string' || p.socketId === mySocketId) continue;
          lastSeen.set(p.socketId, now);
          const existing = map.get(p.socketId);
          map.set(p.socketId, {
            socketId: p.socketId,
            username: p.username ?? existing?.username ?? 'Player',
            avatar: existing?.avatar ?? DEFAULT_AVATAR,
            position: p.position ?? existing?.position ?? [0, 0, 0],
            rotation: p.rotation ?? existing?.rotation ?? [0, 0, 0],
            anim: p.anim ?? existing?.anim,
            hp: typeof p.hp === 'number' ? p.hp : existing?.hp,
            btsTool: p.btsTool !== undefined ? p.btsTool : existing?.btsTool,
          });
          if (!existing) rosterChanged = true; // first time we see this player
          remoteUpdateSubsRef.current.get(p.socketId)?.({
            position: p.position ?? existing?.position,
            rotation: p.rotation ?? existing?.rotation,
            anim: p.anim ?? existing?.anim,
            hp: typeof p.hp === 'number' ? p.hp : undefined,
            tp: !!p.tp,
            btsTool: p.btsTool !== undefined ? p.btsTool : undefined,
          });
        }
        // Safety net: drop players the snapshots have not mentioned for a
        // while (several keyframe periods) - e.g. a missed game:playerLeft
        // during a reconnect window. Entries without a stamp yet (just
        // added by the roster events) are left alone.
        for (const id of Array.from(map.keys())) {
          const seen = lastSeen.get(id);
          if (seen === undefined) continue;
          if (now - seen > 8000) {
            map.delete(id);
            lastSeen.delete(id);
            rosterChanged = true;
          }
        }
        if (rosterChanged) setRemotePlayers(Array.from(map.values()));
      }
      // Self + parts + fx go to the bridge (v6.2.6: the self entry only
      // carries the LIFE state - hp, dying, and the one-shot tp forced
      // positions; the movement itself is this client's own simulation).
      pushSnapshot({
        self: self
          ? {
              socketId: self.socketId,
              seq: Number(snap.seq) || 0,
              x: Number(self.position?.[0]) || 0,
              y: Number(self.position?.[1]) || 0,
              z: Number(self.position?.[2]) || 0,
              yaw: Number(self.rotation?.[1]) || 0,
              hp: Number(self.hp ?? 100),
              dying: !!self.dying,
              // v7: rule-set walk speed (set_player_speed) - a parameter
              // for OUR local sim, never a position correction.
              spd: typeof self.spd === 'number' ? self.spd : undefined,
              // v6.2.6: tp = a forced position (spawn slot / respawn /
              // teleport rule). The wire carries it as a FLAG - the entry's
              // position fields hold the TARGET, so map the flag onto them.
              tp: self.tp
                ? { x: Number(self.position?.[0]) || 0, y: Number(self.position?.[1]) || 0, z: Number(self.position?.[2]) || 0 }
                : undefined,
            }
          : undefined,
        parts: Array.isArray(snap.parts)
          ? snap.parts.map((p: any) => ({
              id: String(p.id),
              x: Number(p.x), y: Number(p.y), z: Number(p.z),
              rx: Number(p.rx) || 0, ry: Number(p.ry) || 0, rz: Number(p.rz) || 0,
            }))
          : undefined,
        fx: Array.isArray(snap.fx)
          ? snap.fx.map((f: any) => ({ name: String(f.name), volume: Number(f.volume ?? 0.5) }))
          : undefined,
      });
      // pass 27.2: host world settings (WeLua time-of-day / weather) keep
      // every client's sky in sync - client scripts run with no authority.
      applyHostWorldSettings(snap.worldSettings);
      // Rule-driven full part updates (color/size/transparency/...):
      // the server's engine is the authority, so its part records land in
      // the local store directly (updateObject merges + sanitizes).
      // v6.2.7: DELETED parts ride as { id, deleted: true } (removed here
      // and by the physics proxy cleanup in Viewport3D), and records for
      // ids we do not have are rule-created parts - they are ADDED
      // (updateObject alone would silently no-op on unknown ids).
      if (Array.isArray(snap.partUpdates)) {
        const store = useStudioStore.getState();
        for (const part of snap.partUpdates) {
          if (!part || typeof part.id !== 'string') continue;
          if (part.deleted) {
            try { store.removeObject(part.id); } catch { /* never break the snapshot loop */ }
            continue;
          }
          const { id, ...updates } = part;
          try {
            const existing = store.objects.get(id);
            if (!existing && !part.isCharacterPart) {
              store.addObject(part as any);
            } else {
              store.updateObject(id, updates as any);
            }
          } catch { /* never break the snapshot loop */ }
        }
      }

      // Screen messages the rules engine produced on the server.
      if (Array.isArray(snap.messages)) {
        for (const m of snap.messages) {
          if (m && typeof m.message === 'string') {
            useStudioStore.getState().addScreenMessage({
              message: m.message,
              position: m.position === 'bottom' ? 'bottom' : 'top',
              textColor: typeof m.textColor === 'string' ? m.textColor : '#ffffff',
              fontStyle: (['normal', 'bold', 'italic', 'bold-italic'].includes(m.fontStyle) ? m.fontStyle : 'bold') as any,
              fontSize: Number(m.fontSize) || 24,
              backgroundColor: typeof m.backgroundColor === 'string' ? m.backgroundColor : 'rgba(0,0,0,0.5)',
              duration: Number(m.duration) || 3,
            });
          }
        }
      }
    };

    // ─── v6.2.7: the full world-state sync (chunked) ───
    // game:syncWorld's answer: a lived-in instance streams its CURRENT
    // objects (live physics transforms + rule-created parts + changed
    // colors), joints and rule variables in 750-part chunks; a fresh
    // instance answers { fresh: true } (keep the published state). The
    // loading curtain stays up until the `done` chunk has been applied.
    const handleWorldState = (data: any) => {
      if (!data || typeof data !== 'object') return;
      if (data.fresh) {
        setWorldSyncPhase("fresh"); // fresh/relay-only instance - nothing to sync
        return;
      }
      const acc = worldSyncAccRef.current;
      if (data.chunk === 0) acc.objects = [];
      if (Array.isArray(data.objects)) acc.objects.push(...data.objects);
      if (Array.isArray(data.joints)) acc.joints = data.joints;
      if (data.globalVariables && typeof data.globalVariables === 'object') acc.vars = data.globalVariables;
      // pass 27.2: the chunked sync also carries the host's sky settings.
      applyHostWorldSettings(data.worldSettings);
      if (data.done) {
        applyWorldSync(acc);
        setWorldSyncPhase("done");
      }
    };

    // v7: TARGETED screen messages (print_message with a target selector)
    // arrive on their own channel - the gamehost emits them to the named
    // players' sockets only, so they never ride the broadcast snapshot.
    const handleGameMessage = (payload: any) => {
      if (!payload || typeof payload !== 'object') return;
      try {
        useStudioStore.getState().addScreenMessage({
          message: String(payload.message ?? ''),
          position: payload.position === 'top' ? 'top' : 'bottom',
          textColor: String(payload.textColor || '#ffffff'),
          fontStyle: (payload.fontStyle || 'normal') as any,
          fontSize: Number(payload.fontSize) || 24,
          backgroundColor: String(payload.backgroundColor || '#000000'),
          duration: Number(payload.duration) || 3,
        });
      } catch { /* ignore malformed messages */ }
    };

    gameSocket.on("game:players", handlePlayers);
    gameSocket.on("game:playerJoined", handlePlayerJoined);
    gameSocket.on("game:playerMoved", handlePlayerMoved);
    gameSocket.on("game:playerLeft", handlePlayerLeft);
    gameSocket.on("game:chat", handleChat);
    gameSocket.on("game:state", handleState);
    gameSocket.on("game:message", handleGameMessage);
    gameSocket.on("game:worldState", handleWorldState);

    // v7.1 pass 12 (fix 3): Build to Survive multiplayer - hand the live
    // socket to the BTS net bridge. The manager (via StudioPlayViewport)
    // picks it up, switches to network mode and starts consuming
    // bts:state snapshots. No-op for every other game.
    attachBtsSocket(gameSocket, instanceId ?? null);

    // Route the local character's 0.25 s state reports to the authority
    // (v6.2.6: the client owns its character's movement; the server
    // relays this to everyone else after its light checks).
    setStateSender((report) => {
      if (instanceRef.current) {
        gameSocket.emit("game:pstate", {
          instanceId: instanceRef.current.instanceId,
          x: report.x,
          y: report.y,
          z: report.z,
          yaw: report.yaw,
          walking: report.walking,
          jumping: report.jumping,
          sprint: report.sprint,
        });
      }
    });
    // Route on_click rule requests to the authority (the server's rules
    // engine fires the trigger for everyone).
    setClickSender((partId) => {
      if (instanceRef.current) {
        gameSocket.emit("game:click", { instanceId: instanceRef.current.instanceId, partId });
      }
    });

    // Reset Character: only the server can kill a player in multiplayer.
    // No player is named - the server uses whoever owns this connection.
    setKillSelfSender(() => {
      if (instanceRef.current) {
        gameSocket.emit("kill.self", { instanceId: instanceRef.current.instanceId });
      }
    });

    // pass 27.2: the held item only exists on this screen - player-inventory
    // dispatches wb:item-used; relay it so the host's WeLua onItemUsed
    // scripts (magic sword etc.) run with real world authority.
    const handleItemUsedEvent = (ev: Event) => {
      const name = (ev as CustomEvent<{ name?: string }>).detail?.name;
      if (instanceRef.current && typeof name === 'string' && name) {
        gameSocket.emit("game:itemused", { instanceId: instanceRef.current.instanceId, itemName: name });
      }
    };
    window.addEventListener('wb:item-used', handleItemUsedEvent);

    return () => {
      gameSocket.emit("game:leave", { instanceId, gameId: game.id });
      setStateSender(null);
      setClickSender(null);
      setKillSelfSender(null);
      window.removeEventListener('wb:item-used', handleItemUsedEvent);
      detachBtsSocket();
      gameSocket.off("connect", doJoin);
      gameSocket.off("game:players", handlePlayers);
      gameSocket.off("game:playerJoined", handlePlayerJoined);
      gameSocket.off("game:playerMoved", handlePlayerMoved);
      gameSocket.off("game:playerLeft", handlePlayerLeft);
      gameSocket.off("game:chat", handleChat);
      gameSocket.off("game:state", handleState);
      gameSocket.off("game:message", handleGameMessage);
      gameSocket.off("game:worldState", handleWorldState);
    };
  }, [gameSocket, game.id, user.username, user.avatar, showChatBubble, applyWorldSync]);

  const topColor = game.sky_color_top ? `rgb(${Math.round(game.sky_color_top[0]*255)}, ${Math.round(game.sky_color_top[1]*255)}, ${Math.round(game.sky_color_top[2]*255)})` : "#6699cc";
  const bottomColor = game.sky_color_bottom ? `rgb(${Math.round(game.sky_color_bottom[0]*255)}, ${Math.round(game.sky_color_bottom[1]*255)}, ${Math.round(game.sky_color_bottom[2]*255)})` : "#aaccee";
  const bpColor = game.baseplate_color ? `rgb(${Math.round(game.baseplate_color[0]*255)}, ${Math.round(game.baseplate_color[1]*255)}, ${Math.round(game.baseplate_color[2]*255)})` : "#3d6666";

  // ─── v6.2.7: the join handshake gate for the loading curtain ───
  // "until the player fully loads the server": connected + roster + our
  // own entry + the live world state synced (or skipped on a fresh
  // instance). The 15 s give-up timer keeps a dead/waking host from
  // bricking the game (movement is client-owned, so the solo fallback
  // is smooth and the world syncs whenever the server arrives).
  const handshakeDone =
    serverStatus === "connected" && rosterSeen && selfSeen &&
    (worldSyncPhase === "done" || worldSyncPhase === "fresh");
  // v7.1: embedded pre-added games are solo from the first frame - no
  // server handshake to wait for, no give-up timer needed.
  const serverReady = isTestPlay || isEmbeddedGame || handshakeDone || handshakeTimedOut;
  const loadingStatusText = isTestPlay || isEmbeddedGame
    ? undefined
    : serverStatus === "connecting"
      ? "Waking the game server"
      : serverStatus === "offline"
        ? "Server offline. Retrying"
        : handshakeDone
          ? undefined
          : worldSyncPhase === "syncing"
            ? "Syncing the world"
            : "Connected. Loading the server";

  // Generate a consistent color for each username
  const getUsernameColor = (username: string) => {
    const colors = ["#ff6b6b", "#ffd93d", "#6bcb77", "#4d96ff", "#ff6bb5", "#a78bfa", "#38bdf8", "#fb923c", "#34d399", "#f472b6"];
    let hash = 0;
    for (let i = 0; i < username.length; i++) hash = username.charCodeAt(i) + ((hash << 5) - hash);
    return colors[Math.abs(hash) % colors.length];
  };

  return (
    <div className="wb-game-ui flex flex-col w-full overflow-hidden flex-1 min-h-0">
      {isTestPlay && (
        <div className="shrink-0 h-9 flex items-center px-3 gap-2 z-40 overflow-hidden whitespace-nowrap" style={{ background: 'linear-gradient(180deg, #f0ad4e 0%, #f0ad4e 100%)', borderBottom: '2.5px solid #1a1a1a' }}>
          <Badge className="bg-[#1a1a1a] text-[#f0ad4e] text-[10px] px-1.5 py-0 font-bold" style={{ fontFamily: 'var(--font-display)' }}>TEST PLAY</Badge>
          <span className="text-xs text-[#1a1a1a] font-bold truncate max-w-[140px]" style={{ fontFamily: 'var(--font-display)' }}>{moderateText(game.name)}</span>
          <div className="flex-1" />
          <Button variant="outline" size="sm" className="bg-[#1a1a1a] border-[#1a1a1a] hover:bg-[#4a4d50] h-6 text-[11px] px-2 shrink-0 font-bold text-[#ffffff] hover:text-[#ffffff]"
            style={{ color: '#ffffff' }}
            onClick={onExit}>
            <ArrowLeft className="w-3 h-3 mr-1" /> Back
          </Button>
        </div>
      )}
      <div className="relative flex-1 min-h-0">
        {/* ═══════════════════════════════════════════════════════════════
            THE GAME ENGINE - StudioPlayViewport
            Renders the EXACT same scene the WeildCreate editor uses
            (PhysicsSimulation, WeildCode engine, SkySystem, TerrainMesh,
            PartMesh, etc.) for 1:1 compatibility - PLUS the old GameWorld
            character controller + orbital follow-cam that you loved.
            v6.2.4: loadingStatus shows the multiplayer connection progress
            ON the loading curtain (the connect starts the instant the
            curtain appears; text uses . and , only).
            ═══════════════════════════════════════════════════════════════ */}
        <StudioPlayViewport
          remotePlayers={remotePlayers}
          subscribeRemoteUpdates={subscribeRemoteUpdates}
          chatBubbles={chatBubbles}
          onPositionUpdate={handlePositionUpdate}
          cameraZoomOverride={cameraZoom}
          onCameraZoomChange={(z) => setCameraZoom(z)}
          onHPChange={(hp, max) => { setGameWorldHP(hp); setGameWorldMaxHP(max); }}
          gameVolume={gameVolume}
          spawnPosition={[game.spawn_point?.[0] || 0, game.spawn_point?.[1] || 3, game.spawn_point?.[2] || 0]}
          animationsEnabled={animationsEnabled}
          loadingTitle={moderateText(game.name)}
          loadingSubtitle={game.creator}
          loadingStatus={loadingStatusText}
          serverReady={serverReady}
          showCharacterHitboxes={showHitboxes}
          showRemoteHpBars={showHpBars}
          /* v2.1: the X on the loading curtain, quit BEFORE the world
             finishes loading (stuck server / changed your mind). Same
             exit the Leave button uses: unmount emits game:leave and
             closes the socket, so the player leaves completely. */
          onQuitLoading={onExit}
          /* v7.1: in-game mode tag for Pre-added Games. Activates the
             embedded combat / NPC / inventory systems for the tagged
             game. Normal (user-built) games have no game_mode, so this
             is undefined and the play viewport behaves exactly as before. */
          gameMode={game.game_mode ?? (game.studioState as { gameMode?: 'build-to-survive' | 'tower-sword-fight' | null } | undefined)?.gameMode ?? undefined}
        />

      {/* HUD - Game info top-left */}
      <div className={`absolute left-3 right-3 flex justify-between items-start pointer-events-none z-30 ${isTestPlay ? 'top-1' : 'top-3'}`}>
        <div className="pointer-events-auto">
          <div className={`rounded-xl ${isTestPlay ? 'px-2 py-1' : 'px-3 py-2'}`} style={{ background: 'rgba(30, 25, 82, 0.93)', border: '2.5px solid #1a1a1a', boxShadow: '0 4px 0 rgba(6, 4, 23, 0.75)' }}>
            {!isTestPlay && <h3 className="text-sm font-bold text-[#f0ad4e]" style={{ fontFamily: 'var(--font-display)' }}>{moderateText(game.name)}</h3>}
            <p className={`text-[#9a90db] flex items-center gap-1 ${isTestPlay ? 'text-[10px]' : 'text-xs'}`}><Users className={`${isTestPlay ? 'w-2.5 h-2.5' : 'w-3 h-3'}`} /> {onlinePlayers.length} playing
              {!isTestPlay && serverStatus === "connecting" && <span className="text-[#f0ad4e]"> waking server…</span>}
              {!isTestPlay && serverStatus === "offline" && <span className="text-[#ff9a8a]"> server offline, retrying…</span>}
            </p>
            {/* HP Bar */}
            <div className={`${isTestPlay ? 'mt-0.5' : 'mt-1'} flex items-center gap-2`}>
              <Heart className={`${isTestPlay ? 'w-2.5 h-2.5' : 'w-3.5 h-3.5'} text-[#ff6b6b]`} />
              <div className={`flex-1 rounded-full overflow-hidden ${isTestPlay ? 'h-1.5 min-w-[50px]' : 'h-3 min-w-[80px]'}`} style={{ background: '#1a1a1a', border: '2px solid #1a1a1a' }}>
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.max(0, Math.min(100, (gameWorldHP / gameWorldMaxHP) * 100))}%`,
                    background: gameWorldHP > 60 ? 'linear-gradient(180deg, #6ff09a, #28a745)' : gameWorldHP > 30 ? 'linear-gradient(180deg, #f0ad4e, #f0ad4e)' : 'linear-gradient(180deg, #ff9a8a, #dc3545)',
                  }}
                />
              </div>
              <span className={`text-[#9a90db] ${isTestPlay ? 'text-[8px] min-w-[24px]' : 'text-[10px] min-w-[36px]'}`}>{gameWorldHP}/{gameWorldMaxHP}</span>
            </div>
          </div>
        </div>
        <div className="flex gap-2 pointer-events-auto">
          <button onClick={() => { setShowPlayers(!showPlayers); setShowCommands(false); setDmChatWith(null); }} data-testid="wb-players-btn" className={`text-white transition-all hover:brightness-110 active:translate-y-0.5 ${isTestPlay ? 'px-2 py-1' : 'px-3 py-2'}`} style={{ background: 'linear-gradient(180deg, #6f9fe8 0%, #4a86e8 55%, #3b6fc9 100%)', border: '2.5px solid #1a1a1a', borderRadius: 10, boxShadow: '0 3px 0 #1a1a1a, inset 0 2px 0 rgba(255,255,255,.28)' }}>
            <Users className={`${isTestPlay ? 'w-3 h-3' : 'w-4 h-4'}`} />
          </button>
          {/* Round 8: red admin commands button (admins only), pops out the
              collapsible list of chat commands with tiny explanations. */}
          {isAdminUser && (
            <button onClick={() => { setShowCommands(!showCommands); setShowPlayers(false); setDmChatWith(null); }}
              title="Admin commands"
              data-testid="wb-admin-commands-btn"
              className={`text-white transition-all hover:brightness-110 active:translate-y-0.5 ${isTestPlay ? 'px-2 py-1' : 'px-3 py-2'}`} style={{ background: 'linear-gradient(180deg, #ff9a8a 0%, #dc3545 55%, #dc3545 100%)', border: '2.5px solid #1a1a1a', borderRadius: 10, boxShadow: '0 3px 0 #1a1a1a, inset 0 2px 0 rgba(255,255,255,.28)' }}>
              <SquareTerminal className={`${isTestPlay ? 'w-3 h-3' : 'w-4 h-4'}`} />
            </button>
          )}
          {/* pass 13 (UI): music toggle, next to the menu button. Mutes/unmutes
              the background music (Build to Survive + Tower Sword Fight). */}
          <button
            onClick={() => toggleMusicMuted()}
            data-testid="wb-music-btn"
            title={musicMuted ? "Unmute music" : "Mute music"}
            aria-label={musicMuted ? "Unmute music" : "Mute music"}
            className={`text-white transition-all hover:brightness-110 active:translate-y-0.5 ${isTestPlay ? 'px-2 py-1' : 'px-3 py-2'}`}
            style={{ background: musicMuted ? 'linear-gradient(180deg, #5a5470 0%, #3d3850 55%, #2e2a40 100%)' : 'linear-gradient(180deg, #6f9fe8 0%, #4a86e8 55%, #3b6fc9 100%)', border: '2.5px solid #1a1a1a', borderRadius: 10, boxShadow: '0 3px 0 #1a1a1a, inset 0 2px 0 rgba(255,255,255,.28)' }}
          >
            {musicMuted
              ? <Music2 className={`${isTestPlay ? 'w-3 h-3' : 'w-4 h-4'}`} />
              : <Music className={`${isTestPlay ? 'w-3 h-3' : 'w-4 h-4'}`} />}
          </button>
          <button onClick={() => setShowMenu(!showMenu)} data-testid="wb-menu-btn" className={`text-white transition-all hover:brightness-110 active:translate-y-0.5 ${isTestPlay ? 'px-2 py-1' : 'px-3 py-2'}`} style={{ background: 'linear-gradient(180deg, #6f9fe8 0%, #4a86e8 55%, #3b6fc9 100%)', border: '2.5px solid #1a1a1a', borderRadius: 10, boxShadow: '0 3px 0 #1a1a1a, inset 0 2px 0 rgba(255,255,255,.28)' }}>
            <Menu className={`${isTestPlay ? 'w-3 h-3' : 'w-4 h-4'}`} />
          </button>
        </div>
      </div>

      {/* Mobile Controls (only visible when controls toggle is enabled) */}
      {controlsEnabled && <MobileControls />}

      {/* ==================== CONTROLS TOGGLE BUTTON ==================== */}
      {/* Keyboard icon = controls OFF (click to enable), Phone icon = controls ON (click to disable) */}
      <button
        onClick={() => setShowControls(!showControls)}
        className={`absolute right-3 pointer-events-auto z-30 group ${isTestPlay ? 'top-10' : 'top-14'}`}
        title={controlsEnabled ? "Disable mobile controls" : "Enable mobile controls"}
      >
        <div className={`relative w-11 h-11 rounded-2xl flex items-center justify-center transition-all duration-300 ${
          controlsEnabled
            ? "bg-gradient-to-br from-[#6f9fe8] to-[#3b6fc9]"
            : "bg-[#1a1a1a]/90 border-2 border-[#1a1a1a]"
        }`} style={controlsEnabled ? { border: '2.5px solid #1a1a1a', boxShadow: '0 3px 0 #1a1a1a' } : { boxShadow: '0 3px 0 rgba(6,4,23,.6)' }}>
          <AnimatePresence mode="wait">
            {controlsEnabled ? (
              <motion.div
                key="phone"
                initial={{ rotateY: 90, opacity: 0, scale: 0.5 }}
                animate={{ rotateY: 0, opacity: 1, scale: 1 }}
                exit={{ rotateY: -90, opacity: 0, scale: 0.5 }}
                transition={{ duration: 0.25 }}
              >
                <Smartphone className="w-5 h-5 text-white" />
              </motion.div>
            ) : (
              <motion.div
                key="keyboard"
                initial={{ rotateY: -90, opacity: 0, scale: 0.5 }}
                animate={{ rotateY: 0, opacity: 1, scale: 1 }}
                exit={{ rotateY: 90, opacity: 0, scale: 0.5 }}
                transition={{ duration: 0.25 }}
              >
                <Keyboard className="w-5 h-5 text-[#cfc8f7] group-hover:text-white transition-colors" />
              </motion.div>
            )}
          </AnimatePresence>
          {/* Pulse ring when enabled */}
          {controlsEnabled && (
            <motion.div
              className="absolute inset-0 rounded-2xl border-2 border-indigo-400/50"
              animate={{ scale: [1, 1.15, 1], opacity: [0.6, 0, 0.6] }}
              transition={{ duration: 2, repeat: Infinity }}
            />
          )}
        </div>
      </button>

      {/* v7.1 pass 9 (owner's spec): the bottom ZOOM SLIDER is gone. Pinch-
          to-zoom (two fingers on the canvas, added pass 8) now handles
          camera distance on touch devices, and the mouse wheel still zooms
          on desktop, so the slider was redundant. cameraZoom state is still
          driven by onCameraZoomChange (pinch / wheel) so the HUD stays in
          sync - there is just no slider UI anymore. */}


      {/* v13.7: the desktop controls hint ("WASD: Move • Space: Jump…") was
          removed - the user found it noisy. The mobile controls panel and its
          buttons remain available via the keyboard/phone toggle. */}

      {/* ==================== CHAT ==================== */}
      {/* v1.0 (r12): the whole chat UI is real-account only. Guests keep
          the game HUD; the game host would drop their messages anyway. */}
      {/* Chat toggle button */}
      {!isGuest && (
      <button onClick={() => setShowChat(!showChat)}
        className="absolute bottom-[calc(0.75rem+env(safe-area-inset-bottom,0px))] right-3 rounded-lg px-3 py-2 text-white transition-all hover:brightness-110 active:translate-y-0.5 z-30 pointer-events-auto" style={{ background: 'linear-gradient(180deg, #6f9fe8 0%, #4a86e8 55%, #3b6fc9 100%)', border: '2.5px solid #1a1a1a', boxShadow: '0 3px 0 #1a1a1a, inset 0 2px 0 rgba(255,255,255,.28)' }}>
        <MessageCircle className="w-4 h-4" />
      </button>
      )}

      {/* Chat panel */}
      <AnimatePresence>
        {showChat && !isGuest && (
          <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }}
            className="absolute bottom-[calc(3rem+env(safe-area-inset-bottom,0px))] right-3 w-80 max-w-[calc(100vw-1.5rem)] z-30 pointer-events-auto"
          >
            <div className="rounded-t-2xl overflow-hidden" style={{ background: 'rgba(30, 25, 82, 0.95)', border: '2.5px solid #1a1a1a', borderBottom: 'none' }}>
              <div className="flex items-center justify-between px-3 py-2" style={{ background: 'linear-gradient(180deg, #6f9fe8, #4a86e8)', borderBottom: '2.5px solid #1a1a1a' }}>
                <span className="text-xs font-bold text-white uppercase tracking-wider" style={{ fontFamily: 'var(--font-display)', textShadow: '0 1px 0 rgba(10,7,36,.4)' }}>Chat</span>
                <div className="flex gap-1">
                  <span className="text-[9px] bg-[#f0ad4e] text-[#1a1a1a] px-1.5 py-0.5 rounded font-bold">All</span>
                </div>
              </div>
              <div className="max-h-56 overflow-y-auto p-3 space-y-1.5 scrollbar-thin scrollbar-thumb-white/10">
                {chatMessages.length === 0 && (
                  <p className="text-xs text-[#7a73b5] text-center py-4">No messages yet. Say hello!</p>
                )}
                {chatMessages.map((m) => {
                  const color = getUsernameColor(m.sender);
                  // Round 7: system lines (admin-command feedback) render as
                  // amber notes with a shield icon, clearly not a player.
                  if (m.system) {
                    return (
                      <div key={m.id} className="flex items-start gap-1.5 py-0.5">
                        <Shield className="w-3 h-3 text-amber-400 mt-0.5 shrink-0" />
                        <span className="text-[11px] leading-snug text-amber-200/90 italic break-words">{m.content}</span>
                      </div>
                    );
                  }
                  return (
                    <div key={m.id} className="group">
                      <span className="text-xs font-bold" style={{ color }}>{m.sender}</span>
                      <span className="text-xs text-[#9a90db]">: </span>
                      <span className="text-xs text-[#f4f1ff]">{m.content}</span>
                    </div>
                  );
                })}
                {/* Round 8: the always-visible admin command hint moved to a
                    dedicated red Commands button (top right) with a
                    collapsible list + explanations. */}
                <div ref={chatEndRef} />
              </div>
            </div>
            {/* Chat input area */}
            <div className="rounded-b-2xl p-2" style={{ background: 'rgba(24, 19, 68, 0.95)', border: '2.5px solid #1a1a1a', borderTop: 'none' }}>
              <div className="flex gap-2 items-center">
                <div className="flex-1 relative">
                  <input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Press Enter to chat..."
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); sendMessage(); } }}
                    maxLength={200}
                    className="w-full bg-[#45494b] border-[1.5px] border-[#1a1a1a] rounded-xl px-3 py-1.5 text-xs text-[#f4f1ff] placeholder-[#7a73b5] focus:outline-none focus:border-[#f0ad4e] transition-all"
                  />
                  <span className={`absolute right-2 top-1/2 -translate-y-1/2 text-[9px] ${chatInput.length > 180 ? 'text-[#f0ad4e]' : 'text-[#7a73b5]'}`}>{chatInput.length}/200</span>
                </div>
                <button
                  onClick={sendMessage}
                  className="text-white rounded-xl px-3 py-1.5 transition-all hover:brightness-110 active:translate-y-0.5"
                  style={{ background: 'linear-gradient(180deg, #6f9fe8 0%, #4a86e8 55%, #3b6fc9 100%)', border: '2px solid #1a1a1a', boxShadow: '0 2px 0 #1a1a1a' }}
                >
                  <Send className="w-3 h-3" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Menu overlay */}
      <AnimatePresence>
        {showMenu && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50"
            onClick={() => setShowMenu(false)}>
            <motion.div initial={{ scale: 0.9 }} animate={{ scale: 1 }} exit={{ scale: 0.9 }}
              onClick={(e) => e.stopPropagation()}>
              <Card className="w-[300px] text-[#f4f1ff]" style={{ background: '#45494b', border: '2.5px solid #1a1a1a', borderRadius: 14, boxShadow: '0 5px 0 #1a1a1a' }}>
                <CardHeader className="pb-2"><CardTitle className="text-lg text-[#f0ad4e]" style={{ fontFamily: 'var(--font-display)' }}>Menu</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  <Button variant="outline" className="w-full bg-[#1a1a1a] border-[#1a1a1a] text-[#f4f1ff] hover:bg-[#4a4d50] hover:text-white justify-start font-bold" onClick={() => { setShowMenu(false); setShowPlayers(true); }}>
                    <Users className="w-4 h-4 mr-2" /> Players
                  </Button>
                  <Button variant="outline" className="w-full bg-[#1a1a1a] border-[#1a1a1a] text-[#f4f1ff] hover:bg-[#4a4d50] hover:text-white justify-start font-bold" onClick={() => { setShowMenu(false); setShowInGameSettings(true); }}>
                    <Settings className="w-4 h-4 mr-2" /> Settings
                  </Button>
                  {/* (user request) Invite friend - menu button, multiplayer only. */}
                  {game.multiplayer === true && !isGuest && (
                    <Button variant="outline" className="w-full bg-[#1a1a1a] border-[#1a1a1a] text-[#f4f1ff] hover:bg-[#4a4d50] hover:text-white justify-start font-bold" onClick={() => { setShowMenu(false); setShowInvite(true); }}>
                      <UserPlus className="w-4 h-4 mr-2" /> Invite Friend
                    </Button>
                  )}
                  {/* pass 13 (bug 11): Reset Character lives in the main menu
                      (under Settings) and ACTUALLY kills the player - it
                      drops health to 0 so the death flow + on_player_died
                      fire, instead of only playing the death anim/scream. */}
                  <Button className="w-full bg-[#3a1530] border-2 border-[#dc3545] text-[#ffb3a8] hover:bg-[#5a1f44] hover:text-white justify-start font-bold" onClick={() => { setShowMenu(false); window.dispatchEvent(new CustomEvent("wb:reset-character")); }}>
                    <RotateCcw className="w-4 h-4 mr-2" /> Reset Character
                  </Button>
                  <Separator className="bg-[#666666]" />
                  <Button className="w-full text-white font-bold" style={{ background: 'linear-gradient(180deg, #ff9a8a 0%, #dc3545 55%, #dc3545 100%)', border: '2.5px solid #1a1a1a', boxShadow: '0 4px 0 #1a1a1a' }} onClick={() => { playClickSound(); onExit(); }}>
                    <ArrowLeft className="w-4 h-4 mr-2" /> Leave Game
                  </Button>
                </CardContent>
              </Card>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* (user request) Invite Friend pop-up (matches the in-game menu style). */}
      <AnimatePresence>
        {showInvite && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50"
            onClick={() => setShowInvite(false)}>
            <motion.div initial={{ scale: 0.9 }} animate={{ scale: 1 }} exit={{ scale: 0.9 }}
              onClick={(e) => e.stopPropagation()}>
              <Card className="w-[320px] text-[#f4f1ff]" style={{ background: '#45494b', border: '2.5px solid #1a1a1a', borderRadius: 14, boxShadow: '0 5px 0 #1a1a1a' }}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-lg text-[#f0ad4e] flex items-center gap-2" style={{ fontFamily: 'var(--font-display)' }}>
                    <UserPlus className="w-5 h-5" /> Invite a Friend
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-xs text-[#f4f1ff]/70 font-semibold">
                    Send "{game.name || 'this game'}" to someone - they'll get a notification to come play.
                  </p>
                  <div className="flex gap-2">
                    <Input
                      value={inviteName}
                      onChange={(e) => setInviteName(e.target.value)}
                      placeholder="Username to invite"
                      maxLength={20}
                      className="flex-1 h-9 bg-[#1a1a1a] border-[#1a1a1a] text-[#f4f1ff]"
                      onKeyDown={(e) => { if (e.key === "Enter") void sendGameInvite(inviteName); }}
                      data-testid="wb-invite-username"
                    />
                    <Button className="h-9 px-3 font-bold bg-[#28a745] hover:bg-[#2ea44f]" disabled={inviteBusy || !inviteName.trim()}
                      onClick={() => void sendGameInvite(inviteName)}>
                      <Send className="w-4 h-4" />
                    </Button>
                  </div>
                  {user.friends && user.friends.length > 0 && (
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wide text-[#f4f1ff]/50 mb-1.5">Your friends</p>
                      <div className="max-h-36 overflow-y-auto space-y-1 wb-scroll">
                        {user.friends.map((f) => (
                          <button key={f}
                            onClick={() => setInviteName(f)}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-2 transition-colors ${inviteName === f ? 'bg-[#28a745] text-white' : 'bg-[#1a1a1a] hover:bg-[#4a4d50] text-[#f4f1ff]'}`}>
                            <UserPlus className="w-3.5 h-3.5 shrink-0" /> {f}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <Button variant="outline" className="w-full bg-[#1a1a1a] border-[#1a1a1a] text-[#f4f1ff] hover:bg-[#4a4d50] hover:text-white justify-start font-bold" onClick={() => setShowInvite(false)}>
                    <X className="w-4 h-4 mr-2" /> Close
                  </Button>
                </CardContent>
              </Card>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Players panel */}
      <AnimatePresence>
        {showPlayers && (
          <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }}
            className={`absolute right-3 w-56 rounded-xl p-3 z-30 ${isTestPlay ? 'top-10' : 'top-14'}`} style={{ background: 'rgba(30, 25, 82, 0.96)', border: '2.5px solid #1a1a1a', boxShadow: '0 4px 0 rgba(6,4,23,.8)' }}>
            <h4 className="text-sm font-bold text-[#ffffff] mb-2 flex items-center gap-2" style={{ fontFamily: 'var(--font-display)' }}><Users className="w-4 h-4 text-[#f0ad4e]" /> Players ({onlinePlayers.length})</h4>
            <div className="space-y-1">
              {onlinePlayers.map((p) => {
                const isMe = p === user.username;
                const isFriend = user.friends?.includes(p);
                // v2.1: is this listed player a guest account? Social buttons
                // (DM / add friend) are not offered for Guest-NNNN targets.
                const targetIsGuest = isGuestUsername(p);
                return (
                  <div key={p} className="flex items-center gap-2 p-1.5 rounded-lg bg-[#1a1a1a]/80 border border-[#666666]/40">
                    <AvatarIcon avatar={isMe ? user.avatar : (remotePlayers.find(rp => rp.username === p)?.avatar || DEFAULT_AVATAR)} size={20} />
                    <span
                      className={`text-xs flex-1 cursor-pointer transition-colors ${dmChatWith === p ? "text-[#f0ad4e]" : "text-[#e9e8ff] hover:text-[#f0ad4e]"}`}
                      onClick={() => { if (!isMe && !isGuest && !targetIsGuest) openDmChat(p); }}
                      title={!isMe && !isGuest && !targetIsGuest ? `Chat with ${p}` : undefined}
                    >{moderateText(p)}{isMe && " (You)"}</span>
                    {!isMe && (
                      <>
                        {/* v1.0.1: tiny DM chat card - text them without leaving the game
                            (v1.0 r12: hidden for guests - no DMs on guest sessions).
                            v2.1: also hidden when the TARGET is a guest account. */}
                        {!isGuest && !targetIsGuest && (
                          <button onClick={() => openDmChat(p)} className={dmChatWith === p ? "text-[#f0ad4e]" : "text-[#9ba4ff] hover:text-[#f0ad4e]"} title={`Chat with ${p}`} data-testid={`wb-dm-chat-${p}`}>
                            <MessageCircle className="w-3 h-3" />
                          </button>
                        )}
                        <button onClick={() => setViewingPlayerProfile(p)} className="text-[#9a90db] hover:text-[#f0ad4e]" title="View profile">
                          <Eye className="w-3 h-3" />
                        </button>
                      </>
                    )}
                    {!isMe && !isFriend && !isGuest && !targetIsGuest && (
                      <button onClick={() => handleSendFriendRequest(p)} disabled={isSocialPending(`request:${p}`)} className="text-[#9ba4ff] hover:text-[#f0ad4e] disabled:opacity-40 disabled:cursor-not-allowed" title={isSocialPending(`request:${p}`) ? "Sending..." : "Add friend"}>
                        <UserPlus className="w-3 h-3" />
                      </button>
                    )}
                    {/* Round 8: quick warn / quick ban for admins, opens the
                        tiny reason box below the list, no command typing. */}
                    {!isMe && isAdminUser && (
                      <>
                        <button onClick={() => { setModerating({ username: p, action: "warn" }); setModReason(""); }} className="text-amber-400 hover:text-amber-300" title="Quick warn" data-testid={`wb-quick-warn-${p}`}>
                          <TriangleAlert className="w-3 h-3" />
                        </button>
                        <button onClick={() => { setModerating({ username: p, action: "ban" }); setModReason(""); }} className="text-red-400 hover:text-red-300" title="Quick ban" data-testid={`wb-quick-ban-${p}`}>
                          <Ban className="w-3 h-3" />
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            {/* Round 8: the quick-moderate reason box (admin only) */}
            {moderating && isAdminUser && (
              <div className="mt-2 p-2 rounded-lg space-y-1.5" style={{ background: 'rgba(36, 30, 99, 0.85)', border: '2px solid #1a1a1a' }} data-testid="wb-quick-moderate-box">
                <p className="text-[10px] font-semibold text-white/80 flex items-center gap-1 break-words">
                  {moderating.action === "ban"
                    ? <><Ban className="w-3 h-3 text-red-400 shrink-0" /> Ban {moderateText(moderating.username)}</>
                    : <><TriangleAlert className="w-3 h-3 text-amber-400 shrink-0" /> Warn {moderateText(moderating.username)}</>}
                </p>
                <input
                  autoFocus
                  value={modReason}
                  onChange={(e) => setModReason(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") { e.preventDefault(); confirmModerate(); }
                    if (e.key === "Escape") { e.preventDefault(); setModerating(null); }
                  }}
                  placeholder="Reason..."
                  maxLength={200}
                  className="w-full bg-[#45494b] border-[1.5px] border-[#1a1a1a] rounded-lg px-2 py-1 text-[11px] text-[#f4f1ff] placeholder-[#7a73b5] focus:outline-none focus:border-[#f0ad4e]"
                />
                <div className="flex gap-1.5">
                  <button
                    onClick={confirmModerate}
                    disabled={!modReason.trim() || commandBusyRef.current}
                    className={`flex-1 rounded-lg px-2 py-1 text-[10px] font-bold text-white transition-all hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed ${moderating.action === "ban" ? "bg-gradient-to-b from-[#dc3545] to-[#dc3545] border-2 border-[#1a1a1a]" : "bg-gradient-to-b from-[#f0ad4e] to-[#f0ad4e] text-[#1a1a1a] border-2 border-[#1a1a1a]"}`}
                  >
                    {moderating.action === "ban" ? "Ban" : "Warn"}
                  </button>
                  <button onClick={() => setModerating(null)} className="flex-1 rounded-lg px-2 py-1 text-[10px] font-bold text-[#cfc8f7] bg-[#1a1a1a] border-2 border-[#666666] hover:bg-[#4a4d50] transition-colors">
                    Cancel
                  </button>
                </div>
              </div>
            )}
            <Button variant="ghost" size="sm" className="w-full text-[#9a90db] mt-2 text-xs hover:text-white" onClick={() => { setShowPlayers(false); setModerating(null); }}>Close</Button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* v1.0.1: the tiny in-game DM chat card - opened by clicking a
          player in the Players panel. Same conversation as the friends
          view; you keep playing while you text. */}
      <AnimatePresence>
        {dmChatWith && !isGuest && (
          <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }}
            className={`absolute right-3 w-72 max-w-[calc(100vw-1.5rem)] rounded-xl overflow-hidden z-40 ${isTestPlay ? 'top-10' : 'top-14'}`}
            style={{ background: 'rgba(30, 25, 82, 0.96)', border: '2.5px solid #1a1a1a', boxShadow: '0 4px 0 rgba(6,4,23,.8)' }}
            data-testid="wb-ingame-dm-card">
            {/* Header: who you are texting + view profile + close */}
            <div className="flex items-center gap-2 px-3 py-2" style={{ background: 'linear-gradient(180deg, #6f9fe8, #4a86e8)', borderBottom: '2.5px solid #1a1a1a' }}>
              <AvatarIcon avatar={remotePlayers.find(rp => rp.username === dmChatWith)?.avatar || DEFAULT_AVATAR} size={20} />
              <span className="text-xs font-bold text-white truncate flex-1" style={{ fontFamily: 'var(--font-display)' }}>{moderateText(dmChatWith)}</span>
              <button onClick={() => setViewingPlayerProfile(dmChatWith)} className="text-white/70 hover:text-white" title="View profile">
                <Eye className="w-3.5 h-3.5" />
              </button>
              <button onClick={closeDmChat} className="text-white/70 hover:text-white" title="Close chat" data-testid="wb-ingame-dm-close">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {/* The messages */}
            <div ref={dmScrollRef} className="max-h-44 overflow-y-auto p-3 space-y-1.5 scrollbar-thin scrollbar-thumb-white/10">
              {dmMessages.length === 0 && <p className="text-xs text-[#7a73b5] text-center py-3">No messages yet. Say hi!</p>}
              {dmMessages.map((m, i) => {
                const isMine = (m.from ?? m.sender) === user.username;
                return (
                  <div key={i} className={`flex ${isMine ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[80%] px-2.5 py-1 rounded-lg text-[11px] break-words ${isMine ? "bg-[#f0ad4e] text-[#1a1a1a] font-semibold" : "bg-[#1a1a1a] text-[#cfc8f7] border border-[#666666]/40"}`}>
                      {moderateText(m.content)}
                    </div>
                  </div>
                );
              })}
            </div>
            {/* Input */}
            <div className="p-2 border-t-2 border-[#1a1a1a]">
              <div className="flex gap-1.5">
                <input
                  value={dmInput}
                  onChange={(e) => setDmInput(e.target.value)}
                  placeholder="Type a message..."
                  maxLength={500}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void sendDmInGame(); } }}
                  className="flex-1 bg-[#45494b] border-[1.5px] border-[#1a1a1a] rounded-lg px-2.5 py-1.5 text-[11px] text-[#f4f1ff] placeholder-[#7a73b5] focus:outline-none focus:border-[#f0ad4e] transition-all"
                />
                <button
                  onClick={() => void sendDmInGame()}
                  className="text-white rounded-lg px-2.5 py-1.5 transition-all hover:brightness-110 active:translate-y-0.5"
                  style={{ background: 'linear-gradient(180deg, #6f9fe8 0%, #4a86e8 55%, #3b6fc9 100%)', border: '2px solid #1a1a1a', boxShadow: '0 2px 0 #1a1a1a' }}
                  title="Send"
                >
                  <Send className="w-3 h-3" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Round 8: admin commands panel, red button, tiny collapsible list
          with a small explanation per command. Clicking a command drops it
          into the chat input, ready to type arguments + Enter. */}
      <AnimatePresence>
        {showCommands && isAdminUser && (
          <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }}
            className={`absolute right-3 w-60 rounded-xl p-3 z-30 ${isTestPlay ? 'top-10' : 'top-14'}`}
            style={{ background: 'rgba(30, 25, 82, 0.96)', border: '2.5px solid #1a1a1a', boxShadow: '0 4px 0 rgba(6,4,23,.8)' }}
            data-testid="wb-admin-commands-panel">
            <h4 className="text-sm font-bold text-white mb-2 flex items-center gap-2" style={{ fontFamily: 'var(--font-display)' }}><SquareTerminal className="w-4 h-4 text-[#ff9a8a]" /> Commands</h4>
            <div className="space-y-1">
              {((): { cmd: string; fill: string; desc: string }[] => {
                const base: { cmd: string; fill: string; desc: string }[] = [
                  { cmd: "/warn <username> <reason>", fill: "/warn ", desc: "Send warnings to people" },
                  { cmd: "/ban <username> <reason>", fill: "/ban ", desc: "Ban a player" },
                ];
                if (isTopAdminUser) {
                  base.push(
                    { cmd: "/admin <username>", fill: "/admin ", desc: "Make that player an admin" },
                    { cmd: "/removeadmin <username>", fill: "/removeadmin ", desc: "Remove someone's admin role" },
                    { cmd: "/removeban <username>", fill: "/removeban ", desc: "Remove a ban (unban)" },
                  );
                }
                base.push({ cmd: "/show char-hitbox", fill: "/show char-hitbox", desc: "Show hitboxes for characters" });
                return base;
              })().map((c) => (
                <button
                  key={c.cmd}
                  onClick={() => {
                    setChatInput(c.fill);
                    setShowChat(true);
                    setShowCommands(false);
                    // Focus the chat input so the user can type the
                    // arguments and press Enter right away.
                    setTimeout(() => {
                      document.querySelector<HTMLInputElement>('input[placeholder*="Press Enter to chat"]')?.focus();
                    }, 50);
                  }}
                  className="w-full text-left p-1.5 rounded-lg bg-[#1a1a1a]/80 border border-[#666666]/40 hover:bg-[#dc3545]/25 hover:border-[#dc3545]/50 transition-colors"
                >
                  <span className="text-[11px] font-mono text-[#f0ad4e]">{c.cmd}</span>
                  <span className="block text-[10px] text-[#9a90db]">{c.desc}</span>
                </button>
              ))}
            </div>
            <p className="text-[9px] text-[#7a73b5] mt-2">Click a command to type it in chat. Only admins can run them.</p>
            <Button variant="ghost" size="sm" className="w-full text-[#9a90db] mt-1 text-xs hover:text-white" onClick={() => setShowCommands(false)}>Close</Button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* In-Game Settings Panel */}
      <AnimatePresence>
        {showInGameSettings && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50"
            onClick={() => setShowInGameSettings(false)}>
            <motion.div initial={{ scale: 0.9 }} animate={{ scale: 1 }} exit={{ scale: 0.9 }} onClick={(e) => e.stopPropagation()}>
              <Card className="w-[300px] text-[#f4f1ff]" style={{ background: '#45494b', border: '2.5px solid #1a1a1a', borderRadius: 14, boxShadow: '0 5px 0 #1a1a1a' }}>
                <CardHeader className="pb-2"><CardTitle className="text-lg text-[#f0ad4e] flex items-center gap-2" style={{ fontFamily: 'var(--font-display)' }}><Settings className="w-5 h-5 text-[#9ba4ff]" /> Game Settings</CardTitle></CardHeader>
                {/* v7.1 pass 9: cap the card height and scroll the content so the
                    panel stays small (it grew with the Look Sensitivity + Reset
                    sections) and never overflows a landscape phone's short height. */}
                <CardContent className="space-y-4 max-h-[78vh] overflow-y-auto pr-1 wb-scroll">
                  <div>
                    <div className="flex items-center justify-between mb-1"><span className="text-sm text-[#cfc8f7] font-semibold">Volume</span><span className="text-xs text-[#9a90db]">{gameVolume}%</span></div>
                    {/* v1.9.4: the in-game slider now ALSO saves the volume to the
                        device settings, so this slider and the Settings one are
                        always the very same value. The shared master gain applies
                        it to every sound on the platform, games included. */}
                    <input type="range" min={0} max={100} value={gameVolume} onChange={(e) => { const v = Number(e.target.value); setGameVolume(v); saveVisualSettings({ volume: v }); }} className="w-full accent-indigo-500" />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-sm text-[#cfc8f7] font-semibold">Mobile Controls</span>
                      <span className="text-[10px] text-[#7a73b5]">applies instantly</span>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => { setMobileControls("joystick"); saveVisualSettings({ mobile_controls: "joystick" }); }}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all ${mobileControls === "joystick" ? "bg-gradient-to-b from-[#f0ad4e] to-[#f0ad4e] text-[#1a1a1a] border-2 border-[#1a1a1a]" : "bg-[#1a1a1a] text-[#9a90db] border-2 border-[#666666] hover:bg-[#4a4d50]"}`}
                      >
                        Joystick
                      </button>
                      <button
                        onClick={() => { setMobileControls("dpad"); saveVisualSettings({ mobile_controls: "dpad" }); }}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all ${mobileControls === "dpad" ? "bg-gradient-to-b from-[#f0ad4e] to-[#f0ad4e] text-[#1a1a1a] border-2 border-[#1a1a1a]" : "bg-[#1a1a1a] text-[#9a90db] border-2 border-[#666666] hover:bg-[#4a4d50]"}`}
                      >
                        D-Pad
                      </button>
                    </div>
                    <p className="text-[10px] text-[#7a73b5] mt-1">Style for the on-screen controls (turn them on with the phone icon). Also in main Settings.</p>
                  </div>
                  {/* v7.1 pass 8 (accessibility): look sensitivity, live. The
                      camera orbit reads the device setting every event, so
                      dragging this updates the feel instantly. */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm text-[#cfc8f7] font-semibold">Look Sensitivity</span>
                      <span className="text-xs text-[#f0ad4e] tabular-nums">{lookSensitivity.toFixed(1)}x</span>
                    </div>
                    <input
                      type="range" min={0.3} max={2.5} step={0.1}
                      value={lookSensitivity}
                      onChange={(e) => { const v = Number(e.target.value); setLookSensitivity(v); saveVisualSettings({ look_sensitivity: v }); }}
                      className="w-full accent-indigo-500"
                      aria-label="Look sensitivity"
                    />
                    <p className="text-[10px] text-[#7a73b5] mt-1">Camera turn speed (touch drag + right-mouse drag). Applies instantly.</p>
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-[#cfc8f7] font-semibold">Animations</span>
                      <button
                        onClick={() => setAnimationsEnabled(!animationsEnabled)}
                        className={`relative w-12 h-6 rounded-full transition-all duration-300 ${animationsEnabled ? "bg-gradient-to-r from-[#6ff09a] to-[#28a745]" : "bg-[#666666]"}`}
                      >
                        <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all duration-300 ${animationsEnabled ? "left-6" : "left-0.5"}`} />
                      </button>
                    </div>
                    <p className="text-[10px] text-[#7a73b5] mt-1">Camera shake, squash &amp; stretch, FOV kick, head bob</p>
                  </div>
                  {/* v6.2.2: floating HP bars over other players (user request). */}
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-[#cfc8f7] font-semibold">Other Players' HP Bars</span>
                      <button
                        onClick={() => { const next = !showHpBars; setShowHpBars(next); saveVisualSettings({ show_player_hp_bars: next }); }}
                        className={`relative w-12 h-6 rounded-full transition-all duration-300 ${showHpBars ? "bg-gradient-to-r from-[#ff9a8a] to-[#dc3545]" : "bg-[#666666]"}`}
                      >
                        <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all duration-300 ${showHpBars ? "left-6" : "left-0.5"}`} />
                      </button>
                    </div>
                    <p className="text-[10px] text-[#7a73b5] mt-1">Show the small health bar above other players' heads. Your own health stays in the corner HUD.</p>
                  </div>
                  {/* pass 13 (perf): in-game Graphics. The biggest frame cost is
                      the shadow pass re-rendering every caster each frame; an
                      Off / Near-only toggle recovers frames live. Render
                      distance culls far objects. */}
                  <div className="rounded-lg bg-[#1a1647]/60 border border-[#666666]/40 p-2.5">
                    <p className="text-sm text-[#cfc8f7] font-semibold mb-1.5">Graphics</p>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs text-[#9fd0ff]">Shadows</span>
                      <div className="flex gap-1">
                        {([["0", "Off"], ["1", "Near"], ["2", "Full"]] as const).map(([val, label]) => (
                          <button key={val} onClick={() => { const m = Number(val) as 0 | 1 | 2; setGfxShadows(m); saveVisualSettings({ shadows: m }); }}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all ${gfxShadows === Number(val) ? "bg-[#4a86e8] text-white" : "bg-[#1a1a1a] text-[#9fd0ff]"}`}>
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-[#9fd0ff]">Render Dist <span className="tabular-nums text-[#f0ad4e]">{gfxRenderDist}</span></span>
                      <input type="range" min={60} max={2000} step={20} value={gfxRenderDist}
                        onChange={(e) => { const v = Number(e.target.value); setGfxRenderDist(v); saveVisualSettings({ render_distance: v }); }}
                        className="w-28 accent-indigo-500" aria-label="Render distance" />
                    </div>
                    <p className="text-[10px] text-[#7a73b5] mt-1">Laggy with lots of objects? Turn shadows Off or lower render distance.</p>
                  </div>
                  {/* pass 13 (bug 11): "Reset Character" moved to the main menu
                      (under Settings) so it's reachable in one tap; the kill
                      logic now drops health to 0 for a real death. */}
                  <Button variant="outline" className="w-full bg-[#1a1a1a] border-[#1a1a1a] text-[#f4f1ff] hover:bg-[#4a4d50] hover:text-white font-bold" onClick={() => setShowInGameSettings(false)}>Close</Button>
                </CardContent>
              </Card>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* In-Game View Profile Modal */}
      <AnimatePresence>
        {viewingPlayerProfile && (
          <ViewProfileModal
            targetUsername={viewingPlayerProfile}
            currentUser={user}
            onClose={() => setViewingPlayerProfile(null)}
            onSendRequest={handleSendFriendRequest}
            onCancelRequest={handleInGameCancelRequest}
            onAcceptRequest={handleInGameAcceptRequest}
            onRemoveFriend={handleInGameRemoveFriend}
            onBlockUser={handleInGameBlockUser}
            sentRequests={new Set()}
            pendingActions={pendingSocial}
          />
        )}
      </AnimatePresence>

      {/* v6.2.2: DUPLICATE SESSION WARNING. The game host kicks this socket
          when the same account joins the same game twice (an active second
          window is rejected; a parked one gets taken over by the new window).
          Either way this side is out of the game: say it clearly and offer
          the way back. Text uses . and , only (no em dashes or hyphens). */}
      <AnimatePresence>
        {duplicateWarning && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-[60] p-4"
          >
            <motion.div initial={{ scale: 0.9 }} animate={{ scale: 1 }} className="max-w-md">
              <Card className="text-[#f4f1ff]" style={{ background: '#45494b', border: '2.5px solid #1a1a1a', borderRadius: 14, boxShadow: '0 5px 0 #1a1a1a' }}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-lg text-[#f0ad4e] flex items-center gap-2" style={{ fontFamily: 'var(--font-display)' }}>
                    <TriangleAlert className="w-5 h-5 text-[#f0ad4e]" />
                    Already Playing This Game
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <p className="text-sm text-[#cfc8f7] leading-relaxed">{moderateText(duplicateWarning)}</p>
                  <p className="text-xs text-[#9a90db]">You were disconnected from this game. Only one window can play with the same account at a time.</p>
                  <Button
                    className="w-full text-[#1a1a1a] font-bold"
                    style={{ background: 'linear-gradient(180deg, #f0ad4e 0%, #f0ad4e 100%)', border: '2.5px solid #1a1a1a', boxShadow: '0 4px 0 #1a1a1a' }}
                    onClick={() => { setDuplicateWarning(null); onExit(); }}
                  >
                    Leave Game
                  </Button>
                </CardContent>
              </Card>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      </div>{/* end relative flex-1 min-h-0 wrapper */}
    </div>
  );
}
