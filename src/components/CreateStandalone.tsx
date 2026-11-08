'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { StudioLayout } from '@/components/studio/StudioLayout';
import { useStudioStore } from '@/lib/studio-store';
import { saveLocalDraft, getCurrentDraftId, loadLocalDraft } from '@/lib/local-drafts';
import { playClickSound } from '@/lib/sounds';

// ═══════════════════════════════════════════════════════════════════
// /create (v1.1, user request)
//
// A standalone studio route that does everything /studio does, PLUS the
// floating action bar (Test Play, Save, Exit) the user said was missing
// from /studio. The Exit button sends the user back to the root route
// (https://www.weildbuild.app/).
//
// pass 26 (user request): the Save button NEVER publishes. It opens the
// save popup (name + green Save + red Cancel) and writes a device draft —
// the guest-mode behavior, for everyone. Publishing a game stays an
// explicit, separate action (File > Publish).
//
// Test Play: falls back to the in-studio TestPlayView (the same one
// /studio's ribbon uses) when no full-screen player is available - so the
// button always does something useful from /create.
// ═══════════════════════════════════════════════════════════════════

export function CreateStandalone() {
  const router = useRouter();

  const [guestSaveOpen, setGuestSaveOpen] = useState(false);
  const [guestSaveName, setGuestSaveName] = useState('My Game');
  const [guestSaving, setGuestSaving] = useState(false);

  // ─── Save: a named draft on this device, never a publish (pass 26) ───
  const handleSave = useCallback(async () => {
    if (guestSaving) return;
    // Prefill with the best name we know (the published edit session, the
    // universe, or the current draft's name).
    const s = useStudioStore.getState();
    const universeName = s.currentUniverseId
      ? (s.universes.get(s.currentUniverseId)?.name || '')
      : '';
    setGuestSaveName(
      (s.editingPublishedGame?.name || universeName || 'My Game').slice(0, 60),
    );
    setGuestSaveOpen(true);
  }, [guestSaving]);

  const handleGuestSave = useCallback(async () => {
    if (guestSaving) return;
    setGuestSaving(true);
    try {
      const name = (guestSaveName || '').trim() || 'My Game';
      const s = useStudioStore.getState();
      await saveLocalDraft({
        id: getCurrentDraftId(),
        name,
        description: s.editingPublishedGame?.description || '',
      });
      useStudioStore.getState().addConsoleMessage('success', `Saved draft "${name}" on this device. (Publishing stays in File > Publish.)`);
      setGuestSaveOpen(false);
    } catch (e: any) {
      useStudioStore.getState().addConsoleMessage('error', `Could not save draft: ${e?.message || e}`);
    } finally {
      setGuestSaving(false);
    }
  }, [guestSaveName, guestSaving]);

  // ─── Test Play (full-screen unavailable here, so we use the in-studio
  //     TestPlayView via the same event WeildCreateStudio would have
  //     caught). ───
  const handleTestPlay = useCallback(() => {
    const state = useStudioStore.getState();
    state.setActiveTool('Select');
    state.clearSelection();
    state.setGroupModeIds([]);
    state.setUnionModeIds([]);

    if (state.playState.isPlaying) {
      state.stopPlayMode();
      return;
    }
    // Use the in-studio test play view (StudioLayout swaps to it when
    // playState.isTestPlay is true). Find a spawn position.
    const objects = state.objects;
    let spawn: { x: number; y: number; z: number } | null = null;
    objects.forEach((obj) => {
      if ('isSpawnPoint' in obj && obj.isSpawnPoint && obj.position) {
        if (!spawn) spawn = { x: obj.position.x, y: obj.position.y + 3, z: obj.position.z };
      }
    });
    if (!spawn) {
      const ws = state.worldSettings;
      spawn = { x: ws.spawnPointPosition.x, y: ws.spawnPointPosition.y + 5, z: ws.spawnPointPosition.z };
    }
    state.startTestPlayMode({ x: spawn.x, y: spawn.y, z: spawn.z });
    state.restartPartReveal();
  }, []);

  // ─── Exit: just go back to the root route. ───
  const handleExit = useCallback(() => {
    router.push('/');
  }, [router]);

  // Ctrl+S also saves from /create (matches /studio's WeildCreateStudio).
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null;
      const typing = !!activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable);
      if (typing) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleSave]);

  // v1.1: if a draft ID is in localStorage, restore it on mount so the user
  // picks up where they left off.
  useEffect(() => {
    const id = getCurrentDraftId();
    if (!id) return;
    let cancelled = false;
    (async () => {
      try {
        const meta = await loadLocalDraft(id);
        if (!cancelled && meta) {
          useStudioStore.getState().addConsoleMessage('info', `Loaded draft "${meta.name}" from this device.`);
        }
      } catch { /* draft may have been deleted - ignore */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="w-full h-full relative">
      <StudioLayout />
      {/* Floating action bar (Test Play, Save, Exit) - what /studio was missing. */}
      <div className="absolute top-1 right-3 z-50 flex items-center gap-1.5">
        <button
          onClick={() => { playClickSound(); handleTestPlay(); }}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-white transition-all hover:brightness-110 active:translate-y-0.5 text-xs font-bold"
          style={{ background: 'linear-gradient(180deg, #6ff09a 0%, #3ecf6a 100%)', color: '#0c3a1e', border: '2px solid #0a0724', boxShadow: '0 2.5px 0 #060417, inset 0 1.5px 0 rgba(255,255,255,.35)' }}
          title="Test Play (launches your game inside the studio)"
        >
          <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
            <path d="M6.3 2.841A1.5 1.5 0 004 4.11V15.89a1.5 1.5 0 002.3 1.269l9.344-5.89a1.5 1.5 0 000-2.538L6.3 2.84z" />
          </svg>
          Test Play
        </button>
        <button
          onClick={() => { playClickSound(); handleSave(); }}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all hover:brightness-110 active:translate-y-0.5"
          style={{ background: 'linear-gradient(180deg, #7b84ff 0%, #5865f2 100%)', border: '2px solid #0a0724', boxShadow: '0 2.5px 0 #060417, inset 0 1.5px 0 rgba(255,255,255,.25)' }}
          title="Save this project as a draft on this device (Ctrl+S). Publishing is a separate action: File > Publish."
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" />
          </svg>
          Save
        </button>
        <button
          onClick={() => { playClickSound(); handleExit(); }}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all hover:brightness-110 active:translate-y-0.5 text-xs font-bold"
          style={{ background: 'linear-gradient(180deg, #ff9a8a 0%, #ff6b5e 100%)', border: '2px solid #0a0724', boxShadow: '0 2.5px 0 #060417, inset 0 1.5px 0 rgba(255,255,255,.25)' }}
          title="Exit to the WeildBuild home page"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
          Exit
        </button>
      </div>

      {/* Guest save popup (same UI as WeildCreateStudio's). */}
      {guestSaveOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 200,
            background: 'rgba(10, 7, 36, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          onClick={() => !guestSaving && setGuestSaveOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: 'linear-gradient(180deg, #1c1747 0%, #14102f 100%)',
              border: '3px solid #0a0724',
              borderRadius: 14,
              boxShadow: '0 6px 0 #060417, 0 12px 28px rgba(0,0,0,.55)',
              padding: 22,
              width: 'min(420px, 92vw)',
              color: '#fff',
            }}
          >
            <h3
              style={{
                fontFamily: 'var(--font-display), "Trebuchet MS", sans-serif',
                fontSize: 18,
                fontWeight: 800,
                color: '#ffd75e',
                textShadow: '0 2px 0 #060417',
                margin: 0,
                textAlign: 'center',
              }}
            >
              Save your game
            </h3>
            <p style={{ fontSize: 12, color: '#c8c2f5', textAlign: 'center', margin: '6px 0 16px' }}>
              What should the draft be called?
            </p>
            <input
              type="text"
              value={guestSaveName}
              onChange={(e) => setGuestSaveName(e.target.value)}
              placeholder="My Game..."
              maxLength={60}
              autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleGuestSave(); } }}
              style={{
                width: '100%',
                background: '#0a0724',
                border: '2px solid #2a2363',
                borderRadius: 8,
                color: '#fff',
                padding: '10px 12px',
                fontSize: 14,
                fontWeight: 600,
                outline: 'none',
              }}
            />
            <p style={{ fontSize: 10, color: '#8b80c0', marginTop: 8, marginBottom: 14 }}>
              Saved on this device as a local draft (My Saves in File &gt; My Drafts). Publishing stays a separate action: File &gt; Publish.
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                onClick={() => { playClickSound(); handleGuestSave(); }}
                disabled={guestSaving}
                style={{
                  flex: 1,
                  background: 'linear-gradient(180deg, #6ff09a 0%, #3ecf6a 100%)',
                  color: '#0c3a1e',
                  border: '2.5px solid #0a0724',
                  borderRadius: 8,
                  boxShadow: '0 3px 0 #060417, inset 0 1.5px 0 rgba(255,255,255,.35)',
                  padding: '10px 14px',
                  fontSize: 14,
                  fontWeight: 800,
                  cursor: guestSaving ? 'not-allowed' : 'pointer',
                  opacity: guestSaving ? 0.6 : 1,
                }}
              >
                {guestSaving ? 'Saving...' : 'Save'}
              </button>
              <button
                onClick={() => { playClickSound(); setGuestSaveOpen(false); }}
                disabled={guestSaving}
                style={{
                  flex: 1,
                  background: 'linear-gradient(180deg, #ff9a8a 0%, #ff6b5e 100%)',
                  color: '#fff',
                  border: '2.5px solid #0a0724',
                  borderRadius: 8,
                  boxShadow: '0 3px 0 #060417, inset 0 1.5px 0 rgba(255,255,255,.25)',
                  padding: '10px 14px',
                  fontSize: 14,
                  fontWeight: 800,
                  cursor: guestSaving ? 'not-allowed' : 'pointer',
                  opacity: guestSaving ? 0.6 : 1,
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
