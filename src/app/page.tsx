"use client";

import { useEffect, useState, useCallback, useRef, useMemo, Suspense } from "react";
import { io, Socket } from "socket.io-client";
import { motion, AnimatePresence } from "framer-motion";
import NextImage from "next/image";
import type { UserData, ItemData, GameData, AvatarData, PrimitiveData, NotificationData } from "@/lib/store";
import type { View } from "@/lib/store";
import { useAuth, useItems, useGames, useFriends, useNotifications, apiFetch, saveSessionToken, loadSessionToken } from "@/lib/store";
import { REALTIME_URL, API_URL, APP_VERSION, APP_VERSION_DISPLAY } from "@/lib/server-config";
import { loadVisualSettings, applyVisualSettings, VISUAL_SETTINGS_CHANGED } from "@/lib/visual-settings";
import { classifyConnectionError, notifyConnectionFailure, checkMainServer } from "@/lib/connection";
import { dispatchModeration, dispatchForceHome, FORCE_HOME_EVENT } from "@/lib/moderation";
import { dispatchAppNotification, NAVIGATE_EVENT, isDmChatActive, openLetter, type NavigateTarget, type LetterPayload } from "@/lib/notifications";
import { useSessionHeartbeat, refreshNotificationsNow } from "@/hooks/use-session-heartbeat";
import WeildCreateStudio from "@/components/WeildCreateStudio";
import { AdminView } from "@/components/app/AdminView";
import { useStudioStore } from "@/lib/studio-store";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import {
  Gamepad2, ShoppingBag, User, LogOut, Plus, Users, Play, Coins,
  Palette, Home, MessageCircle, Star, ChevronRight, Sparkles, Globe,
  Heart, Send, Eye, MousePointer2, Trash2, Box, Cylinder, Triangle,
  Move, RotateCcw, Settings, Bell, Search, UserPlus, UserMinus,
  Shield, Moon, Sun, Info, X, Check, RotateCw, Ban, Menu, Code,
  ArrowLeft, Volume2, VolumeX, Camera, Grid3X3, Wrench, Hammer,
  CircleDot, Diamond, Hexagon, Zap, Pencil, Vote,
  Copy, Lock, Unlock, EyeOff, Layers, Scissors, Maximize2, FlipHorizontal, Square,
  Skull, Flag, TrendingUp, DoorOpen, Flame, Waves, Clock, Hand, Keyboard, Wifi, GitBranch,
  Snowflake, CloudRain, CloudFog, Swords, Package, MapPin, Smartphone, ChevronDown, Download, Rocket,
  Ghost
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
import { VotesView } from "@/components/app/VotesView";
import { GamePlayer } from "@/components/app/GamePlayer";

// ==================== MAIN APP ====================
export default function WeildBuildApp() {
  const { user, isLoggedIn, login, register, logout, refreshUser, updateUser, guestUser, isGuest, exitGuest } = useAuth();
  // r12 GUEST MODE: the app runs either on a real account (user) or on the
  // local guest session (guestUser). Everything below renders for whichever
  // is active; server-write actions check isGuest and show a sign-up prompt
  // instead of failing with a 401.
  const activeUser = user ?? guestUser;
  const appActive = isLoggedIn || isGuest;
  const { items, fetchItems, buyItem } = useItems();
  const { games, fetchGames, fetchGame, createGame, updateGame, deleteGame } = useGames();
  const { fetchNotifications, markRead, notifications, unreadCount } = useNotifications();
  const [view, setView] = useState<View>("lobby");
  const [loading, setLoading] = useState(true);
  const [playingGame, setPlayingGame] = useState<GameData | null>(null);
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
  // ─── v13.9: published-game editing session ───
  // editGameId holds the id of the published game being edited in the studio
  // (set by Inventory ▸ Edit). While set, the studio loads that game and its
  // Publish/Save flows UPDATE it instead of creating a new game.
  const [editGameId, setEditGameId] = useState<string | null>(null);

  // Enter the studio — optionally to EDIT a published game (v13.9).
  // Passing null starts a normal session and clears any previous editing
  // label so Publish creates a NEW game again.
  const enterCreate = useCallback((gameId: string | null) => {
    if (!gameId) {
      useStudioStore.getState().setEditingPublishedGame(null);
      // v13.11 BASEPLATE FIX: a NORMAL studio session always starts from the
      // fresh default map. Before, whatever was left in the global studio
      // store from a PREVIOUS session (a published game opened with Edit, a
      // scene where you deleted the baseplate while testing, ...) survived
      // the exit — and because the store wasn't empty, the studio's boot
      // effect skipped addBaseplate() forever: "the baseplate doesn't spawn
      // anymore". Clearing here matches what the exit dialog already
      // promises ("your changes will be lost"), and the studio's boot effect
      // rebuilds baseplate + spawn + character on the fresh mount.
      useStudioStore.getState().clearProject();
      // Also drop any stale Test-Play snapshot — otherwise WeildCreateStudio
      // would restore it right after the clear and undo the fresh start.
      setTestPlayEditorState(null);
      setIsTestPlay(false);
    }
    setEditGameId(gameId);
    setView("create");
  }, []);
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
  // server profile fields — zero server calls when toggling them. On the
  // very first load they are seeded from the user's server profile so an
  // existing user's theme carries over; after that they live locally.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const apply = () => {
      const s = loadVisualSettings(user?.visual_settings as any);
      applyVisualSettings(s);
    };
    apply();
    window.addEventListener(VISUAL_SETTINGS_CHANGED, apply);
    return () => window.removeEventListener(VISUAL_SETTINGS_CHANGED, apply);
  }, [user?.visual_settings]);

  // Fetch games & items after login — and for guests too (both lists are
  // public server endpoints; guests just can't WRITE anything).
  useEffect(() => {
    if (isLoggedIn || isGuest) {
      fetchGames();
      fetchItems();
    }
  }, [isLoggedIn, isGuest]);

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
    socket.on("announcement:new", (payload: { title?: string; kind?: string; message?: string; from?: string } | undefined) => {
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
        // r12: the kind rides along (WeildBuild Update / Announcement /
        // Admin Message / Message / anything custom) and becomes the
        // letter's eyebrow line.
        kind: payload?.kind,
        timestamp: new Date().toISOString(),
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

  if (!appActive) return <LandingPage />;

  // r12: guest guard for anything that writes to the server. Guests get a
  // friendly sign-up nudge instead of an auth error.
  const guestGuard = (action: string) => {
    toast({
      title: "Guests can't do that yet",
      description: `${action} needs a free WeildBuild account — sign up from the button in the top bar and keep everything you've built.`,
    });
  };

  // r12: leave the guest session straight into the register card (the
  // landing page reads the note and opens the sign-up dialog on mount).
  const goToSignUp = () => {
    try { sessionStorage.setItem("wb_open_signup", "1"); } catch {}
    exitGuest();
  };

  const sidebarItems: { key: View; icon: any; label: string; badge?: number }[] = [
    { key: "lobby", icon: Home, label: "Home" },
    { key: "profile", icon: User, label: "Profile" },
    { key: "avatar", icon: Palette, label: "Avatar" },
    { key: "create", icon: Hammer, label: "Create" },
    { key: "shop", icon: ShoppingBag, label: "Shop" },
    { key: "inventory", icon: Package, label: "Inventory" },
    { key: "friends", icon: Users, label: "Friends" },
    { key: "votes", icon: Vote, label: "Votes" },
    { key: "settings", icon: Settings, label: "Settings" },
    // v13.9: admin moderation panel — only for admins
    ...(user && (user.admin_role === "admin" || user.admin_role === "top_admin")
      ? [{ key: "admin" as View, icon: Shield, label: "Admin" }]
      : []),
  ];

  const sidebarPosition = (activeUser?.visual_settings?.sidebar_position || "right") as "right" | "left" | "top" | "bottom";
  const isHorizontalSidebar = sidebarPosition === "top" || sidebarPosition === "bottom";
  const sidebarW = sidebarCollapsed ? 64 : 224; // w-16 = 64px, w-56 = 224px
  const sidebarH = sidebarCollapsed ? 48 : 56; // h-12 = 48px, h-14 = 56px
  // 1.0.3: on phones (< md) the desktop sidebar is HIDDEN (see the aside
  // below + .wb-chrome-pad in globals.css) - the bottom navigation bar
  // takes over. Before, the fixed 224px sidebar rendered on 390px screens
  // too, squeezing the content into an unusable ~160px column.
  const showSidebarChrome = !playingGame && view !== "create";

  return (
    <div className={`${view === 'create' || playingGame ? 'h-screen' : 'min-h-screen'} flex flex-col`} style={{ background: view === 'create' ? '#020617' : `linear-gradient(to bottom right, var(--wb-bg-app), var(--wb-bg-app-via), var(--wb-bg-app-to))` }}>
      {/* Optional update nudge - dismissible (roadmap 2.5) */}
      {versionGate === "available" && !bannerDismissed && !playingGame && view !== "create" && (
        <div className="w-full bg-indigo-600/90 backdrop-blur-sm text-white text-xs sm:text-sm px-4 py-2 flex items-center justify-center gap-3 z-40">
          <Sparkles className="w-4 h-4 shrink-0" />
          <span className="truncate">Update available - v{latestVersion} is out (you have {APP_VERSION_DISPLAY})!</span>
          <a href={downloadUrl} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-3 py-1 bg-white/15 hover:bg-white/25 rounded-full font-medium transition-colors shrink-0">
            <Download className="w-3.5 h-3.5" /> Get it
          </a>
          <button onClick={() => setBannerDismissed(true)} className="p-1 hover:bg-white/20 rounded-full shrink-0" aria-label="Dismiss">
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
          className={`hidden md:flex fixed z-50 backdrop-blur-xl transition-all duration-300 ease-in-out ${isHorizontalSidebar ? 'flex-row items-center' : 'flex-col'}`}
          style={{
            background: "var(--wb-bg-sidebar)",
            // Position & size based on sidebar position
            ...(isHorizontalSidebar
              ? {
                  top: sidebarPosition === 'top' ? 0 : undefined,
                  bottom: sidebarPosition === 'bottom' ? 0 : undefined,
                  left: 0,
                  right: 0,
                  height: sidebarH,
                  width: '100%',
                  borderBottom: sidebarPosition === 'top' ? '1px solid var(--wb-border)' : undefined,
                  borderTop: sidebarPosition === 'bottom' ? '1px solid var(--wb-border)' : undefined,
                }
              : {
                  top: 0,
                  bottom: 0,
                  left: sidebarPosition === 'left' ? 0 : undefined,
                  right: sidebarPosition === 'right' ? 0 : undefined,
                  width: sidebarW,
                  height: '100%',
                  borderRight: sidebarPosition === 'left' ? '1px solid var(--wb-border)' : undefined,
                  borderLeft: sidebarPosition === 'right' ? '1px solid var(--wb-border)' : undefined,
                }),
          }}
        >
          <div className={`${isHorizontalSidebar ? "px-3 flex items-center gap-2 h-full" : "p-3 flex items-center gap-2 border-b border-indigo-500/10"}`} style={{ transition: 'all 0.3s ease-in-out' }}>
            {!sidebarCollapsed && (
              <>
                <NextImage src="/logos/logo.png" alt="WB" width={28} height={28} className="rounded-lg shrink-0" unoptimized />
                {!isHorizontalSidebar && <img src="/logos/text_logo_simple.png" alt="WeildBuild" className="h-8 w-auto object-contain" />}
              </>
            )}
            <button onClick={() => setSidebarCollapsed(!sidebarCollapsed)} className={`${isHorizontalSidebar ? "" : "ml-auto"} p-1.5 rounded-lg hover:bg-slate-800 text-slate-400`}>
              <Menu className="w-4 h-4" />
            </button>
          </div>
          {!isHorizontalSidebar && (
          <nav className="flex-1 py-2 space-y-0.5 px-1.5 overflow-y-auto" style={{ transition: 'opacity 0.2s ease' }}>
            {sidebarItems.map(({ key, icon: Icon, label, badge }) => (
              <button key={key} onClick={() => key === "create" ? enterCreate(null) : setView(key)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all duration-200 ${
                  view === key ? "bg-indigo-500/15 text-indigo-400" : "text-slate-400 hover:bg-slate-800/50 hover:text-slate-200"}`}>
                <Icon className="w-5 h-5 shrink-0" />
                {!sidebarCollapsed && <span className="text-sm font-medium">{label}</span>}
                {!sidebarCollapsed && badge && badge > 0 && (
                  <span className="ml-auto bg-red-500 text-white text-[9px] font-bold rounded-full w-4 h-4 flex items-center justify-center">
                    {badge > 9 ? "9+" : badge}
                  </span>
                )}
              </button>
            ))}
          </nav>
          )}
          {isHorizontalSidebar && (
            <nav className="flex items-center gap-0.5 px-1 h-full overflow-x-auto" style={{ transition: 'opacity 0.2s ease' }}>
              {sidebarItems.map(({ key, icon: Icon, label }) => (
                <button key={key} onClick={() => key === "create" ? enterCreate(null) : setView(key)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg transition-all duration-200 whitespace-nowrap ${
                    view === key ? "bg-indigo-500/15 text-indigo-400" : "text-slate-400 hover:bg-slate-800/50 hover:text-slate-200"}`}>
                  <Icon className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span className="text-xs font-medium">{label}</span>}
                </button>
              ))}
            </nav>
          )}
          {!isHorizontalSidebar && (
          <div className="p-3 border-t border-indigo-500/10" style={{ transition: 'opacity 0.2s ease' }}>
            <div className="flex items-center gap-2">
              <AvatarIcon avatar={activeUser!.avatar} size={28} />
              {!sidebarCollapsed && (
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-slate-200 truncate">{activeUser?.username}</p>
                  <div className="flex items-center gap-1">
                    <Coins className="w-3 h-3 text-amber-400" />
                    <span className="text-xs text-amber-300">{activeUser?.webuy ?? 0}</span>
                  </div>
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
        {!playingGame && view !== 'create' && <header className="sticky top-0 z-50 backdrop-blur-xl shrink-0" style={{ background: "var(--wb-bg-header)", borderBottom: "1px solid var(--wb-border)" }}>
          <div className="px-4 h-12 flex items-center justify-between">
            <div className="flex items-center gap-3">
              {playingGame && (
                <Button variant="ghost" size="sm" onClick={() => setPlayingGame(null)} className="text-slate-400 hover:text-white gap-1">
                  <ArrowLeft className="w-4 h-4" /> Leave
                </Button>
              )}
              {!playingGame && <h2 className="text-sm font-semibold text-slate-300 capitalize">{view}</h2>}
            </div>
            <div className="flex items-center gap-2">
              {/* r12: guest chip + Sign Up — the one-tap path from a guest
                  session to a real account. */}
              {isGuest && (
                <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-semibold" data-testid="wb-guest-chip">
                  <Ghost className="w-3.5 h-3.5" /> Playing as guest
                </span>
              )}
              {isGuest && (
                <Button
                  size="sm"
                  className="h-8 bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-400 hover:to-green-500 text-white font-semibold"
                  onClick={() => {
                    // Land on the welcome screen with the register card
                    // already open (LandingPage reads this note on mount).
                    goToSignUp();
                  }}
                  data-testid="wb-guest-signup"
                >
                  <UserPlus className="w-3.5 h-3.5 mr-1" /> Sign Up
                </Button>
              )}
              <WebuyDisplay amount={activeUser?.webuy ?? 0} variant="compact" />
              {/* Discord button */}
              <DiscordIconButton />
              {/* Notifications in top bar */}
              <button onClick={() => setView("notifications")} className="relative p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-200 transition-colors">
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 bg-red-500 text-white text-[8px] font-bold rounded-full w-3.5 h-3.5 flex items-center justify-center">
                    {unreadCount > 9 ? "9+" : unreadCount}
                  </span>
                )}
              </button>
              {!playingGame && (
                <Button variant="ghost" size="sm" onClick={isGuest ? exitGuest : logout} className="text-slate-400 hover:text-red-400 h-8 w-8 p-0">
                  <LogOut className="w-4 h-4" />
                </Button>
              )}
            </div>
          </div>
        </header>}

        <main className={`flex-1 ${playingGame || view === 'create' ? 'flex flex-col p-0 overflow-hidden min-h-0' : 'px-4 pt-6 pb-24 md:pb-6 max-w-6xl mx-auto overflow-y-auto'} w-full`}>
          {playingGame ? (
            <GamePlayer key={`gameplayer_${isTestPlay ? 'testplay_' + testPlayKey : playingGame.id}`} game={playingGame} user={activeUser!} socket={socket}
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
            <WeildCreateStudio user={activeUser!} onCreateGame={isGuest ? async (game) => { guestGuard("Saving & publishing games"); return null; } : createGame} onUpdateGame={(id, data) => updateGame(id, data)} editGameId={editGameId}
              onPlayGame={(game) => { fetchGame(game.id); setPlayingGame(game); }}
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
                {view === "lobby" && <LobbyView user={activeUser!} games={games} onPlayGame={(game) => { fetchGame(game.id); setPlayingGame(game); }} onCreateGame={isGuest ? async (game) => { guestGuard("Creating games"); return null; } : createGame} onOpenCreate={() => enterCreate(null)} />}
                {view === "profile" && <ProfileView user={activeUser!} onNavigate={setView} onUpdate={async (u) => {
                  if (isGuest) { useAuth.setState({ guestUser: { ...(guestUser as any), ...u } }); toast({ title: "Updated locally", description: "Create an account to keep these changes on every device." }); return; }
                  await updateUser(u);
                }} />}
                {view === "avatar" && <AvatarView user={activeUser!} items={items} onUpdate={async (u) => {
                  if (isGuest) { useAuth.setState({ guestUser: { ...(guestUser as any), ...u } }); toast({ title: "Avatar updated!", description: "Create an account to save it permanently." }); return; }
                  await updateUser(u); toast({ title: "Avatar updated!" });
                }} />}
                {view === "notifications" && <NotificationsView user={activeUser!} notifications={notifications} unreadCount={unreadCount} onMarkRead={() => { if (!isGuest) markRead(activeUser!.username); }} />}
                {view === "votes" && <VotesView user={activeUser!} onSignUp={isGuest ? goToSignUp : undefined} />}
                {view === "friends" && (isGuest ? (
                  // r12: friends/chat need a real account — a friendly card
                  // instead of a broken view full of 401s.
                  <div className="max-w-md mx-auto mt-10">
                    <div className="rounded-2xl border border-emerald-500/30 bg-slate-900/80 p-8 text-center">
                      <Ghost className="w-12 h-12 text-emerald-400 mx-auto mb-4" />
                      <h3 className="text-xl font-bold text-white mb-2">Friends need an account</h3>
                      <p className="text-sm text-slate-400 mb-5">Chat, friend requests and your friends list live on your WeildBuild account. It's free — and you keep everything you build.</p>
                      <Button onClick={goToSignUp} className="bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-400 hover:to-green-500 text-white font-semibold">
                        <UserPlus className="w-4 h-4 mr-2" /> Create a free account
                      </Button>
                    </div>
                  </div>
                ) : (
                  <FriendsView user={user!} socket={socket} onUpdate={async (u) => { await updateUser(u); }} openChatWith={pendingChatWith} onChatOpened={() => setPendingChatWith(null)} />
                ))}
                {view === "shop" && <ShopView user={activeUser!} items={items} onBuy={async (itemId) => {
                  if (isGuest) { guestGuard("Buying items"); return; }
                  const result = await buyItem(itemId);
                  if (result.success) { toast({ title: "Item purchased!", description: "Check your inventory" }); await refreshUser(); }
                  else toast({ title: "Purchase failed", description: result.error, variant: "destructive" });
                }} />}
                {view === "inventory" && <InventoryView user={activeUser!} items={items} games={games} onNavigate={setView} onPlayGame={(game) => { fetchGame(game.id); setPlayingGame(game); }}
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
                {view === "settings" && <SettingsView user={activeUser!} onUpdate={async (u) => {
                  if (isGuest) { useAuth.setState({ guestUser: { ...(guestUser as any), ...u } }); toast({ title: "Saved locally", description: "Create an account to sync your settings." }); return; }
                  try { await updateUser(u); toast({ title: "Settings saved!" }); } catch (e: any) { toast({ title: e.message || "Failed to save", variant: "destructive" }); }
                }} onLogout={isGuest ? exitGuest : logout} />}
              </motion.div>
            </AnimatePresence>
          )}
        </main>
        {/* Mobile Bottom Navigation */}
        {!playingGame && view !== "create" && (
          <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50 backdrop-blur-xl border-t pb-[env(safe-area-inset-bottom,0px)]" style={{ background: "var(--wb-bg-sidebar)", borderTopColor: "var(--wb-border)" }}>
            <div className="flex items-center justify-around h-14">
              {[
                { key: "lobby" as View, icon: Home, label: "Home" },
                { key: "shop" as View, icon: ShoppingBag, label: "Shop" },
                { key: "create" as View, icon: Hammer, label: "Create" },
                { key: "friends" as View, icon: Users, label: "Friends" },
                { key: "profile" as View, icon: User, label: "Profile" },
              ].map(({ key, icon: Icon, label }) => (
                <button key={key} onClick={() => key === "create" ? enterCreate(null) : setView(key)}
                  className={`flex flex-col items-center justify-center gap-0.5 px-2 py-1 transition-colors ${
                    view === key ? "text-indigo-400" : "text-slate-500"}`}>
                  <Icon className="w-5 h-5" />
                  <span className="text-[10px] font-medium">{label}</span>
                </button>
              ))}
            </div>
          </nav>
        )}
      </div>
    </div>
  );
}
