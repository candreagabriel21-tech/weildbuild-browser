'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useWbLiveVersion } from '@/lib/updater/wb-live-version';

// ═══════════════════════════════════════════════════════════════════
// NativeLaunchSplash (1.0.3) - the animated cube launch splash for the
// MOBILE app (the Capacitor Android build).
//
// On desktop, the exe/Tauri wrapper opens splashscreen.html in its own
// little window while the main window boots - the APK had nothing like
// it and jumped straight into the app. This component brings that exact
// splash (logo bobbing at the top, random yellow splash text, the CSS-3D
// hero cube spinning + the little building cubes popping in, the sliding
// load bar) INTO the WebView so mobile launches feel identical.
//
// How it shows only on mobile-native:
//   • layout.tsx renders this component on every route, but a tiny
//     inline script in <head> only sets <html data-native-app> when the
//     page runs inside the Capacitor shell (https://localhost origin or
//     the capacitor:// scheme). CSS then reveals the splash - BEFORE
//     first paint, so there is never a flash of content behind it.
//   • Desktop browsers and the Electron exe (http://127.0.0.1:port)
//     never match, so they never see it - the exe keeps its own window.
//
// Closing: the desktop splash waits for the main window to load plus a
// minimum animation time. Here the component itself mounting means the
// app has booted, so it enforces the same MIN_ANIM_MS (the building
// cubes finish around 2.6s; 4.6s gives the scene time to breathe), then
// fades out over 420ms - same feel as the desktop fade - and unmounts.
// A 12s watchdog guarantees it can never get stuck.
// ═══════════════════════════════════════════════════════════════════

const MIN_ANIM_MS = 4600; // let the building animation finish (matches desktop)
const FADE_OUT_MS = 420;
const WATCHDOG_MS = 12000;

const FALLBACK_TEXTS = [
  "WeildBuild.",
  "Let's start building!",
  "Remember me?",
  "Thanks for reading me!",
];

// Deterministic 0..1 "random" from an integer seed (mulberry32 finalizer).
// Uses ONLY exactly-specified integer math (imul, >>>, ^) so Node SSR and
// every browser engine compute the identical value - Math.random() here
// used to render different particle styles on server vs client, which
// tripped a React hydration mismatch on every single page load.
const seededRand = (seed: number): number => {
  let t = (seed + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export function NativeLaunchSplash() {
  const liveVersion = useWbLiveVersion();
  const [splashText, setSplashText] = useState<string | null>(null);
  const [fading, setFading] = useState(false);
  const [gone, setGone] = useState(false);
  // null = not decided yet (keep the SSR markup mounted so hydration
  // matches), true = native shell (run the show), false handled via gone.
  const [native, setNative] = useState<boolean | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);

  // ── Decide whether we are in the native shell ──
  // The head script (layout.tsx) already set <html data-native-app> before
  // first paint when the origin is the Capacitor WebView. Belt & braces:
  // re-check the Capacitor bridge in case of an exotic setup where the
  // origin check missed. If neither signals native within a short grace
  // period, silently remove ourselves - desktop browsers and the Electron
  // exe never see the splash (CSS keeps it hidden) and we don't burn a
  // requestAnimationFrame loop there for nothing.
  useEffect(() => {
    const isNative = () => document.documentElement.hasAttribute('data-native-app');
    try {
      const c = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
      if (c && c.isNativePlatform && c.isNativePlatform() && !isNative()) {
        document.documentElement.setAttribute('data-native-app', '1');
      }
    } catch {
      /* no bridge - fine */
    }
    if (isNative()) {
      setNative(true);
      return;
    }
    const t = setTimeout(() => {
      if (!isNative()) setGone(true);
      else setNative(true);
    }, 300);
    return () => clearTimeout(t);
  }, []);

  // ── Random splash text (same pool as the desktop splash) ──
  useEffect(() => {
    if (!native) return;
    let alive = true;
    fetch('/splash-texts.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((data: { splashTexts?: string[] }) => {
        if (!alive) return;
        const list = data && Array.isArray(data.splashTexts) ? data.splashTexts : FALLBACK_TEXTS;
        setSplashText(String(list[Math.floor(Math.random() * list.length)]));
      })
      .catch(() => {
        if (alive) setSplashText(FALLBACK_TEXTS[Math.floor(Math.random() * FALLBACK_TEXTS.length)]);
      });
    return () => {
      alive = false;
    };
  }, [native]);

  // ── The cube scene: hero cube spin cycle + mini cube pop-ins ──
  // (direct DOM writes from rAF, exactly like splashscreen.html - never
  // touches React state, so the animation can't be starved by renders)
  useEffect(() => {
    if (!native) return;
    const world = worldRef.current;
    const hero = heroRef.current;
    if (!world || !hero) return;

    const randomHue = () => Math.floor(Math.random() * 360);

    function makeCube(size: number, hue: number) {
      const cube = document.createElement('div');
      cube.style.cssText = `position:absolute;width:${size}px;height:${size}px;transform-style:preserve-3d;--h:${hue};`;
      const half = size / 2;
      const faces: Array<[string, string, string]> = [
        ['1.00', 'translateZ(' + half + 'px)', ''],
        ['.72', 'rotateY(180deg) translateZ(' + half + 'px)', ''],
        ['.86', 'rotateY(90deg) translateZ(' + half + 'px)', ''],
        ['.66', 'rotateY(-90deg) translateZ(' + half + 'px)', ''],
        ['1.22', 'rotateX(90deg) translateZ(' + half + 'px)', ''],
        ['.55', 'rotateX(-90deg) translateZ(' + half + 'px)', ''],
      ];
      faces.forEach(([bright, transform]) => {
        const el = document.createElement('div');
        el.style.cssText = [
          'position:absolute',
          'inset:0',
          'background:hsl(var(--h,250) 74% 58% / .92)',
          'border:2px solid hsl(var(--h,250) 80% 72% / .95)',
          'box-shadow:inset 0 0 18px hsl(var(--h,250) 80% 30% / .55)',
          'transform:' + transform,
          'filter:brightness(' + bright + ')',
        ].join(';');
        cube.appendChild(el);
      });
      return cube;
    }

    // hero cube: size/position + ITS SIX FACES (the JSX renders the empty
    // container - the faces are plain DOM nodes created here, exactly like
    // splashscreen.html's makeCube, so the rAF loop can transform the cube
    // container without React ever re-rendering the faces)
    const HERO = 84;
    hero.style.left = `calc(50% - ${HERO / 2}px)`;
    hero.style.top = `calc(50% - ${HERO / 2}px)`;
    hero.style.width = HERO + 'px';
    hero.style.height = HERO + 'px';
    hero.style.setProperty('--h', '250');
    const heroHalf = HERO / 2;
    const heroFaces: Array<[string, string]> = [
      ['1.00', 'translateZ(' + heroHalf + 'px)'],
      ['.72', 'rotateY(180deg) translateZ(' + heroHalf + 'px)'],
      ['.86', 'rotateY(90deg) translateZ(' + heroHalf + 'px)'],
      ['.66', 'rotateY(-90deg) translateZ(' + heroHalf + 'px)'],
      ['1.22', 'rotateX(90deg) translateZ(' + heroHalf + 'px)'],
      ['.55', 'rotateX(-90deg) translateZ(' + heroHalf + 'px)'],
    ];
    heroFaces.forEach(([bright, transform]) => {
      const el = document.createElement('div');
      el.style.cssText = [
        'position:absolute',
        'inset:0',
        'background:hsl(var(--h,250) 74% 58% / .92)',
        'border:2px solid hsl(var(--h,250) 80% 72% / .95)',
        'box-shadow:inset 0 0 18px hsl(var(--h,250) 80% 30% / .55)',
        'transform:' + transform,
        'filter:brightness(' + bright + ')',
      ].join(';');
      hero.appendChild(el);
    });

    // mini building cubes (pop in one by one under the hero)
    const MINI = 34;
    const GAP = 12;
    const platformCount = 5;
    const minis: Array<{ el: HTMLDivElement; delay: number }> = [];
    const rowWidth = platformCount * MINI + (platformCount - 1) * GAP;
    for (let i = 0; i < platformCount; i++) {
      const c = makeCube(MINI, randomHue());
      const x = -(rowWidth / 2) + (MINI / 2) + i * (MINI + GAP);
      const y = HERO / 2 + MINI / 2 + 16;
      c.style.left = `calc(50% - ${MINI / 2}px)`;
      c.style.top = `calc(50% - ${MINI / 2}px)`;
      c.style.transform = `translate3d(${x}px,${y}px,0) rotateY(${i * 24 - 24}deg) scale(0.05)`;
      c.style.opacity = '0';
      c.style.setProperty('--tx', x + 'px');
      c.style.setProperty('--ty', y + 'px');
      world.appendChild(c);
      minis.push({ el: c, delay: 420 + i * 380 });
    }

    // spin cycle: spin (ease-out) → hold → spin → hold (same rhythm as desktop)
    const SPIN_MS = 1400;
    const HOLD1_MS = 900;
    const HOLD2_MS = 1250;
    const CYCLE = SPIN_MS + HOLD1_MS + SPIN_MS + HOLD2_MS;
    const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
    const t0 = performance.now();
    let raf = 0;

    const frame = (now: number) => {
      const t = (now - t0) % CYCLE;
      let yRot: number;
      if (t < SPIN_MS) yRot = 360 * easeOutCubic(t / SPIN_MS);
      else if (t < SPIN_MS + HOLD1_MS) yRot = 360;
      else if (t < SPIN_MS + HOLD1_MS + SPIN_MS) yRot = 360 + 360 * easeOutCubic((t - SPIN_MS - HOLD1_MS) / SPIN_MS);
      else yRot = 720;
      const bob = Math.sin((now - t0) / 520) * 5;
      const hover = -(HERO / 2 + 26);
      hero.style.transform = `translate3d(0,${hover + bob}px,0) rotateY(${yRot}deg)`;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    // pop the minis in (CSS animation, one-shot)
    const popTimers = minis.map((m) =>
      setTimeout(() => {
        m.el.style.opacity = '1';
        m.el.style.animation = 'wb-nls-pop .62s cubic-bezier(.22,1.4,.36,1) both';
      }, m.delay)
    );

    // random repaints
    const hueTimer = window.setInterval(() => hero.style.setProperty('--h', String(randomHue())), 820);
    const miniHueTimer = window.setInterval(() => {
      const m = minis[Math.floor(Math.random() * minis.length)];
      if (m) m.el.style.setProperty('--h', String(randomHue()));
    }, 1400);

    return () => {
      cancelAnimationFrame(raf);
      popTimers.forEach(clearTimeout);
      clearInterval(hueTimer);
      clearInterval(miniHueTimer);
      minis.forEach((m) => m.el.remove());
      while (hero.firstChild) hero.removeChild(hero.firstChild);
    };
  }, [native]);

  // ── Closing: min display time from page-load start, then fade out ──
  useEffect(() => {
    if (!native) return;
    const remaining = Math.max(0, MIN_ANIM_MS - performance.now());
    const closeT = setTimeout(() => setFading(true), remaining);
    // watchdog: never trap the user on the splash
    const watchdog = setTimeout(() => setGone(true), WATCHDOG_MS);
    return () => {
      clearTimeout(closeT);
      clearTimeout(watchdog);
    };
  }, [native]);

  // unmount after the fade has actually played
  useEffect(() => {
    if (!fading) return;
    const t = setTimeout(() => setGone(true), FADE_OUT_MS + 80);
    return () => clearTimeout(t);
  }, [fading]);

  // 14 floating particles (same vibe as the desktop splash).
  // seededRand() keeps the values identical between the SSR pass and the
  // hydration pass (Math.random() made every load a mismatch).
  const particles = useMemo(
    () =>
      Array.from({ length: 14 }, (_, i) => ({
        left: `${seededRand(i * 5 + 1) * 100}%`,
        top: `${58 + seededRand(i * 5 + 2) * 42}%`,
        size: 2 + seededRand(i * 5 + 3) * 2.5,
        duration: `${7 + seededRand(i * 5 + 4) * 8}s`,
        delay: `${-seededRand(i * 5 + 5) * 10}s`,
        key: i,
      })),
    []
  );

  if (gone) return null;

  return (
    <div
      ref={rootRef}
      className="wb-native-splash"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        overflow: 'hidden',
        background: '#0a0a1a',
        opacity: fading ? 0 : 1,
        transition: `opacity ${FADE_OUT_MS}ms ease`,
        pointerEvents: fading ? 'none' : 'auto',
        fontFamily: 'system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
        userSelect: 'none',
        willChange: 'opacity',
      }}
    >
      <style>{`
        @keyframes wb-nls-float {
          0%   { transform: translateY(0) scale(1); opacity: 0; }
          10%  { opacity: .7; }
          90%  { opacity: .5; }
          100% { transform: translateY(-46vh) scale(.6); opacity: 0; }
        }
        @keyframes wb-nls-logo-bob {
          0%, 100% { transform: translateY(0); }
          50%      { transform: translateY(-8px); }
        }
        @keyframes wb-nls-pop {
          0%   { transform: translate3d(var(--tx,0), var(--ty,0), 0) scale(0.05); opacity: 0; }
          60%  { opacity: 1; }
          100% { transform: translate3d(var(--tx,0), var(--ty,0), 0) scale(1); opacity: 1; }
        }
        @keyframes wb-nls-bar {
          0%   { transform: translateX(-110%); }
          100% { transform: translateX(360%); }
        }
        @keyframes wb-nls-pulse {
          from { transform: rotate(-4deg) scale(1); }
          to   { transform: rotate(-4deg) scale(1.07); }
        }
      `}</style>

      {/* background */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'radial-gradient(ellipse 120% 80% at 50% 30%, #12122b 0%, #0a0a1a 65%), #0a0a1a',
        }}
      />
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
      {/* vignette */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: 'radial-gradient(ellipse 100% 100% at 50% 50%, transparent 55%, rgba(0,0,0,.5) 100%)',
          pointerEvents: 'none',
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
            animation: `wb-nls-float ${p.duration} linear infinite`,
            animationDelay: p.delay,
            opacity: 0,
          }}
        />
      ))}

      {/* stage: logo + splash text on top, cube scene below */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        {/* logo */}
        <div
          style={{
            marginTop: '10vh',
            width: 'min(78vw, 560px)',
            display: 'flex',
            justifyContent: 'center',
            animation: 'wb-nls-logo-bob 4.2s ease-in-out infinite',
            filter: 'drop-shadow(0 0 26px rgba(99,102,241,.32)) drop-shadow(0 4px 14px rgba(0,0,0,.6))',
          }}
        >
          <img src="/logos/text_logo_simple.png" alt="WeildBuild" style={{ width: '100%', height: 'auto', display: 'block' }} />
        </div>

        {/* random splash text */}
        <div
          style={{
            marginTop: 18,
            color: '#fde047',
            fontStyle: 'italic',
            fontWeight: 800,
            fontSize: 'clamp(15px, 4.5vw, 21px)',
            letterSpacing: '.3px',
            textShadow: '2px 2px 0 rgba(0,0,0,.85), 0 0 18px rgba(253,224,71,.25)',
            animation: 'wb-nls-pulse .9s ease-in-out infinite alternate',
            maxWidth: '86vw',
            textAlign: 'center',
            transform: 'rotate(-4deg)',
          }}
        >
          {splashText ?? 'WeildBuild.'}
        </div>

        {/* 3D cube scene */}
        <div
          style={{
            flex: 1,
            width: '100%',
            position: 'relative',
            perspective: '860px',
            perspectiveOrigin: '50% 30%',
          }}
        >
          {/* shadow ellipse */}
          <div
            style={{
              position: 'absolute',
              left: '50%',
              top: '44%',
              width: 240,
              height: 56,
              transform: 'translate(-50%, 74px)',
              background: 'radial-gradient(ellipse at center, rgba(0,0,0,.55) 0%, transparent 68%)',
              filter: 'blur(6px)',
              pointerEvents: 'none',
            }}
          />
          {/* cube world */}
          <div
            ref={worldRef}
            style={{
              position: 'absolute',
              left: '50%',
              top: '44%',
              transform: 'translate(-50%, -50%) rotateX(-21deg)',
              transformStyle: 'preserve-3d',
            }}
          >
            <div ref={heroRef} style={{ position: 'absolute', transformStyle: 'preserve-3d', willChange: 'transform' }} />
          </div>
        </div>
      </div>

      {/* bottom bar */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: 58,
          padding: '0 22px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 13,
          color: '#8b8fa8',
          background: 'linear-gradient(transparent, rgba(5,5,15,.72))',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 150,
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
                animation: 'wb-nls-bar 1.15s ease-in-out infinite',
              }}
            />
          </div>
          <span>Loading WeildBuild...</span>
        </div>
        <div style={{ color: '#6b7089', fontWeight: 600, letterSpacing: '.4px' }}>{liveVersion}, mobile</div>
      </div>
    </div>
  );
}
