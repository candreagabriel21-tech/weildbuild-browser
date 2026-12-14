'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useAuth } from '@/lib/store';
import { reportWbAppContext } from '@/lib/updater/wb-updater';

const CreateStandalone = dynamic(
  () => import('@/components/CreateStandalone').then((mod) => mod.CreateStandalone),
  {
    ssr: false,
    loading: () => <CreateBootSplash />,
  }
);

// ═══════════════════════════════════════════════════════════════════
// /create - the new studio route (v1.1, user request)
//
// Mirrors /studio: auto-creates a guest session if the visitor isn't
// logged in (so building is never behind a login wall), then mounts the
// CreateStandalone wrapper that adds the floating action bar (Test Play,
// Save, Exit) which /studio was missing. The Exit button sends the user
// to the root route (https://www.weildbuild.app/).
// ═══════════════════════════════════════════════════════════════════

function CreateBootSplash() {
  return (
    <div className="h-screen w-screen flex items-center justify-center" style={{ background: 'var(--wb-bg-app, #1a1a2a)' }}>
      <div className="text-center">
        <img src="/logos/logo.png" alt="WeildBuild" className="w-16 h-16 rounded-2xl mx-auto mb-4 animate-pulse" />
        <h2 className="text-lg font-bold text-white/80 mb-2">Loading WeildBuild Create</h2>
        <p className="text-sm text-white/30">Initializing 3D engine...</p>
        <div className="mt-4 w-48 h-1 bg-white/5 rounded-full mx-auto overflow-hidden">
          <div className="h-full bg-gradient-to-r from-green-400 to-emerald-500 rounded-full animate-pulse" style={{ width: '60%' }} />
        </div>
      </div>
    </div>
  );
}

export default function CreatePage() {
  const { isLoggedIn, refreshUser, loginAsGuest, user } = useAuth();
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
      try {
        await refreshUser();
      } catch { /* server unreachable - handled below */ }
      if (cancelled) return;
      if (useAuth.getState().isLoggedIn) { if (!cancelled) setPhase('ready'); return; }
      // Not logged in → automatic guest session (same path as /studio).
      const result = await loginAsGuest().catch(() => null);
      if (cancelled) return;
      if (result?.success) setPhase('ready');
      else setPhase('offline');
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sessionReady = phase === 'ready' && isLoggedIn;
  if (phase === 'checking' || (phase === 'ready' && !isLoggedIn && !user)) {
    return <CreateBootSplash />;
  }

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden">
      {/* Guest mode hint bar, same as /studio. */}
      {user?.is_guest && (
        <div
          className="shrink-0 flex items-center justify-center gap-2 px-4 py-1.5 text-xs font-bold"
          style={{ background: 'linear-gradient(180deg, #f0ad4e, #f0ad4e)', color: '#1a1a1a', borderBottom: '2.5px solid #1a1a1a' }}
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
        <CreateStandalone />
      </div>
    </div>
  );
}
