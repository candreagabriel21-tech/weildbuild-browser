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

export function GameLoadingScreen({
  gameName,
  creator,
  statusLine,
  ready,
  onDone,
  fixed = false,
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

  // A few floating particles (same vibe as the launch splash).
  const particles = useMemo(
    () =>
      Array.from({ length: 12 }, (_, i) => ({
        left: `${Math.random() * 100}%`,
        top: `${52 + Math.random() * 44}%`,
        size: 2 + Math.random() * 2.5,
        duration: `${7 + Math.random() * 8}s`,
        delay: `${-Math.random() * 10}s`,
        key: i,
      })),
    [],
  );

  if (gone) return null;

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
        // canvas's 300x150 -> full-size mount snap). Solid dark so
        // nothing underneath can ever show through, not even for a frame.
        background: '#0a0a1a',
        opacity: fading ? 0 : 1,
        transition: `opacity ${FADE_OUT_MS}ms ease`,
        pointerEvents: fading ? 'none' : 'auto',
        fontFamily: 'system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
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
            10%  { opacity: .7; }
            90%  { opacity: .5; }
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
          @keyframes wb-gls-bob {
            0%, 100% { transform: translateY(0); }
            50%      { transform: translateY(-8px); }
          }
        `}</style>

        {/* faint studio grid */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundImage:
              'linear-gradient(rgba(99,102,241,.05) 1px, transparent 1px), linear-gradient(90deg, rgba(99,102,241,.05) 1px, transparent 1px)',
            backgroundSize: '44px 44px',
            maskImage: 'radial-gradient(ellipse 90% 75% at 50% 45%, #000 30%, transparent 100%)',
            WebkitMaskImage: 'radial-gradient(ellipse 90% 75% at 50% 45%, #000 30%, transparent 100%)',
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
              borderRadius: '50%',
              background: 'rgba(139,92,246,.55)',
              animation: `wb-gls-float ${p.duration} linear infinite`,
              animationDelay: p.delay,
              opacity: 0,
            }}
          />
        ))}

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
                    background: 'hsl(250 74% 58% / .92)',
                    border: '2px solid hsl(250 80% 72% / .95)',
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
              color: '#fde047',
              fontStyle: 'italic',
              fontWeight: 800,
              fontSize: 'clamp(22px, 4.2vw, 38px)',
              letterSpacing: '.3px',
              textShadow: '2px 2px 0 rgba(0,0,0,.85), 0 0 18px rgba(253,224,71,.25)',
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
              color: '#8b8fa8',
              fontSize: 'clamp(13px, 2.2vw, 17px)',
              fontWeight: 600,
              margin: '2px 0 0',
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
                color: '#6f7492',
                fontSize: 'clamp(11px, 1.8vw, 14px)',
                fontWeight: 500,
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

          {/* sliding load bar */}
          <div
            style={{
              marginTop: 26,
              width: 190,
              height: 4,
              background: 'rgba(139,92,246,.14)',
              borderRadius: 99,
              overflow: 'hidden',
              position: 'relative',
            }}
          >
            <div
              style={{
                position: 'absolute',
                inset: 0,
                width: '42%',
                borderRadius: 99,
                background: 'linear-gradient(90deg, #6366f1, #a855f7)',
                animation: 'wb-gls-bar 1.15s ease-in-out infinite',
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
