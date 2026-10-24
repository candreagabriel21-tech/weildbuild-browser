import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";
import { ServerConnectionPopup } from "@/components/app/ServerConnectionPopup";
import { ModerationPopup } from "@/components/app/ModerationPopup";
import { SessionExpiredPopup } from "@/components/app/SessionExpiredPopup";
import { NotificationPopup } from "@/components/app/NotificationPopup";
import { AnnouncementLetter } from "@/components/app/AnnouncementLetter";
import { GlobalContextMenuGuard } from "@/components/app/GlobalContextMenuGuard";
import { NativeLaunchSplash } from "@/components/app/NativeLaunchSplash";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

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
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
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
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}>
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
            OS-level notification at the same time */}
        <NotificationPopup />
        {/* Announcement letters ("WeildBuild Updates"): opened by clicking a
            toast card or an inbox row; readable on every screen, mid-game too */}
        <AnnouncementLetter />
      </body>
    </html>
  );
}
