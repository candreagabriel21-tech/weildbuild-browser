'use client';

// ════════════════════════════════════════════════════════════════════
// WeildBuild - Tower Sword Fight: background music player (v7.1 pass 4)
// ════════════════════════════════════════════════════════════════════
// Plays the 4 arena tracks with a 5-second silent gap between each song
// (per the owner's spec).
//
// v7.1 pass 4 (user request): a track can NEVER repeat until every
// other track has played at least once - the playlist is drawn WITHOUT
// replacement and only reshuffled (into a fresh queue) once empty.
//
// v7.1 pass 3: the controls sit at the TOP MIDDLE of the screen with a
// SKIP button. Skip jumps straight to the next track (no gap) - mid-song
// or mid-gap.
//
// Browsers block autoplay until a user gesture, so this only mounts
// AFTER the player clicks "Play" on the pre-added game card (the click
// is the gesture that unlocks the AudioContext). The component creates
// one <audio> element and advances through the queue.
//
// Inert when `active` is false (returns null), so normal games are
// unaffected.
// ════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { isMusicMuted, onMusicMuteChange } from '@/lib/music-mute';

const TRACKS = [
  '/sounds/tower-sword-fight/music/half_machine.mp3',
  '/sounds/tower-sword-fight/music/machine.mp3',
  '/sounds/tower-sword-fight/music/mini_boss.mp3',
  '/sounds/tower-sword-fight/music/quickly.mp3',
];
const GAP_SECONDS = 5;     // silence between songs
const DEFAULT_VOLUME = 0.35;

/** Fisher-Yates shuffle (returns a new array). */
function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** File name without extension, underscores -> spaces (for the label). */
function trackLabel(src: string): string {
  const base = src.split('/').pop() ?? '';
  return base.replace(/\.mp3$/i, '').replace(/[_-]/g, ' ');
}

/**
 * Background music for the Tower Sword Fight pre-added game. Mount this
 * as a sibling of the play viewport (DOM, outside the Canvas). It owns a
 * hidden <audio> element and cycles through a WITHOUT-REPLACEMENT queue:
 * the same track cannot play again until every other track has played
 * (the queue only refills - freshly shuffled - once exhausted).
 */
export function TowerSwordFightMusic({ active }: { active: boolean }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // The without-replacement queue + the index of the current track.
  const queueRef = useRef<string[]>([]);
  const indexRef = useRef(0);
  const [muted, setMuted] = useState(false);
  const [trackName, setTrackName] = useState('');
  const gapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Start the track at `index` in the queue (src + label + play). */
  const startAt = useCallback((index: number) => {
    indexRef.current = index;
    const next = queueRef.current[index];
    if (!next) return;
    setTrackName(trackLabel(next));
    if (audioRef.current) {
      audioRef.current.src = next;
      void audioRef.current.play().catch(() => { /* will retry later */ });
    }
  }, []);

  /**
   * Advance to the next track, optionally after a silent gap. When the
   * queue is exhausted it is REFILLED with a fresh shuffle of all tracks
   * - so a track can only repeat once every other track has played.
   */
  const advance = useCallback((withGap: boolean) => {
    const start = () => {
      let next = indexRef.current + 1;
      if (next >= queueRef.current.length) {
        // Queue exhausted: refill with a fresh shuffle (the just-played
        // track CAN re-enter here - everyone else has now played once).
        queueRef.current = shuffle(TRACKS);
        next = 0;
      }
      startAt(next);
    };
    if (gapTimerRef.current) { clearTimeout(gapTimerRef.current); gapTimerRef.current = null; }
    if (withGap) {
      gapTimerRef.current = setTimeout(start, GAP_SECONDS * 1000);
    } else {
      start();
    }
  }, [startAt]);

  useEffect(() => {
    if (!active) return;
    // Build the first shuffled queue when the game starts.
    queueRef.current = shuffle(TRACKS);
    startAt(0);

    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = DEFAULT_VOLUME;

    // The AudioContext is unlocked by the Play click (a user gesture),
    // so play() should resolve. If it rejects (rare), we just wait - the
    // next track swap retries.
    void audio.play().catch(() => { /* will retry on next track */ });

    const onEnded = () => advance(true);
    audio.addEventListener('ended', onEnded);

    return () => {
      audio.removeEventListener('ended', onEnded);
      if (gapTimerRef.current) clearTimeout(gapTimerRef.current);
      audio.pause();
      audio.src = '';
    };
  }, [active, advance, startAt]);

  // Mute toggle (the speaker button).
  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);

  // pass 13 (UI): sync with the shared music-mute flag the GamePlayer
  // "music toggle" button flips, so the in-HUD speaker + the menu button
  // always agree.
  useEffect(() => {
    setMuted(isMusicMuted());
    return onMusicMuteChange((m) => setMuted(m));
  }, []);

  if (!active) return null;

  return (
    <>
      <audio ref={audioRef} preload="auto" />
      {/* Top-middle cluster: track name + skip + mute (the user's
          requested placement, replacing the old bottom-right button). */}
      <div
        className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-2 py-1 rounded-xl pointer-events-auto"
        style={{ background: 'rgba(30,25,82,0.93)', border: '2.5px solid #1a1a1a' }}
        role="group"
        aria-label="Music controls"
      >
        <span className="text-[11px] font-bold text-white/90 max-w-[140px] truncate" title={trackName}>
          {trackName || 'Music'}
        </span>
        {/* Skip: next track immediately (no gap), even mid-song. */}
        <button
          onClick={() => advance(false)}
          className="wb-btn w-8 h-8 flex items-center justify-center"
          title="Skip to the next song"
          aria-label="Skip to the next song"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
            <polygon points="5,4 15,12 5,20" />
            <rect x="16" y="4" width="3" height="16" rx="0.6" />
          </svg>
        </button>
        {/* Mute toggle. */}
        <button
          onClick={() => setMuted((m) => !m)}
          className="wb-btn w-8 h-8 flex items-center justify-center"
          title={muted ? 'Unmute music' : 'Mute music'}
          aria-label={muted ? 'Unmute music' : 'Mute music'}
        >
          {muted ? (
            // Muted icon: speaker with X
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <line x1="23" y1="9" x2="17" y2="15" />
              <line x1="17" y1="9" x2="23" y2="15" />
            </svg>
          ) : (
            // Playing icon: speaker with sound waves
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
            </svg>
          )}
        </button>
      </div>
    </>
  );
}

