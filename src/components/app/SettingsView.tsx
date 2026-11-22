'use client';

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import type { UserData } from "@/lib/store";
import { apiFetch, saveSessionToken } from "@/lib/store";
import { moderateText, isTextClean } from "./shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Shield, Bell, Moon, Info, Save, Smartphone, BellRing, Gauge, Monitor } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { APP_VERSION_DISPLAY } from "@/lib/server-config";
import { loadVisualSettings, saveVisualSettings } from "@/lib/visual-settings";
import { setMasterVolume, playClickSound } from "@/lib/sounds";
import { LogoutConfirmButton } from "./LogoutConfirmButton";
import { PasswordInput } from "@/components/shared/PasswordInput";
// v1.12: live version + manual "check for updates" button in the About
// card. The live version reflects the freshly-installed update before
// the app reloads; the button forces a one-shot check (useful when the
// user knows they're in Delayed state and wants to look now).
import { useUpdater } from "@/lib/updater/store";

// WEBUILD MERGE: the new/old UI style switch exists but is HIDDEN for now
// (owner spec). Flip this to true to expose it in the Visuals card.
const UI_STYLE_SWITCH_VISIBLE = false;
import {
  webNotificationsSupported,
  webNotificationPermission,
  requestWebNotificationPermission,
  desktopNotificationsUserPref,
  toggleDesktopNotifications,
} from "@/lib/notifications";

// ==================== SETTINGS VIEW ====================
// v13.3 server-call diet:
//   • Visual settings (dark mode, animations, reduce motion,
//     sidebar, volume) are DEVICE settings, saved locally,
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
  // WEBUILD MERGE: new/old UI style (the switch is hidden - see below).
  const [uiStyle, setUiStyle] = useState<string>(vs.ui_style ?? "new");
  const [volume, setVolume] = useState(vs.volume);
  const [mobileControls, setMobileControls] = useState<"joystick" | "dpad">(
    vs.mobile_controls === "dpad" ? "dpad" : "joystick"
  );
  const [mobileDefault, setMobileDefault] = useState<"auto" | "on" | "off">(
    vs.mobile_controls_default === "on" || vs.mobile_controls_default === "off" ? vs.mobile_controls_default : "auto"
  );
  // v7.1 pass 8: look sensitivity (camera orbit) - accessibility.
  const [lookSensitivity, setLookSensitivity] = useState<number>(
    typeof vs.look_sensitivity === "number" ? vs.look_sensitivity : 1
  );
  // pass 13 (perf): graphics quality - shadows, render distance, max DPR.
  const [shadows, setShadows] = useState<0 | 1 | 2>(
    vs.shadows === 0 || vs.shadows === 1 || vs.shadows === 2 ? vs.shadows : 1
  );
  const [renderDistance, setRenderDistance] = useState<number>(
    typeof vs.render_distance === "number" ? vs.render_distance : 320
  );
  const [maxDpr, setMaxDpr] = useState<number>(
    typeof vs.max_dpr === "number" ? vs.max_dpr : 2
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
  // v1.1 BUGFIX (user report: "you can't disable the desktop notifications"):
  // the toggle used to mirror Notification.permission directly. Once the
  // browser was "granted", clicking the toggle was a no-op (you can't
  // revoke OS permission from JS). Now the toggle mirrors a device-side
  // boolean pref ("wb-desktop-notifications-enabled"), and the OS
  // permission is consulted separately by maybeShowWebNotification. So
  // toggling OFF here immediately stops the pop-ups even though the
  // browser still says "granted".
  const [deskPerm, setDeskPerm] = useState<NotificationPermission | "unsupported">("default");
  const [deskUserPref, setDeskUserPref] = useState<boolean>(false);
  useEffect(() => {
    setDeskPerm(webNotificationPermission());
    setDeskUserPref(desktopNotificationsUserPref());
    const handler = (e: Event) => setDeskUserPref((e as CustomEvent<boolean>).detail);
    window.addEventListener("wb:desktop-notif-pref-changed", handler);
    return () => window.removeEventListener("wb:desktop-notif-pref-changed", handler);
  }, []);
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
      <h2 className="wb-title text-2xl flex items-center gap-2"><Shield className="w-6 h-6 text-[#4a86e8]" /> Settings</h2>

      {/* ── Save bar (server-synced settings only; visual ones save instantly + locally) ──
          v13.5: FIXED to the bottom of the window and PORTALED to <body> - it
          follows you no matter how far you scroll, and no ancestor (overflow,
          will-change, transforms) can trap or misplace it. position:sticky was
          tried first and NEVER engaged: <main> grows unbounded in this layout,
          so its overflow-y-auto steals the sticky context. pb-24 on the content
          keeps the last card clear of the bar. */}
      {dirty && (portalReady ? createPortal(
        <div className="fixed bottom-0 left-0 right-0 z-40 wb-chrome"
             style={{ borderTop: '3px solid #1a1a1a' }}>
          <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
            <p className="text-sm font-bold text-white">You have unsaved profile changes.</p>
            <Button onClick={handleSaveSettings} loading={saving} disabled={saving} className="wb-btn wb-btn-green text-sm h-9 whitespace-nowrap">
              <Save className="w-4 h-4 mr-1" /> {saving ? "Saving..." : "Save Settings"}
            </Button>
          </div>
        </div>,
        document.body,
      ) : (
        <div className="fixed bottom-0 left-0 right-0 z-40 wb-chrome"
             style={{ borderTop: '3px solid #1a1a1a' }}>
          <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
            <p className="text-sm font-bold text-white">You have unsaved profile changes.</p>
            <Button onClick={handleSaveSettings} loading={saving} disabled={saving} className="wb-btn wb-btn-green text-sm h-9 whitespace-nowrap">
              <Save className="w-4 h-4 mr-1" /> {saving ? "Saving..." : "Save Settings"}
            </Button>
          </div>
        </div>
      ))}

      <Card className="wb-card overflow-hidden">
        <div className="wb-panel-head px-4 py-2.5 flex items-center gap-2 text-base"><Shield className="w-5 h-5" /> Profile</div>
        <CardContent className="space-y-4">
          <div><label className="text-sm text-[var(--wb-text-secondary)] font-bold mb-1 block">Username</label><Input value={user.username} disabled className="wb-input opacity-70" /></div>
          <div><label className="text-sm text-[var(--wb-text-secondary)] font-bold mb-1 block">Description</label>
            <textarea value={description} onChange={(e) => { if (isTextClean(e.target.value)) setDescription(e.target.value); }} maxLength={200}
              disabled={isGuest}
              placeholder={isGuest ? "Create a free account to add a description" : "Tell others about yourself..."}
              className="wb-input w-full p-3 text-sm resize-none h-20 disabled:opacity-50" />
            <p className={`text-[11px] mt-0.5 text-right font-semibold ${description.length > 180 ? 'text-[#f0ad4e]' : 'text-[var(--wb-text-muted)]'}`}>{description.length}/200</p>
          </div>
          <div className="flex items-center justify-between p-3 wb-card-2">
            <div><p className="text-sm text-white">Profile Visible</p><p className="text-xs text-slate-400">{isGuest ? "Locked for guest sessions" : "Let others see your profile"}</p></div>
            <button onClick={() => setProfileVisible(!profileVisible)} disabled={isGuest}
              className={`w-11 h-6 rounded-full transition-all disabled:opacity-40 ${profileVisible ? "wb-toggle wb-toggle-on" : "wb-toggle wb-toggle-off"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: profileVisible ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
        </CardContent>
      </Card>

      <Card className="wb-card overflow-hidden">
        <div className="wb-panel-head px-4 py-2.5 flex items-center gap-2 text-base"><Bell className="w-5 h-5" /> Notifications</div>
        <CardContent className="space-y-3">
          {/* v1.0: all three toggles below actually DO something now.
              They gate the small pop-up toasts (and the OS notification
              that goes with them) - the inbox always receives everything,
              and DM pop-ups always show. */}
          <div className="flex items-center justify-between p-3 wb-card-2">
            <div><p className="text-sm text-white">Friend Requests</p><p className="text-xs text-slate-400">Pop-up when you get friend requests and acceptances</p></div>
            <button onClick={() => setNotifyFriends(!notifyFriends)} disabled={isGuest}
              data-testid="wb-notify-friends-toggle"
              className={`w-11 h-6 rounded-full transition-all disabled:opacity-40 ${notifyFriends ? "wb-toggle wb-toggle-on" : "wb-toggle wb-toggle-off"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: notifyFriends ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          <div className="flex items-center justify-between p-3 wb-card-2">
            <div><p className="text-sm text-white">Toast Messages</p><p className="text-xs text-slate-400">The small pop-up toasts for events</p></div>
            <button onClick={() => setNotifyToasts(!notifyToasts)} disabled={isGuest}
              data-testid="wb-notify-toasts-toggle"
              className={`w-11 h-6 rounded-full transition-all disabled:opacity-40 ${notifyToasts ? "wb-toggle wb-toggle-on" : "wb-toggle wb-toggle-off"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: notifyToasts ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          <div className="flex items-center justify-between p-3 wb-card-2">
            <div><p className="text-sm text-white">WeildBuild Updates</p><p className="text-xs text-slate-400">Official news and announcements from the team</p></div>
            <button onClick={() => setNotifyGames(!notifyGames)} disabled={isGuest}
              data-testid="wb-notify-games-toggle"
              className={`w-11 h-6 rounded-full transition-all disabled:opacity-40 ${notifyGames ? "wb-toggle wb-toggle-on" : "wb-toggle wb-toggle-off"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: notifyGames ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          {/* v13.12: system-level notifications (OS toasts for new messages,
              even when WeildBuild is minimized). Device-level switch - no
              server call. On the website this asks the browser for
              permission once; the desktop exe already has it. */}
          <div className="flex items-center justify-between p-3 wb-card-2">
            <div>
              <p className="text-sm text-white flex items-center gap-1.5"><BellRing className="w-3.5 h-3.5 text-amber-400" /> Desktop Notifications</p>
              <p className="text-xs text-slate-400">System pop-ups for new messages and friends, even when app is minimized</p>
              {deskPerm === "denied" && <p className="text-[11px] text-amber-400 mt-1">Blocked in your browser settings! Allow notifications for this site, then reload.</p>}
              {deskPerm === "unsupported" && <p className="text-[11px] text-slate-500 mt-1">Not available in this environment.</p>}
              {deskPerm === "granted" && !deskUserPref && <p className="text-[11px] text-slate-400 mt-1">Permission granted, but pop-ups are turned off here. Toggle on to receive them.</p>}
            </div>
            <button
              onClick={async () => {
                playClickSound();
                const nextOn = !deskUserPref;
                const effective = await toggleDesktopNotifications(nextOn);
                // Refresh both pieces of state from the source.
                setDeskPerm(webNotificationPermission());
                setDeskUserPref(desktopNotificationsUserPref());
                if (nextOn && effective) toast({ title: "Desktop notifications on", description: "You'll get system pop-ups for new messages." });
                else if (nextOn && deskPerm === "denied") toast({ title: "Notifications blocked", description: "Allow them in your browser's site settings." });
                else if (!nextOn) toast({ title: "Desktop notifications off", description: "Pop-ups disabled. You'll still see in-app toasts." });
              }}
              disabled={deskPerm === "unsupported"}
              data-testid="wb-desktop-notif-toggle"
              className={`w-11 h-6 rounded-full transition-all disabled:opacity-40 ${deskUserPref && deskPerm === "granted" ? "wb-toggle wb-toggle-on" : "wb-toggle wb-toggle-off"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: (deskUserPref && deskPerm === "granted") ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
        </CardContent>
      </Card>

      <Card className="wb-card overflow-hidden">
        <div className="wb-panel-head px-4 py-2.5 flex items-center gap-2 text-base"><Moon className="w-5 h-5" /> Visual</div>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between p-3 wb-card-2">
            <div><p className="text-sm text-white">Dark Mode</p><p className="text-xs text-slate-400">Use dark theme</p></div>
            <button onClick={() => { setDarkMode(!darkMode); applyVisual("dark_mode", !darkMode); }}
              className={`w-11 h-6 rounded-full transition-all ${darkMode ? "wb-toggle wb-toggle-on" : "wb-toggle wb-toggle-off"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: darkMode ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          <div className="flex items-center justify-between p-3 wb-card-2">
            <div><p className="text-sm text-white">Animations</p><p className="text-xs text-slate-400">Enable UI animations</p></div>
            <button onClick={() => { setAnimations(!animations); applyVisual("animations", !animations); }}
              className={`w-11 h-6 rounded-full transition-all ${animations ? "wb-toggle wb-toggle-on" : "wb-toggle wb-toggle-off"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: animations ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          <div className="flex items-center justify-between p-3 wb-card-2">
            <div><p className="text-sm text-white">Reduce Motion</p><p className="text-xs text-slate-400">Minimize movement for accessibility</p></div>
            <button onClick={() => { setReduceMotion(!reduceMotion); applyVisual("reduce_motion", !reduceMotion); }}
              className={`w-11 h-6 rounded-full transition-all ${reduceMotion ? "wb-toggle wb-toggle-on" : "wb-toggle wb-toggle-off"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: reduceMotion ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          {/* v6.2.2 (user request): the HP bar above other players' heads in
              multiplayer. Your own health stays in the corner HUD either way. */}
          <div className="flex items-center justify-between p-3 wb-card-2">
            <div><p className="text-sm text-white">Other Players' HP Bars</p><p className="text-xs text-slate-400">Show the health bar above other players' heads in games</p></div>
            <button onClick={() => { const next = !showHpBars; setShowHpBars(next); applyVisual("show_player_hp_bars", next); }}
              data-testid="wb-hp-bars-toggle"
              className={`w-11 h-6 rounded-full transition-all ${showHpBars ? "wb-toggle wb-toggle-on" : "wb-toggle wb-toggle-off"}`}>
              <div className="w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: showHpBars ? "translateX(22px)" : "translateX(2px)" }} />
            </button>
          </div>
          <div className="p-3 wb-card-2">
            <div className="mb-2"><p className="text-sm text-white">Navigation Position</p><p className="text-xs text-slate-400">Where the navigation appears: a nav row (top / bottom) or the sidebar with the logo (left / right)</p></div>
            <div className="flex gap-2">
              {/* WEBUILD MERGE: all four positions work again - top/bottom
                  render the horizontal nav row, left/right the old sidebar
                  (logo plate + stacked buttons + user footer). */}
              {(["left", "right", "top", "bottom"] as const).map((pos) => (
                <button key={pos} onClick={() => { setSidebarPosition(pos); applyVisual("sidebar_position", pos); }}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all capitalize ${sidebarPosition === pos ? "bg-[#4a86e8] text-white border-2 border-[var(--wb-ink)] shadow-[0_2px_0_var(--wb-ink)]" : "text-[var(--wb-text-secondary)] hover:bg-[var(--wb-bg-hover)] border-2 border-transparent"}`}>
                  {pos}
                </button>
              ))}
            </div>
          </div>
          {/* WEBUILD MERGE: new/old UI style switch - HIDDEN for now (owner
              spec). Flip UI_STYLE_SWITCH_VISIBLE to true to expose it; the
              "old" flavor is the pre-merge candy look (data-ui-style). */}
          {UI_STYLE_SWITCH_VISIBLE && (
          <div className="p-3 wb-card-2">
            <div className="mb-2"><p className="text-sm text-white">UI Style</p><p className="text-xs text-slate-400">Switch between the current WeBuild look and the previous style</p></div>
            <div className="flex gap-2">
              {(["new", "old"] as const).map((st) => (
                <button key={st} onClick={() => { setUiStyle(st); applyVisual("ui_style", st); }}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all capitalize ${uiStyle === st ? "bg-[#4a86e8] text-white border-2 border-[var(--wb-ink)] shadow-[0_2px_0_var(--wb-ink)]" : "text-[var(--wb-text-secondary)] hover:bg-[var(--wb-bg-hover)] border-2 border-transparent"}`}>
                  {st === "new" ? "New (WeBuild)" : "Old"}
                </button>
              ))}
            </div>
          </div>
          )}
          <div className="p-3 wb-card-2">
            <div className="flex items-center justify-between mb-2"><p className="text-sm text-white">Volume</p><span className="text-xs text-slate-400">{volume}%</span></div>
            <input type="range" min={0} max={100} value={volume} onChange={(e) => { const v = Number(e.target.value); setVolume(v); applyVisual("volume", v); setMasterVolume(v); }} className="w-full accent-indigo-500" />
            <p className="text-[11px] text-slate-500 mt-1">Saved on this device (not the server).</p>
          </div>
        </CardContent>
      </Card>

      {/* v1.0 (r12): guests have no password (their account is deleted on
          sign out) - the Change Password card is real-account only. */}
      {!isGuest && (
      <Card className="wb-card overflow-hidden">
        <div className="wb-panel-head px-4 py-2.5 flex items-center gap-2 text-base"><Shield className="w-5 h-5" /> Change Password</div>
        <CardContent className="space-y-3">
          {/* v6.4 (user request): every password field here got the
              show/hide eye button (see PasswordInput) - current, new and
              confirm. */}
          <PasswordInput value={oldPassword} onChange={setOldPassword} placeholder="Current password" className="wb-input" testId="wb-settings-old-password" />
          <PasswordInput value={newPassword} onChange={setNewPassword} placeholder="New password (min 6 chars)" className="wb-input" autoComplete="new-password" testId="wb-settings-new-password" />
          <PasswordInput value={confirmPassword} onChange={setConfirmPassword} placeholder="Confirm new password" className="wb-input" autoComplete="new-password" testId="wb-settings-confirm-password" />
          <label className="flex items-center gap-2 cursor-pointer py-1">
            <input type="checkbox" checked={endOtherSessions} onChange={(e) => setEndOtherSessions(e.target.checked)} className="w-4 h-4 rounded border-slate-600 bg-slate-700 text-indigo-600 accent-indigo-600 cursor-pointer" />
            <span className="text-sm text-slate-300">Sign out all other devices</span>
            <span className="text-xs text-slate-500">(uncheck to keep other devices logged in)</span>
          </label>
          {passwordError && <p className="text-red-400 text-xs">{passwordError}</p>}
          {passwordSuccess && <p className="text-green-400 text-xs">{passwordSuccess}</p>}
          <Button onClick={handleChangePassword} loading={changingPassword} disabled={!oldPassword || !newPassword || !confirmPassword} className="wb-btn w-full">{changingPassword ? "Changing..." : "Change Password"}</Button>
        </CardContent>
      </Card>
      )}

      <Card className="wb-card overflow-hidden">
        <div className="wb-panel-head px-4 py-2.5 flex items-center gap-2 text-base"><Smartphone className="w-5 h-5" /> Mobile Controls</div>
        <CardContent className="space-y-3">
          <div className="p-3 wb-card-2">
            <div className="mb-2"><p className="text-sm text-white">Control Style</p><p className="text-xs text-slate-400">Pick the on-screen control style used while playing (tablet / touchscreen)</p></div>
            <div className="flex gap-2">
              {(["joystick", "dpad"] as const).map((style) => (
                <button key={style} onClick={() => { setMobileControls(style); applyVisual("mobile_controls", style); }}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all ${mobileControls === style ? "bg-[#4a86e8] text-white border-2 border-[var(--wb-ink)] shadow-[0_2px_0_var(--wb-ink)]" : "text-[var(--wb-text-secondary)] hover:bg-[var(--wb-bg-hover)] border-2 border-transparent"}`}>
                  {style === "joystick" ? "Joystick" : "D-Pad"}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">Saved on this device (not the server). You can also switch it in a game's Settings menu.</p>
          </div>

          <div className="p-3 wb-card-2">
            <div className="mb-2"><p className="text-sm text-white">When Joining a Game</p><p className="text-xs text-slate-400">Should the on-screen controls (joystick / d-pad + jump) be ON when you start a game?</p></div>
            <div className="flex gap-2">
              {([["auto", "Auto"], ["on", "Always On"], ["off", "Always Off"]] as const).map(([mode, label]) => (
                <button key={mode} onClick={() => { setMobileDefault(mode); applyVisual("mobile_controls_default", mode); }}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all ${mobileDefault === mode ? "bg-[#4a86e8] text-white border-2 border-[var(--wb-ink)] shadow-[0_2px_0_var(--wb-ink)]" : "text-[var(--wb-text-secondary)] hover:bg-[var(--wb-bg-hover)] border-2 border-transparent"}`}>
                  {label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">Auto = on for touch screens, off for keyboard + mouse. The phone/keyboard button in a game still toggles them any time.</p>
          </div>

          {/* v7.1 pass 8 (owner's spec - accessibility): look sensitivity.
              Multiplier for the camera orbit (touch drag + right-mouse
              drag). 1.0x = default feel; lower = finer aim, higher =
              faster turning. Applies live to any running game. */}
          <div className="p-3 wb-card-2">
            <div className="mb-2 flex items-center gap-2">
              <Gauge className="w-4 h-4 text-[#f0ad4e]" />
              <div>
                <p className="text-sm text-white">Look Sensitivity</p>
                <p className="text-xs text-slate-400">Camera turn speed while playing (touch drag + right-mouse drag). Higher = faster.</p>
              </div>
              <span className="ml-auto text-xs font-bold text-[#f0ad4e] tabular-nums">{lookSensitivity.toFixed(1)}x</span>
            </div>
            <input
              type="range" min={0.3} max={2.5} step={0.1}
              value={lookSensitivity}
              onChange={(e) => {
                const v = Number(e.target.value);
                setLookSensitivity(v);
                applyVisual("look_sensitivity", v);
              }}
              className="w-full h-2 rounded-full appearance-none cursor-pointer game-zoom-slider"
              style={{ background: `linear-gradient(to right, #f0ad4e 0%, #f0ad4e ${((lookSensitivity - 0.3) / 2.2) * 100}%, #4a4d50 ${((lookSensitivity - 0.3) / 2.2) * 100}%, #4a4d50 100%)` }}
              aria-label="Look sensitivity"
            />
            <div className="flex justify-between text-[10px] text-slate-500 mt-1"><span>0.3x slow</span><span>1.0x default</span><span>2.5x fast</span></div>
            <p className="text-[11px] text-slate-500 mt-1">Saved on this device. Also adjustable in a game's Settings menu.</p>
          </div>

          {/* pass 13 (perf): Graphics quality. The owner reported lag with only
              30-40 objects; the biggest cost is the shadow pass re-rendering
              every caster each frame, plus per-part transparency sorting. These
              knobs let a weak device trade visuals for frames. Applies live. */}
          <div className="p-3 wb-card-2">
            <div className="mb-2 flex items-center gap-2">
              <Monitor className="w-4 h-4 text-[#f0ad4e]" />
              <div>
                <p className="text-sm text-white">Graphics</p>
                <p className="text-xs text-slate-400">Reduce these if the game feels laggy with lots of objects. Applies live.</p>
              </div>
            </div>

            <div className="mb-3">
              <p className="text-xs text-slate-300 font-semibold mb-1">Shadows</p>
              <div className="flex gap-2">
                {([["0", "Off"], ["1", "Near only"], ["2", "Full"]] as const).map(([val, label]) => (
                  <button key={val} onClick={() => { setShadows(Number(val) as 0 | 1 | 2); applyVisual("shadows", Number(val)); }}
                    className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all ${shadows === Number(val) ? "bg-[#4a86e8] text-white border-2 border-[var(--wb-ink)] shadow-[0_2px_0_var(--wb-ink)]" : "text-[var(--wb-text-secondary)] hover:bg-[var(--wb-bg-hover)] border-2 border-transparent"}`}>
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-500 mt-1">Off = biggest frame-rate gain on weak devices. Near only keeps shadows close to you.</p>
            </div>

            <div className="mb-3">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs text-slate-300 font-semibold">Render Distance</span>
                <span className="text-[11px] text-[#f0ad4e] tabular-nums">{renderDistance} studs</span>
              </div>
              <input type="range" min={60} max={2000} step={20} value={renderDistance}
                onChange={(e) => { const v = Number(e.target.value); setRenderDistance(v); applyVisual("render_distance", v); }}
                className="w-full h-2 rounded-full appearance-none cursor-pointer game-zoom-slider"
                style={{ background: `linear-gradient(to right, #f0ad4e 0%, #f0ad4e ${((renderDistance - 60) / 1940) * 100}%, #4a4d50 ${((renderDistance - 60) / 1940) * 100}%, #4a4d50 100%)` }}
                aria-label="Render distance" />
              <div className="flex justify-between text-[10px] text-slate-500 mt-1"><span>60 close</span><span>320 default</span><span>2000 far</span></div>
              <p className="text-[11px] text-slate-500 mt-1">Objects farther than this stop rendering (and casting shadows).</p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs text-slate-300 font-semibold">Resolution (Max DPR)</span>
                <span className="text-[11px] text-[#f0ad4e] tabular-nums">{maxDpr.toFixed(1)}x</span>
              </div>
              <input type="range" min={0.5} max={3} step={0.1} value={maxDpr}
                onChange={(e) => { const v = Number(e.target.value); setMaxDpr(v); applyVisual("max_dpr", v); }}
                className="w-full h-2 rounded-full appearance-none cursor-pointer game-zoom-slider"
                style={{ background: `linear-gradient(to right, #f0ad4e 0%, #f0ad4e ${((maxDpr - 0.5) / 2.5) * 100}%, #4a4d50 ${((maxDpr - 0.5) / 2.5) * 100}%, #4a4d50 100%)` }}
                aria-label="Max device pixel ratio" />
              <div className="flex justify-between text-[10px] text-slate-500 mt-1"><span>0.5x blurry</span><span>2.0x default</span><span>3.0x sharp</span></div>
              <p className="text-[11px] text-slate-500 mt-1">Lower = coarser but much faster on high-DPI screens. Reload the game to fully apply.</p>
            </div>
            <p className="text-[11px] text-slate-500 mt-2">Saved on this device.</p>
          </div>
        </CardContent>
      </Card>

      <Card className="wb-card overflow-hidden">
        <div className="wb-panel-head px-4 py-2.5 flex items-center gap-2 text-base"><Info className="w-5 h-5" /> About WeildBuild</div>
        <CardContent>
          <div className="space-y-2 text-sm">
            <LiveVersionLine />
            <p className="text-slate-400">WeildBuild&trade; is a platform where users can create, share, and explore worlds with no limits.</p>
            <p className="text-slate-500 text-xs">&copy; 2026 WeildBuild&trade; Team. All Rights Reserved.</p>
          </div>
        </CardContent>
      </Card>

      {isGuest && (
        <div className="flex items-center gap-2.5 wb-card-2 px-4 py-3" data-testid="wb-guest-settings-banner">
          <Info className="w-4 h-4 text-[#28a745] shrink-0" />
          <p className="text-sm font-semibold text-[var(--wb-text-secondary)]">You are in a guest session. <span className="text-[var(--wb-text-muted)]">Signing out deletes the session and everything in it. Create a free account to keep your progress.</span></p>
        </div>
      )}
      {/* v1.9.3: Sign Out now asks for confirmation first (one accidental
          tap used to end the session instantly). Guests get the stronger
          warning: their whole session is deleted on sign out. */}
      <LogoutConfirmButton isGuest={isGuest} onConfirm={onLogout} variant="full" />
    </div>
  );
}

// v1.12: Live version line + "Check for updates" button. The version
// reads from the updater store so it reflects the freshly-installed
// update before the app reloads. The button forces a one-shot check
// (useful when the user is in Delayed state and wants to look now);
// it also exits Delayed so the next prompt is allowed to show.
function LiveVersionLine() {
  const liveVersion = useUpdater((s) => s.liveVersion) || APP_VERSION_DISPLAY;
  const remoteVersion = useUpdater((s) => s.remoteVersion);
  const checking = useUpdater((s) => s.checking);
  const lastCheckAt = useUpdater((s) => s.lastCheckAt);
  const schedulerState = useUpdater((s) => s.schedulerState);
  const checkNow = useUpdater((s) => s.checkNow);
  const stateLabel = schedulerState === "calm" ? "checking every 2 min"
    : schedulerState === "panic" ? "checking every 1 min (network trouble)"
    : schedulerState === "delayed" ? "delayed (checking every 5 min)"
    : "—";
  return (
    <div className="space-y-1.5">
      <p className="text-slate-300 font-semibold">Version: {liveVersion}</p>
      <p className="text-slate-500 text-xs">
        Updater: {stateLabel}
        {remoteVersion ? ` · latest on GitHub: ${remoteVersion}` : ""}
        {lastCheckAt ? ` · last checked ${new Date(lastCheckAt).toLocaleTimeString()}` : ""}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={checking}
        onClick={() => { playClickSound(); void checkNow(); }}
        className="h-7 text-xs"
      >
        {checking ? "Checking…" : "Check for updates"}
      </Button>
    </div>
  );
}
