'use client';

import { useState } from 'react';
import { useAuth } from '@/lib/store';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { AuthDialogs } from '@/components/landing/AuthDialogs';
import { DiscordWidget } from '@/components/landing/DiscordWidget';
import { playClickSound } from '@/lib/sounds';
import { ArrowRight, LogOut, Wrench, Star } from 'lucide-react';

// ═══════════════════════════════════════════════════════════════════
// LandingPage (v2.0 RETRO) - old-internet welcome mat.
//
// The v2.0 "Fun & Games" theme: lavender dot-grid paper, chunky ink
// borders, the new pixel-art text logo, an old-school marquee strip
// and big beveled candy buttons. The page stays simple: swooshing
// "Welcome to..." above the centered logo, "Ready to Start Playing?"
// and the join button below it.
//
// Nav links match the info-page footer set: Devlogs / Rules / Terms /
// Privacy.
// ═══════════════════════════════════════════════════════════════════

// The old-internet marquee strip: "★ WELCOME TO WEILDBUILD ★ BUILD..."
// duplicated twice so the -50% translate loop is seamless.
const MARQUEE_ITEMS = [
  'WELCOME TO WEILDBUILD',
  'BUILD YOUR OWN WORLDS',
  'PLAY WITH FRIENDS',
  '100% FREE',
  'CREATE ANYTHING',
  'SHARE YOUR GAMES',
];

function MarqueeStrip() {
  const row = (key: string) => (
    <span key={key} className="inline-flex items-center">
      {MARQUEE_ITEMS.map((item, i) => (
        <span key={`${key}-${i}`} className="inline-flex items-center">
          <Star className="w-3.5 h-3.5 mx-3 fill-[#241e63] text-[#241e63] shrink-0" />
          <span className="font-bold tracking-wide">{item}</span>
        </span>
      ))}
    </span>
  );
  return (
    <div className="wb-marquee bg-[#ffc93c] text-[#241e63] border-b-[3px] border-[#241e63] py-1.5 text-xs select-none" style={{ fontFamily: 'var(--font-display)' }}>
      <div className="wb-marquee-track">
        {row('a')}
        {row('b')}
      </div>
    </div>
  );
}

export default function LandingPage() {
  const { isLoggedIn, user, refreshUser, logout } = useAuth();
  const [authSignal, setAuthSignal] = useState(0);

  const triggerAuth = () => setAuthSignal(s => s + 1);

  return (
    <div className="min-h-screen flex flex-col wb-app-bg">
      {/* Old-internet marquee strip */}
      <MarqueeStrip />

      {/* Navigation - white bar with a chunky ink border */}
      <nav className="sticky top-0 z-50 bg-white/95 backdrop-blur-sm border-b-[3px] border-[#241e63] shadow-[0_3px_0_rgba(36,30,99,0.15)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center gap-3">
              {/* v2.1: the square logo sits EDGE-TO-EDGE inside its ink border
                  (no white padding ring around it — the logo art is a
                  full-bleed square, so any padding looked like stray
                  whitespace between the logo and its border). */}
              <div className="rounded-lg border-2 border-[#241e63] shadow-[0_2px_0_#241e63] overflow-hidden">
                <img src="/logos/logo.png" alt="WeildBuild" className="w-10 h-10 object-cover block" />
              </div>
              <img src="/logos/text_logo_retro.png" alt="WeildBuild" className="h-8 w-auto object-contain wb-pixel" />
            </div>

            <div className="hidden md:flex items-center gap-5" style={{ fontFamily: 'var(--font-display)' }}>
              <Link href="/devlogs" className="text-[#4a4288] hover:text-[#5865f2] transition-colors text-sm font-bold">Devlogs</Link>
              <Link href="/rules" className="text-[#4a4288] hover:text-[#5865f2] transition-colors text-sm font-bold">Rules</Link>
              <Link href="/terms" className="text-[#4a4288] hover:text-[#5865f2] transition-colors text-sm font-bold">Terms</Link>
              <Link href="/privacy" className="text-[#4a4288] hover:text-[#5865f2] transition-colors text-sm font-bold">Privacy</Link>
            </div>

            <div className="flex items-center gap-3">
              {isLoggedIn && user ? (
                <>
                  <div className="hidden sm:flex items-center gap-2 text-sm text-[#241e63] font-bold">
                    <div className="w-7 h-7 rounded-full bg-gradient-to-br from-[#8b94ff] to-[#5865f2] border-2 border-[#241e63] flex items-center justify-center text-white text-xs font-extrabold">
                      {user.username[0].toUpperCase()}
                    </div>
                    <span>{user.username}</span>
                    <span className="wb-tag wb-tag-yellow">💰 {user.webuy}</span>
                  </div>
                  <Link href="/studio">
                    <Button className="wb-btn gap-2" onClick={() => playClickSound()}>
                      <Wrench className="w-4 h-4" />
                      Open Studio
                    </Button>
                  </Link>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-[#6e66ad] hover:text-[#241e63] hover:bg-[#e9e4ff]"
                    onClick={() => { playClickSound(); logout(); }}
                  >
                    <LogOut className="w-4 h-4" />
                  </Button>
                </>
              ) : (
                <AuthDialogs openSignal={authSignal} />
              )}
            </div>
          </div>
        </div>
      </nav>

      {/* Hero - the whole page: "Welcome to..." swooshes in above the
          centered pixel logo, with the ready-to-play headline + CTA below */}
      <main className="flex-1 relative overflow-hidden flex items-center justify-center">
        <div className="relative z-10 text-center px-4 py-14 sm:py-16 flex flex-col items-center w-full">
          {/* "Welcome to..." - swooshes in on load */}
          <p className="wb-swoosh text-xl sm:text-3xl font-bold text-[#4a4288] mb-5 sm:mb-7" style={{ fontFamily: 'var(--font-display)' }}>
            Welcome to...
          </p>

          {/* Text logo - dead center of the screen, with a chunky drop shadow */}
          <div className="wb-rise relative" style={{ animationDelay: '220ms' }}>
            <img
              src="/logos/text_logo_retro.png"
              alt="WeildBuild"
              className="h-28 sm:h-40 md:h-44 w-auto object-contain max-w-[88vw] wb-pixel"
              style={{ filter: 'drop-shadow(0 6px 0 rgba(36, 30, 99, 0.25))' }}
            />
            {/* v2.1 "The Game" sticker - old-internet badge, slightly
                rotated (no icon - just the text, per user request) */}
            <div className="wb-sticker absolute -top-1 -right-2 sm:right-2 rotate-6 text-[11px] sm:text-xs">
              The Game
            </div>
          </div>

          {/* Ready to Start Playing? - v2.1: a touch lighter (#4a4288, the
              page's soft indigo) so the big headline reads friendlier and
              the gradient half carries the contrast. */}
          <h1 className="wb-rise text-2xl sm:text-4xl mt-8 sm:mt-10 mb-8 sm:mb-10 leading-tight text-[#4a4288]" style={{ fontFamily: 'var(--font-display)', fontWeight: 800, animationDelay: '420ms' }}>
            Ready to <span className="gradient-text">Start Playing?</span>
          </h1>

          {/* CTA button - big beveled candy. v2.1.1 (user request): the
              Sparkles icon was removed from the Join the Fun button - just
              the text and the arrow now, cleaner and less busy. */}
          <div className="wb-rise flex flex-col items-center" style={{ animationDelay: '580ms' }}>
            {!isLoggedIn ? (
              <Button
                className="wb-btn wb-btn-green text-base px-8 py-4 h-auto"
                onClick={() => { playClickSound(); triggerAuth(); }}
              >
                Join the Fun
                <ArrowRight className="w-5 h-5 ml-1" />
              </Button>
            ) : (
              <Link href="/studio">
                <Button className="wb-btn text-base px-8 py-4 h-auto" onClick={() => playClickSound()}>
                  <Wrench className="w-5 h-5 mr-1" />
                  Open Studio
                  <ArrowRight className="w-5 h-5 ml-1" />
                </Button>
              </Link>
            )}
          </div>
        </div>
      </main>

      {/* Footer - matches the classic paper look */}
      <footer className="border-t-[3px] border-[#241e63] bg-white/70 py-6">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-4">
            <div className="flex items-center gap-5 text-sm text-[#4a4288] font-bold" style={{ fontFamily: 'var(--font-display)' }}>
              <Link href="/devlogs" className="hover:text-[#5865f2] transition-colors">Devlogs</Link>
              <Link href="/rules" className="hover:text-[#5865f2] transition-colors">Rules</Link>
              <Link href="/terms" className="hover:text-[#5865f2] transition-colors">Terms</Link>
              <Link href="/privacy" className="hover:text-[#5865f2] transition-colors">Privacy</Link>
            </div>
            <span className="text-sm text-[#6e66ad]">© {new Date().getFullYear()} WeildBuild</span>
          </div>
        </div>
      </footer>

      {/* Floating Discord widget */}
      <DiscordWidget />
    </div>
  );
}
