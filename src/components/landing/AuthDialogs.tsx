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
// v6.4: NextImage was used for the rotating logo block at the top of the
// auth card, which the user asked us to remove. The import is kept here
// (harmless) so we don't have to refactor other files that might re-import
// it transitively - the tree-shaker drops it from the production bundle.
import { moderateText } from '@/components/app/shared';
import { AgreementCheckbox } from '@/components/app/AgreementCheckbox';
import { PasswordInput } from '@/components/shared/PasswordInput';
import { saveVisualSettings } from '@/lib/visual-settings';
import { requestWebNotificationPermission } from '@/lib/notifications';
import { playClickSound } from '@/lib/sounds';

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
      if (tab === 'register') {
        // v2.1 (user request): new accounts start with the sidebar on the
        // LEFT... (a device-level setting, applied right away)
        try { saveVisualSettings({ sidebar_position: 'left' }); } catch {}
        // ...and DESKTOP NOTIFICATIONS on — the browser asks for permission
        // once, here (in the exe wrapper it is already granted, so this is a
        // no-op there). If the player denies, the toggle simply stays off
        // in Settings and can be granted any time later.
        try { void requestWebNotificationPermission(); } catch {}
      }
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
            className="text-[#4a4288] hover:text-[#241e63] hover:bg-[#e9e4ff] font-bold"
            onClick={() => { playClickSound(); setTab('login'); setError(''); setOpen(true); }}
          >
            <LogIn className="w-4 h-4 mr-2" />
            Login
          </Button>
          {/* 1.0.1: the Sign Up button is hidden on phones (< sm) — on narrow
              screens it overlapped the logo/nav row. The big "Join the Fun"
              hero button opens the same register dialog, so nothing is lost. */}
          <Button
            className="wb-btn"
            onClick={() => { playClickSound(); setTab('register'); setError(''); setOpen(true); }}
          >
            <UserPlus className="w-4 h-4 mr-2" />
            Sign Up
          </Button>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        {/* v1.3 (user report: the login/signup card overflows the screen on
            phones in LANDSCAPE mode): the dialog is only center-anchored with
            no max height, so the tall register card (logo + guest button +
            tabs + inputs + agreement + submit) clipped past the viewport.
            Now it caps at 88% of the viewport height and scrolls inside. */}
        <DialogContent className="sm:max-w-md p-0 border-0 bg-transparent shadow-none [&>button]:hidden max-h-[88vh] overflow-y-auto wb-scroll">
          {/* Accessible title for screen readers (visually hidden) */}
          <DialogTitle className="sr-only">WeildBuild Login or Register</DialogTitle>
          {/* Full AuthScreen-style card inside the dialog */}
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.5, type: "spring" }}
            className="w-full"
          >
            <Card className="wb-card overflow-hidden">
              <div className="pt-6 pb-1 px-6 text-center">
                {/* v6.4 (user request): the block logo at the top was
                    REMOVED. Only the text logo + "Let's start building!"
                    headline remain, and the gap between them and the
                    Continue-as-Guest button is tightened (pb-1 instead
                    of pb-4) so the button sits right under the headline
                    instead of floating in the middle of the card.
                    The text logo is bumped ~14% (h-14 -> h-16) per the
                    user's "10% is enough" request. */}
                <img src="/logos/text_logo_retro.png" alt="WeildBuild" className="h-16 w-auto object-contain mx-auto wb-pixel" />
                <CardTitle className="text-3xl font-bold sr-only">WeildBuild</CardTitle>
                <p className="text-[var(--wb-text-secondary)] text-sm mt-2 font-bold">Let&apos;s start building!</p>
              </div>
              <CardContent className="space-y-4 px-6 pb-6">
                {/* v1.9.3: "Continue as Guest" moved UP, right under "Let's
                    start building!" (fills the empty space there), and made
                    NARROWER: auto width, centered, same look. It used to be a
                    full width button above the main action, so it read like
                    THE thing to click. Now it is a quiet side door. */}
                <div>
                  <div className="flex justify-center">
                    <Button
                      onClick={() => { playClickSound(); handleGuest(); }}
                      disabled={guestLoading || loading}
                      className="wb-btn wb-btn-green font-bold h-11 px-8"
                      title="Explore WeildBuild without an account. Build, play and join servers. Signing out deletes the session and everything in it."
                      data-testid="wb-continue-as-guest"
                    >
                      {guestLoading ? 'Starting guest session...' : 'Continue as Guest'}
                    </Button>
                  </div>
                  <p className="text-[11px] text-[var(--wb-text-muted)] text-center mt-1.5 font-semibold">No account needed. Signing out deletes the session.</p>
                </div>
                <Tabs value={tab} onValueChange={(v) => { setTab(v as 'login' | 'register'); setError(''); }}>
                  <TabsList className="wb-tabs w-full">
                    <TabsTrigger value="login" className="flex-1 text-sm font-bold">Login</TabsTrigger>
                    <TabsTrigger value="register" className="flex-1 text-sm font-bold">Register</TabsTrigger>
                  </TabsList>
                </Tabs>
                <div className="space-y-3">
                  <div>
                    <Input
                      placeholder="Username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      maxLength={20}
                      className="wb-input h-11"
                      onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
                    />
                    <div className="flex items-center justify-between mt-1">
                      <p className="text-[11px] text-[var(--wb-text-muted)] font-semibold">3-20 characters, letters, numbers & underscores</p>
                      <p className={`text-[11px] font-bold ${username.length > 20 ? 'text-[#ef4d40]' : username.length > 0 && username.length < 3 ? 'text-[#f5b52e]' : 'text-[var(--wb-text-muted)]'}`}>{username.length}/20</p>
                    </div>
                  </div>
                  <div>
                    {/* v6.4 (user request): the password field got a
                        show/hide eye button (see PasswordInput). */}
                    <PasswordInput
                      value={password}
                      onChange={setPassword}
                      placeholder="Password"
                      maxLength={128}
                      className="wb-input h-11"
                      onKeyDown={(e) => e.key === 'Enter' && handleSubmit()}
                      autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                      testId="wb-auth-password"
                    />
                    <div className="flex items-center justify-between mt-1">
                      <p className="text-[11px] text-[var(--wb-text-muted)] font-semibold">Minimum 6 characters</p>
                      <p className={`text-[11px] font-bold ${password.length > 0 && password.length < 6 ? 'text-[#f5b52e]' : 'text-[var(--wb-text-muted)]'}`}>{password.length}/128</p>
                    </div>
                  </div>
                </div>
                {error && (
                  <motion.p
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="text-[#ef4d40] text-sm text-center font-bold bg-[#ff6b5e]/10 border-2 border-[#ff6b5e]/40 py-2 px-3 rounded-lg"
                  >
                    {error}
                  </motion.p>
                )}
                {tab === 'register' && <AgreementCheckbox checked={agreed} onChange={setAgreed} id="wb-agree-dialog" />}
                <Button
                  onClick={() => { playClickSound(); handleSubmit(); }}
                  disabled={loading || guestLoading || !username || !password || (tab === 'register' && !agreed)}
                  className="wb-btn w-full font-extrabold h-11"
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
