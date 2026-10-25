'use client';

import { useState, useEffect } from 'react';
import { useAuth } from '@/lib/store';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { AuthDialogs } from '@/components/landing/AuthDialogs';
import { DiscordWidget } from '@/components/landing/DiscordWidget';
import { Sparkles, ArrowRight, LogOut, Wrench } from 'lucide-react';

// ═══════════════════════════════════════════════════════════════════
// LandingPage (1.0.3) - minimal welcome screen.
//
// The old marketing page (How to Play steps, Studio Editor feature
// list, Roadmap cards, Showcase, final CTA) is gone - the page is now
// just the centered text logo with a "Welcome to..." swoosh-in above
// it, "Ready to Start Playing?" + the join button under it.
//
// Nav links match the info-page footer set: Devlogs / Rules / Terms /
// Privacy. Style (colors, nav, footer, ambient glow) unchanged.
// ═══════════════════════════════════════════════════════════════════

export default function LandingPage() {
  const { isLoggedIn, user, refreshUser, logout } = useAuth();
  const [authSignal, setAuthSignal] = useState(0);

  // r12: when a guest clicks "Sign Up" inside the app, we drop them here
  // with a note to open the register dialog right away (no extra click
  // through "Join the Fun").
  useEffect(() => {
    try {
      if (typeof window !== "undefined" && sessionStorage.getItem("wb_open_signup") === "1") {
        sessionStorage.removeItem("wb_open_signup");
        setAuthSignal((s) => s + 1);
      }
    } catch {}
  }, []);

  const triggerAuth = () => setAuthSignal(s => s + 1);

  return (
    <div className="min-h-screen flex flex-col bg-[#0a0a1a]">
      {/* Navigation */}
      <nav className="sticky top-0 z-50 border-b border-white/5 bg-[#0a0a1a]/80 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center gap-3">
              <img src="/logos/logo.png" alt="WeildBuild" className="w-10 h-10 rounded-xl shadow-lg shadow-indigo-500/20" />
              <img src="/logos/text_logo_simple.png" alt="WeildBuild" className="h-7" />
            </div>

            <div className="hidden md:flex items-center gap-6">
              <Link href="/devlogs" className="text-white/60 hover:text-white transition-colors text-sm">Devlogs</Link>
              <Link href="/rules" className="text-white/60 hover:text-white transition-colors text-sm">Rules</Link>
              <Link href="/terms" className="text-white/60 hover:text-white transition-colors text-sm">Terms</Link>
              <Link href="/privacy" className="text-white/60 hover:text-white transition-colors text-sm">Privacy</Link>
            </div>

            <div className="flex items-center gap-3">
              {isLoggedIn && user ? (
                <>
                  <div className="hidden sm:flex items-center gap-2 text-sm text-white/70">
                    <div className="w-7 h-7 rounded-full bg-gradient-to-br from-indigo-400 to-violet-600 flex items-center justify-center text-white text-xs font-bold">
                      {user.username[0].toUpperCase()}
                    </div>
                    <span>{user.username}</span>
                    <span className="text-amber-400 font-semibold">💰 {user.webuy}</span>
                  </div>
                  <Link href="/studio">
                    <Button className="bg-gradient-to-r from-indigo-500 to-violet-600 hover:from-indigo-600 hover:to-violet-700 text-white border-0 shadow-lg shadow-indigo-500/25">
                      <Wrench className="w-4 h-4 mr-2" />
                      Open Studio
                    </Button>
                  </Link>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-white/60 hover:text-white hover:bg-white/10"
                    onClick={logout}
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
          centered text logo, with the ready-to-play headline + CTA below */}
      <main className="flex-1 relative overflow-hidden flex items-center justify-center">
        {/* Background gradient effects (kept from the old hero; the
            overflow-hidden on this section keeps the blur circles from
            stretching the page on phones) */}
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-1/4 left-[15%] w-72 h-72 sm:w-96 sm:h-96 bg-indigo-500/10 rounded-full blur-3xl" />
          <div className="absolute bottom-1/4 right-[15%] w-72 h-72 sm:w-96 sm:h-96 bg-violet-500/10 rounded-full blur-3xl" />
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-72 h-72 sm:w-96 sm:h-96 bg-purple-500/10 rounded-full blur-3xl" />
        </div>

        <div className="relative z-10 text-center px-4 py-14 sm:py-16 flex flex-col items-center w-full">
          {/* "Welcome to..." - swooshes in on load */}
          <p className="wb-swoosh text-xl sm:text-3xl font-semibold text-white/65 mb-5 sm:mb-7">
            Welcome to...
          </p>

          {/* Text logo - dead center of the screen */}
          <div className="wb-rise" style={{ animationDelay: '220ms' }}>
            <img src="/logos/text_logo_simple.png" alt="WeildBuild" className="h-28 sm:h-40 md:h-44 w-auto object-contain max-w-[88vw]" />
          </div>

          {/* Ready to Start Playing? */}
          <h1 className="wb-rise text-2xl sm:text-4xl font-extrabold text-white mt-8 sm:mt-10 mb-8 sm:mb-10 leading-tight" style={{ animationDelay: '420ms' }}>
            Ready to <span className="gradient-text">Start Playing?</span>
          </h1>

          {/* CTA button */}
          <div className="wb-rise" style={{ animationDelay: '580ms' }}>
            {!isLoggedIn ? (
              <Button
                className="bg-gradient-to-r from-indigo-500 to-violet-600 hover:from-indigo-600 hover:to-violet-700 text-white border-0 shadow-xl shadow-indigo-500/25 text-base px-8 py-4 h-auto"
                onClick={triggerAuth}
              >
                <Sparkles className="w-4 h-4 mr-2" />
                Join the Fun
                <ArrowRight className="w-4 h-4 ml-2" />
              </Button>
            ) : (
              <Link href="/studio">
                <Button className="bg-gradient-to-r from-indigo-500 to-violet-600 hover:from-indigo-600 hover:to-violet-700 text-white border-0 shadow-xl shadow-indigo-500/25 text-base px-8 py-4 h-auto">
                  <Wrench className="w-4 h-4 mr-2" />
                  Open Studio
                  <ArrowRight className="w-4 h-4 ml-2" />
                </Button>
              </Link>
            )}
          </div>
        </div>
      </main>

      {/* Footer - matches info page footers: links + copyright on the left */}
      <footer className="border-t border-white/5 py-6 bg-[#0a0a1a]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-4">
            <div className="flex items-center gap-5 text-sm text-white/40">
              <Link href="/devlogs" className="hover:text-white/70 transition-colors">Devlogs</Link>
              <Link href="/rules" className="hover:text-white/70 transition-colors">Rules</Link>
              <Link href="/terms" className="hover:text-white/70 transition-colors">Terms</Link>
              <Link href="/privacy" className="hover:text-white/70 transition-colors">Privacy</Link>
            </div>
            <span className="text-sm text-white/30">© {new Date().getFullYear()} WeildBuild</span>
          </div>
        </div>
      </footer>

      {/* Floating Discord widget */}
      <DiscordWidget />
    </div>
  );
}
