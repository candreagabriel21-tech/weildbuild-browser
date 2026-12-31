'use client';

// GameErrorBoundary + useGameCrashWatcher - FAIL LOUD inside a game
//
// Before this, any exception thrown while rendering the 3D viewport (a world
// with a missing field, a buggy script hook, a three.js call on a dead object)
// unmounted the whole React subtree under the canvas: the player saw a blank
// page or a loading curtain that never lifted, with the reason only in the
// console. Now the game shows the error at once, with the way out.
//
//   <GameErrorBoundary onLeave={onExit}> ...viewport... </GameErrorBoundary>
//   useGameCrashWatcher(active, onFatal)   - window "error" / "unhandledrejection"
//
// Text uses . and , only (no dashes), matching the other in-game dialogs.

import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

export interface GameFatalError {
  title: string;
  message: string;
}

/** The panel itself. Also used by the crash watcher and for fatal join errors. */
export function GameFatalPanel({ error, onLeave, onRetry }: { error: GameFatalError; onLeave: () => void; onRetry?: () => void }) {
  return (
    <div className="absolute inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-[70] p-4">
      <Card className="text-[#f4f1ff] max-w-md" style={{ background: '#45494b', border: '2.5px solid #1a1a1a', borderRadius: 14, boxShadow: '0 5px 0 #1a1a1a' }}>
        <CardHeader className="pb-2">
          <CardTitle className="text-lg text-[#f0ad4e] flex items-center gap-2" style={{ fontFamily: 'var(--font-display)' }}>
            <TriangleAlert className="w-5 h-5 text-[#f0ad4e]" />
            {error.title}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-[#cfc8f7] leading-relaxed break-words">{error.message}</p>
          <p className="text-xs text-[#9a90db]">The game stopped because of this error. It was not hidden, so it can be fixed.</p>
          <div className="flex gap-2">
            {onRetry && (
              <Button
                className="flex-1 text-[#1a1a1a] font-bold"
                style={{ background: '#6bcb77', border: '2.5px solid #1a1a1a', boxShadow: '0 4px 0 #1a1a1a' }}
                onClick={onRetry}
              >
                Try Again
              </Button>
            )}
            <Button
              className="flex-1 text-[#1a1a1a] font-bold"
              style={{ background: '#f0ad4e', border: '2.5px solid #1a1a1a', boxShadow: '0 4px 0 #1a1a1a' }}
              onClick={onLeave}
            >
              Leave Game
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function describe(e: unknown): string {
  if (e instanceof Error) return e.message || e.name;
  if (typeof e === 'string') return e;
  try { return JSON.stringify(e); } catch { return String(e); }
}

interface BoundaryProps { onLeave: () => void; children: ReactNode }
interface BoundaryState { error: GameFatalError | null }

/** Catches render errors thrown anywhere inside the game viewport. */
export class GameErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(e: unknown): BoundaryState {
    return { error: { title: 'The game hit an error', message: describe(e) } };
  }

  componentDidCatch(e: unknown, info: { componentStack?: string }): void {
    console.error('[game] render error:', e, info?.componentStack);
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <GameFatalPanel
          error={this.state.error}
          onLeave={this.props.onLeave}
          onRetry={() => this.setState({ error: null })}
        />
      );
    }
    return this.props.children;
  }
}

/** Surface errors that do NOT pass through React (an exception inside a
 *  three.js frame callback, a rejected promise in a script hook). Without
 *  this they only print to the console while the frame loop silently stops. */
export function useGameCrashWatcher(active: boolean, onFatal: (e: GameFatalError) => void): void {
  const onFatalRef = useRef(onFatal);
  useEffect(() => { onFatalRef.current = onFatal; }, [onFatal]);
  useEffect(() => {
    if (!active) return;
    const seen = new Set<string>();
    const report = (message: string) => {
      if (!message || seen.has(message)) return;
      seen.add(message);
      // Resource load noise (a missing texture, a blocked font) is not a game crash.
      if (/Failed to load resource|Load failed|NetworkError|Loading (CSS )?chunk|ResizeObserver loop/.test(message)) return;
      onFatalRef.current({ title: 'The game hit an error', message });
    };
    const onError = (ev: ErrorEvent) => report(ev.error ? describe(ev.error) : ev.message);
    const onRejection = (ev: PromiseRejectionEvent) => report(describe(ev.reason));
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, [active]);
}

/** A fatal error the game shell owns, with the same panel. */
export function useGameFatalError(): [GameFatalError | null, (e: GameFatalError) => void, () => void] {
  const [error, setError] = useState<GameFatalError | null>(null);
  return [error, setError, () => setError(null)];
}
