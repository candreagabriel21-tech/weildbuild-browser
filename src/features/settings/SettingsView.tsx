"use client";
// WeildBuild client, feature: settings (view).
// Device-local visual settings apply immediately; account settings are saved with the
// "Save Settings" bar. Also: password change, diagnostics (error log) and sign out.

import { useState } from "react";
import { useSettings } from "./settingsStore";
import { useAuth } from "@/features/auth/authStore";
import { Card, Button, Input, Field, Toggle, Select, Tag, ErrorText, Loading } from "@/features/shared/ui";
import { local } from "@/platform/storage";
import { usePlatform } from "@/platform/errors";
import { APP_VERSION, BRAND } from "@/platform/config";

export function SettingsView() {
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const visual = useSettings((s) => s.visual);
  const setVisual = useSettings((s) => s.setVisual);
  const saveAccount = useSettings((s) => s.saveAccount);
  const changePassword = useSettings((s) => s.changePassword);
  const saving = useSettings((s) => s.saving);
  const errorLog = usePlatform((s) => s.errorLog);
  const clearErrorLog = usePlatform((s) => s.clearErrorLog);
  const toast = usePlatform((s) => s.toast);

  const [description, setDescription] = useState(user?.description || "");
  const [profileVisible, setProfileVisible] = useState(user?.profile_visible ?? true);
  const [notifyFriends, setNotifyFriends] = useState(user?.notify_friends ?? true);
  const [notifyToasts, setNotifyToasts] = useState(user?.notify_toasts ?? true);
  const [notifyGames, setNotifyGames] = useState(user?.notify_games ?? true);
  const [desktopNotifications, setDesktopNotifications] = useState(local.loadDesktopNotifications());
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [endOthers, setEndOthers] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);

  if (!user) return null;

  const saveAll = async () => {
    const err = await saveAccount({ description, profile_visible: profileVisible, notify_friends: notifyFriends, notify_toasts: notifyToasts, notify_games: notifyGames, visual_settings: { dark_mode: visual.dark_mode, ui_scale: visual.ui_scale, animations: visual.animations, reduce_motion: visual.reduce_motion } });
    if (err) toast("error", "Could not save settings", err);
    else toast("success", "Settings saved");
  };

  const toggleDesktop = async (on: boolean) => {
    if (on && typeof Notification !== "undefined" && Notification.permission !== "granted") {
      const p = await Notification.requestPermission();
      if (p !== "granted") {
        toast("warning", "Notifications blocked", "Allow notifications in your browser to use this.");
        return;
      }
    }
    setDesktopNotifications(on);
    local.saveDesktopNotifications(on);
  };

  const doChangePassword = async () => {
    setPwError(null);
    const err = await changePassword(oldPw, newPw, endOthers);
    if (err) setPwError(err);
    else {
      setOldPw("");
      setNewPw("");
      toast("success", "Password changed");
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 md:grid-cols-2">
        <Card title="Profile">
          <div className="flex flex-col gap-3 p-2">
            <Field label="Username" hint="Usernames cannot be changed.">
              <Input value={user.username} disabled />
            </Field>
            <Field label="Description">
              <textarea className="wb-input" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
            </Field>
            <label className="flex items-center gap-2 text-[12px]"><Toggle checked={profileVisible} onChange={setProfileVisible} /> Profile visible to everyone</label>
          </div>
        </Card>

        <Card title="Notifications">
          <div className="flex flex-col gap-2 p-2 text-[12px]">
            <label className="flex items-center gap-2"><Toggle checked={notifyFriends} onChange={setNotifyFriends} /> Friend requests</label>
            <label className="flex items-center gap-2"><Toggle checked={notifyToasts} onChange={setNotifyToasts} /> Toast messages</label>
            <label className="flex items-center gap-2"><Toggle checked={notifyGames} onChange={setNotifyGames} /> WeildBuild updates</label>
            <label className="flex items-center gap-2"><Toggle checked={desktopNotifications} onChange={(v) => void toggleDesktop(v)} /> Desktop notifications <span style={{ color: "var(--wb-text-muted)" }}>(this device)</span></label>
          </div>
        </Card>

        <Card title="Visual">
          <div className="flex flex-col gap-2 p-2 text-[12px]">
            <label className="flex items-center gap-2"><Toggle checked={visual.dark_mode} onChange={(v) => setVisual({ dark_mode: v })} /> Dark mode</label>
            <label className="flex items-center gap-2"><Toggle checked={visual.animations} onChange={(v) => setVisual({ animations: v })} /> Animations</label>
            <label className="flex items-center gap-2"><Toggle checked={visual.reduce_motion} onChange={(v) => setVisual({ reduce_motion: v })} /> Reduce motion</label>
            <label className="flex items-center gap-2"><Toggle checked={visual.show_hp_bars} onChange={(v) => setVisual({ show_hp_bars: v })} /> Other players&apos; HP bars</label>
            <Field label="Navigation position">
              <Select value={visual.sidebar_position} onChange={(e) => { setVisual({ sidebar_position: e.target.value as typeof visual.sidebar_position }); local.saveSidebar(e.target.value); }}>
                <option value="top">Top</option>
                <option value="bottom">Bottom</option>
                <option value="left">Left</option>
                <option value="right">Right</option>
              </Select>
            </Field>
            <Field label={`UI scale (${visual.ui_scale.toFixed(2)}×)`}>
              <input type="range" min={0.8} max={1.4} step={0.05} value={visual.ui_scale} onChange={(e) => setVisual({ ui_scale: Number(e.target.value) })} className="w-full" />
            </Field>
            <Field label={`Volume (${Math.round(visual.volume * 100)}%)`}>
              <input type="range" min={0} max={1} step={0.05} value={visual.volume} onChange={(e) => setVisual({ volume: Number(e.target.value) })} className="w-full" />
            </Field>
          </div>
        </Card>

        <Card title="Mobile controls & graphics">
          <div className="flex flex-col gap-2 p-2 text-[12px]">
            <Field label="Mobile controls">
              <Select value={visual.mobile_controls} onChange={(e) => setVisual({ mobile_controls: e.target.value as typeof visual.mobile_controls })}>
                <option value="joystick">Joystick</option>
                <option value="dpad">D-pad</option>
              </Select>
            </Field>
            <Field label={`Look sensitivity (${visual.look_sensitivity.toFixed(1)})`}>
              <input type="range" min={0.2} max={3} step={0.1} value={visual.look_sensitivity} onChange={(e) => setVisual({ look_sensitivity: Number(e.target.value) })} className="w-full" />
            </Field>
            <label className="flex items-center gap-2"><Toggle checked={visual.shadows} onChange={(v) => setVisual({ shadows: v })} /> Shadows</label>
            <Field label={`Render distance (${visual.render_distance} studs)`}>
              <input type="range" min={80} max={640} step={20} value={visual.render_distance} onChange={(e) => setVisual({ render_distance: Number(e.target.value) })} className="w-full" />
            </Field>
            <Field label={`Max pixel ratio (${visual.max_dpr})`}>
              <input type="range" min={1} max={3} step={0.5} value={visual.max_dpr} onChange={(e) => setVisual({ max_dpr: Number(e.target.value) })} className="w-full" />
            </Field>
          </div>
        </Card>
      </div>

      <div className="sticky bottom-14 z-[400] wb-pop flex items-center justify-between gap-2 p-2 md:bottom-2">
        <span className="text-[12px]" style={{ color: "var(--wb-text-muted)" }}>Profile and notification settings are saved to your account.</span>
        <Button variant="green" onClick={() => void saveAll()} disabled={saving}>{saving ? <Loading label="Saving…" /> : "Save Settings"}</Button>
      </div>

      {!user.is_guest && (
        <Card title="Change password">
          <div className="grid gap-3 p-2 md:grid-cols-3">
            <Field label="Current password"><Input type="password" value={oldPw} onChange={(e) => setOldPw(e.target.value)} autoComplete="current-password" /></Field>
            <Field label="New password" hint="8+ characters with upper case, lower case and a number."><Input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" /></Field>
            <div className="flex flex-col justify-end gap-2">
              <label className="flex items-center gap-2 text-[12px]"><Toggle checked={endOthers} onChange={setEndOthers} /> Sign out all other devices</label>
              <Button variant="blue" onClick={() => void doChangePassword()} disabled={!oldPw || newPw.length < 8}>Change password</Button>
            </div>
          </div>
          <div className="px-2 pb-2"><ErrorText>{pwError}</ErrorText></div>
        </Card>
      )}

      <Card title="Diagnostics">
        <div className="p-2 text-[12px]">
          <div>Errors this session: {errorLog.length}</div>
          {errorLog.length > 0 && (
            <pre className="wb-scroll wb-card-2 mt-2 max-h-[160px] overflow-auto p-2 text-[11px]" style={{ color: "var(--wb-text-secondary)" }}>
              {errorLog.slice(0, 10).map((e) => `${e.at.slice(11, 19)} [${e.source}] ${e.message.split("\n")[0]}`).join("\n")}
            </pre>
          )}
          {errorLog.length > 0 && <Button variant="gray" className="mt-2 !py-[2px] !text-[11px]" onClick={clearErrorLog}>Clear</Button>}
        </div>
      </Card>

      <Card title="About">
        <div className="p-2 text-[12px]">
          <p className="m-0">{BRAND.about}</p>
          <p className="mt-1" style={{ color: "var(--wb-text-muted)" }}>{BRAND.copyright}</p>
          <p className="mt-1"><Tag tone="cyan">Version {APP_VERSION}</Tag>{user.is_guest && <Tag tone="yellow">Guest session</Tag>}</p>
          <div className="mt-3">
            {!confirmLogout ? (
              <Button variant="salmon" onClick={() => setConfirmLogout(true)}>Sign out</Button>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-[12px]">{user.is_guest ? "Guest accounts are deleted on sign out. " : ""}Sign out?</span>
                <Button variant="red" onClick={() => void logout()}>Yes, sign out</Button>
                <Button variant="gray" onClick={() => setConfirmLogout(false)}>Cancel</Button>
              </div>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
