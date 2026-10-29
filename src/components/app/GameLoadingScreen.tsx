'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

// ═══════════════════════════════════════════════════════════════════
// GameLoadingScreen (1.0.1) - the classic game load curtain.
//
// When a game starts it covers everything with the same look as the app's
// launch splash (dark radial gradient + faint studio grid + floating
// particles + a spinning hero cube), showing:
//
//        Loading <game name>
//        By <creator>
//
// 1.0.1 fixes (user reports: "it tries to resize", "the cube doesn't
// move - it's a square", "no fade - I want a fade-out AND a fade-in").
// The screen is TWO layers, and each layer does exactly one job:
//
//   • BASE layer (the outer element) - OPAQUE (#0a0a1a) from the very
//     first frame, no fade-in on it. The 3D canvas underneath mounts at
//     its default 300x150 size and then snaps to full size; the opaque
//     base hides that snap COMPLETELY. (The first 1.0.1 attempt faded
//     the whole curtain in from opacity 0 - which meant the canvas
//     resize was visible THROUGH the semi-transparent curtain. That was
//     the "it tries to resize" glitch.)
//     The base is also the layer that fades OUT (450 ms) once the world
//     is ready - on its own compositor layer (will-change: opacity), so
//     the fade stays smooth even while the freshly-revealed world draws
//     its first heavy frames.
//
//   • CONTENT layer (the inner element) - the gradient, grid, particles,
//     spinning cube, title and load bar. This is the layer that fades IN
//     (350 ms) after the base is already on screen, so you still get a
//     gentle "the loading screen appears" moment - just never at the
//     cost of exposing the canvas resize underneath.
//
// The cube spins via a CSS keyframe animation on its own GPU layer
// (will-change: transform), so heavy world-mounting on the main thread
// can never freeze it. The whole screen is exempt from the app's
// "disable animations" kill-switch (see .wb-gls in globals.css): the
// cube is a functional progress indicator, not decoration - it must
// spin even with animations turned off in Settings.
// ═══════════════════════════════════════════════════════════════════

const MIN_DISPLAY_MS = 1600;
const FADE_IN_MS = 350;
const FADE_OUT_MS = 450;

// Deterministic 0..1 "random" from an integer seed (mulberry32 finalizer) -
// exactly the same trick as NativeLaunchSplash: integer-only math, so the
// server pass and the client pass compute identical particle styles.
const seededRand = (seed: number): number => {
  let t = (seed + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// v2.0 candy particle colors - same party as the app background glows.
const PARTICLE_COLORS = ['#ffc93c', '#ff5c9e', '#37c6f4', '#3ecf6a', '#8b94ff'];

export function GameLoadingScreen({
  gameName,
  creator,
  statusLine,
  ready,
  onDone,
  fixed = false,
  onCancel,
}: {
  gameName: string;
  creator?: string;
  /** v6.2.4: small live status line (multiplayer connection progress). */
  statusLine?: string;
  /** True once the world is mounted + physics staged. */
  ready: boolean;
  /** Fired when the screen has fully faded out. */
  onDone?: () => void;
  /** Full-screen game player mode: cover the whole window, immune to
   *  layout settling in the app shell. */
  fixed?: boolean;
  /** v2.1: when provided, an X button appears (top-right) to quit the
   *  game BEFORE it finishes loading — for a stuck server or a change
   *  of heart. The parent's exit unmounts the player, which emits
   *  game:leave + closes the socket, so the player leaves completely. */
  onCancel?: () => void;
}) {
  // Content layer fade-IN state (starts hidden, revealed after mount).
  const [contentIn, setContentIn] = useState(false);
  // Base layer fade-OUT state.
  const [fading, setFading] = useState(false);
  const [gone, setGone] = useState(false);
  const bornAt = useRef(Date.now());
  // The screen may only unmount AFTER the fade-out has actually played.
  const finishedRef = useRef(false);

  // Tear the screen down exactly once (transition end OR safety timeout).
  const finish = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    setGone(true);
    onDone?.();
  }, [onDone]);

  // v2.1: the X button's one-shot latch (see quit() below).
  const quitRef = useRef(false);

  // Fade the CONTENT in on mount (the base is opaque from frame one).
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      // Double rAF: the first paints the content's opacity:0 frame, the
      // second starts the transition - guaranteed fade-in on every machine.
      requestAnimationFrame(() => setContentIn(true));
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  // Fade the whole screen out once ready AND the minimum display time
  // has passed (so the curtain never flashes by in a blur).
  useEffect(() => {
    if (!ready) return;
    const remaining = Math.max(0, MIN_DISPLAY_MS - (Date.now() - bornAt.current));
    const t = setTimeout(() => setFading(true), remaining);
    return () => clearTimeout(t);
  }, [ready]);

  // Unmount ONLY after the fade-out transition has truly completed.
  //
  // The first 1.0.1 attempt unmounted via a parallel setTimeout(450ms) -
  // but on heavy maps the world's first frames stall the main thread right
  // as the fade starts, which DELAYS the transition's first frames while
  // the timer keeps ticking: the timer could fire before the fade ever
  // became visible, and the curtain VANISHED instead of fading (the
  // "no fade" report). Now the unmount is driven by the transitionend
  // event itself, with a generous safety timer as the backstop (missed
  // events, backgrounded tab, reduced-motion modes that skip transitions).
  useEffect(() => {
    if (!fading) return;
    const safety = setTimeout(finish, FADE_OUT_MS + 1500);
    return () => clearTimeout(safety);
  }, [fading, finish]);

  const handleFadeOutEnd = (e: React.TransitionEvent<HTMLDivElement>) => {
    if (!fading || e.target !== e.currentTarget || e.propertyName !== 'opacity') return;
    finish();
  };

  // A few floating particles (same vibe as the launch splash), candy-colored
  // and SEEDED so server and client agree (no hydration mismatch).
  const particles = useMemo(
    () =>
      Array.from({ length: 12 }, (_, i) => ({
        left: `${seededRand(i * 5 + 11) * 100}%`,
        top: `${52 + seededRand(i * 5 + 12) * 44}%`,
        size: 2.5 + seededRand(i * 5 + 13) * 3,
        duration: `${7 + seededRand(i * 5 + 14) * 8}s`,
        delay: `${-seededRand(i * 5 + 15) * 10}s`,
        color: PARTICLE_COLORS[i % PARTICLE_COLORS.length],
        key: i,
      })),
    [],
  );

  if (gone) return null;

  // v2.1: the quit handler — one-shot (a double click can't double-exit).
  const quit = () => {
    if (quitRef.current) return;
    quitRef.current = true;
    onCancel?.();
  };

  return (
    // ── BASE layer: opaque from the first frame, fades OUT at the end ──
    <div
      data-testid="wb-game-loading-screen"
      className="wb-gls"
      onTransitionEnd={handleFadeOutEnd}
      style={{
        position: fixed ? 'fixed' : 'absolute',
        inset: 0,
        zIndex: 60,
        overflow: 'hidden',
        // OPAQUE immediately - no fade-in here (this is what hides the
        // canvas's 300x150 -> full-size mount snap). Solid inky indigo so
        // nothing underneath can ever show through, not even for a frame.
        background: '#100d33',
        opacity: fading ? 0 : 1,
        transition: `opacity ${FADE_OUT_MS}ms ease`,
        pointerEvents: fading ? 'none' : 'auto',
        userSelect: 'none',
        // Own compositor layer: the fade-out never janks, and the layer
        // below (the 3D canvas mounting/resizing) never shows through.
        willChange: 'opacity',
      }}
    >
      {/* ── CONTENT layer: everything visible, fades IN on mount ── */}
      <div
        data-testid="wb-gls-content"
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'radial-gradient(ellipse 120% 80% at 50% 30%, #12122b 0%, #0a0a1a 65%)',
          opacity: contentIn ? 1 : 0,
          transition: `opacity ${FADE_IN_MS}ms ease`,
        }}
      >
        <style>{`
          @keyframes wb-gls-float {
            0%   { transform: translateY(0) scale(1); opacity: 0; }
            10%  { opacity: .8; }
            90%  { opacity: .55; }
            100% { transform: translateY(-46vh) scale(.6); opacity: 0; }
          }
          @keyframes wb-gls-spin {
            0%   { transform: rotateX(-21deg) rotateY(0deg); }
            100% { transform: rotateX(-21deg) rotateY(360deg); }
          }
          @keyframes wb-gls-bar {
            0%   { transform: translateX(-110%); }
            100% { transform: translateX(360%); }
          }
          @keyframes wb-gls-stripes {
            from { background-position: 0 0; }
            to   { background-position: 28px 0; }
          }
          @keyframes wb-gls-bob {
            0%, 100% { transform: translateY(0); }
            50%      { transform: translateY(-8px); }
          }
        `}</style>

        {/* v2.0 retro arcade-night backdrop: candy glows + dot grid (the
            in-game twin of the app's .wb-app-bg wallpaper) */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: '#16123e',
            backgroundImage: `
              radial-gradient(circle at 12% 8%, rgba(255, 201, 60, 0.16), transparent 40%),
              radial-gradient(circle at 88% 10%, rgba(255, 92, 158, 0.15), transparent 42%),
              radial-gradient(circle at 84% 88%, rgba(55, 198, 244, 0.16), transparent 42%),
              radial-gradient(circle at 10% 90%, rgba(62, 207, 106, 0.14), transparent 42%),
              radial-gradient(rgba(139, 148, 255, 0.15) 1.6px, transparent 1.7px)
            `,
            backgroundSize: '100% 100%, 100% 100%, 100% 100%, 100% 100%, 26px 26px',
          }}
        />

        {/* floating particles */}
        {particles.map((p) => (
          <div
            key={p.key}
            style={{
              position: 'absolute',
              left: p.left,
              top: p.top,
              width: p.size,
              height: p.size,
              borderRadius: '3px',
              background: p.color,
              boxShadow: `0 0 6px ${p.color}`,
              animation: `wb-gls-float ${p.duration} linear infinite`,
              animationDelay: p.delay,
              opacity: 0,
            }}
          />
        ))}

        {/* v2.1: the X — quit before the load finishes (stuck server /
            changed your mind). Retro candy button, top-right, above the
            fade so it is clickable for the curtain's whole life. */}
        {onCancel && (
          <button
            onClick={quit}
            data-testid="wb-gls-quit"
            aria-label="Quit loading and leave the game"
            title="Quit and leave the game"
            style={{
              position: 'absolute',
              top: 16,
              right: 16,
              zIndex: 5,
              width: 40,
              height: 40,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
              background: 'linear-gradient(180deg, #ff9a8a 0%, #ff6b5e 55%, #ef4d40 100%)',
              border: '2.5px solid #0a0724',
              borderRadius: 12,
              boxShadow: '0 3px 0 #060417, inset 0 2px 0 rgba(255,255,255,.25)',
              cursor: 'pointer',
              transition: 'filter .12s ease, transform .12s ease',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.filter = 'brightness(1.12)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.filter = 'none'; }}
            onMouseDown={(e) => { e.currentTarget.style.transform = 'translateY(2px)'; }}
            onMouseUp={(e) => { e.currentTarget.style.transform = 'translateY(0)'; }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" style={{ pointerEvents: 'none' }}>
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        )}

        {/* center content */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
          }}
        >
          {/* spinning cube */}
          <div
            style={{
              width: 64,
              height: 64,
              marginBottom: 26,
              animation: 'wb-gls-bob 4.2s ease-in-out infinite',
              filter: 'drop-shadow(0 0 26px rgba(99,102,241,.32)) drop-shadow(0 4px 14px rgba(0,0,0,.6))',
            }}
          >
            <div
              data-testid="wb-gls-cube"
              style={{
                width: '100%',
                height: '100%',
                position: 'relative',
                transformStyle: 'preserve-3d',
                animation: 'wb-gls-spin 2.8s linear infinite',
                // The cube ALWAYS spins, even while thousands of parts
                // mount on the main thread - its own GPU layer keeps the
                // animation running on the compositor.
                willChange: 'transform',
              }}
            >
              {[
                'translateZ(32px)',
                'rotateY(180deg) translateZ(32px)',
                'rotateY(90deg) translateZ(32px)',
                'rotateY(-90deg) translateZ(32px)',
                'rotateX(90deg) translateZ(32px)',
                'rotateX(-90deg) translateZ(32px)',
              ].map((t, i) => (
                <div
                  key={i}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: i % 2 === 0 ? 'hsl(250 74% 58% / .95)' : 'hsl(252 70% 66% / .92)',
                    border: '3px solid #0a0724',
                    boxShadow: 'inset 0 0 18px hsl(250 80% 30% / .55)',
                    transform: t,
                  }}
                />
              ))}
            </div>
          </div>

          {/* "Loading <game name>" + "By <creator>" */}
          <h1
            style={{
              fontFamily: 'var(--font-display), "Trebuchet MS", sans-serif',
              color: '#ffd75e',
              fontWeight: 800,
              fontSize: 'clamp(22px, 4.2vw, 38px)',
              letterSpacing: '.5px',
              textShadow: '0 3px 0 #060417, 2px 2px 0 rgba(0,0,0,.55), 0 0 22px rgba(255, 201, 60, .35)',
              margin: 0,
              textAlign: 'center',
              maxWidth: '86vw',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Loading {gameName}
          </h1>
          <p
            style={{
              fontFamily: 'var(--font-body), "Segoe UI", sans-serif',
              color: '#9a90db',
              fontSize: 'clamp(13px, 2.2vw, 17px)',
              fontWeight: 700,
              margin: '4px 0 0',
              textAlign: 'center',
              maxWidth: '86vw',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            By {creator || 'Unknown'}
          </p>

          {/* v6.2.4: live connection status (the multiplayer placement and
              connect start the instant this curtain appears - show it). */}
          {statusLine && (
            <p
              data-testid="wb-game-loading-status"
              style={{
                fontFamily: 'var(--font-body), "Segoe UI", sans-serif',
                color: '#7a73b5',
                fontSize: 'clamp(11px, 1.8vw, 14px)',
                fontWeight: 600,
                margin: '10px 0 0',
                textAlign: 'center',
                maxWidth: '86vw',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                letterSpacing: '.2px',
              }}
            >
              {statusLine}
            </p>
          )}

          {/* sliding load bar - v2.0: chunky candy-striped retro bar */}
          <div
            style={{
              marginTop: 26,
              width: 210,
              height: 16,
              background: 'rgba(42, 36, 110, 0.9)',
              border: '2.5px solid #0a0724',
              borderRadius: 999,
              overflow: 'hidden',
              position: 'relative',
              boxShadow: '0 3px 0 #060417, inset 0 2px 0 rgba(0,0,0,.35)',
            }}
          >
            <div
              style={{
                position: 'absolute',
                inset: 2,
                width: '42%',
                borderRadius: 999,
                background:
                  'repeating-linear-gradient(115deg, #ffd75e 0 14px, #f5a623 14px 28px)',
                backgroundSize: '28px 100%',
                animation: 'wb-gls-bar 1.15s ease-in-out infinite, wb-gls-stripes 0.7s linear infinite',
                boxShadow: 'inset 0 2px 0 rgba(255,255,255,.45)',
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
