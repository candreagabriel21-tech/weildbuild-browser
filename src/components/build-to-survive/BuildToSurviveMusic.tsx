'use client';

// ════════════════════════════════════════════════════════════════════
// WeildBuild - Build to Survive: background music player (v7.1 pass 11)
// ════════════════════════════════════════════════════════════════════
// Mirrors TowerSwordFightMusic exactly: plays the 9 owner-supplied arena
// tracks with a 5-second silent gap between songs, drawing the playlist
// WITHOUT replacement so a track can't repeat until every other track has
// played at least once (the queue only refills - freshly shuffled - once
// exhausted). Skip jumps straight to the next track (no gap).
//
// Browsers block autoplay until a user gesture, so this only mounts AFTER
// the player clicks "Play" on the pre-added game card (the click unlocks
// the AudioContext). Inert when `active` is false (returns null).
// ════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { isMusicMuted, onMusicMuteChange } from '@/lib/music-mute';

const TRACKS = [
  '/sounds/build-to-survive/music/Atmosphere1.mp3',
  '/sounds/build-to-survive/music/Dark_Fight.mp3',
  '/sounds/build-to-survive/music/Flying.mp3',
  '/sounds/build-to-survive/music/Game1.mp3',
  '/sounds/build-to-survive/music/Game2.mp3',
  '/sounds/build-to-survive/music/Game4.mp3',
  '/sounds/build-to-survive/music/Home.mp3',
  '/sounds/build-to-survive/music/Mystery.mp3',
  '/sounds/build-to-survive/music/TravelV3.mp3',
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

/** File name without extension, underscores/dashes -> spaces (for the label). */
function trackLabel(src: string): string {
  const base = src.split('/').pop() ?? '';
  return base.replace(/\.mp3$/i, '').replace(/[_-]/g, ' ');
}

/**
 * Background music for the Build to Survive pre-added game. Mount as a
 * sibling of the play viewport (DOM, outside the Canvas). Owns a hidden
 * <audio> element and cycles through a WITHOUT-REPLACEMENT queue.
 */
export function BuildToSurviveMusic({ active }: { active: boolean }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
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
   * queue is exhausted it is REFILLED with a fresh shuffle of all tracks.
   */
  const advance = useCallback((withGap: boolean) => {
    const start = () => {
      let next = indexRef.current + 1;
      if (next >= queueRef.current.length) {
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
    queueRef.current = shuffle(TRACKS);
    startAt(0);

    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = DEFAULT_VOLUME;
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

  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);

  // pass 13 (UI): the "music toggle" button next to the in-game menu (in
  // GamePlayer) flips the shared music-mute flag - subscribe so this <audio>
  // mutes/unmutes in response, and seed the local toggle from it.
  useEffect(() => {
    setMuted(isMusicMuted());
    return onMusicMuteChange((m) => setMuted(m));
  }, []);

  if (!active) return null;

  return (
    <>
      <audio ref={audioRef} preload="auto" />
      {/* Top-middle cluster: track name + skip + mute. Sits just under the
          build/disaster timer (offset down so the two don't overlap). */}
      <div
        className="absolute top-12 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-2 py-1 rounded-xl pointer-events-auto"
        style={{ background: 'rgba(30,25,82,0.93)', border: '2.5px solid #1a1a1a' }}
        role="group"
        aria-label="Music controls"
      >
        <span className="text-[11px] font-bold text-white/90 max-w-[140px] truncate" title={trackName}>
          {trackName || 'Music'}
        </span>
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
        <button
          onClick={() => setMuted((m) => !m)}
          className="wb-btn w-8 h-8 flex items-center justify-center"
          title={muted ? 'Unmute music' : 'Mute music'}
          aria-label={muted ? 'Unmute music' : 'Mute music'}
        >
          {muted ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <line x1="23" y1="9" x2="17" y2="15" />
              <line x1="17" y1="9" x2="23" y2="15" />
            </svg>
          ) : (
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
