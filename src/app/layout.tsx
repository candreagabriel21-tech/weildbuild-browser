import type { Metadata } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { ServerConnectionPopup } from "@/components/app/ServerConnectionPopup";
import { ModerationPopup } from "@/components/app/ModerationPopup";
import { SessionExpiredPopup } from "@/components/app/SessionExpiredPopup";
import { NotificationPopup } from "@/components/app/NotificationPopup";
import { AnnouncementLetter } from "@/components/app/AnnouncementLetter";
import { GlobalContextMenuGuard } from "@/components/app/GlobalContextMenuGuard";
import { NativeLaunchSplash } from "@/components/app/NativeLaunchSplash";
// v1.12: Auto-update system. UpdatePopup is the in-app card that
// drives the whole update flow (prompt / installing / success /
// error). It lives in the root layout so it works on every screen
// including mid-game, and sits ABOVE the announcement letter and
// notification cards but BELOW moderation/connection pop-ups. The
// pop-up gate in src/lib/updater/popup-gate.ts blocks every other
// in-app pop-up from opening while the update card is open, and
// releases them when it closes (per the spec).
import { UpdatePopup } from "@/components/app/UpdatePopup";
// v1.11.1 LATENCY FIX: preconnect to the API + Realtime servers so the
// TLS handshake is already done by the time the first apiFetch() fires
// on boot. Saves 150-300 ms on the first request (the TLS handshake
// was previously part of the boot critical path).
import { API_URL, REALTIME_URL } from "@/lib/server-config";

// Only emit <link rel="preconnect"> for cross-origin https URLs. Same-
// origin (sandbox web preview, where API_URL is "") needs no preconnect,
// and emitting one with an empty href is invalid HTML.
const PRECONNECT_API = API_URL.startsWith("https://") ? API_URL : null;
const PRECONNECT_REALTIME = REALTIME_URL.startsWith("https://") ? REALTIME_URL : null;

// WEBUILD MERGE: the Google display/body fonts are gone - the WeBuild look
// is plain Arial/Helvetica everywhere (see --font-display/--font-body in
// globals.css). No next/font needed.

export const metadata: Metadata = {
  title: "WeildBuild - Let's start building!",
  description: "Create, shape, edit. Your world, your rules... literally.",
  icons: { icon: "/logos/logo.png" },
  // 1.0.2: PWA manifest - makes the app installable and lets PWABuilder
  // package it for the Microsoft Store (see BUILD-AND-SHARE.md).
  manifest: "/manifest.webmanifest",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // WEBUILD MERGE: no next/font variable classes anymore - globals.css
    // declares the Arial font stacks directly on :root.
    <html
      lang="en"
      suppressHydrationWarning
    >
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
        {/* v1.11.1 LATENCY FIX: preconnect to the API + Realtime servers
            so the TLS handshake + DNS resolution finish BEFORE the first
            apiFetch() fires on boot. With these in place, the first
            /api/bootstrap request skips the 150-300 ms TLS handshake
            cost (it was previously on the boot critical path). */}
        {PRECONNECT_API && (
          <>
            <link rel="preconnect" href={PRECONNECT_API} crossOrigin="anonymous" />
            <link rel="dns-prefetch" href={PRECONNECT_API} />
          </>
        )}
        {PRECONNECT_REALTIME && (
          <>
            <link rel="preconnect" href={PRECONNECT_REALTIME} crossOrigin="anonymous" />
            <link rel="dns-prefetch" href={PRECONNECT_REALTIME} />
          </>
        )}
        {/* v2.0: apply the saved visual theme BEFORE first paint. The
            retro "Classic" (light) look is the default now, so without
            this early script every load would flash the dark :root vars
            for a frame before React applies data-theme. Reads the same
            settings key as visual-settings.ts. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var d=true;try{var s=JSON.parse(localStorage.getItem('wb-visual-settings-v2'));if(s&&typeof s.dark_mode==='boolean')d=s.dark_mode;try{document.documentElement.setAttribute('data-ui-style',s&&s.ui_style==='old'?'old':'new')}catch(e2){}if(!d)document.documentElement.setAttribute('data-theme','light');}catch(e){document.documentElement.setAttribute('data-theme','light');}})();`,
          }}
        />
        {/* 1.0.3: detect the Capacitor mobile shell BEFORE first paint so the
            animated launch splash (NativeLaunchSplash below) is revealed with
            zero flash on phones, and stays hidden everywhere else (desktop
            browsers + the Electron exe, which has its own splash window). */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var n=false;try{var c=window.Capacitor;n=!!(c&&c.isNativePlatform&&c.isNativePlatform())}catch(e){}if(!n&&(location.protocol==='capacitor:'||location.protocol==='ionic:'||(location.protocol==='https:'&&location.hostname==='localhost')))n=true;if(n)document.documentElement.setAttribute('data-native-app','1')}catch(e){}})();`,
          }}
        />
      </head>
      <body className="antialiased bg-background text-foreground">
        {/* 1.0: no right-click context menu anywhere in the app (game platform,
            not a web page - right-click is a camera control in-game) */}
        <GlobalContextMenuGuard />
        {/* 1.0.3: animated cube launch splash for the mobile (Capacitor) build.
            Rendered on every route but only visible when data-native-app is
            set (see the head script) - the desktop exe keeps its own splash
            window, so it never sees this one. */}
        <NativeLaunchSplash />
        {children}
        <Toaster />
        {/* Connection pop-up: explains Main Server problems in plain English (lives here so it works on every page) */}
        <ServerConnectionPopup />
        {/* Moderation pop-ups (warnings & bans): same style as the connection
            pop-up, works on every screen, ban stays until it is lifted */}
        <ModerationPopup />
        {/* "You've been signed out" pop-up: the session heartbeat raises it
            the moment the server invalidates the session (ban handled above) */}
        <SessionExpiredPopup />
        {/* Tiny notification cards (new messages / friend events): show
            anywhere - including inside a running game - and fire the
            OS-level notification at the same time. The update pop-up
            gate (popup-gate.ts) defers these cards while an update card
            is open, then re-fires them when it closes. */}
        <NotificationPopup />
        {/* Announcement letters ("WeildBuild Updates"): opened by clicking a
            toast card or an inbox row; readable on every screen, mid-game
            too. Same gate as the notification cards: deferred while the
            update card is open. */}
        <AnnouncementLetter />
        {/* v1.12: Auto-update card (prompt / installing / success / error).
            Lives in the root layout so it appears on every screen. The
            updater store holds the pop-up gate while this card is open so
            every other in-app pop-up (above) is deferred until it closes. */}
        <UpdatePopup />
      </body>
    </html>
  );
}
