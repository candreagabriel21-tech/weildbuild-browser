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
import { LogIn, UserPlus, Ghost } from 'lucide-react';
import { motion } from 'framer-motion';
import NextImage from 'next/image';
import { moderateText } from '@/components/app/shared';

export function AuthDialogs({ openSignal = 0 }: { openSignal?: number }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { login, register, isLoggedIn, continueAsGuest } = useAuth();
  const lastSignalRef = useRef(openSignal);

  // When openSignal changes (incremented by parent), open the dialog in register mode
  useEffect(() => {
    if (openSignal !== lastSignalRef.current) {
      lastSignalRef.current = openSignal;
      setTab('register');
      setOpen(true);
    }
  }, [openSignal]);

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
                {/* r12: big green guest button — sits right below the
                    "Let's start building!" line (moved from the card bottom,
                    where it stretched the login card) so the no-signup path
                    is the first thing you see. */}
                <Button
                  onClick={() => { continueAsGuest(); setOpen(false); }}
                  className="w-full mt-3 bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-400 hover:to-green-500 text-white font-semibold h-11 shadow-lg shadow-emerald-500/25"
                  data-testid="wb-continue-as-guest"
                >
                  <Ghost className="w-4 h-4 mr-2" />
                  Continue as Guest
                </Button>
              </CardHeader>
              <CardContent className="space-y-4 pt-4">
                {/* Divider between the guest path above and the account path */}
                <div className="flex items-center gap-3">
                  <div className="flex-1 h-px bg-slate-700/60" />
                  <span className="text-[11px] text-slate-500">or use an account</span>
                  <div className="flex-1 h-px bg-slate-700/60" />
                </div>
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
                <Button
                  onClick={handleSubmit}
                  disabled={loading || !username || !password}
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
