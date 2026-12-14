'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useAuth } from '@/lib/store';
import { reportWbAppContext } from '@/lib/updater/wb-updater';

const CreateStudio = dynamic(
  () => import('@/components/CreateStandalone').then((mod) => mod.CreateStandalone),
  {
    ssr: false,
    loading: () => <StudioBootSplash />,
  }
);

// ═══════════════════════════════════════════════════════════════════
// /studio, the studio at www.<your-domain>.com/studio, for everyone.
//
// v2.1 (user request): visiting /studio while NOT logged into an
// account now starts a GUEST session automatically (Guest-NNNN) and
// opens the editor anyway, building is never behind a login wall.
// Logged-in users go straight in; guests get a small "guest mode"
// hint bar on top (their session is deleted on sign out, exactly
// like the Continue as Guest flow on the landing page).
//
// v1.1 (user request): /studio now mounts CreateStandalone (the same
// wrapper /create uses) so it has the floating Test Play, Save and
// Exit buttons that were missing. The Exit button sends the user to
// the root route.
// ═══════════════════════════════════════════════════════════════════

function StudioBootSplash() {
  return (
    <div className="h-screen w-screen flex items-center justify-center" style={{ background: 'var(--wb-bg-app, #1a1a2a)' }}>
      <div className="text-center">
        <img src="/logos/logo.png" alt="WeildBuild" className="w-16 h-16 rounded-2xl mx-auto mb-4 animate-pulse" />
        <h2 className="text-lg font-bold text-white/80 mb-2">Loading WeildBuild Studio</h2>
        <p className="text-sm text-white/30">Initializing 3D engine...</p>
        <div className="mt-4 w-48 h-1 bg-white/5 rounded-full mx-auto overflow-hidden">
          <div className="h-full bg-gradient-to-r from-green-400 to-emerald-500 rounded-full animate-pulse" style={{ width: '60%' }} />
        </div>
      </div>
    </div>
  );
}

export default function StudioPage() {
  const { isLoggedIn, refreshUser, loginAsGuest, user } = useAuth();
  // "checking" = deciding which session this browser gets (restored user
  // vs guest), "ready" = the studio may mount, "offline" = the server
  // could not be reached, the studio still opens fully local.
  const [phase, setPhase] = useState<'checking' | 'ready' | 'offline'>('checking');

  // Update engine context: this whole route IS the studio editor, so the
  // updater delays its install prompt until the player leaves.
  useEffect(() => {
    reportWbAppContext({ inStudio: true, inGame: false });
    return () => reportWbAppContext({ inStudio: false, inGame: false });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // 1. Is there already a session on this device?
      try {
        await refreshUser();
      } catch { /* server unreachable - handled below */ }
      if (cancelled) return;
      if (useAuth.getState().isLoggedIn) { if (!cancelled) setPhase('ready'); return; }
      // 2. Not logged in → automatic guest session (user request: /studio
      //    as a guest). If the server is unreachable, still open the
      //    studio fully local rather than blocking the builder.
      const result = await loginAsGuest().catch(() => null);
      if (cancelled) return;
      if (result?.success) setPhase('ready');
      else setPhase('offline');
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The session state settled after the effect ran (refreshUser /
  // loginAsGuest update the store synchronously from our calls above).
  const sessionReady = phase === 'ready' && isLoggedIn;
  if (phase === 'checking' || (phase === 'ready' && !isLoggedIn && !user)) {
    return <StudioBootSplash />;
  }

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden">
      {/* Guest mode hint bar, only for the auto-created guest session. */}
      {user?.is_guest && (
        <div
          className="shrink-0 flex items-center justify-center gap-2 px-4 py-1.5 text-xs font-bold"
          style={{ background: 'linear-gradient(180deg, #f0ad4e, #f0ad4e)', color: '#1a1a1a', borderBottom: '2.5px solid #1a1a1a' }}
          data-testid="wb-studio-guest-bar"
        >
          You are building as a guest.
          <span className="font-semibold opacity-80">Sign out from the app to create a free account and publish your games.</span>
        </div>
      )}
      {phase === 'offline' && (
        <div
          className="shrink-0 flex items-center justify-center gap-2 px-4 py-1.5 text-xs font-bold"
          style={{ background: 'linear-gradient(180deg, #ff9a8a, #dc3545)', color: '#fff', borderBottom: '2.5px solid #1a1a1a' }}
        >
          Could not reach the WeildBuild server, the studio is running offline on this device.
        </div>
      )}
      <div className="flex-1 min-h-0">
        <CreateStudio />
      </div>
    </div>
  );
}
