'use client';

// ════════════════════════════════════════════════════════════════════
// WeildBuild - Tower Sword Fight: background music player (v7.1)
// ════════════════════════════════════════════════════════════════════
// Plays the 4 arena tracks in a random order, looping forever, with a
// 5-second silent gap between each song (per the owner's spec).
//
// Browsers block autoplay until a user gesture, so this only mounts
// AFTER the player clicks "Play" on the pre-added game card (the click
// is the gesture that unlocks the AudioContext). The component creates
// one <audio> element and advances through a shuffled playlist.
//
// Inert when `active` is false (returns null), so normal games are
// unaffected.
// ════════════════════════════════════════════════════════════════════

import { useEffect, useRef, useState } from 'react';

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

/**
 * Background music for the Tower Sword Fight pre-added game. Mount this
 * as a sibling of the play viewport (DOM, outside the Canvas). It owns
 * a hidden <audio> element and cycles through shuffled tracks with a
 * 5-second gap between each.
 */
export function TowerSwordFightMusic({ active }: { active: boolean }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // The playlist (shuffled) + the index of the currently-playing track.
  const playlistRef = useRef<string[]>([]);
  const indexRef = useRef(0);
  // 'playing' | 'gapping' (in the 5s silence between songs).
  const [muted, setMuted] = useState(false);
  const gapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!active) return;
    // Build the first shuffled playlist when the game starts.
    playlistRef.current = shuffle(TRACKS);
    indexRef.current = 0;

    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = DEFAULT_VOLUME;
    audio.src = playlistRef.current[0];

    // The AudioContext is unlocked by the Play click (a user gesture),
    // so play() should resolve. If it rejects (rare, e.g. the gesture
    // was somehow lost), we just wait - the next track swap retries.
    void audio.play().catch(() => { /* will retry on next track */ });

    const onEnded = () => {
      // 5-second gap, then advance to the next track.
      if (gapTimerRef.current) clearTimeout(gapTimerRef.current);
      gapTimerRef.current = setTimeout(() => {
        indexRef.current += 1;
        // Reshuffle when we've played every track (so the order keeps
        // varying across loops, not just the first one).
        if (indexRef.current >= playlistRef.current.length) {
          playlistRef.current = shuffle(TRACKS);
          indexRef.current = 0;
        }
        if (audioRef.current) {
          audioRef.current.src = playlistRef.current[indexRef.current];
          void audioRef.current.play().catch(() => { /* ignore */ });
        }
      }, GAP_SECONDS * 1000);
    };
    audio.addEventListener('ended', onEnded);

    return () => {
      audio.removeEventListener('ended', onEnded);
      if (gapTimerRef.current) clearTimeout(gapTimerRef.current);
      audio.pause();
      audio.src = '';
    };
  }, [active]);

  // Mute toggle (the speaker button).
  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);

  if (!active) return null;

  return (
    <>
      <audio ref={audioRef} preload="auto" />
      <button
        onClick={() => setMuted((m) => !m)}
        className="absolute bottom-4 right-4 z-30 w-11 h-11 wb-btn flex items-center justify-center"
        title={muted ? 'Unmute music' : 'Mute music'}
        aria-label={muted ? 'Unmute music' : 'Mute music'}
      >
        {muted ? (
          // Muted icon: speaker with X
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
            <line x1="23" y1="9" x2="17" y2="15" />
            <line x1="17" y1="9" x2="23" y2="15" />
          </svg>
        ) : (
          // Playing icon: speaker with sound waves
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
          </svg>
        )}
      </button>
    </>
  );
}
