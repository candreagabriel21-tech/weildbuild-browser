'use client';

// ═══════════════════════════════════════════════════════════════════════
// WeildBuild - Login / Register (WEBUILD MERGE)
// ═══════════════════════════════════════════════════════════════════════
// The marketing landing page is gone. What renders here instead is the
// WeBuild HTML login screen, ported 1:1: the blue h-blue header bar and
// the raised card with the Username / Password rows and the blue Login +
// green Register buttons (the HTML's renderLogin / renderRegister).
//
// Underneath it still uses the REAL WeildBuild auth (server accounts,
// guests, moderation, the Terms agreement) - only the look changed.

import { useState, useEffect } from 'react';
import { useAuth } from '@/lib/store';
import { moderateText } from '@/components/app/shared';
import { AgreementCheckbox } from '@/components/app/AgreementCheckbox';
import { saveVisualSettings } from '@/lib/visual-settings';
import { requestWebNotificationPermission } from '@/lib/notifications';
import { playClickSound } from '@/lib/sounds';
import { PasswordInput } from '@/components/shared/PasswordInput';
import { X } from 'lucide-react';

// The info pages (Terms / Rules / Privacy / Devlogs) open this Tk dialog
// instead of navigating (owner spec: "opens a pop-up without sending you
// to a new page"). The real page content arrives later.
function SoonDialog({ topic, onClose }: { topic: string; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.5)' }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        style={{
          minWidth: 300,
          maxWidth: '92vw',
          background: 'var(--wb-bg-app, #f0f0f0)',
          border: '1px solid #4d4d4d',
          boxShadow: '6px 6px 16px rgba(0,0,0,0.45)',
        }}
      >
        {/* dialog title bar (Tk toplevel look) */}
        <div
          className="flex items-center"
          style={{
            height: 26,
            background: 'var(--wb-bg-elevated, #dcdcdc)',
            color: 'var(--wb-text-primary, #222)',
            fontSize: 12,
            fontWeight: 'bold',
            padding: '0 8px',
            borderBottom: '1px solid #b5b5b5',
          }}
        >
          {topic}
          <button onClick={onClose} className="ml-auto flex items-center justify-center"
            style={{ width: 26, height: 20, color: 'var(--wb-text-secondary, #444)' }}
            aria-label="Close"><X className="w-3.5 h-3.5" /></button>
        </div>
        <div style={{ padding: '18px 22px', textAlign: 'center', fontSize: 14, color: 'var(--wb-text-primary, #1a1a1a)' }}>
          This page will be added soon!
        </div>
        <div style={{ textAlign: 'center', paddingBottom: 12 }}>
          <button className="wb-btn wb-btn-blue" style={{ minWidth: 74 }} onClick={onClose}>OK</button>
        </div>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const { login, register, loginAsGuest } = useAuth();
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [guestLoading, setGuestLoading] = useState(false);
  // The Terms/Rules/Privacy agreement box (Register tab only).
  const [agreed, setAgreed] = useState(false);
  // WEBUILD MERGE: the info-page popup (Terms / Rules / Privacy / Devlogs
  // open a Tk dialog instead of navigating).
  const [soonTopic, setSoonTopic] = useState<string | null>(null);

  // The AgreementCheckbox asks for the same popups (its links dispatch
  // this window event instead of navigating).
  useEffect(() => {
    const open = (e: Event) => {
      const raw = String((e as CustomEvent<string>).detail || '');
      const label = raw.replace(/^\//, '').replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) || 'Info';
      setSoonTopic(label);
    };
    window.addEventListener('wb:open-info-page', open);
    return () => window.removeEventListener('wb:open-info-page', open);
  }, []);

  // v1.0 (r12): a guest clicked "Create Account" in the app's blue header.
  // That logs the guest out (their session is deleted by design) and lands
  // here; the flag left behind opens the Register tab immediately.
  useEffect(() => {
    try {
      if (sessionStorage.getItem('wb_open_signup') === '1') {
        sessionStorage.removeItem('wb_open_signup');
        setTab('register');
      }
    } catch {}
  }, []);

  const handleSubmit = async () => {
    // Moderation check (same as the old AuthScreen/AuthDialogs)
    const moderatedName = moderateText(username);
    if (moderatedName !== username) { setError('Username contains inappropriate content'); return; }
    if (!username || !password) { setError('Please enter both username and password.'); return; }
    if (tab === 'register') {
      if (password !== confirm) { setError('Passwords do not match.'); return; }
      if (!agreed) { setError('Please agree to the Terms, Rules and Privacy Policy to continue'); return; }
    }

    setError('');
    setLoading(true);
    const result = tab === 'login' ? await login(username, password) : await register(username, password);
    setLoading(false);
    if (result.success) {
      if (tab === 'register') {
        // New accounts: nav row on TOP (the WeBuild default, a device-level
        // setting applied right away) and desktop notifications requested
        // once, here (a no-op inside the desktop exe where it is granted).
        try { saveVisualSettings({ sidebar_position: 'top' }); } catch {}
        try { void requestWebNotificationPermission(); } catch {}
      }
      setUsername('');
      setPassword('');
      setConfirm('');
      setError('');
    } else {
      setError(result.error || 'Something went wrong');
    }
  };

  // v1.0 (r12): "Continue as Guest". The server invents a Guest-NNNN
  // account; guests can build, play and join servers - the restricted
  // things show a friendly "create a free account" hint wherever they
  // appear. Signing out deletes the session.
  const handleGuest = async () => {
    setError('');
    setGuestLoading(true);
    const result = await loginAsGuest();
    setGuestLoading(false);
    if (!result.success) {
      setError(result.error || 'Could not start a guest session');
    }
  };

  const cellLabel: React.CSSProperties = { textAlign: 'right', padding: '5px 10px', fontSize: 13 };
  const cellField: React.CSSProperties = { padding: '5px 10px' };
  const entryStyle: React.CSSProperties = { width: 170, maxWidth: '100%' };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'var(--wb-bg-app, #f0f0f0)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'auto',
      }}
    >
      {/* The blue header bar (h-blue), exactly like the WeBuild HTML.
          WEBUILD MERGE (owner spec): the register header just says
          "Register" and the WeBuy count is hidden here. */}
      <div className="wb-hblue" style={{ height: 80, fontSize: 32, flex: '0 0 auto', justifyContent: 'center' }}>
        {tab === 'register' ? 'Register' : 'WeildBuild'}
      </div>

      <div style={{ flex: 1, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '0 16px 24px' }}>
        <div className="wb-card" style={{ marginTop: 50, padding: '14px 6px', minWidth: 330, maxWidth: '100%' }}>
          <div style={{ textAlign: 'center', fontSize: 24, fontWeight: 'bold', padding: 10 }}>
            {tab === 'login' ? 'Login' : 'Create Account'}
          </div>
          <table style={{ margin: '0 auto' }}>
            <tbody>
              <tr>
                <td style={cellLabel}>Username:</td>
                <td style={cellField}>
                  <input
                    className="wb-input"
                    style={entryStyle}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit(); }}
                    maxLength={20}
                    autoComplete="off"
                    data-testid="wb-login-username"
                  />
                </td>
              </tr>
              <tr>
                <td style={cellLabel}>Password:</td>
                <td style={cellField}>
                  <PasswordInput
                    value={password}
                    onChange={setPassword}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit(); }}
                    maxLength={128}
                    autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                    className="wb-input"
                    style={{ width: 170, maxWidth: '100%' }}
                    testId="wb-login-password"
                  />
                </td>
              </tr>
              {tab === 'register' && (
                <tr>
                  <td style={cellLabel}>Confirm Password:</td>
                  <td style={cellField}>
                    <PasswordInput
                      value={confirm}
                      onChange={setConfirm}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit(); }}
                      maxLength={128}
                      autoComplete="new-password"
                      className="wb-input"
                      style={{ width: 170, maxWidth: '100%' }}
                    />
                  </td>
                </tr>
              )}
              {tab === 'register' && (
                <tr>
                  <td colSpan={2} style={{ padding: '5px 10px' }}>
                    <AgreementCheckbox checked={agreed} onChange={setAgreed} id="wb-agree-landing" />
                  </td>
                </tr>
              )}
              <tr>
                <td colSpan={2} style={{ padding: 10 }}>
                  <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
                    {tab === 'login' ? (
                      <>
                        <button
                          className="wb-btn wb-btn-blue"
                          style={{ width: 118 }}
                          onClick={() => { playClickSound(); handleSubmit(); }}
                          disabled={loading}
                          data-testid="wb-login-btn"
                        >
                          {loading ? 'Logging in...' : 'Login'}
                        </button>
                        <button
                          className="wb-btn wb-btn-green"
                          style={{ width: 118 }}
                          onClick={() => { playClickSound(); setTab('register'); setError(''); }}
                        >
                          Register
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className="wb-btn wb-btn-green"
                          style={{ width: 118 }}
                          onClick={() => { playClickSound(); handleSubmit(); }}
                          disabled={loading}
                        >
                          {loading ? 'Creating...' : 'Register'}
                        </button>
                        <button
                          className="wb-btn wb-btn-gray"
                          style={{ width: 118 }}
                          onClick={() => { playClickSound(); setTab('login'); setError(''); }}
                        >
                          Back to Login
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          {error && (
            <div style={{ color: '#dc3545', fontSize: 13, fontWeight: 'bold', textAlign: 'center', padding: '0 12px 8px' }}>
              {error}
            </div>
          )}

          {/* Continue as Guest - a WeildBuild feature kept under the card
              (the WeBuild HTML had no guest mode; this is the one addition) */}
          <div style={{ textAlign: 'center', padding: '4px 0 10px' }}>
            <button
              className="wb-btn wb-btn-gray"
              style={{ width: 170 }}
              onClick={() => { playClickSound(); handleGuest(); }}
              disabled={guestLoading || loading}
              title="Explore WeildBuild without an account. Build, play and join servers. Signing out deletes the session and everything in it."
              data-testid="wb-continue-as-guest"
            >
              {guestLoading ? 'Starting guest session...' : 'Continue as Guest'}
            </button>
          </div>
        </div>
      </div>

      {/* WEBUILD MERGE (owner spec): the info pages open a Tk popup instead
          of navigating. The real page content arrives later. */}
      <div style={{ textAlign: 'center', padding: '0 16px 12px', fontSize: 12, color: 'var(--wb-text-muted)' }}>
        <button onClick={() => setSoonTopic('Rules')} style={{ color: 'var(--wb-text-accent)', fontSize: 12 }}>Rules</button>
        {' · '}
        <button onClick={() => setSoonTopic('Terms')} style={{ color: 'var(--wb-text-accent)', fontSize: 12 }}>Terms</button>
        {' · '}
        <button onClick={() => setSoonTopic('Privacy')} style={{ color: 'var(--wb-text-accent)', fontSize: 12 }}>Privacy</button>
        {' · '}
        <button onClick={() => setSoonTopic('Devlogs')} style={{ color: 'var(--wb-text-accent)', fontSize: 12 }}>Devlogs</button>
      </div>

      {soonTopic && <SoonDialog topic={soonTopic} onClose={() => setSoonTopic(null)} />}
    </div>
  );
}
