'use client';

import { useEffect } from 'react';

// ═══════════════════════════════════════════════════════════════════
// GlobalContextMenuGuard (1.0)
//
// The desktop app is a game platform, not a web page: right-click is a
// CAMERA control in-game (orbit), and the WebView's default context menu
// (Back / Refresh / Save as / Print / Inspect) must never appear anywhere
// - not on canvases, not on buttons, not on text. The in-game viewports
// already suppressed it locally; this guard makes it app-wide (lobby,
// studio, settings, auth, everywhere) by preventing the default on every
// contextmenu event, on the capture phase, before anything else can show
// a menu.
// ═══════════════════════════════════════════════════════════════════
export function GlobalContextMenuGuard() {
  useEffect(() => {
    const block = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('contextmenu', block, true); // capture phase
    return () => window.removeEventListener('contextmenu', block, true);
  }, []);
  return null;
}
