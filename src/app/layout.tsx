import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "WeildBuild: Let's start building!",
  description: "Create, shape, edit. Your world, your rules... literally.",
  icons: { icon: "/logos/logo.png" },
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  themeColor: "#f0f0f0",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        {/* Apply the saved theme before first paint so there is no flash of the wrong theme. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var v=JSON.parse(localStorage.getItem("wb-visual-settings-v2")||"{}");if(v.dark_mode===true)document.documentElement.removeAttribute("data-theme");else document.documentElement.setAttribute("data-theme","light");if(v.ui_scale)document.documentElement.style.setProperty("--wb-ui-scale",String(Math.min(2,Math.max(0.6,v.ui_scale))));if(v.reduce_motion)document.documentElement.dataset.reduceMotion="1";}catch(e){}`,
          }}
        />
      </head>
      <body className="wb-app-bg" style={{ fontFamily: "var(--font-body)" }}>
        {children}
      </body>
    </html>
  );
}
