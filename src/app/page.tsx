"use client";

import { useEffect, useState, useCallback, useRef, useMemo, Suspense } from "react";
import { io, Socket } from "socket.io-client";
import { motion, AnimatePresence } from "framer-motion";
import type { UserData, ItemData, GameData, AvatarData, PrimitiveData, NotificationData } from "@/lib/store";
import type { View } from "@/lib/store";
import { useAuth, useItems, useGames, useNotifications, apiFetch, saveSessionToken, loadSessionToken } from "@/lib/store";
import { REALTIME_URL, API_URL, APP_VERSION, APP_VERSION_DISPLAY, mapSocketUrl } from "@/lib/server-config";
import { loadVisualSettings, applyVisualSettings, VISUAL_SETTINGS_CHANGED } from "@/lib/visual-settings";
import { classifyConnectionError, notifyConnectionFailure, checkMainServer } from "@/lib/connection";
import { dispatchModeration, dispatchForceHome, FORCE_HOME_EVENT } from "@/lib/moderation";
import { dispatchAppNotification, NAVIGATE_EVENT, openLetter, type NavigateTarget, type LetterPayload } from "@/lib/notifications";
import { playClickSound } from "@/lib/sounds";
import { useSessionHeartbeat, refreshNotificationsNow } from "@/hooks/use-session-heartbeat";
// v1.12: Auto-update system. The updater store boots the calm/panic/
// delayed scheduler on first paint and feeds the "is the user in a
// game / studio?" context so the pop-up can delay when distracting.
import { useUpdater } from "@/lib/updater/store";
import WeildCreateStudio from "@/components/WeildCreateStudio";
import { AdminView } from "@/components/app/AdminView";
import { OrientationGate } from "@/components/app/OrientationGate";
import { useStudioStore } from "@/lib/studio-store";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import {
  Gamepad2, User, Plus, Users, Play,
  Palette, Home, MessageCircle, Star, ChevronRight, Sparkles, Globe,
  Heart, Send, Eye, MousePointer2, Trash2, Box, Cylinder, Triangle,
  Move, RotateCcw, Settings, Bell, Search, UserPlus, UserMinus,
  Shield, Moon, Sun, Info, X, Check, RotateCw, Ban,
  Volume2, VolumeX, Camera, Grid3X3, Wrench, Hammer,
  CircleDot, Diamond, Hexagon, Zap, Pencil,
  Copy, Lock, Unlock, EyeOff, Layers, Scissors, Maximize2, FlipHorizontal, Square,
  Skull, Flag, TrendingUp, DoorOpen, Flame, Waves, Clock, Hand, Keyboard, Wifi, GitBranch,
  Snowflake, CloudRain, CloudFog, Swords, MapPin, Smartphone, ChevronDown, Download, Rocket
} from "lucide-react";

// ==================== EXTRACTED COMPONENTS ====================
import { AvatarIcon } from "@/components/app/AvatarComponents";
import LandingPage from "@/components/landing/LandingPage";
import { DiscordIconButton } from "@/components/landing/DiscordWidget";
import { ProfileView } from "@/components/app/ProfileView";
import { LobbyView } from "@/components/app/LobbyView";
import { AvatarView } from "@/components/app/AvatarView";
import { NotificationsView } from "@/components/app/NotificationsView";
import { FriendsView } from "@/components/app/FriendsView";
import { SocialView } from "@/components/app/SocialView";
import { InventoryView } from "@/components/app/InventoryView";
import { SettingsView } from "@/components/app/SettingsView";
import { VoteView } from "@/components/app/VoteView";
import { GamePlayer } from "@/components/app/GamePlayer";
import { WelcomePopup } from "@/components/app/WelcomePopup";
import { LogoutConfirmButton } from "@/components/app/LogoutConfirmButton";

// ==================== MAIN APP ====================
export default function WeildBuildApp() {
  const { user, isLoggedIn, login, register, logout, refreshUser, updateUser, bootstrap } = useAuth();
  // v1.1 (user report: "sometimes even logging out" has a long wait).
  // The logout flow calls the server, which takes ~0.5-2s. Show an
  // overlay so the user knows the sign-out is in progress (instead of
  // the screen just freezing). The overlay disappears when the user
  // state changes (logout completes and `user` becomes null).
  const [signingOut, setSigningOut] = useState(false);
  const handleLogout = useCallback(async () => {
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  }, [logout]);
  const { items, fetchItems } = useItems();
  const { games, fetchGames, fetchGame, createGame, updateGame, deleteGame } = useGames();
  const { fetchNotifications, markRead, notifications, unreadCount } = useNotifications();
  const [view, setView] = useState<View>("lobby");
  const [loading, setLoading] = useState(true);
  const [playingGame, setPlayingGame] = useState<GameData | null>(null);
  // v1.1 (user report: "When you click 'play game' there's a long wait
  // (1/2 seconds) which players will not love at all"): the perceived
  // delay is the network call to fetchGame(game.id) that runs BEFORE
  // setPlayingGame mounts the GamePlayer (which has its own loading
  // screen). Show an INSTANT overlay the moment the user clicks Play so
  // they get feedback within ~1 frame, then the GameLoadingScreen takes
  // over once the data arrives.
  const [gameStarting, setGameStarting] = useState<GameData | null>(null);
  // WEBUILD MERGE: the DM system is deleted ("Delete DMs") - the DM
  // notification plumbing, the pending-chat state and the FriendsView
  // chat tab are gone. Friend requests / announcements still navigate.

  // ─── v13.11-style full-screen Test Play ───
  // 1.0.1: Test Play is a FULL-SCREEN game session again (the user asked for
  // "the old one (the full screen one)" back). testPlayEditorState saves the
  // studio's work-in-progress, isTestPlay marks the GamePlayer session, and
  // testPlayKey forces a fresh GamePlayer mount per session.
  const [testPlayEditorState, setTestPlayEditorState] = useState<any>(null);
  const [isTestPlay, setIsTestPlay] = useState(false);
  const [testPlayKey, setTestPlayKey] = useState(0);
  // WEBUILD MERGE (nav position): "top"/"bottom" render the WeBuild blue
  // header + horizontal nav button row; "left"/"right" restore the OLD
  // sidebar (logo plate + stacked nav buttons + user footer), Tk-styled.
  const [navPosition, setNavPosition] = useState<"left" | "right" | "top" | "bottom">("top");
  // v1.9.3: the one time welcome popup for brand new accounts (shown
  // right after signup, then never again on this device).
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  // ─── v13.9: published-game editing session ───
  // editGameId holds the id of the published game being edited in the studio
  // (set by Inventory ▸ Edit). While set, the studio loads that game and its
  // Publish/Save flows UPDATE it instead of creating a new game.
  const [editGameId, setEditGameId] = useState<string | null>(null);

  // Enter the studio, optionally to EDIT a published game (v13.9).
  // Passing null starts a normal session and clears any previous editing
  // label so Publish creates a NEW game again.
  const enterCreate = useCallback((gameId: string | null) => {
    if (!gameId) {
      useStudioStore.getState().setEditingPublishedGame(null);
      // v13.11 BASEPLATE FIX: a NORMAL studio session always starts from the
      // fresh default map. Before, whatever was left in the global studio
      // store from a PREVIOUS session (a published game opened with Edit, a
      // scene where you deleted the baseplate while testing, ...) survived
      // the exit, and because the store wasn't empty, the studio's boot
      // effect skipped addBaseplate() forever: "the baseplate doesn't spawn
      // anymore". Clearing here matches what the exit dialog already
      // promises ("your changes will be lost"), and the studio's boot effect
      // rebuilds baseplate + spawn + character on the fresh mount.
      useStudioStore.getState().clearProject();
      // Also drop any stale Test-Play snapshot, otherwise WeildCreateStudio
      // would restore it right after the clear and undo the fresh start.
      setTestPlayEditorState(null);
      setIsTestPlay(false);
    }
    setEditGameId(gameId);
    setView("create");
  }, []);

  // v7.1: shared Play handler for every surface that launches a game
  // (studio, lobby, inventory). PRE-ADDED games are embedded client-side
  // (studioState + game_mode baked into the bundle, no DB row), so
  // fetching them from the server by id 404s and the player gets dumped
  // straight back on the lobby - the "clicking Play kicks me out" bug.
  // They play the object as-is; normal games keep the exact existing
  // fetchGame flow (unchanged behavior for user-built games).
  // (user request) opts carries an invite's instanceId (join the friend's
  // exact session) + invitedBy (toast "your friend left" when they leave).
  const handlePlayGame = useCallback(async (game: GameData, opts?: { instanceId?: string; invitedBy?: string }) => {
    const isPreAdded = !!game.game_mode || (game.id || "").startsWith("preadded-");
    setGameStarting(game);
    const merge = (g: GameData): GameData => (opts && (opts.instanceId || opts.invitedBy))
      ? { ...g, instanceId: opts.instanceId ?? g.instanceId, invitedBy: opts.invitedBy ?? g.invitedBy }
      : g;
    if (isPreAdded) {
      setPlayingGame(merge(game));
      setGameStarting(null);
      return;
    }
    const full = await fetchGame(game.id);
    if (full) setPlayingGame(merge(full));
    setGameStarting(null);
  }, [fetchGame]);

  // ─── (user request) /play/<id> + /game/<id> hand-off ───
  // The info page stores the shared game's id in sessionStorage and
  // redirects here; as soon as the session is signed in, we start the game.
  useEffect(() => {
    if (!isLoggedIn || playingGame || view === "create") return;
    let id: string | null = null;
    try { id = sessionStorage.getItem("wb_play_game"); } catch {}
    if (!id) return;
    try { sessionStorage.removeItem("wb_play_game"); } catch {}
    (async () => {
      const known = games.find((g) => g.id === id);
      if (known) { void handlePlayGame(known); return; }
      const full = await fetchGame(id);
      if (full) void handlePlayGame(full);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn, playingGame, view]);

  const { toast } = useToast();
  const socketInstanceRef = useRef<Socket | null>(null);
  const [socket, setSocket] = useState<Socket | null>(null);

  // ─── Roadmap 2.5: client version gate ───
  // The Main Server's /version endpoint reports the latest + minimum
  // client versions. Below minimum = forced update screen; below
  // latest = dismissible banner. If the check can't reach the server
  // we FAIL OPEN - a version-check outage must never brick the client.
  const [versionGate, setVersionGate] = useState<"checking" | "ok" | "available" | "required" | "unreachable">("checking");
  const [latestVersion, setLatestVersion] = useState("");
  const [downloadUrl, setDownloadUrl] = useState("https://weildbuild.vercel.app");
  const [bannerDismissed, setBannerDismissed] = useState(false);

  // v1.11.1 LATENCY FIX: ONE /api/bootstrap round-trip replaces the
  // previous FIVE sequential round-trips on boot:
  //   - GET /version
  //   - GET /api/auth  (refreshUser)
  //   - GET /api/games
  //   - GET /api/items
  //   - GET /api/notifications?username=...
  // Each of those was a separate HTTPS handshake to Render + a separate
  // bridge queue cycle on the laptop (~2.5 s each on a warm bridge).
  // The bootstrap endpoint returns all of them in one response, and
  // the laptop runs the four DB reads in the same poll cycle. On a warm
  // bridge this cuts boot from ~12 s to ~3 s; on a cold Render from
  // ~50 s to ~30 s (the cold-start cost is unavoidable on the free
  // tier).
  //
  // The bootstrap action (lib/store.ts) gracefully falls back to the
  // legacy endpoints for any section whose `ok` flag is false, so a
  // partial bootstrap is non-destructive. If /api/bootstrap itself is
  // unavailable (older server), the action falls back to refreshUser()
  // and we still fire GET /version below as the legacy path did.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Fire the bootstrap call. It hydrates user + games + items +
      // notifications in the relevant stores, and returns the raw
      // response (with versionGate inside) so we don't need a second
      // /version round-trip.
      let boot: any = null;
      try {
        boot = await bootstrap();
      } catch (err) {
        // Bootstrap threw (network). Fall back to the legacy /version
        // fetch so the version gate at least tries to render, then bail.
        if (!cancelled) {
          setVersionGate("unreachable");
          notifyConnectionFailure(classifyConnectionError(err));
          setLoading(false);
        }
        return;
      }
      if (cancelled) return;

      // Apply the version gate from the bootstrap response. If the
      // bootstrap call fell back to refreshUser() (returned null), or
      // the versionGate slice is missing, fall back to GET /version.
      const vg = boot?.versionGate;
      if (vg && (vg.latest || vg.minimum || vg.downloadUrl)) {
        setLatestVersion(vg.latest || "");
        if (vg.downloadUrl) setDownloadUrl(vg.downloadUrl);
        const cmp = (a: string, b: string) => {
          const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
          for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
            const x = pa[i] || 0, y = pb[i] || 0;
            if (x < y) return -1;
            if (x > y) return 1;
          }
          return 0;
        };
        if (cmp(APP_VERSION, vg.minimum || "0.0.0") < 0) setVersionGate("required");
        else if (cmp(APP_VERSION, vg.latest || "0.0.0") < 0) setVersionGate("available");
        else setVersionGate("ok");
      } else {
        // Legacy fallback: server older than v1.11.1, or bootstrap
        // returned no version slice. Fire GET /version like the old boot.
        try {
          const res = await fetch(`${API_URL}/version`, { signal: AbortSignal.timeout(8000) });
          if (!res.ok) throw new Error(`status ${res.status}`);
          const data = await res.json();
          if (cancelled) return;
          setLatestVersion(data.latest || "");
          if (data.downloadUrl) setDownloadUrl(data.downloadUrl);
          const cmp = (a: string, b: string) => {
            const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
            for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
              const x = pa[i] || 0, y = pb[i] || 0;
              if (x < y) return -1;
              if (x > y) return 1;
            }
            return 0;
          };
          if (cmp(APP_VERSION, data.minimum || "0.0.0") < 0) setVersionGate("required");
          else if (cmp(APP_VERSION, data.latest || "0.0.0") < 0) setVersionGate("available");
          else setVersionGate("ok");
        } catch (err) {
          if (!cancelled) {
            setVersionGate("unreachable");
            notifyConnectionFailure(classifyConnectionError(err));
          }
        }
      }
      // Boot is done — hide the splash/loading screen. (The legacy
      // refreshUser().finally(setLoading(false)) used to do this from
      // the auth effect; with bootstrap we own the lifecycle here.)
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // v1.12: Boot the auto-update scheduler ONCE on first paint. This is
  // the "check once every time the app is opened" requirement: the
  // scheduler fires its first check immediately, then arms the calm
  // timer (2 min). Failures flip the scheduler to panic (1 min) and
  // back to calm on the next success; the user clicking "Not Now"
  // flips it to delayed (5 min, no prompt). The scheduler NEVER runs
  // more than one check at a time (its `busy` guard + AbortController).
  const updaterBoot = useUpdater((s) => s.boot);
  const updaterSetContext = useUpdater((s) => s.setContext);
  const updaterSetLaunchDone = useUpdater((s) => s.setLaunchDone);
  useEffect(() => {
    // boot() is idempotent (the store ignores a second call). The
    // launch flag is true until the first check resolves OR until
    // the user dismisses an install, so a brand-new version detected
    // at app open uses the "Install now only" (no Not Now) layout.
    updaterBoot(APP_VERSION, { launch: true });
    // After 8 s (longer than the typical first check) we leave launch
    // mode even if the check is still running — so a slow first check
    // doesn't lock the user into the "launch" prompt style forever.
    const t = setTimeout(() => updaterSetLaunchDone(), 8000);
    return () => clearTimeout(t);
  }, [updaterBoot, updaterSetLaunchDone]);

  // Feed the updater store the "is the user in a game / studio?"
  // context. The pop-up uses this to decide whether to show now or
  // hold (the spec: don't bother the player while they're playing or
  // editing). `playingGame` covers real games AND test-play; `view ===
  // "create"` is the studio editor.
  useEffect(() => {
    updaterSetContext({ inGame: !!playingGame, inStudio: view === "create" });
  }, [playingGame, view, updaterSetContext]);

  // Apply dark/light theme and animation settings to HTML element
  // v13.3: visual settings are DEVICE settings now (localStorage), not
  // server profile fields, zero server calls when toggling them. On the
  // very first load they are seeded from the user's server profile so an
  // existing user's theme carries over; after that they live locally.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const apply = () => {
      const s = loadVisualSettings(user?.visual_settings as any);
      applyVisualSettings(s);
      // WEBUILD MERGE: nav position from the DEVICE settings, updated live.
      const pos = s.sidebar_position;
      setNavPosition(pos === "left" || pos === "right" || pos === "bottom" ? pos : "top");
    };
    apply();
    window.addEventListener(VISUAL_SETTINGS_CHANGED, apply);
    return () => window.removeEventListener(VISUAL_SETTINGS_CHANGED, apply);
  }, [user?.visual_settings]);

  // v1.9.3: the welcome popup fires ONCE, right after signup. The
  // register flow left a flag in sessionStorage; consume it the first
  // moment we have the logged in user (plus a device level "already
  // welcomed" marker so a restored tab or a duplicated flag can never
  // show it twice).
  useEffect(() => {
    if (!isLoggedIn || !user) return;
    try {
      const pending = sessionStorage.getItem("wb_welcome_pending");
      if (pending !== user.username) return;
      sessionStorage.removeItem("wb_welcome_pending");
      const seenKey = `wb_welcomed_${user.username}`;
      if (localStorage.getItem(seenKey) === "1") return;
      localStorage.setItem(seenKey, "1");
      setWelcomeOpen(true); // eslint-disable-line react-hooks/set-state-in-effect
    } catch {}
  }, [isLoggedIn, user?.username]);

  // Fetch games & items only after login.
  // v1.11.1: bootstrap() already hydrated games/items/notifications on
  // the first boot effect. These effects now run as a FALLBACK only —
  // when bootstrap was unreachable (old server) or its games/items
  // slice failed. We detect that by checking whether the corresponding
  // store still has its initial empty state (length === 0 AND not
  // loading). On a successful bootstrap the stores are already
  // populated and these effects become no-ops.
  useEffect(() => {
    if (!isLoggedIn) return;
    const g = useGames.getState();
    const i = useItems.getState();
    if (g.games.length === 0 && !g.gamesLoading) fetchGames();
    if (i.items.length === 0 && !i.itemsLoading) fetchItems();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn]);

  // Lock body scroll when playing a game, allow scroll otherwise
  useEffect(() => {
    if (playingGame) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => { document.body.style.overflow = ""; };
  }, [playingGame]);

  useEffect(() => {
    if (!isLoggedIn || !user) return;
    // v1.11.1: same bootstrap fallback as the games/items effect above.
    // If bootstrap already populated notifications, skip the redundant
    // fetch. If bootstrap failed or didn't reach this section, the
    // store is empty and we fetch now.
    const n = useNotifications.getState();
    if (n.notifications.length === 0 && !n.loading) {
      fetchNotifications(user.username);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn, user?.username]);

  // ─── Session heartbeat: instant warnings / bans / sign-outs ───
  // Verifies the session and refreshes notifications every 20s, so a ban,
  // an admin session clear or a password change elsewhere lands on screen
  // WITHIN SECONDS - no app refresh needed (works even on pre-v1.4.7
  // servers). See hooks/use-session-heartbeat.ts.
  useSessionHeartbeat(isLoggedIn, user?.username, logout);

  // v1.0: a notification asked to go somewhere. The target can be a plain
  // view name (old shape) or { view, letter? }:
  //   • letter        -> open the announcement letter (no navigation)
  //   • while playing -> leave the game first (Test Play returns to the
  //     studio, a published game exits to the lobby), THEN switch views.
  // Before this fix, clicking a notification mid-game did NOTHING - now it
  // really brings you there. (WEBUILD MERGE: the chatWith DM target is gone.)
  useEffect(() => {
    const onNavigate = (e: Event) => {
      const detail = (e as CustomEvent<NavigateTarget | string>).detail;
      if (!detail) return;
      if (typeof detail !== "string") {
        if (detail.letter) { openLetter(detail.letter); return; }
        // (user request) a game invite click JOINS the invited game - leaving
        // any running game first, then launching it.
        if (detail.joinGame?.id) {
          setPlayingGame(null);
          setIsTestPlay(false);
          void handlePlayGame({ id: detail.joinGame.id, name: detail.joinGame.name } as GameData, { instanceId: detail.joinGame.instanceId, invitedBy: detail.joinGame.invitedBy });
          return;
        }
        if (detail.view) setView(detail.view as View);
      } else {
        setView(detail as View);
      }
    };
    window.addEventListener(NAVIGATE_EVENT, onNavigate);
    return () => window.removeEventListener(NAVIGATE_EVENT, onNavigate);
  }, [handlePlayGame]);

  useEffect(() => {
    if (isLoggedIn && !socketInstanceRef.current) {
      // ─── Connect to the official WeildBuild Realtime server ───
      // (server-config.ts - the URL is fixed, users cannot change it.)
      // Our session ticket (JWT) rides along in the handshake so the
      // server verifies who we are BEFORE accepting any events -
      // nobody can spoof someone else's username.
      const token = loadSessionToken();
      if (!token) {
        console.warn("[socket.io] no session ticket - skipping realtime connection");
        return;
      }
      const s = io(REALTIME_URL, {
        transports: ["websocket", "polling"],
        forceNew: true,
        reconnection: true,
        reconnectionAttempts: 10,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 10000,
        auth: { token },
      });
      socketInstanceRef.current = s;
      queueMicrotask(() => setSocket(s));
      if (user?.username) s.emit("user:online", { username: user.username });
      // Re-emit user:online on reconnect
      s.on("connect", () => {
        if (user?.username) s.emit("user:online", { username: user.username });
      });
      // Log connection errors so misconfigurations are visible in the console
      s.on("connect_error", (err) => {
        console.warn("[socket.io] connection error:", err.message);
      });
    }
    return () => {
      if (socketInstanceRef.current) { socketInstanceRef.current.disconnect(); socketInstanceRef.current = null; }
      setSocket(null);
    };
  }, [isLoggedIn]);

  useEffect(() => {
    if (!socket || !user) return;
    // v1.0 notification rework:
    //   • friend events do NOT raise their pop-ups here anymore. They feed
    //     the heartbeat's refresh (refreshNotificationsNow) so there is ONE
    //     settings-aware dispatch path - before, the socket handler AND the
    //     heartbeat BOTH popped the same friend request (double pop-up).
    //   • WEBUILD MERGE: the DM pop-up handler is deleted ("Delete DMs").
    //   • announcement:new is the instant WeildBuild Update push (server
    //     v1.9+): small toast + clickable letter, gated by the user's
    //     WeildBuild Updates + Toast Messages settings. The inbox copy
    //     always lands regardless.
    socket.on("friend:request", (_payload: { from?: string } | undefined) => {
      refreshNotificationsNow();
      refreshUser();
    });
    socket.on("friend:accepted", (_payload: { username?: string; friend?: string } | undefined) => {
      refreshNotificationsNow();
      refreshUser();
    });
    // (user request) "Invite friend" push: the recipient gets the standard
    // notification pop-up and joins the game when they click it.
    socket.on("game:invite", (payload: { from?: string; gameId?: string; gameName?: string; instanceId?: string } | undefined) => {
      const from = typeof payload?.from === "string" ? payload.from : "";
      const gameId = typeof payload?.gameId === "string" ? payload.gameId : "";
      const instanceId = typeof payload?.instanceId === "string" && payload.instanceId ? payload.instanceId : "";
      if (!from || !gameId) return;
      refreshNotificationsNow();
      const gameName = typeof payload?.gameName === "string" && payload.gameName ? payload.gameName : "a game";
      // (user request) carry the inviter's instanceId so the Join button drops
      // the recipient into the SAME session, + invitedBy for the left-toast.
      dispatchAppNotification({
        kind: "game_invite",
        title: `${from} invited you to play!`,
        body: gameName,
        from,
        joinGame: { id: gameId, name: gameName, instanceId: instanceId || undefined, invitedBy: from },
      });
    });
    // WEBUILD MERGE: no dm:new listener - DMs are removed.
    // WeildBuild Update letter (instant push; the inbox row arrives with
    // the same content). Muting here only hides the pop-up - the letter is
    // still in the inbox.
    socket.on("announcement:new", (payload: { title?: string; message?: string; from?: string; category?: string } | undefined) => {
      fetchNotifications(user.username);
      const message = typeof payload?.message === "string" ? payload.message : "";
      if (!message) return;
      const settings = {
        updates: user.notify_games !== false,
        toasts: user.notify_toasts !== false,
      };
      if (!settings.updates || !settings.toasts) return;
      const title = payload?.title || "WeildBuild Update";
      const letter: LetterPayload = {
        title,
        message,
        from: payload?.from || "WeildBuild Team",
        timestamp: new Date().toISOString(),
        // v1.9.3: the category the admin picked (WeildBuild Update,
        // Notice, custom text, ...). The letter shows it as its heading.
        category: payload?.category,
      };
      dispatchAppNotification({
        kind: "announcement",
        title,
        body: "Tap to read the letter.",
        from: payload?.from,
        letter,
      });
    });
    return () => {
      socket.off("friend:request");
      socket.off("friend:accepted");
      socket.off("game:invite");
      socket.off("announcement:new");
    };
  }, [socket, user, refreshUser, fetchNotifications]);

  // ─── Moderation: instant warning & ban pop-ups (v1.4.7 servers) ───
  // The server pushes these the MOMENT an admin acts. The pop-up itself
  // lives in the root layout (works on every screen); this handler feeds
  // it and performs the kick-out-of-any-game for bans.
  useEffect(() => {
    if (!socket || !user) return;
    socket.on("moderation:warning", (payload: { message?: string; from?: string } | undefined) => {
      dispatchModeration({
        kind: "warning",
        message: payload?.message,
        from: payload?.from,
        username: user.username,
      });
      fetchNotifications(user.username);
    });
    socket.on("moderation:banned", (payload: { reason?: string } | undefined) => {
      // Pop-up first (with the admin's reason), then kick out of any game,
      // then clean-logout: the session was deleted server-side anyway.
      dispatchModeration({
        kind: "banned",
        reason: payload?.reason,
        username: user.username,
      });
      dispatchForceHome();
      logout();
    });
    return () => { socket.off("moderation:warning"); socket.off("moderation:banned"); };
  }, [socket, user, logout, fetchNotifications]);

  // ─── Kick out of any game and go home ───
  // Fired by the ban pop-up AND the no-internet pop-up. Test Play exits
  // back into the studio (the work-in-progress survives); a real game
  // kicks all the way out to the home page.
  useEffect(() => {
    const onForceHome = () => {
      if (!playingGame) return;
      if (isTestPlay) {
        setPlayingGame(null);
        setView("create");
        setIsTestPlay(false);
      } else {
        setPlayingGame(null);
        setView("lobby");
      }
    };
    window.addEventListener(FORCE_HOME_EVENT, onForceHome);
    return () => window.removeEventListener(FORCE_HOME_EVENT, onForceHome);
  }, [playingGame, isTestPlay]);

  // ─── Instant "no internet" while playing ───
  // In-game traffic is websocket-only, so a dead connection used to show
  // nothing until the next HTTP call. When the realtime socket drops we
  // check the Main Server once (debounced): a real outage opens the
  // connection pop-up (and kicks us home) the moment it happens.
  useEffect(() => {
    if (!socket) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onDisconnect = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        checkMainServer().then((issue) => {
          if (issue) notifyConnectionFailure(issue);
        }).catch(() => {});
      }, 1500);
    };
    socket.on("disconnect", onDisconnect);
    return () => {
      if (timer) clearTimeout(timer);
      socket.off("disconnect", onDisconnect);
    };
  }, [socket]);

  if (loading || versionGate === "checking") {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: "var(--wb-bg-app, #f0f0f0)" }}>
        <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 2, ease: "linear" }}
          className="w-16 h-16 border-4 border-[#c9c9c9]" style={{ borderTopColor: "#4a86e8", borderRadius: "50%" }} />
      </div>
    );
  }

  // Forced update - full screen, cannot be dismissed. The user's client
  // is older than the server's minimum version (breaking change shipped).
  if (versionGate === "required") {
    return (
      <div className="min-h-screen flex items-center justify-center p-6" style={{ background: "var(--wb-bg-app, #f0f0f0)" }}>
        <div className="wb-card max-w-md w-full p-8 text-center">
          <div className="w-16 h-16 mx-auto mb-4 flex items-center justify-center" style={{ background: "#f0ad4e", border: "1px solid #c7811f" }}>
            <Rocket className="w-8 h-8 text-white" />
          </div>
          <h1 className="text-2xl font-bold mb-2" style={{ color: "var(--wb-text-primary)" }}>Update Required</h1>
          <p className="text-sm mb-1" style={{ color: "var(--wb-text-muted)" }}>You're on <span className="font-mono" style={{ color: "var(--wb-text-secondary)" }}>{APP_VERSION_DISPLAY}</span>, but WeildBuild now requires <span className="font-mono" style={{ color: "var(--wb-text-secondary)" }}>v{latestVersion || "a newer version"}</span> or newer.</p>
          <p className="text-xs mb-6" style={{ color: "var(--wb-text-muted)" }}>This update keeps everyone playing together on the same platform.</p>
          <a href={downloadUrl} target="_blank" rel="noopener noreferrer"
            className="wb-btn wb-btn-blue inline-flex items-center gap-2 px-6 py-3">
            <Download className="w-4 h-4" /> Download the latest WeildBuild
          </a>
        </div>
      </div>
    );
  }

  if (!isLoggedIn) return <LandingPage />;

  // WEBUILD MERGE: the navigation row, exactly like the WeBuild HTML lobby
  // (Lobby / Avatar / Notifications / ... as a row of Tk buttons under the
  // blue header). Shop/Inventory/Vote are deleted-or-hidden per the merge
  // spec: Shop is removed entirely, Inventory and Vote stay in the codebase
  // but have no nav entry. Admin only renders for admins. The
  // Notifications button shows the salmon unread count like the HTML does.
  // (user request) Profile + Friends are now categories INSIDE the Social
  // page, so they no longer have their own nav buttons.
  const navItems: { key: View; icon: any; label: string }[] = [
    { key: "lobby", icon: Home, label: "Lobby" },
    { key: "avatar", icon: Palette, label: "Avatar" },
    { key: "create", icon: Hammer, label: "Create" },
    { key: "social", icon: Users, label: "Social" },
    { key: "notifications", icon: Bell, label: "Notifications" },
    { key: "settings", icon: Settings, label: "Settings" },
    // v13.9: admin moderation panel, only for admins
    ...(user && (user.admin_role === "admin" || user.admin_role === "top_admin")
      ? [{ key: "admin" as View, icon: Shield, label: "Admin" }]
      : []),
  ];

  // (user request) the header shows the current page's name (Lobby / Social /
  // Avatar / ...) instead of "Welcome, <username>".
  const pageTitle = navItems.find((n) => n.key === view)?.label ?? "Lobby";

  const showSidebarChrome = !playingGame && view !== "create";

  // The WeBuild nav row: Tk buttons, the active one blue + bold, the
  // Notifications button turns salmon with the unread count - exactly how
  // the WeBuild HTML lobby nav behaves.
  const renderNavRow = () => (
    <nav className="hidden md:flex shrink-0 overflow-x-auto" style={{ padding: "8px 20px", gap: 5 }}>
      {navItems.map(({ key, icon: Icon, label }) => {
        const notifCount = key === "notifications" ? unreadCount : 0;
        return (
          <button key={key}
            onClick={() => { playClickSound(); if (key === "create") enterCreate(null); else setView(key); }}
            className={`wb-nav-btn ${view === key ? "wb-active" : ""} ${key === "notifications" && notifCount > 0 ? "wb-nav-attention" : ""}`}
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Icon className="w-4 h-4 shrink-0" />
            <span>{label}{key === "notifications" && notifCount > 0 ? ` (${notifCount > 9 ? "9+" : notifCount})` : ""}</span>
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="h-screen overflow-hidden flex flex-col wb-app-bg">
      {/* v7.1 pass 8: force LANDSCAPE on touch devices inside the app
          (home, studio, games). Landing + auth are NOT gated (portrait is
          permitted there). Clears the moment the user rotates sideways. */}
      <OrientationGate expected="landscape" />
      {/* v1.1: INSTANT loading overlay shown the moment the user clicks
          "Play Game" in the lobby / inventory. The fetch to load the full
          game data takes ~0.5-2s, during which nothing visible happened
          (the user reported this as "the long wait, players won't love
          it"). This overlay covers the gap until the GamePlayer's own
          GameLoadingScreen takes over. Fixed position + high z-index.
          WEBUILD MERGE: restyled to the Tk look (flat #f0f0f0, blue arc). */}
      {gameStarting && !playingGame && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'var(--wb-bg-app, #f0f0f0)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 16,
            color: 'var(--wb-text-primary, #1a1a1a)',
          }}
        >
          <div
            style={{
              width: 56,
              height: 56,
              border: '4px solid #c9c9c9',
              borderTopColor: '#4a86e8',
              borderRadius: '50%',
              animation: 'wb-instant-spin 0.8s linear infinite',
            }}
          />
          <p style={{ fontSize: 16, fontWeight: 700 }}>
            Loading {gameStarting.name || 'game'}...
          </p>
          <style>{`@keyframes wb-instant-spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      )}
      {/* v1.1: signing-out overlay. Same look as the game-starting overlay
          so the user sees consistent feedback for any ~1s server round
          trip. Fixed at the same z-index. WEBUILD MERGE: Tk restyle. */}
      {signingOut && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'var(--wb-bg-app, #f0f0f0)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 16,
            color: 'var(--wb-text-primary, #1a1a1a)',
          }}
        >
          <div
            style={{
              width: 56,
              height: 56,
              border: '4px solid #c9c9c9',
              borderTopColor: '#dc3545',
              borderRadius: '50%',
              animation: 'wb-instant-spin 0.8s linear infinite',
            }}
          />
          <p style={{ fontSize: 16, fontWeight: 700 }}>
            Signing out...
          </p>
          <style>{`@keyframes wb-instant-spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      )}
      {/* Optional update nudge - dismissible (roadmap 2.5). WEBUILD MERGE:
          Tk amber strip instead of the candy gradient. */}
      {versionGate === "available" && !bannerDismissed && !playingGame && view !== "create" && (
        <div className="w-full text-xs sm:text-sm px-4 py-2 flex items-center justify-center gap-3 z-40"
          style={{ background: "#f0ad4e", color: "#1a1a1a", borderBottom: "1px solid #c7811f" }}>
          <Sparkles className="w-4 h-4 shrink-0" />
          <span className="truncate font-bold">Update available - v{latestVersion} is out (you have {APP_VERSION_DISPLAY})!</span>
          <a href={downloadUrl} target="_blank" rel="noopener noreferrer"
            className="wb-btn wb-btn-blue inline-flex items-center gap-1 px-3 py-1 shrink-0">
            <Download className="w-3.5 h-3.5" /> Get it
          </a>
          <button onClick={() => setBannerDismissed(true)} className="p-1 shrink-0" style={{ color: "#1a1a1a" }} aria-label="Dismiss">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {/* WEBUILD MERGE: the old fixed desktop sidebar is GONE. The WeBuild
          look is the blue header bar + horizontal nav button row rendered
          in-flow inside the content column below (exactly like the WeBuild
          HTML lobby shell). */}

      {/* Main content area. The WeBuild chrome (blue header + nav row)
          renders in-flow inside this column, so no fixed-position padding
          is needed on desktop. Phones keep the fixed bottom nav, which the
          main area's own bottom padding accounts for. */}
      <div
        className={`flex-1 flex flex-col ${playingGame || view === 'create' ? 'min-h-0' : 'min-h-screen'} ${playingGame || view === 'create' ? 'overflow-hidden' : ''} ${showSidebarChrome && (navPosition === 'left' || navPosition === 'right') ? `wb-chrome-pad wb-pad-${navPosition}` : ''}`}
        style={{ '--wb-sidebar-w': '224px' } as React.CSSProperties}
      >
        {/* WEBUILD SHELL - hidden when in Create editor or playing a game.
            The WeBuild HTML lobby chrome: the blue header bar (Welcome,
            user / WeBuy balance / bell badge / Logout) followed by the row
            of Tk nav buttons. */}
        {showSidebarChrome && (
          <header
            className="wb-hblue shrink-0"
            style={{ minHeight: 60, padding: "0 20px", justifyContent: "space-between", gap: 10 }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, overflow: "hidden" }}>
              {/* (user request) the header shows the current PAGE NAME instead of "Welcome, user". */}
              <span style={{ fontSize: 19, fontWeight: "bold", padding: "0 10px", whiteSpace: "nowrap" }}>
                {pageTitle}
              </span>
              <span style={{ fontSize: 19, padding: "0 10px", whiteSpace: "nowrap" }}>
                WeBuy: {user?.webuy ?? 0}
              </span>
              {unreadCount > 0 && (
                <span className="wb-notif-badge" style={{ fontSize: 14, display: "inline-flex", alignItems: "center", gap: 4 }}>
                  {/* (user request) a real bell icon, not an emoji. */}
                  <Bell className="w-3.5 h-3.5" /> {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
              <DiscordIconButton />
              {/* (user request) a notifications icon next to the Discord one (by Logout).
                  Opens the Notifications page (same as the Notifications nav button). */}
              <button
                onClick={() => { playClickSound(); setView("notifications"); }}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-[#f0ad4e] transition-colors relative"
                aria-label="Open notifications"
                title="Notifications"
                data-testid="wb-header-notifications-btn"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 bg-[#ff6b6b] text-white text-[9px] font-bold rounded-full min-w-[14px] h-[14px] flex items-center justify-center px-0.5 border border-[#1a1a1a]">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </button>
              {/* v1.0 (r12): one-click signup for guest sessions. Ends the
                  guest session (deleted by design) and opens the register
                  form on the landing page via the wb_open_signup flag. */}
              {user?.is_guest && (
                <Button size="sm" className="wb-btn wb-btn-green"
                  onClick={() => { try { sessionStorage.setItem("wb_open_signup", "1"); } catch {} logout(); }}
                  title="Ends your guest session (everything in it is deleted) and opens the signup form"
                  data-testid="wb-guest-signup-btn">
                  <UserPlus className="w-4 h-4" /> Create Account
                </Button>
              )}
              {/* v1.9.3: the header sign out button asks for confirmation
                  first, exactly like the Settings one. */}
              <LogoutConfirmButton isGuest={!!user?.is_guest} onConfirm={handleLogout} variant="header" />
            </div>
          </header>
        )}
        {/* WEBUILD MERGE: left/right nav position - the OLD sidebar is
            back (logo plate, stacked nav buttons, user footer), restyled
            to the WeBuild Tk look. */}
        {showSidebarChrome && (navPosition === "left" || navPosition === "right") && (
          <aside
            className={`hidden md:flex fixed z-50 flex-col wb-chrome ${navPosition === "left" ? "left-0" : "right-0"}`}
            style={{
              top: 0,
              bottom: 0,
              width: 224,
              borderRight: navPosition === "left" ? "1px solid var(--wb-border)" : undefined,
              borderLeft: navPosition === "right" ? "1px solid var(--wb-border)" : undefined,
            }}
          >
            <div className="p-3 flex items-center justify-center" style={{ borderBottom: "1px solid var(--wb-border-subtle)" }}>
              <img src="/logos/text_logo_retro.png" alt="WeildBuild" className="h-9 w-auto max-w-full object-contain wb-pixel" />
            </div>
            <nav className="flex-1 py-2 px-1.5 space-y-1 overflow-y-auto wb-scroll">
              {navItems.map(({ key, icon: Icon, label }) => {
                const notifCount = key === "notifications" ? unreadCount : 0;
                return (
                  <button key={key}
                    onClick={() => { playClickSound(); if (key === "create") enterCreate(null); else setView(key); }}
                    className={`w-full flex items-center gap-3 px-3 py-2 wb-nav-btn ${view === key ? "wb-active" : ""} ${key === "notifications" && notifCount > 0 ? "wb-nav-attention" : ""}`}>
                    <Icon className="w-5 h-5 shrink-0" />
                    <span className="text-sm">{label}{key === "notifications" && notifCount > 0 ? ` (${notifCount > 9 ? "9+" : notifCount})` : ""}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-3 flex items-center gap-2" style={{ borderTop: "1px solid var(--wb-border-subtle)" }}>
              <AvatarIcon avatar={user!.avatar} size={28} />
              <p className="text-sm font-bold truncate" style={{ color: "var(--wb-text-primary)" }}>
                {user?.username}
              </p>
            </div>
          </aside>
        )}
        {showSidebarChrome && navPosition === "top" && renderNavRow()}

        <main className={`flex-1 min-h-0 ${playingGame || view === 'create' ? 'flex flex-col p-0 overflow-hidden' : 'px-5 pt-2.5 pb-24 md:pb-4 overflow-y-auto wb-scroll'} w-full`}>
          {playingGame ? (
            <GamePlayer key={`gameplayer_${isTestPlay ? 'testplay_' + testPlayKey : playingGame.id}`} game={playingGame} user={user!} socket={socket}
              onExit={() => {
                if (isTestPlay) {
                  // Back from a full-screen Test Play: return to the studio
                  // with the work-in-progress intact.
                  setPlayingGame(null);
                  setView("create");
                  setIsTestPlay(false);
                } else {
                  setPlayingGame(null);
                }
              }}
              isTestPlay={isTestPlay}
              onUpdateGame={(id, data) => updateGame(id, data)}
            />
          ) : view === "create" ? (
            <WeildCreateStudio user={user!} onCreateGame={createGame} onUpdateGame={(id, data) => updateGame(id, data)} editGameId={editGameId}
              onPlayGame={handlePlayGame}
              onExit={() => {
                // v13.9: leaving the studio ends any published-game edit session
                setEditGameId(null);
                useStudioStore.getState().setEditingPublishedGame(null);
                setView("lobby");
              }}
              savedState={testPlayEditorState}
              onTestPlay={(state) => {
                // 1.0.1: the full-screen Test Play launcher is back (v13.11
                // flow). Save the editor snapshot, flag the session, and hand
                // the GamePlayer a game built from the CURRENT studio state.
                setTestPlayEditorState(state);
                setIsTestPlay(true);
                setTestPlayKey(k => k + 1);
                const gameData = {
                  id: 'test-play',
                  name: state.name || 'Test Play',
                  description: state.description || '',
                  creator: state.creator || '',
                  public: false,
                  multiplayer: false,
                  plays: 0,
                  created: new Date().toISOString(),
                  last_update: new Date().toISOString(),
                  primitives: state.primitives || [],
                  spawn_point: state.spawn_point || [0, 3, 0],
                  sky_color_top: state.sky_color_top || [0.4, 0.6, 0.8],
                  sky_color_bottom: state.sky_color_bottom || [0.67, 0.8, 0.93],
                  baseplate_color: state.baseplate_color || [0.24, 0.4, 0.4],
                  baseplate_size: state.baseplate_size || 50,
                  max_players: state.max_players || 20,
                  ...state,
                } as GameData;
                setPlayingGame(gameData);
              }}
            />
          ) : (
            <AnimatePresence mode="wait">
              <motion.div key={view} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} transition={{ duration: 0.2 }}>
                {view === "lobby" && <LobbyView user={user!} games={games} onPlayGame={handlePlayGame} onCreateGame={createGame} onOpenCreate={() => enterCreate(null)} />}
                {view === "profile" && <ProfileView user={user!} onNavigate={setView} onUpdate={updateUser} />}
                {view === "avatar" && <AvatarView user={user!} items={items} onUpdate={async (u) => { await updateUser(u); toast({ title: "Avatar updated!" }); }} />}
                {view === "notifications" && <NotificationsView user={user!} notifications={notifications} unreadCount={unreadCount} onMarkRead={() => markRead(user!.username)} />}
                {view === "friends" && <FriendsView user={user!} socket={socket} onUpdate={async (u) => { await updateUser(u); }} />}
                {/* (user request) the SOCIAL page: Profile + Friends as two categories. */}
                {view === "social" && <SocialView user={user!} socket={socket} onNavigate={setView} onUpdate={async (u) => { await updateUser(u); }} />}
                {/* WEBUILD MERGE: the Shop view is DELETED (user spec) and
                    the Inventory + Vote views stay in the codebase but are
                    unreachable - no nav entry renders for them. */}
                {view === "inventory" && <InventoryView user={user!} items={items} games={games} onNavigate={setView} onPlayGame={handlePlayGame}
                  onEditGame={(game) => enterCreate(game.id)}
                  onDeleteGame={async (game) => {
                    const result = await deleteGame(game.id);
                    if (result.success) {
                      toast({ title: "Game deleted", description: `"${game.name || "Untitled"}" was permanently deleted.` });
                      return true;
                    }
                    toast({ title: "Delete failed", description: result.error, variant: "destructive" });
                    return false;
                  }} />}
                {view === "admin" && <AdminView user={user!} />}
                {view === "settings" && <SettingsView user={user!} onUpdate={async (u) => { try { await updateUser(u); toast({ title: "Settings saved!" }); } catch (e: any) { toast({ title: e.message || "Failed to save", variant: "destructive" }); } }} onLogout={handleLogout} />}
                {view === "vote" && <VoteView user={user!} />}
              </motion.div>
            </AnimatePresence>
          )}
        </main>
        {/* WEBUILD MERGE: desktop nav row at the BOTTOM (Nav Position
            setting) renders under the content, same Tk buttons. */}
        {showSidebarChrome && navPosition === "bottom" && renderNavRow()}
        {/* Mobile bottom navigation - same navItems as the desktop row, in
            the WeBuild Tk style: flat #f0f0f0 strip, active button blue. */}
        {showSidebarChrome && (
          <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50 pb-[env(safe-area-inset-bottom,0px)] wb-chrome" style={{ borderTop: "1px solid var(--wb-border)" }}>
            <div className="flex items-stretch h-14 px-1">
              {navItems.map(({ key, icon: Icon, label }) => {
                const notifCount = key === "notifications" ? unreadCount : 0;
                const active = view === key;
                return (
                  <button key={key} onClick={() => { playClickSound(); if (key === "create") enterCreate(null); else setView(key); }}
                    className="relative flex flex-col items-center justify-center gap-0.5 flex-1 min-w-0 py-1"
                    style={{
                      background: active ? "var(--wb-blue)" : "transparent",
                      color: active ? "#ffffff" : "var(--wb-text-secondary)",
                    }}>
                    <Icon className="w-5 h-5 shrink-0" />
                    <span style={{ fontSize: 10, fontWeight: active ? "bold" : "normal" }} className="whitespace-nowrap truncate w-full text-center">
                      {label}{key === "notifications" && notifCount > 0 ? ` (${notifCount > 9 ? "9+" : notifCount})` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>
        )}
        {/* v1.9.3: the one time welcome popup for brand new accounts */}
        <WelcomePopup open={welcomeOpen} username={user?.username || ""} onClose={() => setWelcomeOpen(false)} />
      </div>
    </div>
  );
}
