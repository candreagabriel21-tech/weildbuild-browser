'use client';

// ═══════════════════════════════════════════════════════════
// WeildBuild - GAME INFO PAGE  /play/<game-id>  &  /game/<game-id>
// ═══════════════════════════════════════════════════════════
// (user request) a share link like <website>/play/<game-id> (or
// /game/<game-id>) opens WeildBuild on this info page. On access
// the visitor's account is checked:
//   • NO session at all   -> auto-join as Guest-<number> + the small
//     "You joined as Guest-<number>!" pop-up (centered title, click
//     anywhere to close, "Create a free account to chat, add friends
//     and more!").
//   • a session exists    -> NEVER clobber it. If it restores, the
//     user keeps their account. If the token is bad, they see a
//     Sign In CTA (not a silent guest takeover).
// The Create Account / Sign In buttons open a TINY in-page auth
// pop-up (login + register tabs, NO guest button, X keeps the
// current session) - the visitor is never kicked out. Play hands
// the game id to the main app (sessionStorage) and redirects to "/"
// which starts the game.
//
// Styled with the platform's light Tk classes (wb-card / wb-btn /
// wb-title) so it matches the lobby, not a custom palette.

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import type { GameData } from "@/lib/store";
import { useAuth, useGames, loadSessionToken } from "@/lib/store";
import { moderateText } from "@/components/app/shared";
import { AgreementCheckbox } from "@/components/app/AgreementCheckbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import {
  Gamepad2, Users, User as UserIcon, Calendar, Eye, Play, X, LogIn, UserPlus, Info,
} from "lucide-react";

export function GameInfoPage() {
  const params = useParams<{ id: string }>();
  const gameId = (params?.id as string) || "";
  const router = useRouter();
  const { user, isLoggedIn, login, register, loginAsGuest } = useAuth();
  const fetchGame = useGames((s) => s.fetchGame);

  const [game, setGame] = useState<GameData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  // The guest pop-up ("You joined as Guest-1234!"). Clicking anywhere closes it.
  const [guestPopupName, setGuestPopupName] = useState<string | null>(null);
  // The tiny sign-in / create-account pop-up (NO guest button, X to close).
  const [authModal, setAuthModal] = useState<null | "login" | "register">(null);

  // Auth modal form state (mirrors the landing page form, minus guest).
  const [authUsername, setAuthUsername] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authConfirm, setAuthConfirm] = useState("");
  const [authAgreed, setAuthAgreed] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  const guestAttempted = useRef(false);

  // ── 1. Load the game (re-runs after a guest join, since the games API
  //       prefers a session) ──
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    setGame(null);
    if (!gameId) { setNotFound(true); setLoading(false); return; }
    (async () => {
      try {
        const g = await fetchGame(gameId);
        if (cancelled) return;
        if (g && g.id) setGame(g);
        else setNotFound(true);
      } catch {
        if (!cancelled) setNotFound(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [gameId, fetchGame, isLoggedIn]);

  // ── 2. Account check on access (SAFE: never clobbers an existing session) ──
  useEffect(() => {
    if (guestAttempted.current) return;
    if (isLoggedIn) { guestAttempted.current = true; return; }
    // Only auto-join as guest when there is NO saved session at all. If a
    // session token exists, the app is restoring it (or it's bad) - we let
    // it be and show a Sign In CTA instead of overwriting the user's account.
    if (loadSessionToken()) return;
    guestAttempted.current = true;
    void loginAsGuest();
  }, [isLoggedIn, loginAsGuest]);

  // ── 3. The "You joined as Guest-<number>!" pop-up fires once the fresh
  //       guest session exists. ──
  useEffect(() => {
    if (isLoggedIn && user?.is_guest) {
      setGuestPopupName(user.username || "Guest");
    }
  }, [isLoggedIn, user]);

  // ── 4. Play: hand the id to the main app and go there ──
  const handlePlay = useCallback(() => {
    if (!gameId) return;
    try { sessionStorage.setItem("wb_play_game", gameId); } catch {}
    router.push("/");
  }, [gameId, router]);

  // ── 5. The tiny in-page sign in / create account ──
  const handleAuthSubmit = useCallback(async () => {
    if (authBusy) return;
    const moderatedName = moderateText(authUsername);
    if (moderatedName !== authUsername) { setAuthError("Username contains inappropriate content"); return; }
    if (!authUsername || !authPassword) { setAuthError("Please enter both username and password."); return; }
    if (authModal === "register") {
      if (authPassword !== authConfirm) { setAuthError("Passwords do not match."); return; }
      if (!authAgreed) { setAuthError("Please agree to the Terms, Rules and Privacy Policy to continue."); return; }
    }
    setAuthError("");
    setAuthBusy(true);
    const result = authModal === "login"
      ? await login(authUsername, authPassword)
      : await register(authUsername, authPassword);
    setAuthBusy(false);
    if (result.success) {
      setGuestPopupName(null);
      setAuthModal(null);
      setAuthUsername(""); setAuthPassword(""); setAuthConfirm("");
    } else {
      setAuthError(result.error || "Something went wrong. Try again.");
    }
  }, [authBusy, authUsername, authPassword, authConfirm, authAgreed, authModal, login, register]);

  return (
    <div className="min-h-screen wb-app-bg flex flex-col items-center p-4 sm:p-8" style={{ color: "var(--wb-text-primary)" }}>
      <div className="w-full max-w-lg space-y-5">
        {/* small brand row */}
        <div className="flex items-center justify-between">
          <a href="/" className="inline-flex items-center gap-2 text-sm font-bold hover:opacity-80 transition-opacity" style={{ color: "var(--wb-text-secondary)" }}>
            <Gamepad2 className="w-4 h-4" /> WeildBuild
          </a>
          <span className="text-xs font-bold" style={{ color: "var(--wb-text-muted)" }}>
            {isLoggedIn ? (user?.is_guest ? "Playing as guest" : `Signed in as ${user?.username || ""}`) : "Not signed in"}
          </span>
        </div>

        {loading ? (
          <div className="min-h-[300px] flex items-center justify-center">
            <div className="w-12 h-12 border-4 border-[#4a86e8] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : notFound || !game ? (
          <Card className="wb-card text-center">
            <CardContent className="p-8 space-y-4">
              <Gamepad2 className="w-12 h-12 mx-auto" style={{ color: "var(--wb-text-muted)" }} />
              <h1 className="wb-title text-xl">Game not found</h1>
              <p className="text-sm" style={{ color: "var(--wb-text-secondary)" }}>This game doesn&apos;t exist, is private, or was removed.</p>
              <Button className="wb-btn wb-btn-blue" onClick={() => router.push("/")}>Go to WeildBuild</Button>
            </CardContent>
          </Card>
        ) : (
          <>
            {/* The info page */}
            <Card className="wb-card overflow-hidden">
              <div className="h-44 relative flex items-center justify-center" style={{ background: "linear-gradient(135deg, #4a86e8 0%, #3c3f41 100%)" }}>
                {game.thumbnail ? (
                  <img src={game.thumbnail} alt={game.name} className="absolute inset-0 w-full h-full object-cover" />
                ) : (
                  <Gamepad2 className="w-12 h-12 text-white/60" />
                )}
                {game.multiplayer && (
                  <span className="wb-tag wb-tag-cyan absolute top-2 right-2 inline-flex items-center gap-1">
                    <Users className="w-3 h-3" /> Multiplayer
                  </span>
                )}
              </div>
              <CardContent className="p-5 space-y-4">
                <h1 className="wb-title text-2xl">{moderateText(game.name || "Untitled Game")}</h1>
                <div className="grid grid-cols-3 gap-2">
                  <div className="wb-card-2 p-2.5 flex items-center gap-2 min-w-0" style={{ borderRadius: 0 }}>
                    <UserIcon className="w-4 h-4 shrink-0" style={{ color: "var(--wb-blue)" }} />
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{moderateText(game.creator || "Unknown")}</p>
                      <p className="text-[9px] font-bold uppercase" style={{ color: "var(--wb-text-muted)" }}>Creator</p>
                    </div>
                  </div>
                  <div className="wb-card-2 p-2.5 flex items-center gap-2 min-w-0" style={{ borderRadius: 0 }}>
                    <Calendar className="w-4 h-4 shrink-0" style={{ color: "var(--wb-salmon)" }} />
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{game.created ? new Date(game.created).toLocaleDateString() : "Unknown"}</p>
                      <p className="text-[9px] font-bold uppercase" style={{ color: "var(--wb-text-muted)" }}>Uploaded</p>
                    </div>
                  </div>
                  <div className="wb-card-2 p-2.5 flex items-center gap-2 min-w-0" style={{ borderRadius: 0 }}>
                    <Eye className="w-4 h-4 shrink-0" style={{ color: "#f0ad4e" }} />
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{game.plays || 0}</p>
                      <p className="text-[9px] font-bold uppercase" style={{ color: "var(--wb-text-muted)" }}>Plays</p>
                    </div>
                  </div>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide mb-1" style={{ color: "var(--wb-text-muted)" }}>Description</p>
                  <p className="text-sm font-medium leading-relaxed" style={{ color: "var(--wb-text-secondary)" }}>{game.description || "No description"}</p>
                </div>
                {typeof game.max_players === "number" && (
                  <p className="text-xs font-semibold inline-flex items-center gap-1.5" style={{ color: "var(--wb-text-muted)" }}>
                    <Users className="w-3.5 h-3.5" /> Up to {game.max_players} player{game.max_players === 1 ? "" : "s"}
                  </p>
                )}
                <Button
                  onClick={handlePlay}
                  className="wb-btn wb-btn-green w-full h-11 text-base font-bold gap-2"
                  data-testid="wb-info-page-play"
                >
                  <Play className="w-5 h-5 fill-current" /> Play
                </Button>
                {/* Logged out with a dead session token: offer sign-in (no clobber). */}
                {!isLoggedIn && (
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button onClick={() => setAuthModal("login")} className="wb-btn wb-btn-ghost text-xs h-8 gap-1.5">
                      <LogIn className="w-3.5 h-3.5" /> Sign In
                    </button>
                    <button onClick={() => setAuthModal("register")} className="wb-btn wb-btn-green text-xs h-8 gap-1.5">
                      <UserPlus className="w-3.5 h-3.5" /> Create Account
                    </button>
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>

      {/* ── The small "You joined as Guest-<number>!" pop-up ──
          Clicking ANYWHERE closes it. */}
      <AnimatePresence>
        {guestPopupName && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[300] flex items-center justify-center bg-black/50 p-4"
            onClick={() => setGuestPopupName(null)}
            data-testid="wb-guest-join-popup"
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.92, opacity: 0 }}
              transition={{ type: "spring", stiffness: 380, damping: 28 }}
              className="w-[340px] max-w-[92vw] p-6 text-center relative wb-card"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                onClick={() => setGuestPopupName(null)}
                className="absolute top-2.5 right-2.5 w-7 h-7 flex items-center justify-center hover:opacity-70 transition-opacity"
                style={{ color: "var(--wb-text-muted)" }}
                aria-label="Close"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
              {/* centered title */}
              <h2 className="wb-title text-xl text-center">
                You joined as {guestPopupName}!
              </h2>
              <p className="text-xs font-semibold mt-2 text-center" style={{ color: "var(--wb-text-secondary)" }}>
                Create a free account to chat, add friends and more!
              </p>
              <div className="flex gap-2 mt-5">
                <Button onClick={() => setAuthModal("register")} className="wb-btn wb-btn-green flex-1 gap-1.5 font-bold" data-testid="wb-guest-popup-create">
                  <UserPlus className="w-4 h-4" /> Create Account
                </Button>
                <Button onClick={() => setAuthModal("login")} className="wb-btn wb-btn-blue flex-1 gap-1.5 font-bold" data-testid="wb-guest-popup-signin">
                  <LogIn className="w-4 h-4" /> Sign In
                </Button>
              </div>
              <p className="text-[10px] mt-3 text-center" style={{ color: "var(--wb-text-muted)" }}>Click anywhere outside to keep playing as a guest.</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── The TINY sign-in / create-account pop-up (inside the page, no
          navigation, NO guest button). The X keeps the current session. ── */}
      <AnimatePresence>
        {authModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[320] flex items-center justify-center bg-black/50 p-4"
            onClick={() => { setAuthModal(null); setAuthError(""); }}
          >
            <motion.div
              initial={{ scale: 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.94, opacity: 0 }}
              className="w-[320px] max-w-[92vw] relative wb-card p-0"
              onClick={(e) => e.stopPropagation()}
              data-testid="wb-inpage-auth-modal"
            >
              {/* X in the corner: close and keep the current session */}
              <button
                onClick={() => { setAuthModal(null); setAuthError(""); }}
                className="absolute top-2.5 right-2.5 w-7 h-7 flex items-center justify-center hover:opacity-70 transition-opacity z-10"
                style={{ color: "var(--wb-text-muted)" }}
                aria-label="Close and keep playing"
                title="Close (keep playing)"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="px-5 pt-6 pb-5">
                {/* tiny tab row: Sign In | Create Account */}
                <div className="flex gap-1.5 mb-4">
                  <button
                    onClick={() => { setAuthModal("login"); setAuthError(""); }}
                    className={`wb-btn flex-1 h-8 text-xs font-bold ${authModal === "login" ? "wb-btn-blue" : "wb-btn-ghost"}`}
                  >
                    Sign In
                  </button>
                  <button
                    onClick={() => { setAuthModal("register"); setAuthError(""); }}
                    className={`wb-btn flex-1 h-8 text-xs font-bold ${authModal === "register" ? "wb-btn-green" : "wb-btn-ghost"}`}
                  >
                    Create Account
                  </button>
                </div>

                <div className="space-y-2.5">
                  <Input
                    value={authUsername}
                    onChange={(e) => setAuthUsername(e.target.value)}
                    placeholder="Username"
                    maxLength={20}
                    className="wb-input text-sm h-9"
                    autoComplete="username"
                    data-testid="wb-inpage-auth-username"
                  />
                  <Input
                    type="password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="Password"
                    className="wb-input text-sm h-9"
                    autoComplete={authModal === "login" ? "current-password" : "new-password"}
                    data-testid="wb-inpage-auth-password"
                  />
                  {authModal === "register" && (
                    <>
                      <Input
                        type="password"
                        value={authConfirm}
                        onChange={(e) => setAuthConfirm(e.target.value)}
                        placeholder="Confirm password"
                        className="wb-input text-sm h-9"
                        autoComplete="new-password"
                        data-testid="wb-inpage-auth-confirm"
                      />
                      <div className="wb-card-2 p-2.5" style={{ borderRadius: 0 }}>
                        <AgreementCheckbox checked={authAgreed} onChange={setAuthAgreed} id="wb-inpage-agree" />
                      </div>
                    </>
                  )}
                  {authError && (
                    <p className="text-[11px] font-semibold flex items-center gap-1.5" style={{ color: "var(--wb-salmon)" }}>
                      <Info className="w-3.5 h-3.5 shrink-0" /> {authError}
                    </p>
                  )}
                  <Button
                    onClick={handleAuthSubmit}
                    disabled={authBusy}
                    className={`wb-btn w-full h-9 font-bold ${authModal === "login" ? "wb-btn-blue" : "wb-btn-green"}`}
                    data-testid="wb-inpage-auth-submit"
                  >
                    {authBusy ? "Please wait..." : authModal === "login" ? "Sign In" : "Create Account"}
                  </Button>
                  <p className="text-[10px] text-center" style={{ color: "var(--wb-text-muted)" }}>
                    Close with the X to continue as {user?.is_guest ? user.username : "a guest"}.
                  </p>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
