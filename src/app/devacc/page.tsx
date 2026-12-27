'use client';

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { useAuth, isDevModeActive } from "@/lib/store";
import { API_URL, REALTIME_URL } from "@/lib/server-config";
import { InfoPageLayout } from "@/components/landing/InfoPageLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Terminal, Copy, Check, Play, LogOut, ShieldCheck, Cpu, Server } from "lucide-react";

// ==================== /devacc - LOCAL DEVELOPER ACCOUNT ====================
// This page mints a developer account that lives ONLY in this browser.
// Creating it, using it and deleting it never sends anything to any
// server, so you can work on WeildBuild locally without touching the
// real platform (no account rows, no sessions, no rate limits used up).

const ENV_LOCAL_TEXT = `# .env.local for the WeildBuild browser app (put next to package.json)
# Point the app at the servers started by "npm run local" in weildbuild-server.
NEXT_PUBLIC_API_URL=http://localhost:8765
NEXT_PUBLIC_REALTIME_URL=http://localhost:8766`;

export default function DevAccountPage() {
  const router = useRouter();
  const { user, isLoggedIn, loginAsDev, logout } = useAuth();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  // hydration guard: the dev state lives in localStorage, which only
  // exists after mount
  const [mounted, setMounted] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  const devActive = mounted && isLoggedIn && !!user?.is_dev && isDevModeActive();

  const handleCreate = () => {
    setError("");
    setBusy(true);
    const result = loginAsDev(name);
    setBusy(false);
    if (!result.success) {
      setError(result.error || "Could not create the account");
      return;
    }
    router.push("/");
  };

  const handleSignOut = async () => {
    await logout();
    setName("");
  };

  const copyEnv = async () => {
    try {
      await navigator.clipboard.writeText(ENV_LOCAL_TEXT);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch { /* clipboard blocked; the block below is selectable */ }
  };

  return (
    <InfoPageLayout
      title="Developer Account"
      subtitle="A local-only account for working on WeildBuild without touching the platform servers"
      lastUpdated="v1.2.2"
    >
      <div className="prose prose-invert max-w-none">

        {/* Status card */}
        <Card className="!bg-white/5 border-white/10 mb-10">
          <CardContent className="p-6 space-y-4">
            <div className="flex items-center gap-3">
              <ShieldCheck className="w-6 h-6 text-green-400 shrink-0" />
              <div>
                <h2 className="text-lg font-bold text-white m-0">Your dev account</h2>
                <p className="text-white/50 text-sm m-0">Stored in this browser only. Nothing is sent anywhere.</p>
              </div>
            </div>
            {devActive && user ? (
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-white font-bold text-base px-3 py-1.5 rounded-lg bg-white/10 font-mono" data-testid="wb-devacc-current">
                  {user.username}
                </span>
                <Link href="/" className="inline-flex">
                  <Button className="gap-1.5 bg-[#28a745] hover:bg-[#2ea44f] text-white font-bold" data-testid="wb-devacc-open">
                    <Play className="w-4 h-4" /> Open WeildBuild
                  </Button>
                </Link>
                <Button variant="outline" className="gap-1.5 border-white/20 text-white/70 hover:text-white" onClick={() => void handleSignOut()} data-testid="wb-devacc-signout">
                  <LogOut className="w-4 h-4" /> Sign out
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-white/60 text-sm">
                  {mounted
                    ? "No dev account on this machine yet. Pick a name and create one - the whole thing happens in your browser."
                    : "Loading your dev account state..."}
                </p>
                <div className="flex flex-wrap gap-2 items-start">
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) handleCreate(); }}
                    placeholder="Dev username (3-20 letters, numbers, underscores)"
                    className="max-w-md !bg-black/40 border-white/15 text-white font-mono"
                    maxLength={20}
                    data-testid="wb-devacc-name"
                  />
                  <Button className="gap-1.5 bg-[#28a745] hover:bg-[#2ea44f] text-white font-bold" disabled={busy || !name.trim()} onClick={handleCreate} data-testid="wb-devacc-create">
                    <Cpu className="w-4 h-4" /> Create dev account
                  </Button>
                </div>
                {error && <p className="text-red-400 text-sm font-semibold" data-testid="wb-devacc-error">{error}</p>}
              </div>
            )}
          </CardContent>
        </Card>

        {/* What it is / is not */}
        <section className="mb-10">
          <h2 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
            <span className="text-indigo-400">01</span> What a dev account can do
          </h2>
          <ul className="space-y-3 text-white/60">
            <li className="flex gap-3"><span className="text-green-400 mt-1">+</span><span><strong className="text-white">Full studio access.</strong> Build worlds, save local drafts and use the editors exactly like a signed-in player.</span></li>
            <li className="flex gap-3"><span className="text-green-400 mt-1">+</span><span><strong className="text-white">Play the built-in games.</strong> Tower Sword Fight and Build to Survive launch as usual (multiplayer rooms still need a running game host).</span></li>
            <li className="flex gap-3"><span className="text-green-400 mt-1">+</span><span><strong className="text-white">Zero server contact for auth.</strong> No login calls, no session checks, no heartbeat: the account exists in localStorage and nowhere else.</span></li>
            <li className="flex gap-3"><span className="text-amber-400 mt-1">!</span><span><strong className="text-white">Guest-style limits.</strong> Publishing, the shop, friends, invites and chat stay off, because all of those write to a real account on the server.</span></li>
            <li className="flex gap-3"><span className="text-amber-400 mt-1">!</span><span><strong className="text-white">One browser only.</strong> Clearing site data deletes it. It never appears on another device and never reaches any database.</span></li>
          </ul>
        </section>

        {/* Local platform instructions */}
        <section className="mb-10">
          <h2 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
            <span className="text-indigo-400">02</span> Run the whole platform on your machine
          </h2>
          <p className="text-white/60 leading-relaxed mb-4">
            A dev account covers the auth side. When you also want the real servers running locally
            (accounts, publishing, multiplayer), the server repo has a one-command setup:
          </p>
          <Card className="!bg-black/60 border-white/10 mb-4">
            <CardContent className="p-5 font-mono text-sm text-white/80 space-y-1.5">
              <p><span className="text-white/40"># 1. clone the server repo, then inside it:</span></p>
              <p>npm run local</p>
              <p className="pt-2"><span className="text-white/40"># starts: main server :8765, realtime :8766, game host :8767,</span></p>
              <p><span className="text-white/40"># plus an embedded test database in .local-test/ (never your real one)</span></p>
            </CardContent>
          </Card>
          <p className="text-white/60 leading-relaxed mb-4">
            Then point your local browser app at those servers. Copy this into a <code className="text-indigo-300">.env.local</code> file
            in the browser repo folder (next to <code className="text-indigo-300">package.json</code>) and run <code className="text-indigo-300">npm run dev</code>:
          </p>
          <Card className="!bg-black/60 border-white/10">
            <CardContent className="p-5 relative">
              <button
                onClick={() => void copyEnv()}
                className="absolute top-3 right-3 inline-flex items-center gap-1.5 text-xs font-bold text-white/60 hover:text-white px-2.5 py-1.5 rounded-lg bg-white/10 transition-colors"
                data-testid="wb-devacc-copy-env"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? "Copied" : "Copy"}
              </button>
              <pre className="font-mono text-sm text-white/80 whitespace-pre-wrap m-0"><code>{ENV_LOCAL_TEXT}</code></pre>
            </CardContent>
          </Card>
          <div className="flex flex-wrap gap-4 mt-4 text-sm text-white/50" data-testid="wb-devacc-endpoints">
            <span className="inline-flex items-center gap-1.5"><Server className="w-4 h-4 text-indigo-400" /> Main server here: <code className="text-white/80">{API_URL}</code></span>
            <span className="inline-flex items-center gap-1.5"><Terminal className="w-4 h-4 text-violet-400" /> Realtime here: <code className="text-white/80">{REALTIME_URL}</code></span>
          </div>
          <p className="text-white/40 text-sm mt-3">
            Those two lines show what THIS copy of the app was built with. If they say onrender.com, you are on the
            production build; the .env.local above switches a local build to your local servers.
          </p>
        </section>

        {/* Why guest rules apply */}
        <section className="mb-4">
          <h2 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
            <span className="text-indigo-400">03</span> Good to know
          </h2>
          <ul className="space-y-3 text-white/60">
            <li className="flex gap-3"><span className="text-indigo-400 mt-1">*</span><span>Dev accounts carry the guest flag on purpose: every server-write button is disabled client-side, so a local account can never send a half-valid request to the production server.</span></li>
            <li className="flex gap-3"><span className="text-indigo-400 mt-1">*</span><span>Want real accounts during local testing? Register normally against your LOCAL server (the embedded database) - the dev account is just the zero-setup shortcut.</span></li>
            <li className="flex gap-3"><span className="text-indigo-400 mt-1">*</span><span>This page is public but harmless: it only ever writes to your own browser, never to the platform.</span></li>
          </ul>
        </section>

        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-10 text-center">
          <Link href="/" className="inline-flex items-center gap-2 text-white/40 hover:text-white/70 transition-colors text-sm">
            Back to WeildBuild
          </Link>
        </motion.div>
      </div>
    </InfoPageLayout>
  );
}
