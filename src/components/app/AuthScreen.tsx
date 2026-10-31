'use client';

import { useState } from "react";
import { motion } from "framer-motion";
import { moderateText } from "./shared";
import { AgreementCheckbox } from "./AgreementCheckbox";
import { useAuth } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PasswordInput } from "@/components/shared/PasswordInput";
import { playClickSound } from "@/lib/sounds";

// ==================== AUTH SCREEN ====================
// v7 (user request: the "join the fun" signup/signin card was skipped when
// the new card design landed): this screen now matches the landing-page
// AuthDialogs card EXACTLY - the wb-card paper look, the blocky logo
// REMOVED (text logo only, h-16), "Let's start building!", the quiet
// Continue-as-Guest side door under it, wb-tabs + wb-input fields, the
// password eye button and the same error banner.
export function AuthScreen({ onLogin, onRegister }: { onLogin: (u: string, p: string) => Promise<{ success: boolean; error?: string }>; onRegister: (u: string, p: string) => Promise<{ success: boolean; error?: string }> }) {
  const [isLogin, setIsLogin] = useState(true);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // v1.0 (r12): "Continue as Guest" in-flight state.
  const [guestLoading, setGuestLoading] = useState(false);
  // The Terms/Rules/Privacy agreement box (Register tab only): the
  // Create Account button stays disabled until it is ticked.
  const [agreed, setAgreed] = useState(false);
  const { loginAsGuest } = useAuth();

  const handleSubmit = async () => {
    const moderatedName = moderateText(username);
    if (moderatedName !== username) { setError("Username contains inappropriate content"); return; }
    if (!isLogin && !agreed) { setError("Please agree to the Terms, Rules and Privacy Policy to continue"); return; }
    setError(""); setLoading(true);
    const result = isLogin ? await onLogin(username, password) : await onRegister(username, password);
    if (!result.success) setError(result.error || "Something went wrong");
    setLoading(false);
  };

  // v1.0 (r12): "Continue as Guest" - server invents a Guest-NNNN account.
  const handleGuest = async () => {
    setError("");
    setGuestLoading(true);
    const result = await loginAsGuest();
    setGuestLoading(false);
    if (!result.success) setError(result.error || "Could not start a guest session");
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4" style={{ background: `linear-gradient(to bottom right, var(--wb-bg-app), var(--wb-bg-app-via), var(--wb-bg-app-to))` }}>
      <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.5, type: "spring" }} className="w-full max-w-md">
        <Card className="wb-card overflow-hidden">
          <div className="pt-6 pb-1 px-6 text-center">
            {/* v7: matches the landing dialog - text logo only (the blocky
                logo was removed per the user's request), h-16, tight pb-1. */}
            <img src="/logos/text_logo_retro.png" alt="WeildBuild" className="h-16 w-auto object-contain mx-auto wb-pixel" />
            <CardTitle className="text-3xl font-bold sr-only">WeildBuild</CardTitle>
            <p className="text-[var(--wb-text-secondary)] text-sm mt-2 font-bold">Let&apos;s start building!</p>
          </div>
          <CardContent className="space-y-4 px-6 pb-6">
            {/* v1.9.3 (same as the landing dialog): "Continue as Guest" sits
                right under "Let's start building!" - a quiet side door. */}
            <div>
              <div className="flex justify-center">
                <Button
                  onClick={() => { playClickSound(); handleGuest(); }}
                  disabled={guestLoading || loading}
                  className="wb-btn wb-btn-green font-bold h-11 px-8"
                  title="Explore WeildBuild without an account. Build, play, join servers. Signing out deletes the session and everything in it."
                  data-testid="wb-continue-as-guest"
                >
                  {guestLoading ? "Starting guest session..." : "Continue as Guest"}
                </Button>
              </div>
              <p className="text-[11px] text-[var(--wb-text-muted)] text-center mt-1.5 font-semibold">No account needed. Signing out deletes the session.</p>
            </div>
            <Tabs value={isLogin ? "login" : "register"} onValueChange={(v) => { playClickSound(); setIsLogin(v === "login"); setError(""); }}>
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
                  onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
                />
                <div className="flex items-center justify-between mt-1">
                  <p className="text-[11px] text-[var(--wb-text-muted)] font-semibold">3-20 characters, letters, numbers & underscores</p>
                  <p className={`text-[11px] font-bold ${username.length > 20 ? 'text-[#ef4d40]' : username.length > 0 && username.length < 3 ? 'text-[#f5b52e]' : 'text-[var(--wb-text-muted)]'}`}>{username.length}/20</p>
                </div>
              </div>
              <div>
                {/* v6.4 (same as the landing dialog): the password field has
                    a show/hide eye button. */}
                <PasswordInput
                  value={password}
                  onChange={setPassword}
                  placeholder="Password"
                  maxLength={128}
                  className="wb-input h-11"
                  onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
                  autoComplete={isLogin ? "current-password" : "new-password"}
                  testId="wb-auth-password-app"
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
            {!isLogin && <AgreementCheckbox checked={agreed} onChange={setAgreed} id="wb-agree-app" />}
            <Button
              onClick={() => { playClickSound(); handleSubmit(); }}
              disabled={loading || guestLoading || !username || !password || (!isLogin && !agreed)}
              className="wb-btn w-full font-extrabold h-11"
            >
              {loading ? (isLogin ? "Logging in..." : "Creating account...") : (isLogin ? "Login" : "Create Account")}
            </Button>
          </CardContent>
        </Card>
      </motion.div>
    </div>
  );
}
