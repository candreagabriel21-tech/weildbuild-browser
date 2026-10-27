'use client';

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import type { UserData } from "@/lib/store";
import { apiFetch, saveSessionToken } from "@/lib/store";
import { moderateText, isTextClean } from "./shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Shield, Bell, Moon, Info, Save, Smartphone, BellRing } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { APP_VERSION_DISPLAY } from "@/lib/server-config";
import { loadVisualSettings, saveVisualSettings } from "@/lib/visual-settings";
import { setMasterVolume } from "@/lib/sounds";
import { LogoutConfirmButton } from "./LogoutConfirmButton";
import {
  webNotificationsSupported,
  webNotificationPermission,
  requestWebNotificationPermission,
} from "@/lib/notifications";

// ==================== SETTINGS VIEW ====================
// v13.3 server-call diet:
//   • Visual settings (dark mode, animations, reduce motion,
//     sidebar, volume) are DEVICE settings — saved locally,
//     applied instantly, ZERO server calls.
//   • Profile + notification preferences DO need the server,
//     but they no longer save on every click: changes are
//     collected and sent as ONE call by the Save button.
export function SettingsView({ user, onUpdate, onLogout }: { user: UserData; onUpdate: (updates: Partial<UserData>) => Promise<void>; onLogout: () => void }) {
  const [profileVisible, setProfileVisible] = useState(user.profile_visible !== false);
  const [notifyFriends, setNotifyFriends] = useState(user.notify_friends !== false);
  // v1.0: "Toast Messages" replaces the old dead "Purchases" toggle.
  // It is the MASTER switch for the small pop-up toasts (friend events,
  // updates, info). DM pop-ups always show, and everything always lands
  // in the inbox (the bell).
  const [notifyToasts, setNotifyToasts] = useState(user.notify_toasts !== false);
  // v1.0: renamed from "Game Updates" - these are the official
  // WeildBuild Update letters the top admin sends from the Admin panel.
  const [notifyGames, setNotifyGames] = useState(user.notify_games !== false);
  const [description, setDescription] = useState(user.description || "");
  const vs = loadVisualSettings(user.visual_settings as any);
  const [darkMode, setDarkMode] = useState(vs.dark_mode);
  const [animations, setAnimations] = useState(vs.animations);
  // v6.2.2: floating HP bars over other players in multiplayer games.
  const [showHpBars, setShowHpBars] = useState(vs.show_player_hp_bars !== false);
  const [reduceMotion, setReduceMotion] = useState(vs.reduce_motion);
  const [sidebarPosition, setSidebarPosition] = useState<string>(vs.sidebar_position);
  const [volume, setVolume] = useState(vs.volume);
  const [mobileControls, setMobileControls] = useState<"joystick" | "dpad">(
    vs.mobile_controls === "dpad" ? "dpad" : "joystick"
  );
  const [mobileDefault, setMobileDefault] = useState<"auto" | "on" | "off">(
    vs.mobile_controls_default === "on" || vs.mobile_controls_default === "off" ? vs.mobile_controls_default : "auto"
  );
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState("");
  const [endOtherSessions, setEndOtherSessions] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  // v13.12: desktop (system) notifications - one-tap permission from Settings.
  // In the desktop exe the permission is already granted, so this shows On.
  const [deskPerm, setDeskPerm] = useState<NotificationPermission | "unsupported">("default");
  useEffect(() => { setDeskPerm(webNotificationPermission()); }, []);
  // v13.5: the save bar is FIXED to the window - but it must not live inside
  // the app's component tree, where an ancestor with will-change/contain/
  // transform would hijack its containing block and misplace it (measured:
  // in-tree fixed bottom-0 landed 24px too high; body-level landed exact).
  // So we portal it to <body>. During prerender (no document) it renders
  // in place; the first client effect flips it into the portal.
  const [portalReady, setPortalReady] = useState(false);
  useEffect(() => { setPortalReady(true); }, []);
  const { toast } = useToast();
  // v1.0 (r12): guests keep the DEFAULT profile + notification settings -
  // every toggle in the Profile / Notifications cards that syncs to the
  // server is locked. Device settings (Visual, Volume, Mobile Controls,
  // Desktop Notifications) stay fully working: they never leave the device.
  const isGuest = !!user.is_guest;

  // 1.0: the Admin Tools / database-backup card was removed from Settings
  // (user request). Admin functionality lives in the dedicated Admin view.

  // ── dirty tracking for the server-synced settings ──
  const dirty =
    (user.profile_visible !== false) !== profileVisible ||
    (user.notify_friends !== false) !== notifyFriends ||
    (user.notify_toasts !== false) !== notifyToasts ||
    (user.notify_games !== false) !== notifyGames ||
    (user.description || "") !== description;

  const handleSaveSettings = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      const updates: Partial<UserData> & Record<string, unknown> = {};
      if ((user.profile_visible !== false) !== profileVisible) updates.profile_visible = profileVisible;
      if ((user.notify_friends !== false) !== notifyFriends) updates.notify_friends = notifyFriends;
      if ((user.notify_toasts !== false) !== notifyToasts) updates.notify_toasts = notifyToasts;
      if ((user.notify_games !== false) !== notifyGames) updates.notify_games = notifyGames;
      if ((user.description || "") !== description) updates.description = moderateText(description);
      await onUpdate(updates as Partial<UserData>);
      // v13.5: no toast here - the caller (page.tsx onUpdate) already shows
      // exactly one "Settings saved!" toast. Two stacked toasts was noise.
    } catch (e: any) {
      toast({ title: "Could not save", description: e?.message || "Server error. Try again.", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => { setProfileVisible(user.profile_visible !== false); }, [user.profile_visible]); // eslint-disable-line react-hooks/set-state-in-effect
  useEffect(() => { setNotifyFriends(user.notify_friends !== false); }, [user.notify_friends]); // eslint-disable-line react-hooks/set-state-in-effect
  useEffect(() => { setNotifyToasts(user.notify_toasts !== false); }, [user.notify_toasts]); // eslint-disable-line react-hooks/set-state-in-effect
  useEffect(() => { setNotifyGames(user.notify_games !== false); }, [user.notify_games]); // eslint-disable-line react-hooks/set-state-in-effect
  useEffect(() => { setDescription(user.description || ""); }, [user.description]); // eslint-disable-line react-hooks/set-state-in-effect

  // ── Visual settings: local + instant, never a server call ──
  const applyVisual = (key: string, value: boolean | string | number) => {
    saveVisualSettings({ [key]: value } as any); // writes localStorage + notifies the app root
  };

  const handleChangePassword = async () => {
    if (changingPassword) return;
    setPasswordError("");
    setPasswordSuccess("");
    if (newPassword.length < 6) { setPasswordError("New password must be at least 6 characters"); return; }
    if (newPassword !== confirmPassword) { setPasswordError("Passwords don't match"); return; }
    setChangingPassword(true);
    try {
      const data = await apiFetch("/auth", {
        method: "POST",
        body: JSON.stringify({
          action: "changePassword",
          username: user.username,
          oldPassword,
          newPassword,
          endOtherSessions,
        }),
      });
      if (data.success) {
        if (data.sessionToken) saveSessionToken(data.sessionToken);
        const sessionMsg = endOtherSessions
          ? "Password changed! All other devices have been signed out."
          : "Password changed successfully!";
        setPasswordSuccess(sessionMsg);
        setOldPassword("");
        setNewPassword("");
        setConfirmPassword("");
        setEndOtherSessions(false);
      } else {
        setPasswordError(data.error || "Failed to change password");
      }
    } catch (e: any) {
      setPasswordError(e.message || "Network error");
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <div className="space-y-6 max-w-2xl mx-auto pb-24">
      <h2 className="text-2xl font-bold text-white flex items-center gap-2"><Shield className="w-6 h-6 text-indigo-400" /> Settings</h2>

      {/* ── Save bar (server-synced settings only; visual ones save instantly + locally) ──
          v13.5: FIXED to the bottom of the window and PORTALED to <body> - it
          follows you no matter how far you scroll, and no ancestor (overflow,
          will-change, transforms) can trap or misplace it. position:sticky was
          tried first and NEVER engaged: <main> grows unbounded in this layout,
          so its overflow-y-auto steals the sticky context. pb-24 on the content
          keeps the last card clear of the bar. */}
      {dirty && (portalReady ? createPortal(
        <div className="fixed bottom-0 left-0 right-0 z-40 backdrop-blur-xl border-t"
             style={{ background: 'rgba(16, 20, 38, 0.92)', borderTopColor: 'rgba(99, 102, 241, 0.4)' }}>
          <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
            <p className="text-sm text-indigo-200">You have unsaved profile changes.</p>
            <Button onClick={handleSaveSettings} loading={saving} disabled={saving} className="bg-indigo-600 hover:bg-indigo-500 text-sm h-9 whitespace-nowrap">
              <Save className="w-4 h-4 mr-1" /> {saving ? "Saving..." : "Save Settings"}
            </Button>
          </div>
        </div>,
        document.body,
      ) : (
        <div className="fixed bottom-0 left-0 right-0 z-40 backdrop-blur-xl border-t"
             style={{ background: 'rgba(16, 20, 38, 0.92)', borderTopColor: 'rgba(99, 102, 241, 0.4)' }}>
          <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
            <p className="text-sm text-indigo-200">You have unsaved profile changes.</p>
            <Button onClick={handleSaveSettings} loading={saving} disabled={saving} className="bg-indigo-600 hover:bg-indigo-500 text-sm h-9 whitespace-nowrap">
              <Save className="w-4 h-4 mr-1" /> {saving ? "Saving..." : "Save Settings"}
            </Button>
          </div>
        </div>
      ))}

      <Card className="bg-slate-800/50 border-slate-700/50">
        <CardHeader className="pb-2"><CardTitle className="text-lg text-white flex items-center gap-2"><Shield className="w-5 h-5 text-indigo-400" /> Profile</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div><label className="text-sm text-slate-400 mb-1 block">Username</label><Input value={user.username} disabled className="bg-slate-700/50 border-slate-600 text-slate-400" /></div>
          <div><label className="text-sm text-slate-400 mb-1 block">Description</label>
            <textarea value={description} onChange={(e) => { if (isTextClean(e.target.value)) setDescription(e.target.value); }} maxLength={200}
              disabled={isGuest}
              placeholder={isGuest ? "Create a free account to add a description" : "Tell others about yourself..."}
              className="w-full bg-slate-700 border border-slate-600 text-white p-3 rounded-lg text-sm resize-none h-20 focus:border-indigo-500 focus:outline-none disabled:opacity-50" />
            <p className={`text-[11px] mt-0.5 text-right ${description.length > 180 ? 'text-amber-400' : 'text-slate-500'}`}>{description.length}/200</p>
          </div>
          <div className="flex items-center justify-between p-3 rounded-lg bg-slate-700/30">
            <div><p className="text-sm text-white">Profile Visible</p><p className="text-xs text-slate-400">{isGuest ? "Locked for guest sessions" : "Let others see your profile"}</p></div>
            <button onClick={() => setProfileVisible(!profileVisible)} disabled={isGuest}
              className={`w-11 h-6 rounded-full transition-all disabled:opacity-40 ${profileVisible ? "bg-indigo-500" : "bg-slate-600"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: profileVisible ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
        </CardContent>
      </Card>

      <Card className="bg-slate-800/50 border-slate-700/50">
        <CardHeader className="pb-2"><CardTitle className="text-lg text-white flex items-center gap-2"><Bell className="w-5 h-5 text-amber-400" /> Notifications</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {/* v1.0: all three toggles below actually DO something now.
              They gate the small pop-up toasts (and the OS notification
              that goes with them) - the inbox always receives everything,
              and DM pop-ups always show. */}
          <div className="flex items-center justify-between p-3 rounded-lg bg-slate-700/30">
            <div><p className="text-sm text-white">Friend Requests</p><p className="text-xs text-slate-400">Pop-up when you get friend requests and acceptances</p></div>
            <button onClick={() => setNotifyFriends(!notifyFriends)} disabled={isGuest}
              data-testid="wb-notify-friends-toggle"
              className={`w-11 h-6 rounded-full transition-all disabled:opacity-40 ${notifyFriends ? "bg-indigo-500" : "bg-slate-600"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: notifyFriends ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          <div className="flex items-center justify-between p-3 rounded-lg bg-slate-700/30">
            <div><p className="text-sm text-white">Toast Messages</p><p className="text-xs text-slate-400">The small pop-up toasts for events (new DMs always show)</p></div>
            <button onClick={() => setNotifyToasts(!notifyToasts)} disabled={isGuest}
              data-testid="wb-notify-toasts-toggle"
              className={`w-11 h-6 rounded-full transition-all disabled:opacity-40 ${notifyToasts ? "bg-indigo-500" : "bg-slate-600"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: notifyToasts ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          <div className="flex items-center justify-between p-3 rounded-lg bg-slate-700/30">
            <div><p className="text-sm text-white">WeildBuild Updates</p><p className="text-xs text-slate-400">Official news and announcements from the team</p></div>
            <button onClick={() => setNotifyGames(!notifyGames)} disabled={isGuest}
              data-testid="wb-notify-games-toggle"
              className={`w-11 h-6 rounded-full transition-all disabled:opacity-40 ${notifyGames ? "bg-indigo-500" : "bg-slate-600"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: notifyGames ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          {/* v13.12: system-level notifications (OS toasts for new messages,
              even when WeildBuild is minimized). Device-level switch - no
              server call. On the website this asks the browser for
              permission once; the desktop exe already has it. */}
          <div className="flex items-center justify-between p-3 rounded-lg bg-slate-700/30">
            <div>
              <p className="text-sm text-white flex items-center gap-1.5"><BellRing className="w-3.5 h-3.5 text-amber-400" /> Desktop Notifications</p>
              <p className="text-xs text-slate-400">System pop-ups for new messages and friends, even when app is minimized</p>
              {deskPerm === "denied" && <p className="text-[11px] text-amber-400 mt-1">Blocked in your browser settings! Allow notifications for this site, then reload.</p>}
              {deskPerm === "unsupported" && <p className="text-[11px] text-slate-500 mt-1">Not available in this environment.</p>}
            </div>
            <button
              onClick={async () => {
                const result = await requestWebNotificationPermission();
                setDeskPerm(result);
                if (result === "granted") toast({ title: "Desktop notifications on", description: "You'll get system pop-ups for new messages." });
                else if (result === "denied") toast({ title: "Notifications blocked", description: "Allow them in your browser's site settings." });
              }}
              disabled={deskPerm === "unsupported"}
              data-testid="wb-desktop-notif-toggle"
              className={`w-11 h-6 rounded-full transition-all disabled:opacity-40 ${deskPerm === "granted" ? "bg-indigo-500" : "bg-slate-600"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: deskPerm === "granted" ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
        </CardContent>
      </Card>

      <Card className="bg-slate-800/50 border-slate-700/50">
        <CardHeader className="pb-2"><CardTitle className="text-lg text-white flex items-center gap-2"><Moon className="w-5 h-5 text-violet-400" /> Visual</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between p-3 rounded-lg bg-slate-700/30">
            <div><p className="text-sm text-white">Dark Mode</p><p className="text-xs text-slate-400">Use dark theme</p></div>
            <button onClick={() => { setDarkMode(!darkMode); applyVisual("dark_mode", !darkMode); }}
              className={`w-11 h-6 rounded-full transition-all ${darkMode ? "bg-indigo-500" : "bg-slate-600"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: darkMode ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          <div className="flex items-center justify-between p-3 rounded-lg bg-slate-700/30">
            <div><p className="text-sm text-white">Animations</p><p className="text-xs text-slate-400">Enable UI animations</p></div>
            <button onClick={() => { setAnimations(!animations); applyVisual("animations", !animations); }}
              className={`w-11 h-6 rounded-full transition-all ${animations ? "bg-indigo-500" : "bg-slate-600"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: animations ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          <div className="flex items-center justify-between p-3 rounded-lg bg-slate-700/30">
            <div><p className="text-sm text-white">Reduce Motion</p><p className="text-xs text-slate-400">Minimize movement for accessibility</p></div>
            <button onClick={() => { setReduceMotion(!reduceMotion); applyVisual("reduce_motion", !reduceMotion); }}
              className={`w-11 h-6 rounded-full transition-all ${reduceMotion ? "bg-indigo-500" : "bg-slate-600"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: reduceMotion ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          {/* v6.2.2 (user request): the HP bar above other players' heads in
              multiplayer. Your own health stays in the corner HUD either way. */}
          <div className="flex items-center justify-between p-3 rounded-lg bg-slate-700/30">
            <div><p className="text-sm text-white">Other Players' HP Bars</p><p className="text-xs text-slate-400">Show the health bar above other players' heads in games</p></div>
            <button onClick={() => { const next = !showHpBars; setShowHpBars(next); applyVisual("show_player_hp_bars", next); }}
              data-testid="wb-hp-bars-toggle"
              className={`w-11 h-6 rounded-full transition-all ${showHpBars ? "bg-indigo-500" : "bg-slate-600"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: showHpBars ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          <div className="p-3 rounded-lg bg-slate-700/30">
            <div className="mb-2"><p className="text-sm text-white">Sidebar Position</p><p className="text-xs text-slate-400">Choose where the navigation sidebar appears</p></div>
            <div className="flex gap-2">
              {(["right", "left", "top", "bottom"] as const).map((pos) => (
                <button key={pos} onClick={() => { setSidebarPosition(pos); applyVisual("sidebar_position", pos); }}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-all capitalize ${sidebarPosition === pos ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                  {pos}
                </button>
              ))}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-slate-700/30">
            <div className="flex items-center justify-between mb-2"><p className="text-sm text-white">Volume</p><span className="text-xs text-slate-400">{volume}%</span></div>
            <input type="range" min={0} max={100} value={volume} onChange={(e) => { const v = Number(e.target.value); setVolume(v); applyVisual("volume", v); setMasterVolume(v); }} className="w-full accent-indigo-500" />
            <p className="text-[11px] text-slate-500 mt-1">Saved on this device (not the server).</p>
          </div>
        </CardContent>
      </Card>

      {/* v1.0 (r12): guests have no password (their account is deleted on
          sign out) - the Change Password card is real-account only. */}
      {!isGuest && (
      <Card className="bg-slate-800/50 border-slate-700/50">
        <CardHeader className="pb-2"><CardTitle className="text-lg text-white flex items-center gap-2"><Shield className="w-5 h-5 text-indigo-400" /> Change Password</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <Input type="password" placeholder="Current password" value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} className="bg-slate-700 border-slate-600 text-white placeholder:text-slate-500" />
          <Input type="password" placeholder="New password (min 6 chars)" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="bg-slate-700 border-slate-600 text-white placeholder:text-slate-500" />
          <Input type="password" placeholder="Confirm new password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="bg-slate-700 border-slate-600 text-white placeholder:text-slate-500" />
          <label className="flex items-center gap-2 cursor-pointer py-1">
            <input type="checkbox" checked={endOtherSessions} onChange={(e) => setEndOtherSessions(e.target.checked)} className="w-4 h-4 rounded border-slate-600 bg-slate-700 text-indigo-600 accent-indigo-600 cursor-pointer" />
            <span className="text-sm text-slate-300">Sign out all other devices</span>
            <span className="text-xs text-slate-500">(uncheck to keep other devices logged in)</span>
          </label>
          {passwordError && <p className="text-red-400 text-xs">{passwordError}</p>}
          {passwordSuccess && <p className="text-green-400 text-xs">{passwordSuccess}</p>}
          <Button onClick={handleChangePassword} loading={changingPassword} disabled={!oldPassword || !newPassword || !confirmPassword} className="w-full bg-indigo-600 hover:bg-indigo-500">{changingPassword ? "Changing..." : "Change Password"}</Button>
        </CardContent>
      </Card>
      )}

      <Card className="bg-slate-800/50 border-slate-700/50">
        <CardHeader className="pb-2"><CardTitle className="text-lg text-white flex items-center gap-2"><Smartphone className="w-5 h-5 text-sky-400" /> Mobile Controls</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="p-3 rounded-lg bg-slate-700/30">
            <div className="mb-2"><p className="text-sm text-white">Control Style</p><p className="text-xs text-slate-400">Pick the on-screen control style used while playing (tablet / touchscreen)</p></div>
            <div className="flex gap-2">
              {(["joystick", "dpad"] as const).map((style) => (
                <button key={style} onClick={() => { setMobileControls(style); applyVisual("mobile_controls", style); }}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-all ${mobileControls === style ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                  {style === "joystick" ? "Joystick" : "D-Pad"}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">Saved on this device (not the server). You can also switch it in a game's Settings menu.</p>
          </div>

          <div className="p-3 rounded-lg bg-slate-700/30">
            <div className="mb-2"><p className="text-sm text-white">When Joining a Game</p><p className="text-xs text-slate-400">Should the on-screen controls (joystick / d-pad + jump) be ON when you start a game?</p></div>
            <div className="flex gap-2">
              {([["auto", "Auto"], ["on", "Always On"], ["off", "Always Off"]] as const).map(([mode, label]) => (
                <button key={mode} onClick={() => { setMobileDefault(mode); applyVisual("mobile_controls_default", mode); }}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-all ${mobileDefault === mode ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-400 hover:bg-slate-700"}`}>
                  {label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">Auto = on for touch screens, off for keyboard + mouse. The phone/keyboard button in a game still toggles them any time.</p>
          </div>
        </CardContent>
      </Card>

      <Card className="bg-slate-800/50 border-slate-700/50">
        <CardHeader className="pb-2"><CardTitle className="text-lg text-white flex items-center gap-2"><Info className="w-5 h-5 text-slate-400" /> About WeildBuild</CardTitle></CardHeader>
        <CardContent>
          <div className="space-y-2 text-sm">
            <p className="text-slate-300 font-semibold">Version: {APP_VERSION_DISPLAY}</p>
            <p className="text-slate-400">WeildBuild&trade; is a platform where users can create, share, and explore worlds with no limits.</p>
            <p className="text-slate-500 text-xs">&copy; 2026 WeildBuild&trade; Team. All Rights Reserved.</p>
          </div>
        </CardContent>
      </Card>

      {isGuest && (
        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3" data-testid="wb-guest-settings-banner">
          <Info className="w-4 h-4 text-emerald-400 shrink-0" />
          <p className="text-sm text-emerald-200">You are in a guest session. <span className="text-emerald-300/80">Signing out deletes the session and everything in it. Create a free account to keep your progress.</span></p>
        </div>
      )}
      {/* v1.9.3: Sign Out now asks for confirmation first (one accidental
          tap used to end the session instantly). Guests get the stronger
          warning: their whole session is deleted on sign out. */}
      <LogoutConfirmButton isGuest={isGuest} onConfirm={onLogout} variant="full" />
    </div>
  );
}
