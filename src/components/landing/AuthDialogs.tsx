'use client';

import { useState, useRef, useEffect } from 'react';
import { useAuth } from '@/lib/store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { LogIn, UserPlus } from 'lucide-react';
import { motion } from 'framer-motion';
import NextImage from 'next/image';
import { moderateText } from '@/components/app/shared';
import { AgreementCheckbox } from '@/components/app/AgreementCheckbox';

export function AuthDialogs({ openSignal = 0 }: { openSignal?: number }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // v1.0 (r12): "Continue as Guest" in-flight state.
  const [guestLoading, setGuestLoading] = useState(false);
  // The Terms/Rules/Privacy agreement box (Register tab only): the
  // Create Account button stays disabled until it is ticked.
  const [agreed, setAgreed] = useState(false);
  const { login, register, isLoggedIn, loginAsGuest } = useAuth();
  const lastSignalRef = useRef(openSignal);

  // When openSignal changes (incremented by parent), open the dialog in register mode
  useEffect(() => {
    if (openSignal !== lastSignalRef.current) {
      lastSignalRef.current = openSignal;
      setTab('register');
      setOpen(true);
    }
  }, [openSignal]);

  // v1.0 (r12): a guest clicked "Create Account" in the app's top bar. That
  // logs the guest out (their session is deleted by design) and lands on the
  // landing page; the flag left behind opens the register form immediately,
  // so the conversion path is ONE click, not "log out, then find signup".
  // (Same mount-once dialog pattern as the openSignal effect above - the
  // setState calls are intentional and run once on mount.)
  useEffect(() => {
    try {
      if (sessionStorage.getItem('wb_open_signup') === '1') {
        sessionStorage.removeItem('wb_open_signup');
        setTab('register'); // eslint-disable-line react-hooks/set-state-in-effect
        setOpen(true);
      }
    } catch {}
  }, []);

  if (isLoggedIn && open) {
    setOpen(false);
    setUsername('');
    setPassword('');
    setError('');
  }

  const handleSubmit = async () => {
    // Moderation check (same as AuthScreen)
    const moderatedName = moderateText(username);
    if (moderatedName !== username) { setError("Username contains inappropriate content"); return; }
    if (tab === 'register' && !agreed) { setError("Please agree to the Terms, Rules and Privacy Policy to continue"); return; }

    setError("");
    setLoading(true);
    const result = tab === 'login' ? await login(username, password) : await register(username, password);
    setLoading(false);
    if (result.success) {
      setOpen(false);
      setUsername('');
      setPassword('');
      setError('');
    } else {
      setError(result.error || 'Something went wrong');
    }
  };

  // v1.0 (r12): "Continue as Guest". The server invents a Guest-NNNN
  // account; on success we close the dialog like a normal login. Guests
  // can build, play, join servers and view people - the restricted things
  // (publish, shop, avatar, chat, friends, server settings, votes) show a
  // friendly "create a free account" hint wherever they appear.
  const handleGuest = async () => {
    setError('');
    setGuestLoading(true);
    const result = await loginAsGuest();
    setGuestLoading(false);
    if (result.success) {
      setOpen(false);
      setUsername('');
      setPassword('');
      setError('');
    } else {
      setError(result.error || 'Could not start a guest session');
    }
  };

  return (
    <>
      {/* Nav buttons (shown when logged out) */}
      {!isLoggedIn && (
        <div className="flex gap-3">
          <Button
            variant="ghost"
            className="text-white/80 hover:text-white hover:bg-white/10"
            onClick={() => { setTab('login'); setError(''); setOpen(true); }}
          >
            <LogIn className="w-4 h-4 mr-2" />
            Login
          </Button>
          {/* 1.0.1: the Sign Up button is hidden on phones (< sm) — on narrow
              screens it overlapped the logo/nav row. The big "Join the Fun"
              hero button opens the same register dialog, so nothing is lost. */}
          <Button
            className="hidden sm:inline-flex bg-gradient-to-r from-indigo-500 to-violet-600 hover:from-indigo-600 hover:to-violet-700 text-white border-0 shadow-lg shadow-indigo-500/25"
            onClick={() => { setTab('register'); setError(''); setOpen(true); }}
          >
            <UserPlus className="w-4 h-4 mr-2" />
            Sign Up
          </Button>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md p-0 border-0 bg-transparent shadow-none [&>button]:hidden">
          {/* Accessible title for screen readers (visually hidden) */}
          <DialogTitle className="sr-only">WeildBuild Login or Register</DialogTitle>
          {/* Full AuthScreen-style card inside the dialog */}
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.5, type: "spring" }}
            className="w-full"
          >
            <Card className="bg-slate-900/95 backdrop-blur-xl border-indigo-500/20 shadow-2xl shadow-indigo-500/10">
              <CardHeader className="text-center pb-2">
                <motion.div
                  animate={{ rotate: [0, 10, -10, 0] }}
                  transition={{ repeat: Infinity, duration: 3, repeatDelay: 2 }}
                  className="flex justify-center mb-1"
                >
                  <NextImage src="/logos/logo.png" alt="WeildBuild" width={64} height={64} className="rounded-xl object-contain" unoptimized />
                </motion.div>
                <img src="/logos/text_logo_simple.png" alt="WeildBuild" className="h-20 w-auto object-contain mx-auto" />
                <CardTitle className="text-3xl font-bold bg-gradient-to-r from-indigo-400 to-violet-400 bg-clip-text text-transparent sr-only">WeildBuild</CardTitle>
                <p className="text-slate-400 text-sm mt-2">Let&apos;s start building!</p>
              </CardHeader>
              <CardContent className="space-y-4 pt-4">
                <Tabs value={tab} onValueChange={(v) => { setTab(v as 'login' | 'register'); setError(''); }}>
                  <TabsList className="w-full bg-slate-800">
                    <TabsTrigger value="login" className="flex-1 data-[state=active]:bg-indigo-600">Login</TabsTrigger>
                    <TabsTrigger value="register" className="flex-1 data-[state=active]:bg-indigo-600">Register</TabsTrigger>
                  </TabsList>
                </Tabs>
                <div className="space-y-3">
                  <div>
                    <Input
                      placeholder="Username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      maxLength={20}
                      className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
                      onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
                    />
                    <div className="flex items-center justify-between mt-1">
                      <p className="text-[11px] text-slate-500">3-20 characters, letters, numbers & underscores</p>
                      <p className={`text-[11px] ${username.length > 20 ? 'text-red-400' : username.length > 0 && username.length < 3 ? 'text-amber-400' : 'text-slate-500'}`}>{username.length}/20</p>
                    </div>
                  </div>
                  <div>
                    <Input
                      type="password"
                      placeholder="Password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      maxLength={128}
                      className="bg-slate-800 border-slate-700 text-white placeholder:text-slate-500"
                      onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
                    />
                    <div className="flex items-center justify-between mt-1">
                      <p className="text-[11px] text-slate-500">Minimum 6 characters</p>
                      <p className={`text-[11px] ${password.length > 0 && password.length < 6 ? 'text-amber-400' : 'text-slate-500'}`}>{password.length}/128</p>
                    </div>
                  </div>
                </div>
                {error && (
                  <motion.p
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="text-red-400 text-sm text-center bg-red-500/10 py-2 px-3 rounded-lg"
                  >
                    {error}
                  </motion.p>
                )}
                {tab === 'register' && <AgreementCheckbox checked={agreed} onChange={setAgreed} id="wb-agree-dialog" />}
                {/* v1.0 (r12): green "Continue as Guest" ABOVE the main
                    Login / Create Account button, separated by a tiny "or". */}
                <div className="pt-1">
                  <Button
                    onClick={handleGuest}
                    disabled={guestLoading || loading}
                    className="w-full bg-gradient-to-r from-emerald-600 to-green-500 hover:from-emerald-500 hover:to-green-400 text-white font-semibold h-11 border-0"
                    title="Explore WeildBuild without an account. Build, play and join servers. Signing out deletes the session and everything in it."
                    data-testid="wb-continue-as-guest"
                  >
                    {guestLoading ? 'Starting guest session...' : 'Continue as Guest'}
                  </Button>
                  <p className="text-[11px] text-slate-500 text-center mt-1.5">No account needed. Signing out deletes the session.</p>
                  <div className="flex items-center gap-2 pt-2.5 pb-0.5" aria-hidden="true">
                    <span className="h-px flex-1 bg-slate-700/70" />
                    <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500">or</span>
                    <span className="h-px flex-1 bg-slate-700/70" />
                  </div>
                </div>
                <Button
                  onClick={handleSubmit}
                  disabled={loading || guestLoading || !username || !password || (tab === 'register' && !agreed)}
                  className="w-full bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white font-semibold h-11"
                >
                  {loading ? (tab === 'login' ? "Logging in..." : "Creating account...") : (tab === 'login' ? "Login" : "Create Account")}
                </Button>
              </CardContent>
            </Card>
          </motion.div>
        </DialogContent>
      </Dialog>
    </>
  );
}
