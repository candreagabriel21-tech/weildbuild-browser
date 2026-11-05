"use client";

import { useEffect, useState, useCallback, useRef, useMemo, Suspense } from "react";
import { io, Socket } from "socket.io-client";
import { motion, AnimatePresence } from "framer-motion";
import type { UserData, ItemData, GameData, AvatarData, PrimitiveData, NotificationData } from "@/lib/store";
import type { View } from "@/lib/store";
import { useAuth, useItems, useGames, useFriends, useNotifications, apiFetch, saveSessionToken, loadSessionToken } from "@/lib/store";
import { REALTIME_URL, API_URL, APP_VERSION, APP_VERSION_DISPLAY, mapSocketUrl } from "@/lib/server-config";
import { SIMPLE_MODE } from "@/lib/simple-mode";
import { loadVisualSettings, applyVisualSettings, VISUAL_SETTINGS_CHANGED } from "@/lib/visual-settings";
import { classifyConnectionError, notifyConnectionFailure, checkMainServer } from "@/lib/connection";
import { dispatchModeration, dispatchForceHome, FORCE_HOME_EVENT } from "@/lib/moderation";
import { dispatchAppNotification, NAVIGATE_EVENT, isDmChatActive, openLetter, type NavigateTarget, type LetterPayload } from "@/lib/notifications";
import { playClickSound } from "@/lib/sounds";
import { useSessionHeartbeat, refreshNotificationsNow } from "@/hooks/use-session-heartbeat";
import WeildCreateStudio from "@/components/WeildCreateStudio";
import { AdminView } from "@/components/app/AdminView";
import { OrientationGate } from "@/components/app/OrientationGate";
import { useStudioStore } from "@/lib/studio-store";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import {
  Gamepad2, ShoppingBag, User, Plus, Users, Play, Coins,
  Palette, Home, MessageCircle, Star, ChevronRight, Sparkles, Globe,
  Heart, Send, Eye, MousePointer2, Trash2, Box, Cylinder, Triangle,
  Move, RotateCcw, Settings, Bell, Search, UserPlus, UserMinus,
  Shield, Moon, Sun, Info, X, Check, RotateCw, Ban, Menu, Code,
  ArrowLeft, Volume2, VolumeX, Camera, Grid3X3, Wrench, Hammer,
  CircleDot, Diamond, Hexagon, Zap, Pencil,
  Copy, Lock, Unlock, EyeOff, Layers, Scissors, Maximize2, FlipHorizontal, Square,
  Skull, Flag, TrendingUp, DoorOpen, Flame, Waves, Clock, Hand, Keyboard, Wifi, GitBranch,
  Snowflake, CloudRain, CloudFog, Swords, Package, MapPin, Smartphone, ChevronDown, Download, Rocket,
  Vote
} from "lucide-react";

// ==================== EXTRACTED COMPONENTS ====================
import { AvatarIcon } from "@/components/app/AvatarComponents";
import { AuthScreen } from "@/components/app/AuthScreen";
import LandingPage from "@/components/landing/LandingPage";
import { DiscordIconButton } from "@/components/landing/DiscordWidget";
import { WebuyDisplay } from "@/components/app/WebuyDisplay";
import { ProfileView } from "@/components/app/ProfileView";
import { LobbyView } from "@/components/app/LobbyView";
import { AvatarView } from "@/components/app/AvatarView";
import { NotificationsView } from "@/components/app/NotificationsView";
import { FriendsView } from "@/components/app/FriendsView";
import { ShopView } from "@/components/app/ShopView";
import { InventoryView } from "@/components/app/InventoryView";
import { SettingsView } from "@/components/app/SettingsView";
import { VoteView } from "@/components/app/VoteView";
import { GamePlayer } from "@/components/app/GamePlayer";
import { WelcomePopup } from "@/components/app/WelcomePopup";
import { LogoutConfirmButton } from "@/components/app/LogoutConfirmButton";

// ==================== MAIN APP ====================
export default function WeildBuildApp() {
  const { user, isLoggedIn, login, register, logout, refreshUser, updateUser } = useAuth();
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
  const { items, fetchItems, buyItem } = useItems();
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
  // v1.0: clicking a DM notification asks to open that exact conversation.
  // FriendsView consumes it (switches to the Chat tab + loads the DMs),
  // then reports back so the value resets and the same chat can be
  // requested again later.
  const [pendingChatWith, setPendingChatWith] = useState<string | null>(null);
  // ─── v13.11-style full-screen Test Play ───
  // 1.0.1: Test Play is a FULL-SCREEN game session again (the user asked for
  // "the old one (the full screen one)" back). testPlayEditorState saves the
  // studio's work-in-progress, isTestPlay marks the GamePlayer session, and
  // testPlayKey forces a fresh GamePlayer mount per session.
  const [testPlayEditorState, setTestPlayEditorState] = useState<any>(null);
  const [isTestPlay, setIsTestPlay] = useState(false);
  const [testPlayKey, setTestPlayKey] = useState(0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // v1.9.3 FIX (Sidebar Position setting): the layout used to read the
  // position from user.visual_settings (the SERVER profile), but the
  // Settings page saves it to device localStorage (v13.3 change), so the
  // two never talked and the toggle did nothing. The position now comes
  // from the device settings and updates LIVE through the same event the
  // Settings page fires on every click.
  // v2.1: "top" is gone from the options (the top bar + page cards
  // overlapped it); a device still holding the old "top" value falls
  // back to the new default (left).
  const [sidebarPosition, setSidebarPosition] = useState<"right" | "left" | "top" | "bottom">("left");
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
  const handlePlayGame = useCallback(async (game: GameData) => {
    const isPreAdded = !!game.game_mode || (game.id || "").startsWith("preadded-");
    setGameStarting(game);
    if (isPreAdded) {
      setPlayingGame(game);
      setGameStarting(null);
      return;
    }
    const full = await fetchGame(game.id);
    if (full) setPlayingGame(full);
    setGameStarting(null);
  }, [fetchGame]);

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

  useEffect(() => {
    let cancelled = false;
    (async () => {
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
          // Tell the connection pop-up (mounted in layout.tsx) why the check failed
          notifyConnectionFailure(classifyConnectionError(err));
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => { refreshUser().finally(() => setLoading(false)); }, []);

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
      // v1.9.3: sidebar position from the DEVICE settings, updated live.
      // v2.1: "top" is a retired option, fall back to left.
      const pos = s.sidebar_position;
      setSidebarPosition(pos === "right" || pos === "left" || pos === "bottom" ? pos : "left");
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

  // Fetch games & items only after login
  useEffect(() => {
    if (isLoggedIn) {
      fetchGames();
      fetchItems();
    }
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
    if (isLoggedIn && user) fetchNotifications(user.username);
  }, [isLoggedIn, user?.username]);

  // ─── Session heartbeat: instant warnings / bans / sign-outs ───
  // Verifies the session and refreshes notifications every 20s, so a ban,
  // an admin session clear or a password change elsewhere lands on screen
  // WITHIN SECONDS - no app refresh needed (works even on pre-v1.4.7
  // servers). See hooks/use-session-heartbeat.ts.
  useSessionHeartbeat(isLoggedIn, user?.username, logout);

  // v1.0: a notification asked to go somewhere. The target can be a plain
  // view name (old shape) or { view, chatWith?, letter? }:
  //   • letter        -> open the announcement letter (no navigation)
  //   • chatWith      -> open that friend's DM conversation in FriendsView
  //   • while playing -> leave the game first (Test Play returns to the
  //     studio, a published game exits to the lobby), THEN switch views.
  // Before this fix, clicking a notification mid-game did NOTHING - now it
  // really brings you there.
  useEffect(() => {
    const onNavigate = (e: Event) => {
      const detail = (e as CustomEvent<NavigateTarget | string>).detail;
      if (!detail) return;
      if (typeof detail !== "string") {
        if (detail.letter) { openLetter(detail.letter); return; }
        if (detail.chatWith) setPendingChatWith(detail.chatWith);
        if (detail.view) setView(detail.view as View);
      } else {
        setView(detail as View);
      }
    };
    window.addEventListener(NAVIGATE_EVENT, onNavigate);
    return () => window.removeEventListener(NAVIGATE_EVENT, onNavigate);
  }, []);

  // Leaving a game because a notification was clicked: same exits the
  // Leave button uses, so nothing is left in a weird state.
  useEffect(() => {
    if (!pendingChatWith) return;
    if (playingGame) {
      if (isTestPlay) {
        setPlayingGame(null);
        setIsTestPlay(false);
        setView("create");
      } else {
        setPlayingGame(null);
      }
    }
  }, [pendingChatWith, playingGame, isTestPlay]);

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
    //   • DM pop-ups are raised here (DMs create no notification rows) but
    //     are SUPPRESSED while you are actively reading that person's chat -
    //     the conversation just refreshes in place (FriendsView handles it).
    //     DM pop-ups ignore the Toast Messages switch on purpose (the user
    //     wants DMs to always pop); everything else can be muted in Settings.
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
    // New DM: the sender's client emits dm:new after the HTTP send; the
    // recipient gets the tiny pop-up + OS notification here (unless they
    // are reading that very chat). FriendsView separately refreshes the
    // conversation if that chat is open.
    socket.on("dm:new", (payload: { from?: string; to?: string } | undefined) => {
      if (payload?.from && isDmChatActive(payload.from)) {
        // Actively texting this person: no pop-up, the chat itself updates.
        return;
      }
      dispatchAppNotification({
        kind: "dm",
        title: payload?.from ? `New message from ${payload.from}` : "New message",
        body: "Tap to open chat and reply.",
        from: payload?.from,
        view: "friends",
        chatWith: payload?.from,
      });
    });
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
      socket.off("dm:new");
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
      <div className="min-h-screen flex items-center justify-center" style={{ background: `linear-gradient(to bottom right, var(--wb-bg-app), var(--wb-bg-app-via), var(--wb-bg-app-to))` }}>
        <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 2, ease: "linear" }}
          className="w-16 h-16 border-4 border-indigo-400 border-t-transparent rounded-full" />
      </div>
    );
  }

  // Forced update - full screen, cannot be dismissed. The user's client
  // is older than the server's minimum version (breaking change shipped).
  if (versionGate === "required") {
    return (
      <div className="min-h-screen flex items-center justify-center p-6" style={{ background: `linear-gradient(to bottom right, var(--wb-bg-app), var(--wb-bg-app-via), var(--wb-bg-app-to))` }}>
        <div className="max-w-md w-full bg-slate-900/80 backdrop-blur-xl border border-slate-700 rounded-2xl p-8 text-center">
          <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-amber-500/20 flex items-center justify-center">
            <Rocket className="w-8 h-8 text-amber-400" />
          </div>
          <h1 className="text-2xl font-bold text-white mb-2">Update Required</h1>
          <p className="text-slate-400 text-sm mb-1">You're on <span className="text-slate-200 font-mono">{APP_VERSION_DISPLAY}</span>, but WeildBuild now requires <span className="text-slate-200 font-mono">v{latestVersion || "a newer version"}</span> or newer.</p>
          <p className="text-slate-500 text-xs mb-6">This update keeps everyone playing together on the same platform.</p>
          <a href={downloadUrl} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-6 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-xl transition-colors">
            <Download className="w-4 h-4" /> Download the latest WeildBuild
          </a>
        </div>
      </div>
    );
  }

  if (!isLoggedIn) return <LandingPage />;

  const sidebarItems: { key: View; icon: any; label: string; badge?: number }[] = [
    { key: "lobby", icon: Home, label: "Home" },
    { key: "profile", icon: User, label: "Profile" },
    { key: "avatar", icon: Palette, label: "Avatar" },
    { key: "create", icon: Hammer, label: "Create" },
    // SIMPLE MODE: the shop, inventory and vote pages are shelved for
    // now, the sidebar entries simply don't render. Flip SIMPLE_MODE
    // back to false (src/lib/simple-mode.ts) to restore them.
    ...(SIMPLE_MODE ? [] : [
      { key: "shop", icon: ShoppingBag, label: "Shop" },
      { key: "inventory", icon: Package, label: "Inventory" },
    ] as { key: View; icon: any; label: string; badge?: number }[]),
    { key: "friends", icon: Users, label: "Friends" },
    { key: "settings", icon: Settings, label: "Settings" },
    // v1.0.1: the Vote page - view and vote on admin update ideas
    // (anonymous Yes/No thumbs). Sits right under Settings.
    ...(SIMPLE_MODE ? [] : [
      { key: "vote", icon: Vote, label: "Vote" },
    ] as { key: View; icon: any; label: string; badge?: number }[]),
    // v13.9: admin moderation panel, only for admins
    ...(user && (user.admin_role === "admin" || user.admin_role === "top_admin")
      ? [{ key: "admin" as View, icon: Shield, label: "Admin" }]
      : []),
  ];

  // 1.0.3: on phones (< md) the desktop sidebar is HIDDEN (see the
  // aside below + .wb-chrome-pad in globals.css) - the bottom navigation bar
  // takes over. Before, the fixed 224px sidebar rendered on 390px screens
  // too, squeezing the content into an unusable ~160px column.
  const isHorizontalSidebar = sidebarPosition === "top" || sidebarPosition === "bottom";
  const sidebarW = sidebarCollapsed ? 64 : 224; // w-16 = 64px, w-56 = 224px
  const sidebarH = sidebarCollapsed ? 48 : 56; // h-12 = 48px, h-14 = 56px
  const showSidebarChrome = !playingGame && view !== "create";

  return (
    <div className={`${view === 'create' || playingGame ? 'h-screen' : 'min-h-screen'} flex flex-col ${view === 'create' || playingGame ? '' : 'wb-app-bg'}`} style={{ background: view === 'create' ? '#020617' : undefined }}>
      {/* v7.1 pass 8: force LANDSCAPE on touch devices inside the app
          (home, studio, games). Landing + auth are NOT gated (portrait is
          permitted there). Clears the moment the user rotates sideways. */}
      <OrientationGate expected="landscape" />
      {/* v1.1: INSTANT loading overlay shown the moment the user clicks
          "Play Game" in the lobby / inventory. The fetch to load the full
          game data takes ~0.5-2s, during which nothing visible happened
          (the user reported this as "the long wait, players won't love
          it"). This overlay covers the gap until the GamePlayer's own
          GameLoadingScreen takes over. Fixed position + high z-index so
          it sits above the sidebar, header, and any popups. */}
      {gameStarting && !playingGame && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: '#100d33',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 16,
            color: '#fff',
          }}
        >
          <div
            style={{
              width: 56,
              height: 56,
              border: '4px solid rgba(255,255,255,0.12)',
              borderTopColor: '#ffd75e',
              borderRadius: '50%',
              animation: 'wb-instant-spin 0.8s linear infinite',
            }}
          />
          <p style={{ fontSize: 16, fontWeight: 700, color: '#ffd75e', textShadow: '0 2px 0 #060417' }}>
            Loading {gameStarting.name || 'game'}...
          </p>
          <style>{`@keyframes wb-instant-spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      )}
      {/* v1.1: signing-out overlay. Same look as the game-starting overlay
          so the user sees consistent feedback for any ~1s server round
          trip. Fixed at the same z-index so it sits above the sidebar /
          Settings / header. */}
      {signingOut && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: '#100d33',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 16,
            color: '#fff',
          }}
        >
          <div
            style={{
              width: 56,
              height: 56,
              border: '4px solid rgba(255,255,255,0.12)',
              borderTopColor: '#ff9a8a',
              borderRadius: '50%',
              animation: 'wb-instant-spin 0.8s linear infinite',
            }}
          />
          <p style={{ fontSize: 16, fontWeight: 700, color: '#ff9a8a', textShadow: '0 2px 0 #060417' }}>
            Signing out...
          </p>
          <style>{`@keyframes wb-instant-spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      )}
      {/* Optional update nudge - dismissible (roadmap 2.5) */}
      {versionGate === "available" && !bannerDismissed && !playingGame && view !== "create" && (
        <div className="w-full bg-gradient-to-r from-amber-300 to-yellow-400 text-[#241e63] border-b-[3px] border-[#241e63] text-xs sm:text-sm px-4 py-2 flex items-center justify-center gap-3 z-40">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span className="truncate font-bold">Update available - v{latestVersion} is out (you have {APP_VERSION_DISPLAY})!</span>
          <a href={downloadUrl} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-3 py-1 bg-[#241e63] text-white hover:bg-[#3a3390] rounded-lg font-bold border-2 border-[#241e63] shadow-[0_2px_0_rgba(36,30,99,0.4)] transition-colors shrink-0">
            <Download className="w-3.5 h-3.5" /> Get it
          </a>
          <button onClick={() => setBannerDismissed(true)} className="p-1 hover:bg-black/10 rounded-full shrink-0" aria-label="Dismiss">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {/* Sidebar - hidden when in Create editor or playing a game.
          1.0.3: also hidden on phones (below md) - the bottom nav handles
          navigation there; the sidebar + its content padding were sized
          for desktop and made small screens unplayable. */}
      {showSidebarChrome && (
        <aside
          className={`hidden md:flex fixed z-50 transition-all duration-300 ease-in-out wb-chrome ${isHorizontalSidebar ? 'flex-row items-center' : 'flex-col'}`}
          style={{
            // Position & size based on sidebar position
            ...(isHorizontalSidebar
              ? {
                  top: sidebarPosition === 'top' ? 0 : undefined,
                  bottom: sidebarPosition === 'bottom' ? 0 : undefined,
                  left: 0,
                  right: 0,
                  height: sidebarH,
                  width: '100%',
                  borderBottom: sidebarPosition === 'top' ? '3px solid #241e63' : undefined,
                  boxShadow: sidebarPosition === 'bottom' ? '0 -4px 0 rgba(36,30,99,0.35)' : undefined,
                  borderTop: sidebarPosition === 'bottom' ? '3px solid #241e63' : undefined,
                }
              : {
                  top: 0,
                  bottom: 0,
                  left: sidebarPosition === 'left' ? 0 : undefined,
                  right: sidebarPosition === 'right' ? 0 : undefined,
                  width: sidebarW,
                  height: '100%',
                  borderRight: sidebarPosition === 'left' ? '3px solid #241e63' : undefined,
                  boxShadow: sidebarPosition === 'left' ? '4px 0 0 rgba(36,30,99,0.35)' : undefined,
                  borderLeft: sidebarPosition === 'right' ? '3px solid #241e63' : undefined,
                }),
          }}
        >
          <div className={`${isHorizontalSidebar ? "px-3 flex items-center gap-2 h-full" : "p-3 flex items-center gap-2 border-b-2 border-black/25"}`} style={{ transition: 'all 0.3s ease-in-out' }}>
            {!sidebarCollapsed && (
              <>
                {/* v2.0.1: the text logo got its full-width plate back and
                    grew to h-9 (user request: "longer and larger") - the
                    wordmark is ~4.5:1, so at 36px tall it spans ~160px of
                    the 224px sidebar. The square icon logo stays gone; the
                    pixel wordmark carries the brand on its own. */}
                {!isHorizontalSidebar && (
                  <div className="flex-1 min-w-0 flex justify-center">
                    <div className="w-full flex items-center justify-center bg-white rounded-lg px-2 py-1.5 border-2 border-[#241e63] shadow-[0_2px_0_#241e63] overflow-hidden">
                      <img src="/logos/text_logo_retro.png" alt="WeildBuild" className="h-9 w-auto max-w-full object-contain wb-pixel" />
                    </div>
                  </div>
                )}
              </>
            )}
            <button onClick={() => setSidebarCollapsed(!sidebarCollapsed)} className={`${isHorizontalSidebar ? "" : "ml-auto"} p-1.5 rounded-lg hover:bg-black/20 text-white/80`}>
              <Menu className="w-4 h-4" />
            </button>
          </div>
          {!isHorizontalSidebar && (
          <nav className="flex-1 py-2 space-y-1 px-1.5 overflow-y-auto" style={{ transition: 'opacity 0.2s ease' }}>
            {sidebarItems.map(({ key, icon: Icon, label, badge }) => (
              <button key={key} onClick={() => { playClickSound(); if (key === "create") enterCreate(null); else setView(key); }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 wb-nav-btn ${view === key ? "wb-active" : ""}`}>
                <Icon className="w-5 h-5 shrink-0" />
                {!sidebarCollapsed && <span className="text-sm font-bold">{label}</span>}
                {!sidebarCollapsed && badge && badge > 0 && (
                  <span className="ml-auto bg-[#ff5c9e] text-white text-[9px] font-bold rounded-full w-4 h-4 flex items-center justify-center border border-[#241e63]">
                    {badge > 9 ? "9+" : badge}
                  </span>
                )}
              </button>
            ))}
          </nav>
          )}
          {isHorizontalSidebar && (
            <nav className="flex items-center gap-1 px-1 h-full overflow-x-auto" style={{ transition: 'opacity 0.2s ease' }}>
              {sidebarItems.map(({ key, icon: Icon, label }) => (
                <button key={key} onClick={() => { playClickSound(); if (key === "create") enterCreate(null); else setView(key); }}
                  className={`flex items-center gap-1.5 px-2.5 py-1 wb-nav-btn whitespace-nowrap ${view === key ? "wb-active" : ""}`}>
                  <Icon className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span className="text-xs font-bold">{label}</span>}
                </button>
              ))}
            </nav>
          )}
          {!isHorizontalSidebar && (
          <div className="p-3 border-t-2 border-black/25" style={{ transition: 'opacity 0.2s ease' }}>
            <div className="flex items-center gap-2">
              <AvatarIcon avatar={user!.avatar} size={28} />
              {!sidebarCollapsed && (
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-white truncate flex items-center gap-1.5">
                    {user?.username}
                    {user?.is_guest && (
                      <Badge className="bg-white/25 text-white border-white/50 text-[9px] px-1.5 py-0 shrink-0">Guest</Badge>
                    )}
                  </p>
                  {/* SIMPLE MODE: wallet balance line hidden. */}
                  {!SIMPLE_MODE && (
                    <div className="flex items-center gap-1">
                      <Coins className="w-3 h-3 text-amber-400" />
                      <span className="text-xs text-amber-300">{user?.webuy ?? 0}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          )}
        </aside>
      )}

      {/* Main content area - padded to account for fixed sidebar.
          1.0.3: the padding is applied via .wb-chrome-pad (globals.css),
          which is a no-op below md - so phones get the FULL screen width. */}
      <div
        className={`flex-1 flex flex-col ${playingGame || view === 'create' ? 'min-h-0' : 'min-h-screen'} ${playingGame || view === 'create' ? 'overflow-hidden' : ''} ${showSidebarChrome ? `wb-chrome-pad wb-pad-${sidebarPosition}` : ''}`}
        style={{
          '--wb-sidebar-w': `${sidebarW}px`,
          '--wb-sidebar-h': `${sidebarH}px`,
          transition: 'padding 0.3s ease-in-out',
        } as React.CSSProperties}
      >
        {/* Top bar - hidden when in Create editor or playing a game */}
        {!playingGame && view !== 'create' && <header className="sticky top-0 z-50 shrink-0" style={{ background: "var(--wb-bg-header)", backdropFilter: "blur(8px)", WebkitBackdropFilter: "blur(8px)", borderBottom: "3px solid var(--wb-ink)", boxShadow: "0 3px 0 rgba(36,30,99,0.12)" }}>
          <div className="px-4 h-12 flex items-center justify-between">
            <div className="flex items-center gap-3">
              {playingGame && (
                <Button variant="ghost" size="sm" onClick={() => setPlayingGame(null)} className="text-[var(--wb-text-secondary)] hover:text-[var(--wb-text-primary)] gap-1">
                  <ArrowLeft className="w-4 h-4" /> Leave
                </Button>
              )}
              {!playingGame && (
                <h2 className="wb-title text-lg capitalize flex items-center gap-2">
                  <span className="inline-block w-2.5 h-2.5 rounded-full bg-gradient-to-br from-[#5865F2] to-[#FF5C9E] border-2 border-[var(--wb-ink)]" />
                  {view}
                </h2>
              )}
            </div>
            <div className="flex items-center gap-2">
              {/* SIMPLE MODE: the WeBuy wallet chip is hidden from the
                  top bar (currency still works server-side). */}
              {!SIMPLE_MODE && <WebuyDisplay amount={user?.webuy ?? 0} variant="compact" />}
              {/* Discord button */}
              <DiscordIconButton />
              {/* Notifications in top bar */}
              <button onClick={() => { playClickSound(); setView("notifications"); }} className="relative p-1.5 rounded-lg hover:bg-[var(--wb-bg-hover)] text-[var(--wb-text-secondary)] hover:text-[var(--wb-text-primary)] transition-colors">
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 bg-[#ff5c9e] text-white text-[8px] font-bold rounded-full w-3.5 h-3.5 flex items-center justify-center border border-[var(--wb-ink)]">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </button>
              {/* v1.0 (r12): one-click signup for guest sessions. Ends the
                  guest session (deleted by design) and opens the register
                  form on the landing page via the wb_open_signup flag. */}
              {user?.is_guest && !playingGame && (
                <Button size="sm" className="wb-btn wb-btn-green h-8"
                  onClick={() => { try { sessionStorage.setItem("wb_open_signup", "1"); } catch {} logout(); }}
                  title="Ends your guest session (everything in it is deleted) and opens the signup form"
                  data-testid="wb-guest-signup-btn">
                  <UserPlus className="w-4 h-4 mr-1.5" /> Create Account
                </Button>
              )}
              {/* v1.9.3: the top bar sign out button asks for confirmation
                  first, exactly like the Settings one. */}
              {!playingGame && (
                <LogoutConfirmButton isGuest={!!user?.is_guest} onConfirm={handleLogout} variant="icon" />
              )}
            </div>
          </div>
        </header>}

        <main className={`flex-1 ${playingGame || view === 'create' ? 'flex flex-col p-0 overflow-hidden min-h-0' : 'px-4 pt-6 pb-24 md:pb-6 max-w-6xl mx-auto overflow-y-auto wb-scroll'} w-full`}>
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
                {view === "friends" && <FriendsView user={user!} socket={socket} onUpdate={async (u) => { await updateUser(u); }} openChatWith={pendingChatWith} onChatOpened={() => setPendingChatWith(null)} />}
                {view === "shop" && <ShopView user={user!} items={items} onBuy={async (itemId) => {
                  const result = await buyItem(itemId);
                  if (result.success) { toast({ title: "Item purchased!", description: "Check your inventory" }); await refreshUser(); }
                  else toast({ title: "Purchase failed", description: result.error, variant: "destructive" });
                }} />}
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
        {/* Mobile Bottom Navigation (v7.1 pass 9: derives from the SAME
            sidebarItems list as the desktop rail, so every button the
            desktop shows - Avatar, Settings, Admin, etc. - is reachable on
            phones too. Buttons now spread evenly across the FULL bar width
            (flex-1 each) instead of clumping at the left with a scroll rail;
            the app is landscape on phones, so there is room for all of them). */}
        {!playingGame && view !== "create" && (
          <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50 pb-[env(safe-area-inset-bottom,0px)] wb-chrome" style={{ borderTop: "3px solid #241e63", boxShadow: "0 -3px 0 rgba(36,30,99,0.25)" }}>
            <div className="flex items-stretch h-14 px-1">
              {sidebarItems.map(({ key, icon: Icon, label, badge }) => (
                <button key={key} onClick={() => { playClickSound(); if (key === "create") enterCreate(null); else setView(key); }}
                  className={`relative flex flex-col items-center justify-center gap-0.5 flex-1 min-w-0 py-1 transition-colors ${
                    view === key ? "text-[#ffd75e]" : "text-white/70"}`}>
                  <Icon className="w-5 h-5 shrink-0" />
                  <span className="text-[10px] font-bold whitespace-nowrap truncate w-full text-center">{label}</span>
                  {!!badge && (
                    <span className="absolute top-0 right-0.5 min-w-[14px] h-[14px] px-1 rounded-full bg-[#ff5e5e] text-white text-[9px] font-bold flex items-center justify-center">{badge}</span>
                  )}
                </button>
              ))}
            </div>
          </nav>
        )}
        {/* v1.9.3: the one time welcome popup for brand new accounts */}
        <WelcomePopup open={welcomeOpen} username={user?.username || ""} onClose={() => setWelcomeOpen(false)} />
      </div>
    </div>
  );
}
