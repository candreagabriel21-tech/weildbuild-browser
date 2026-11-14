'use client';

// ═══════════════════════════════════════════════════════════
// WeildBuild - Orientation gate (v7.1 pass 8)
// ═══════════════════════════════════════════════════════════
// The owner's spec: the APP (home, studio, games - everything after
// login) plays in LANDSCAPE on phones/tablets. A held-in-portrait
// device shows a full-screen "rotate your device" overlay until the
// user turns it sideways; the overlay clears the instant the
// orientation matches.
//
// Desktops and touch-laptops with a fine pointer are left alone (they
// are already wide). The landing page + sign-in/sign-up cards are NOT
// gated - portrait is permitted there (the spec: "portrait mode only
// in the landing page and the sign-up/sign-in cards"), so this gate is
// only mounted inside the logged-in app shell with expected="landscape".
//
// Web can't truly LOCK orientation without the Screen Orientation API +
// fullscreen (flaky, needs a user gesture). The overlay is the reliable
// mobile-game pattern: it doesn't force the OS, it blocks the UI until
// the user rotates voluntarily.

import { useEffect, useState } from 'react';
import { isTouchDevice } from '@/lib/mobile';

type Expected = 'landscape' | 'portrait';

export function OrientationGate({ expected = 'landscape' }: { expected?: Expected }) {
  const [wrong, setWrong] = useState(false);
  const [touch, setTouch] = useState(false);

  useEffect(() => {
    // SSR guard + only enforce on real touch devices.
    if (typeof window === 'undefined') return;
    const isTouch = isTouchDevice();
    setTouch(isTouch);
    if (!isTouch) return;

    const check = () => {
      const portrait =
        window.matchMedia('(orientation: portrait)').matches ||
        window.innerHeight > window.innerWidth;
      setWrong(expected === 'landscape' ? portrait : !portrait);
    };
    check();
    const mq = window.matchMedia('(orientation: portrait)');
    const onChange = () => check();
    mq.addEventListener?.('change', onChange);
    window.addEventListener('resize', onChange);
    window.addEventListener('orientationchange', onChange);
    return () => {
      mq.removeEventListener?.('change', onChange);
      window.removeEventListener('resize', onChange);
      window.removeEventListener('orientationchange', onChange);
    };
  }, [expected]);

  if (!touch || !wrong) return null;

  const toLandscape = expected === 'landscape';
  return (
    <div
      className="fixed inset-0 z-[3000] flex flex-col items-center justify-center text-center p-8 select-none"
      style={{ background: '#1a1a1a' }}
      aria-live="polite"
      role="dialog"
    >
      <div style={{ marginBottom: 20 }} className="animate-pulse">
        {/* A phone outline that rotates to hint the direction. */}
        <svg
          width="84"
          height="84"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#f0ad4e"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{
            transform: toLandscape ? 'rotate(90deg)' : 'rotate(0deg)',
            transition: 'transform 0.45s ease',
          }}
        >
          <rect x="5" y="2" width="14" height="20" rx="2.5" />
          <line x1="12" y1="18.5" x2="12" y2="18.5" />
        </svg>
      </div>
      <p
        className="text-white text-xl font-extrabold"
        style={{ fontFamily: 'var(--font-display)' }}
      >
        Rotate your device
      </p>
      <p className="text-white/60 text-sm mt-2 max-w-xs">
        {toLandscape
          ? 'WeildBuild plays in landscape. Turn your device sideways to continue.'
          : 'This page is best in portrait. Turn your device upright to continue.'}
      </p>
    </div>
  );
}
