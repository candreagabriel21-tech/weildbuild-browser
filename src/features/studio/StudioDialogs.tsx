"use client";
// WeildBuild client, studio: dialogs.
// Publish (with a thumbnail captured from the viewport), My Drafts, Load a published game, World settings
// and the keyboard shortcuts. Each dialog reports failures through the Output panel and toasts.

import { useEffect, useState } from "react";
import { Button, Dialog, ErrorText, Input, Select, Textarea } from "@/features/shared/ui";
import { useGames, type GameSummary } from "@/features/lobby/gamesStore";
import { useAuth } from "@/features/auth/authStore";
import { useStudio } from "./studioStore";
import type { ViewportApi } from "./Viewport";

export function StudioDialogs({ viewport }: { viewport: ViewportApi | null }) {
  const dialog = useStudio((s) => s.dialog);
  const setDialog = useStudio((s) => s.setDialog);
  if (dialog === "none") return null;
  const close = () => setDialog("none");
  return (
    <>
      {dialog === "publish" && <PublishDialog onClose={close} viewport={viewport} />}
      {dialog === "drafts" && <DraftsDialog onClose={close} />}
      {dialog === "load" && <LoadDialog onClose={close} />}
      {dialog === "world" && <WorldDialog onClose={close} />}
      {dialog === "shortcuts" && <ShortcutsDialog onClose={close} />}
    </>
  );
}

function PublishDialog({ onClose, viewport }: { onClose: () => void; viewport: ViewportApi | null }) {
  const name = useStudio((s) => s.name);
  const description = useStudio((s) => s.description);
  const setMeta = useStudio((s) => s.setMeta);
  const thumbnail = useStudio((s) => s.thumbnail);
  const setThumbnail = useStudio((s) => s.setThumbnail);
  const publish = useStudio((s) => s.publish);
  const gameId = useStudio((s) => s.gameId);
  const saving = useStudio((s) => s.saving);
  const log = useStudio((s) => s.log);
  const [localName, setLocalName] = useState(name);
  const [localDescription, setLocalDescription] = useState(description);
  useEffect(() => {
    setLocalName(name);
    setLocalDescription(description);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const capture = () => {
    const shot = viewport?.capture() ?? null;
    if (shot) setThumbnail(shot);
    else log("warn", "Could not capture a thumbnail from the viewport.");
  };
  return (
    <Dialog title={gameId ? "Update published game" : "Publish game"} onClose={onClose} width={520}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="green" disabled={saving === "saving" || !localName.trim()} onClick={() => { setMeta({ name: localName, description: localDescription }); void publish().then((g) => { if (g) onClose(); }); }}>
            {saving === "saving" ? "Publishing…" : gameId ? "Update" : "Publish"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2 text-[12px]">
        <label className="flex flex-col"><span>Name</span><Input value={localName} onChange={(e) => setLocalName(e.target.value)} maxLength={60} /></label>
        <label className="flex flex-col"><span>Description</span><Textarea value={localDescription} onChange={(e) => setLocalDescription(e.target.value)} maxLength={200} rows={3} /></label>
        <div className="flex items-start gap-3">
          <div className="wb-card-2 flex h-[84px] w-[140px] items-center justify-center overflow-hidden" style={{ borderColor: "var(--wb-border-subtle)" }}>
            {thumbnail ? <img src={thumbnail} alt="Thumbnail" className="h-full w-full object-cover" /> : <span className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>No thumbnail</span>}
          </div>
          <div className="flex flex-col gap-1">
            <Button variant="gray" onClick={capture}>Capture current view</Button>
            <span className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>The picture players see in the lobby. Capture it after framing something you like.</span>
          </div>
        </div>
        <p className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>
          {gameId ? "Updating replaces the published world with this one. Rooms running the old version keep running until they empty." : "Publishing puts the game in the lobby for everyone. You remain its creator and can update or delete it later."}
        </p>
      </div>
    </Dialog>
  );
}

function DraftsDialog({ onClose }: { onClose: () => void }) {
  const drafts = useStudio((s) => s.drafts);
  const refreshDrafts = useStudio((s) => s.refreshDrafts);
  const openDraft = useStudio((s) => s.openDraft);
  const deleteDraft = useStudio((s) => s.deleteDraft);
  const saveDraft = useStudio((s) => s.saveDraft);
  const name = useStudio((s) => s.name);
  const [newName, setNewName] = useState(name);
  useEffect(() => {
    void refreshDrafts();
  }, [refreshDrafts]);
  return (
    <Dialog title="My Drafts" onClose={onClose} width={560}
      footer={
        <div className="flex w-full items-center gap-2">
          <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Draft name" maxLength={60} />
          <Button variant="blue" onClick={() => void saveDraft(newName)}>Save current world as draft</Button>
        </div>
      }
    >
      <div className="flex max-h-[320px] flex-col gap-1 overflow-auto text-[12px]">
        {drafts.length === 0 && <span style={{ color: "var(--wb-text-muted)" }}>No drafts yet. The studio also autosaves your work in this browser.</span>}
        {drafts.map((d) => (
          <div key={d.id} className="wb-card-2 flex items-center gap-2 px-2 py-1" style={{ borderColor: "var(--wb-border-subtle)" }}>
            <div className="min-w-0 flex-1">
              <div className="truncate font-bold">{d.name}</div>
              <div className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>{new Date(d.savedAt).toLocaleString()} · {Math.round(d.size / 1024)} KB</div>
            </div>
            <Button variant="gray" className="wb-btn-sm" onClick={() => void openDraft(d.id)}>Open</Button>
            <Button variant="red" className="wb-btn-sm" onClick={() => void deleteDraft(d.id)}>Delete</Button>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

function LoadDialog({ onClose }: { onClose: () => void }) {
  const games = useGames((s) => s.games);
  const fetch = useGames((s) => s.fetch);
  const username = useAuth((s) => s.user?.username);
  const loadPublished = useStudio((s) => s.loadPublished);
  const [mine, setMine] = useState<GameSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      const list = await fetch(true);
      setMine(list);
    })();
  }, [fetch]);
  const owned = (mine ?? games).filter((g) => g.creator === username);
  return (
    <Dialog title="Load a published game" onClose={onClose} width={560}>
      <div className="flex max-h-[360px] flex-col gap-1 overflow-auto text-[12px]">
        {error && <ErrorText>{error}</ErrorText>}
        {mine === null && <span style={{ color: "var(--wb-text-muted)" }}>Loading…</span>}
        {mine !== null && owned.length === 0 && <span style={{ color: "var(--wb-text-muted)" }}>You have not published any games yet.</span>}
        {owned.map((g) => (
          <div key={g.id} className="wb-card-2 flex items-center gap-2 px-2 py-1" style={{ borderColor: "var(--wb-border-subtle)" }}>
            {g.thumbnail && <img src={g.thumbnail} alt="" className="h-[40px] w-[64px] object-cover" />}
            <div className="min-w-0 flex-1">
              <div className="truncate font-bold">{g.name}</div>
              <div className="text-[11px]" style={{ color: "var(--wb-text-muted)" }}>Updated {new Date(g.last_update).toLocaleDateString()}</div>
            </div>
            <Button variant="blue" className="wb-btn-sm" onClick={() => void loadPublished(g.id).then((ok) => { if (ok) onClose(); else setError("Could not load that game."); })}>Edit</Button>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

function WorldDialog({ onClose }: { onClose: () => void }) {
  const world = useStudio((s) => s.world);
  const update = useStudio((s) => s.updateWorldSettings);
  const updatePhysics = useStudio((s) => s.updateWorldPhysics);
  const w = world.worldSettings;
  const num = (label: string, value: number, commit: (v: number) => void, min: number, max: number) => (
    <label className="flex flex-col"><span>{label}</span><Input type="number" value={value} onChange={(e) => commit(Math.min(max, Math.max(min, Number(e.target.value) || 0)))} /></label>
  );
  return (
    <Dialog title="World settings" onClose={onClose} width={560} footer={<Button variant="blue" onClick={onClose}>Done</Button>}>
      <div className="grid grid-cols-2 gap-2 text-[12px]">
        {num("Gravity (0 to -500)", w.gravity, (v) => update({ gravity: Math.min(0, v) }), -500, 0)}
        {num("Max players (1-50)", w.maxPlayers, (v) => update({ maxPlayers: Math.round(v) }), 1, 50)}
        {num("Baseplate size", w.baseplateSize, (v) => update({ baseplateSize: v }), 16, 4096)}
        {num("Ambient light", w.ambientLightIntensity, (v) => update({ ambientLightIntensity: v }), 0, 3)}
        {num("Water force", world.physicsSettings.waterForce, (v) => updatePhysics({ waterForce: v }), 0, 100)}
        <label className="flex flex-col"><span>Day length (seconds)</span><Input type="number" value={w.dayLength} onChange={(e) => update({ dayLength: Math.min(3600, Math.max(30, Number(e.target.value) || 240)) })} /></label>
        <label className="flex flex-col"><span>Weather</span>
          <Select value={w.weatherType} onChange={(e) => update({ weatherType: e.target.value as typeof w.weatherType })}>
            <option value="clear">Clear</option><option value="rain">Rain</option><option value="snow">Snow</option>
          </Select>
        </label>
        <label className="flex flex-col"><span>Weather intensity</span><Input type="number" step={0.1} value={w.weatherIntensity} onChange={(e) => update({ weatherIntensity: Math.min(1, Math.max(0, Number(e.target.value) || 0)) })} /></label>
      </div>
      <p className="mt-2 text-[11px]" style={{ color: "var(--wb-text-muted)" }}>Sky colours, the sun and camera behaviour are in the Properties panel when nothing is selected.</p>
    </Dialog>
  );
}

const SHORTCUTS: Array<[string, string]> = [
  ["Right-drag", "Orbit the camera"],
  ["Middle-drag", "Pan"],
  ["Wheel", "Zoom"],
  ["W A S D / E Q", "Fly (hold Shift to go faster)"],
  ["F", "Focus the selection"],
  ["1 2 3 4", "Select, Move, Rotate, Scale"],
  ["Shift+click", "Add to / remove from the selection"],
  ["Ctrl+Z / Ctrl+Y", "Undo / redo"],
  ["Ctrl+C / X / V", "Copy / cut / paste"],
  ["Ctrl+D", "Duplicate"],
  ["Ctrl+G / Ctrl+Shift+G", "Group / ungroup"],
  ["Delete / Backspace", "Delete the selection"],
  ["Arrow keys", "Nudge the selection (Shift: vertical)"],
  ["Esc", "Stop placing / deselect"],
  ["Ctrl+S", "Save the script in the code editor"],
];

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Keyboard and mouse" onClose={onClose} width={460} footer={<Button variant="blue" onClick={onClose}>Close</Button>}>
      <table className="w-full text-[12px]">
        <tbody>
          {SHORTCUTS.map(([k, v]) => (
            <tr key={k}><td className="py-[2px] pr-3 font-bold whitespace-nowrap">{k}</td><td>{v}</td></tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}
