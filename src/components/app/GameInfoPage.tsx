'use client';

// ═══════════════════════════════════════════════════════════
// WeildBuild - GAME INFO PAGE  /play/<game-id>  &  /game/<game-id>
// ═══════════════════════════════════════════════════════════
// (user request) a share link like <website>/play/<game-id> (or
// /game/<game-id>) opens WeildBuild and shows this info page.
// On access the visitor's account is checked:
//   • no account  -> they automatically JOIN AS GUEST and a small
//     pop-up says "You joined as Guest-<number>!" (centered title)
//     with "Create a free account to chat, add friends and more!"
//     and Create Account / Sign In buttons. Clicking anywhere
//     closes it.
//   • the Create Account / Sign In buttons open a TINY pop-up of
//     the sign-in + log-in page (NO guest button) rendered right
//     here, so the visitor is never kicked out - an X in the corner
//     closes it and they keep playing as a guest.
// The big Play button hands the game id to the main app
// (sessionStorage "wb_play_game") and redirects to "/" which
// starts the game immediately.

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import type { GameData } from "@/lib/store";
import { useAuth, useGames } from "@/lib/store";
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

  // The guest pop-up ("You joined as Guest-1234!") - shown right after
  // the automatic guest join. Clicking anywhere closes it.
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

  // ── 1. Load the game (re-runs after the automatic guest join below,
  //       because the games API needs a session) ──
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

  // ── 2. Account check on access: no account -> join as guest ──
  useEffect(() => {
    if (isLoggedIn || guestAttempted.current) return;
    guestAttempted.current = true;
    (async () => {
      try { await loginAsGuest(); } catch { /* offline: stay logged out */ }
    })();
  }, [isLoggedIn, loginAsGuest]);

  // ── 3. The "You joined as Guest-<number>!" pop-up fires the moment the
  //       fresh guest session exists (once per page access). ──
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
      // Signed in / registered - the guest popup is obsolete, the modal
      // closes and the player keeps using the page (never kicked out).
      setGuestPopupName(null);
      setAuthModal(null);
      setAuthUsername(""); setAuthPassword(""); setAuthConfirm("");
    } else {
      setAuthError(result.error || "Something went wrong. Try again.");
    }
  }, [authBusy, authUsername, authPassword, authConfirm, authAgreed, authModal, login, register]);

  return (
    <div className="min-h-screen flex flex-col items-center bg-[#0a0a1a] text-slate-200 p-4 sm:p-8">
      <div className="w-full max-w-lg space-y-5">
        {/* small brand row */}
        <div className="flex items-center justify-between">
          <a href="/" className="inline-flex items-center gap-2 text-slate-400 hover:text-white text-sm font-semibold transition-colors">
            <Gamepad2 className="w-4 h-4" /> WeildBuild
          </a>
          {isLoggedIn ? (
            <span className="text-xs text-slate-500 font-semibold">
              {user?.is_guest ? "Playing as guest" : `Signed in as ${user?.username || ""}`}
            </span>
          ) : (
            <span className="text-xs text-slate-500 font-semibold">Not signed in</span>
          )}
        </div>

        {loading ? (
          <div className="min-h-[300px] flex items-center justify-center">
            <div className="w-12 h-12 border-4 border-indigo-400 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : notFound || !game ? (
          <Card className="bg-[#14102f] border-slate-800 text-center">
            <CardContent className="p-8 space-y-4">
              <Gamepad2 className="w-12 h-12 text-slate-600 mx-auto" />
              <h1 className="text-xl font-bold text-white">Game not found</h1>
              <p className="text-sm text-slate-400">This game doesn&apos;t exist, is private, or was removed.</p>
              <Button className="bg-indigo-600 hover:bg-indigo-500" onClick={() => router.push("/")}>
                Go to WeildBuild
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            {/* The info page (same info the lobby "i" popup shows) */}
            <Card className="bg-[#14102f] border-slate-800 overflow-hidden">
              <div className="h-44 bg-gradient-to-br from-indigo-900/60 to-slate-900 relative flex items-center justify-center">
                {game.thumbnail ? (
                  <img src={game.thumbnail} alt={game.name} className="absolute inset-0 w-full h-full object-cover" />
                ) : (
                  <Gamepad2 className="w-12 h-12 text-slate-600" />
                )}
                {game.multiplayer && (
                  <span className="absolute top-2 right-2 inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                    <Users className="w-3 h-3" /> Multiplayer
                  </span>
                )}
              </div>
              <CardContent className="p-5 space-y-4">
                <h1 className="text-2xl font-extrabold text-white" style={{ fontFamily: "var(--font-display)" }}>
                  {moderateText(game.name || "Untitled Game")}
                </h1>
                <div className="grid grid-cols-3 gap-2">
                  <div className="bg-black/30 rounded-lg p-2.5 flex items-center gap-2 min-w-0">
                    <UserIcon className="w-4 h-4 text-indigo-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{moderateText(game.creator || "Unknown")}</p>
                      <p className="text-[9px] text-slate-500 font-bold uppercase">Creator</p>
                    </div>
                  </div>
                  <div className="bg-black/30 rounded-lg p-2.5 flex items-center gap-2 min-w-0">
                    <Calendar className="w-4 h-4 text-pink-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{game.created ? new Date(game.created).toLocaleDateString() : "Unknown"}</p>
                      <p className="text-[9px] text-slate-500 font-bold uppercase">Uploaded</p>
                    </div>
                  </div>
                  <div className="bg-black/30 rounded-lg p-2.5 flex items-center gap-2 min-w-0">
                    <Eye className="w-4 h-4 text-amber-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{game.plays || 0}</p>
                      <p className="text-[9px] text-slate-500 font-bold uppercase">Plays</p>
                    </div>
                  </div>
                </div>
                <div>
                  <p className="text-[10px] text-slate-500 font-bold uppercase tracking-wide mb-1">Description</p>
                  <p className="text-sm text-slate-300 font-medium leading-relaxed">{game.description || "No description"}</p>
                </div>
                {typeof game.max_players === "number" && (
                  <p className="text-xs text-slate-500 font-semibold inline-flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5" /> Up to {game.max_players} player{game.max_players === 1 ? "" : "s"}
                  </p>
                )}
                <Button
                  onClick={handlePlay}
                  className="w-full h-11 text-base font-bold bg-green-600 hover:bg-green-500 gap-2"
                  data-testid="wb-info-page-play"
                >
                  <Play className="w-5 h-5 fill-current" /> Play
                </Button>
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
              className="w-[340px] max-w-[92vw] rounded-2xl p-6 text-center relative"
              style={{ background: "linear-gradient(180deg, #1c1747 0%, #14102f 100%)", border: "3px solid #1a1a1a", boxShadow: "0 8px 0 rgba(6,4,23,.85)" }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                onClick={() => setGuestPopupName(null)}
                className="absolute top-2.5 right-2.5 w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-white/70 hover:text-white flex items-center justify-center transition-colors"
                aria-label="Close"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
              {/* centered title */}
              <h2 className="text-xl font-extrabold text-white text-center" style={{ fontFamily: "var(--font-display)" }}>
                You joined as {guestPopupName}!
              </h2>
              <p className="text-xs text-slate-300 font-semibold mt-2 text-center">
                Create a free account to chat, add friends and more!
              </p>
              <div className="flex gap-2 mt-5">
                <Button
                  onClick={() => setAuthModal("register")}
                  className="flex-1 bg-green-600 hover:bg-green-500 gap-1.5 font-bold"
                  data-testid="wb-guest-popup-create"
                >
                  <UserPlus className="w-4 h-4" /> Create Account
                </Button>
                <Button
                  onClick={() => setAuthModal("login")}
                  className="flex-1 bg-indigo-600 hover:bg-indigo-500 gap-1.5 font-bold"
                  data-testid="wb-guest-popup-signin"
                >
                  <LogIn className="w-4 h-4" /> Sign In
                </Button>
              </div>
              <p className="text-[10px] text-slate-500 mt-3 text-center">Click anywhere outside to keep playing as a guest.</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── The TINY sign-in / create-account pop-up (inside the page, no
          navigation, NO guest button). The X keeps the guest session. ── */}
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
              className="w-[320px] max-w-[92vw] rounded-2xl relative"
              style={{ background: "linear-gradient(180deg, #1c1747 0%, #14102f 100%)", border: "3px solid #1a1a1a", boxShadow: "0 8px 0 rgba(6,4,23,.85)" }}
              onClick={(e) => e.stopPropagation()}
              data-testid="wb-inpage-auth-modal"
            >
              {/* X in the corner: close and continue as guest */}
              <button
                onClick={() => { setAuthModal(null); setAuthError(""); }}
                className="absolute top-2.5 right-2.5 w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-white/70 hover:text-white flex items-center justify-center transition-colors"
                aria-label="Close and continue as guest"
                title="Close (keep playing as guest)"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="px-5 pt-6 pb-5">
                {/* tiny tab row: Sign In | Create Account */}
                <div className="flex gap-1.5 mb-4">
                  <button
                    onClick={() => { setAuthModal("login"); setAuthError(""); }}
                    className={`flex-1 h-8 rounded-lg text-xs font-bold transition-colors ${authModal === "login" ? "bg-indigo-600 text-white" : "bg-white/5 text-slate-400 hover:bg-white/10"}`}
                  >
                    Sign In
                  </button>
                  <button
                    onClick={() => { setAuthModal("register"); setAuthError(""); }}
                    className={`flex-1 h-8 rounded-lg text-xs font-bold transition-colors ${authModal === "register" ? "bg-green-600 text-white" : "bg-white/5 text-slate-400 hover:bg-white/10"}`}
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
                    className="bg-black/40 border-slate-700 text-white text-sm h-9"
                    autoComplete="username"
                    data-testid="wb-inpage-auth-username"
                  />
                  <Input
                    type="password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="Password"
                    className="bg-black/40 border-slate-700 text-white text-sm h-9"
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
                        className="bg-black/40 border-slate-700 text-white text-sm h-9"
                        autoComplete="new-password"
                        data-testid="wb-inpage-auth-confirm"
                      />
                      <div className="rounded-lg bg-black/20 border border-slate-800 p-2.5">
                        <AgreementCheckbox checked={authAgreed} onChange={setAuthAgreed} id="wb-inpage-agree" />
                      </div>
                    </>
                  )}
                  {authError && (
                    <p className="text-[11px] text-red-400 font-semibold flex items-center gap-1.5">
                      <Info className="w-3.5 h-3.5 shrink-0" /> {authError}
                    </p>
                  )}
                  <Button
                    onClick={handleAuthSubmit}
                    disabled={authBusy}
                    className={`w-full h-9 font-bold ${authModal === "login" ? "bg-indigo-600 hover:bg-indigo-500" : "bg-green-600 hover:bg-green-500"}`}
                    data-testid="wb-inpage-auth-submit"
                  >
                    {authBusy ? "Please wait..." : authModal === "login" ? "Sign In" : "Create Account"}
                  </Button>
                  <p className="text-[10px] text-slate-500 text-center">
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
