'use client';

import { useStudioStore, isPart, StudioPart, StudioModel, MaterialType, BodyMover, BodyMoverType, PartEffect, PART_MIN_SIZE, PART_MAX_SIZE, clampPartSizeValue, normalizeRotationValue } from '@/lib/studio-store';
import { isUiPartType } from '@/lib/studio-store';
import { MATERIALS, getMaterialNames, getMaterialProps, calculateMass } from '@/lib/game-engine/materials';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Slider } from '@/components/ui/slider';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Box, Circle, Triangle, Cylinder, MapPin, Plus, Trash2, Zap, Link, ChevronDown, ChevronRight, Flame, Cloud, Lightbulb, Globe, Sun, Moon, CloudRain, CloudSnow, Eye, EyeOff, Clock, Star, Wind, FolderTree, Ungroup, Palette, Code } from 'lucide-react';
import { useMemo, useCallback, useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { CodeEditorDialog } from './CodeEditor';

// ─── Deferred Color Picker ───
// Stores pending color in local state while the user drags the picker.
// Only commits to the store when "Apply" is clicked, preventing lag.

function DeferredColorPicker({
  value,
  onChange,
  label,
  size = 'sm',
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
  size?: 'sm' | 'md';
}) {
  const [pending, setPending] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Reset pending when external value changes (e.g. undo)
  useEffect(() => {
    setPending(null);
  }, [value]);

  const displayValue = pending ?? value;
  const hasPending = pending !== null && pending !== value;

  const sizeClass = size === 'md' ? 'w-8 h-6' : 'w-7 h-5';

  return (
    <div className="flex items-center gap-1.5">
      <div className="relative">
        <input
          ref={inputRef}
          type="color"
          value={displayValue}
          onChange={(e) => setPending(e.target.value)}
          className={`${sizeClass} rounded border border-white/10 cursor-pointer bg-transparent`}
        />
      </div>
      {hasPending && (
        <button
          className="text-[8px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/30 transition-colors whitespace-nowrap"
          onClick={() => {
            onChange(pending!);
            setPending(null);
          }}
        >
          Apply
        </button>
      )}
      {label && <span className="text-[8px] text-white/20 font-mono">{displayValue}</span>}
    </div>
  );
}

function handleNumberInput(val: string): number | undefined {
  // Allow empty string or just a minus sign during typing
  if (val === '' || val === '-') return undefined;
  const parsed = parseFloat(val);
  return isNaN(parsed) ? undefined : parsed;
}

// ─── v13.5: Vector3Input with commit-on-blur/Enter + per-field rules ───
//
// Typing is FREE (any text can be entered, including "-" mid-number). The
// value is validated once, when the user commits it (blur or Enter):
//   - rules(axis, value) returns the approved number (it may clamp), or
//     null to REJECT - the field then silently returns to its last value.
//   - Unparseable input (empty / garbage) is silently reverted too.
// No warnings, no toasts - the field just snaps back to a safe value.
type AxisKey = 'x' | 'y' | 'z';
type AxisRules = (axis: AxisKey, value: number) => number | null;

function Vector3Input({ label, value, onChange, rules, readOnly }: {
  label: string;
  value: { x: number; y: number; z: number };
  onChange: (v: { x: number; y: number; z: number }) => void;
  rules?: AxisRules;
  // v1.1: when true, the inputs render disabled (group Position/Size/
  // Rotation are read-only summaries; the user uses the gizmos to change
  // them). Without this, the onChange no-op pattern was a footgun
  // (typing into the field looked like it was working but silently did
  // nothing).
  readOnly?: boolean;
}) {
  // Draft text per axis while the user is typing ({axis, text} = editing).
  const [draft, setDraft] = useState<{ axis: AxisKey; text: string } | null>(null);

  const display = (axis: AxisKey): string => {
    if (draft && draft.axis === axis) return draft.text;
    const v = value[axis];
    return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : '0';
  };

  const commit = (axis: AxisKey) => {
    if (!draft || draft.axis !== axis) return;
    const text = draft.text;
    setDraft(null); // back to store-driven display first (silent revert)
    const parsed = handleNumberInput(text);
    if (parsed === undefined) return; // empty / garbage -> revert, no write
    const approved = rules ? rules(axis, parsed) : parsed;
    if (approved === null || !Number.isFinite(approved)) return; // rejected -> revert, no write
    if (approved === value[axis]) return; // no change, no write
    onChange({ ...value, [axis]: approved } as { x: number; y: number; z: number });
  };

  const onAxisChange = (axis: AxisKey) => (e: React.ChangeEvent<HTMLInputElement>) => {
    if (readOnly) return;
    setDraft({ axis, text: e.target.value });
  };

  return (
    <div className="space-y-1">
      <Label className="text-[10px] text-white/40 uppercase">{label}</Label>
      <div className="grid grid-cols-3 gap-1">
        {(['X', 'Y', 'Z'] as const).map((axisName, i) => {
          const axis: AxisKey = (['x', 'y', 'z'] as const)[i];
          const axisColor = i === 0 ? 'text-red-400' : i === 1 ? 'text-green-400' : 'text-blue-400';
          return (
            <div key={axisName} className="relative">
              <span className={`absolute left-1.5 top-1/2 -translate-y-1/2 text-[9px] font-mono ${axisColor}`}>{axisName}</span>
              <Input
                type="number"
                step={0.1}
                value={display(axis)}
                onChange={onAxisChange(axis)}
                onBlur={() => commit(axis)}
                onKeyDown={(e) => { if (e.key === 'Enter') { commit(axis); (e.target as HTMLInputElement).blur(); } }}
                disabled={readOnly}
                className={`h-6 text-[10px] bg-white/5 border-white/10 text-white pl-5 ${readOnly ? 'opacity-50 cursor-not-allowed' : ''}`}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── v13.5 field rules (used by Vector3Input) ───
// Size: clamped into [PART_MIN_SIZE (0.05), PART_MAX_SIZE (2048)] - typing
//   -5 or 99999 lands on a safe value, never negative/zero/NaN.
const sizeFieldRules = (_axis: AxisKey, v: number): number | null => clampPartSizeValue(v);
// Rotation: v1.1 FIX - negative and out-of-range values are now WRAPPED into
//   [0, 360) via the store's normalizeRotationValue instead of being silently
//   rejected. Typing -90 commits as 270, 450 as 90, 361 as 1 - exactly how the
//   rest of the editor (gizmo, rules, engine) already treats rotations.
const rotationFieldRules = (_axis: AxisKey, v: number): number | null =>
  Number.isFinite(v) ? normalizeRotationValue(v) : null;

// ─── BodyMover Editor ───

function BodyMoverEditor({ partId, mover }: { partId: string; mover: BodyMover }) {
  const { updateBodyMover, removeBodyMover } = useStudioStore();
  const [expanded, setExpanded] = useState(false);

  const handleUpdate = useCallback((updates: Partial<BodyMover>) => {
    updateBodyMover(partId, mover.id, updates);
  }, [partId, mover.id, updateBodyMover]);

  const typeColors: Record<BodyMoverType, string> = {
    BodyForce: 'text-red-400',
    BodyVelocity: 'text-blue-400',
    BodyGyro: 'text-purple-400',
    BodyPosition: 'text-green-400',
    BodyThrust: 'text-orange-400',
    BodyAngularVelocity: 'text-cyan-400',
  };

  return (
    <div className="border border-white/10 rounded-md overflow-hidden">
      <div
        className="w-full flex items-center gap-2 px-2 py-1.5 hover:bg-white/5 transition-colors cursor-pointer"
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? <ChevronDown className="w-3 h-3 text-white/40" /> : <ChevronRight className="w-3 h-3 text-white/40" />}
        <Zap className={`w-3 h-3 ${typeColors[mover.type]}`} />
        <span className="text-[10px] text-white/60 flex-1 text-left">{mover.type}</span>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); removeBodyMover(partId, mover.id); }}
          className="text-white/30 hover:text-red-400 transition-colors cursor-pointer"
        >
          <Trash2 className="w-3 h-3" />
        </button>
      </div>

      {expanded && (
        <div className="px-2 pb-2 space-y-2">
          <div className="flex items-center gap-2">
            <Checkbox
              checked={mover.enabled}
              onCheckedChange={(v) => handleUpdate({ enabled: !!v })}
              className="border-white/20 data-[state=checked]:bg-indigo-500/20 data-[state=checked]:border-indigo-500/50"
            />
            <Label className="text-[10px] text-white/60">Enabled</Label>
          </div>

          {(mover.type === 'BodyForce' || mover.type === 'BodyThrust') && (
            <Vector3Input
              label="Force"
              value={mover.force ?? { x: 0, y: 0, z: 0 }}
              onChange={(v) => handleUpdate({ force: v })}
            />
          )}

          {mover.type === 'BodyVelocity' && (
            <>
              <Vector3Input
                label="Target Velocity"
                value={mover.velocity ?? { x: 0, y: 0, z: 0 }}
                onChange={(v) => handleUpdate({ velocity: v })}
              />
              <Vector3Input
                label="Max Force"
                value={mover.maxForce ?? { x: 10000, y: 10000, z: 10000 }}
                onChange={(v) => handleUpdate({ maxForce: v })}
              />
            </>
          )}

          {mover.type === 'BodyPosition' && (
            <>
              <Vector3Input
                label="Target Position"
                value={mover.position ?? { x: 0, y: 0, z: 0 }}
                onChange={(v) => handleUpdate({ position: v })}
              />
              <Vector3Input
                label="Max Force"
                value={mover.maxForce ?? { x: 10000, y: 10000, z: 10000 }}
                onChange={(v) => handleUpdate({ maxForce: v })}
              />
            </>
          )}

          {mover.type === 'BodyGyro' && (
            <>
              <Vector3Input
                label="Target Orientation (deg)"
                value={mover.cframe ?? { x: 0, y: 0, z: 0 }}
                onChange={(v) => handleUpdate({ cframe: v })}
              />
              <Vector3Input
                label="Max Torque"
                value={mover.maxTorque ?? { x: 10000, y: 10000, z: 10000 }}
                onChange={(v) => handleUpdate({ maxTorque: v })}
              />
            </>
          )}

          {mover.type === 'BodyAngularVelocity' && (
            <>
              <Vector3Input
                label="Angular Velocity"
                value={mover.angularVelocity ?? { x: 0, y: 0, z: 0 }}
                onChange={(v) => handleUpdate({ angularVelocity: v })}
              />
              <Vector3Input
                label="Max Torque"
                value={mover.maxTorque ?? { x: 10000, y: 10000, z: 10000 }}
                onChange={(v) => handleUpdate({ maxTorque: v })}
              />
            </>
          )}

          {mover.type === 'BodyThrust' && (
            <Vector3Input
              label="Location"
              value={mover.location ?? { x: 0, y: 0, z: 0 }}
              onChange={(v) => handleUpdate({ location: v })}
            />
          )}

          {(mover.type === 'BodyPosition' || mover.type === 'BodyVelocity' || mover.type === 'BodyGyro') && (
            <div className="grid grid-cols-2 gap-1">
              <div className="space-y-0.5">
                <Label className="text-[9px] text-white/30">P (Power)</Label>
                <Input
                  type="number"
                  value={mover.P ?? 5000}
                  onChange={(e) => handleUpdate({ P: parseFloat(e.target.value) || 0 })}
                  className="h-5 text-[9px] bg-white/5 border-white/10 text-white"
                />
              </div>
              <div className="space-y-0.5">
                <Label className="text-[9px] text-white/30">D (Dampen)</Label>
                <Input
                  type="number"
                  value={mover.D ?? 500}
                  onChange={(e) => handleUpdate({ D: parseFloat(e.target.value) || 0 })}
                  className="h-5 text-[9px] bg-white/5 border-white/10 text-white"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Effect Editor ───

function EffectEditor({ partId, effect }: { partId: string; effect: PartEffect }) {
  const { updateEffect, removeEffect } = useStudioStore();
  const [expanded, setExpanded] = useState(false);

  const typeIcons: Record<string, React.ReactNode> = {
    Fire: <Flame className="w-3 h-3 text-orange-400" />,
    Smoke: <Cloud className="w-3 h-3 text-gray-400" />,
    Light: <Lightbulb className="w-3 h-3 text-yellow-400" />,
  };

  return (
    <div className="border border-white/10 rounded-md overflow-hidden">
      <div
        role="button"
        tabIndex={0}
        className="w-full flex items-center gap-2 px-2 py-1.5 hover:bg-white/5 transition-colors cursor-pointer"
        onClick={() => setExpanded(!expanded)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded(!expanded); } }}
      >
        {expanded ? <ChevronDown className="w-3 h-3 text-white/40" /> : <ChevronRight className="w-3 h-3 text-white/40" />}
        {typeIcons[effect.type]}
        <span className="text-[10px] text-white/60 flex-1 text-left">{effect.type}</span>
        <span
          role="button"
          tabIndex={0}
          onClick={(e) => { e.stopPropagation(); removeEffect(partId, effect.id); }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); removeEffect(partId, effect.id); } }}
          className="text-white/30 hover:text-red-400 transition-colors cursor-pointer p-0 inline-flex items-center"
        >
          <Trash2 className="w-3 h-3" />
        </span>
      </div>
      {expanded && (
        <div className="px-2 pb-2 space-y-2">
          <div className="flex items-center gap-2">
            <Checkbox
              checked={effect.enabled}
              onCheckedChange={(v) => updateEffect(partId, effect.id, { enabled: !!v })}
              className="border-white/20 data-[state=checked]:bg-indigo-500/20 data-[state=checked]:border-indigo-500/50"
            />
            <Label className="text-[10px] text-white/60">Enabled</Label>
          </div>
          <div className="space-y-1">
            <Label className="text-[9px] text-white/30">Color</Label>
            <DeferredColorPicker
              value={effect.color}
              onChange={(v) => updateEffect(partId, effect.id, { color: v })}
              label={effect.color}
            />
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label className="text-[9px] text-white/30">Size</Label>
              <span className="text-[9px] text-white/30 font-mono">{effect.size.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min={0.1}
              max={5}
              step={0.1}
              value={effect.size}
              onChange={(e) => updateEffect(partId, effect.id, { size: parseFloat(e.target.value) })}
              className="w-full accent-indigo-500"
            />
          </div>
          {effect.type === 'Light' && (
            <>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label className="text-[9px] text-white/30">Brightness</Label>
                  <span className="text-[9px] text-white/30 font-mono">{(effect.brightness ?? 3).toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={10}
                  step={0.1}
                  value={effect.brightness ?? 3}
                  onChange={(e) => updateEffect(partId, effect.id, { brightness: parseFloat(e.target.value) })}
                  className="w-full accent-yellow-500"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label className="text-[9px] text-white/30">Range</Label>
                  <span className="text-[9px] text-white/30 font-mono">{(effect.range ?? 15).toFixed(0)}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={60}
                  step={1}
                  value={effect.range ?? 15}
                  onChange={(e) => updateEffect(partId, effect.id, { range: parseFloat(e.target.value) })}
                  className="w-full accent-yellow-500"
                />
              </div>
            </>
          )}
          {effect.type === 'Smoke' && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label className="text-[9px] text-white/30">Opacity</Label>
                <span className="text-[9px] text-white/30 font-mono">{(effect.opacity ?? 0.3).toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={effect.opacity ?? 0.3}
                onChange={(e) => updateEffect(partId, effect.id, { opacity: parseFloat(e.target.value) })}
                className="w-full accent-gray-500"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── World Settings Panel ───

function WorldSettingsPanel() {
  const { worldSettings, setWorldSettings } = useStudioStore();
  const [skyExpanded, setSkyExpanded] = useState(true);
  const [celestialExpanded, setCelestialExpanded] = useState(true);
  const [weatherExpanded, setWeatherExpanded] = useState(false);

  const timeLabel = useMemo(() => {
    const h = Math.floor(worldSettings.timeOfDay);
    const m = Math.floor((worldSettings.timeOfDay - h) * 60);
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
  }, [worldSettings.timeOfDay]);

  // Determine current time period for display
  const timePeriod = useMemo(() => {
    const t = worldSettings.timeOfDay;
    if (t < 5) return { label: 'Night', color: 'text-indigo-300' };
    if (t < 7) return { label: 'Dawn', color: 'text-orange-300' };
    if (t < 12) return { label: 'Morning', color: 'text-amber-300' };
    if (t < 14) return { label: 'Noon', color: 'text-yellow-300' };
    if (t < 17) return { label: 'Afternoon', color: 'text-amber-300' };
    if (t < 19) return { label: 'Dusk', color: 'text-orange-300' };
    if (t < 21) return { label: 'Evening', color: 'text-purple-300' };
    return { label: 'Night', color: 'text-indigo-300' };
  }, [worldSettings.timeOfDay]);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Globe className="w-4 h-4 text-indigo-400" />
        <span className="text-xs text-indigo-400 font-semibold">World Settings</span>
      </div>

      <Separator className="bg-white/5" />

      {/* ─── Sky Colors ─── */}
      <div>
        <button
          className="flex items-center gap-2 w-full text-left"
          onClick={() => setSkyExpanded(!skyExpanded)}
        >
          {skyExpanded ? <ChevronDown className="w-3 h-3 text-white/30" /> : <ChevronRight className="w-3 h-3 text-white/30" />}
          <Cloud className="w-3.5 h-3.5 text-sky-400" />
          <span className="text-[10px] text-white/50 uppercase font-semibold tracking-wider">Sky &amp; Clouds</span>
        </button>
        {skyExpanded && (
          <div className="mt-2 space-y-2 pl-1">
            {/* Sky color preview bar */}
            <div
              className="h-4 rounded border border-white/10"
              style={{
                background: `linear-gradient(to bottom, ${worldSettings.skyColorTop}, ${worldSettings.skyColorBottom})`,
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-0.5">
                <Label className="text-[9px] text-white/30 uppercase">Top Color</Label>
                <DeferredColorPicker
                  value={worldSettings.skyColorTop}
                  onChange={(v) => setWorldSettings({ skyColorTop: v })}
                  label={worldSettings.skyColorTop}
                />
              </div>
              <div className="space-y-0.5">
                <Label className="text-[9px] text-white/30 uppercase">Bottom Color</Label>
                <DeferredColorPicker
                  value={worldSettings.skyColorBottom}
                  onChange={(v) => setWorldSettings({ skyColorBottom: v })}
                  label={worldSettings.skyColorBottom}
                />
              </div>
            </div>

            <Separator className="bg-white/5" />

            {/* Clouds */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Cloud className="w-3 h-3 text-gray-300" />
                <Label className="text-[10px] text-white/40">Clouds</Label>
              </div>
              <button
                className={`text-xs px-1.5 py-0.5 rounded border ${worldSettings.cloudsEnabled ? 'bg-blue-500/20 text-blue-400 border-blue-500/20' : 'bg-white/5 text-white/30 border-white/10'}`}
                onClick={() => setWorldSettings({ cloudsEnabled: !worldSettings.cloudsEnabled })}
              >
                {worldSettings.cloudsEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
            {worldSettings.cloudsEnabled && (
              <>
                <div className="space-y-1">
                  <Label className="text-[9px] text-white/30 uppercase">Cloud Color</Label>
                  <DeferredColorPicker
                    value={worldSettings.cloudColor}
                    onChange={(v) => setWorldSettings({ cloudColor: v })}
                    label={worldSettings.cloudColor}
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label className="text-[9px] text-white/30 uppercase">Cloud Density</Label>
                    <span className="text-[9px] text-white/25 font-mono">{worldSettings.cloudDensity.toFixed(1)}</span>
                  </div>
                  <Slider
                    value={[worldSettings.cloudDensity]}
                    onValueChange={([v]) => setWorldSettings({ cloudDensity: v })}
                    min={0}
                    max={5}
                    step={0.1}
                    className="py-0.5"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1">
                      <Wind className="w-2.5 h-2.5 text-white/25" />
                      <Label className="text-[9px] text-white/30 uppercase">Wind Speed</Label>
                    </div>
                    <span className="text-[9px] text-white/25 font-mono">{worldSettings.cloudSpeed.toFixed(1)}x</span>
                  </div>
                  <Slider
                    value={[worldSettings.cloudSpeed]}
                    onValueChange={([v]) => setWorldSettings({ cloudSpeed: v })}
                    min={0}
                    max={10}
                    step={0.1}
                    className="py-0.5"
                  />
                </div>
                {/* Wind Direction - compass dial */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label className="text-[9px] text-white/30 uppercase">Wind Direction</Label>
                    <span className="text-[9px] text-white/25 font-mono">{worldSettings.windDirection}°</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Slider
                      value={[worldSettings.windDirection]}
                      onValueChange={([v]) => setWorldSettings({ windDirection: v })}
                      min={0}
                      max={360}
                      step={5}
                      className="flex-1 py-0.5"
                    />
                    {/* Mini compass indicator */}
                    <div className="relative w-7 h-7 rounded-full border border-white/15 bg-white/5 flex-shrink-0">
                      <div
                        className="absolute inset-0 flex items-center justify-center"
                        style={{ transform: `rotate(${worldSettings.windDirection}deg)` }}
                      >
                        <div className="w-0 h-0 border-l-[3px] border-l-transparent border-r-[3px] border-r-transparent border-b-[8px] border-b-cyan-400" />
                      </div>
                      <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 text-[6px] text-white/40 font-bold">N</span>
                      <span className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 text-[6px] text-white/25">S</span>
                      <span className="absolute top-1/2 -right-0.5 -translate-y-1/2 text-[6px] text-white/25">E</span>
                      <span className="absolute top-1/2 -left-0.5 -translate-y-1/2 text-[6px] text-white/25">W</span>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <Separator className="bg-white/5" />

      {/* ─── Celestial section (Sun / Moon / Stars / Day-Night) ─── */}
      <div>
        <button
          className="flex items-center gap-2 w-full text-left"
          onClick={() => setCelestialExpanded(!celestialExpanded)}
        >
          {celestialExpanded ? <ChevronDown className="w-3 h-3 text-white/30" /> : <ChevronRight className="w-3 h-3 text-white/30" />}
          <Sun className="w-3.5 h-3.5 text-amber-400" />
          <span className="text-[10px] text-white/50 uppercase font-semibold tracking-wider">Sun, Moon &amp; Stars</span>
        </button>
        {celestialExpanded && (
          <div className="mt-2 space-y-2 pl-1">
            {/* Sun */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Sun className="w-3 h-3 text-amber-400" />
                <Label className="text-[10px] text-white/40">Sun</Label>
              </div>
              <button
                className={`text-xs px-1.5 py-0.5 rounded border ${worldSettings.sunEnabled ? 'bg-amber-500/20 text-amber-400 border-amber-500/20' : 'bg-white/5 text-white/30 border-white/10'}`}
                onClick={() => setWorldSettings({ sunEnabled: !worldSettings.sunEnabled })}
              >
                {worldSettings.sunEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
            {worldSettings.sunEnabled && (
              <>
                <div className="space-y-1">
                  <Label className="text-[9px] text-white/30 uppercase">Sun Color</Label>
                  <DeferredColorPicker
                    value={worldSettings.sunColor}
                    onChange={(v) => setWorldSettings({ sunColor: v })}
                    label={worldSettings.sunColor}
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label className="text-[9px] text-white/30 uppercase">Sun Size</Label>
                    <span className="text-[9px] text-white/25 font-mono">{worldSettings.sunSize.toFixed(1)}</span>
                  </div>
                  <Slider
                    value={[worldSettings.sunSize]}
                    onValueChange={([v]) => setWorldSettings({ sunSize: v })}
                    min={0.3}
                    max={3}
                    step={0.1}
                    className="py-0.5"
                  />
                </div>
              </>
            )}

            {/* Moon */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Moon className="w-3 h-3 text-blue-300" />
                <Label className="text-[10px] text-white/40">Moon</Label>
              </div>
              <button
                className={`text-xs px-1.5 py-0.5 rounded border ${worldSettings.moonEnabled ? 'bg-blue-500/20 text-blue-400 border-blue-500/20' : 'bg-white/5 text-white/30 border-white/10'}`}
                onClick={() => setWorldSettings({ moonEnabled: !worldSettings.moonEnabled })}
              >
                {worldSettings.moonEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
            {worldSettings.moonEnabled && (
              <>
                <div className="space-y-1">
                  <Label className="text-[9px] text-white/30 uppercase">Moon Color</Label>
                  <DeferredColorPicker
                    value={worldSettings.moonColor}
                    onChange={(v) => setWorldSettings({ moonColor: v })}
                    label={worldSettings.moonColor}
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label className="text-[9px] text-white/30 uppercase">Moon Size</Label>
                    <span className="text-[9px] text-white/25 font-mono">{worldSettings.moonSize.toFixed(1)}</span>
                  </div>
                  <Slider
                    value={[worldSettings.moonSize]}
                    onValueChange={([v]) => setWorldSettings({ moonSize: v })}
                    min={0.3}
                    max={3}
                    step={0.1}
                    className="py-0.5"
                  />
                </div>
              </>
            )}

            {/* Stars */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Star className="w-3 h-3 text-yellow-200" />
                <Label className="text-[10px] text-white/40">Stars</Label>
              </div>
              <button
                className={`text-xs px-1.5 py-0.5 rounded border ${worldSettings.starsEnabled ? 'bg-yellow-500/15 text-yellow-300 border-yellow-500/20' : 'bg-white/5 text-white/30 border-white/10'}`}
                onClick={() => setWorldSettings({ starsEnabled: !worldSettings.starsEnabled })}
              >
                {worldSettings.starsEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
            {worldSettings.starsEnabled && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label className="text-[9px] text-white/30 uppercase">Star Count</Label>
                  <span className="text-[9px] text-white/25 font-mono">{worldSettings.starCount}</span>
                </div>
                <Slider
                  value={[worldSettings.starCount]}
                  onValueChange={([v]) => setWorldSettings({ starCount: v })}
                  min={0}
                  max={5000}
                  step={100}
                  className="py-0.5"
                />
              </div>
            )}

            {/* Time of Day - always visible, controls sun/moon/sky position */}
            <Separator className="bg-white/5" />
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label className="text-[9px] text-white/30 uppercase">Time of Day</Label>
                <span className={`text-[9px] font-mono ${timePeriod.color}`}>{timeLabel}, {timePeriod.label}</span>
              </div>
              <Slider
                value={[worldSettings.timeOfDay]}
                onValueChange={([v]) => setWorldSettings({ timeOfDay: v })}
                min={0}
                max={24}
                step={0.25}
                className="py-0.5"
              />
            </div>
            {/* Day / Night Cycle - auto-advances time */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Clock className="w-3 h-3 text-purple-400" />
                <Label className="text-[10px] text-white/40">Auto Cycle</Label>
              </div>
              <button
                className={`text-xs px-1.5 py-0.5 rounded border ${worldSettings.dayNightEnabled ? 'bg-purple-500/20 text-purple-400 border-purple-500/20' : 'bg-white/5 text-white/30 border-white/10'}`}
                onClick={() => setWorldSettings({ dayNightEnabled: !worldSettings.dayNightEnabled })}
              >
                {worldSettings.dayNightEnabled ? 'ON' : 'OFF'}
              </button>
            </div>
            {worldSettings.dayNightEnabled && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label className="text-[9px] text-white/30 uppercase">Day Length (sec)</Label>
                  <span className="text-[9px] text-white/25 font-mono">{worldSettings.dayLength}s</span>
                </div>
                <Slider
                  value={[worldSettings.dayLength]}
                  onValueChange={([v]) => setWorldSettings({ dayLength: v })}
                  min={30}
                  max={600}
                  step={10}
                  className="py-0.5"
                />
              </div>
            )}
          </div>
        )}
      </div>

      <Separator className="bg-white/5" />

      {/* ─── Weather section ─── */}
      <div>
        <button
          className="flex items-center gap-2 w-full text-left"
          onClick={() => setWeatherExpanded(!weatherExpanded)}
        >
          {weatherExpanded ? <ChevronDown className="w-3 h-3 text-white/30" /> : <ChevronRight className="w-3 h-3 text-white/30" />}
          <CloudRain className="w-3.5 h-3.5 text-cyan-400" />
          <span className="text-[10px] text-white/50 uppercase font-semibold tracking-wider">Weather</span>
        </button>
        {weatherExpanded && (
          <div className="mt-2 space-y-2 pl-1">
            <div className="space-y-1">
              <Label className="text-[9px] text-white/30 uppercase">Weather Type</Label>
              <Select value={worldSettings.weatherType} onValueChange={(v: any) => setWorldSettings({ weatherType: v })}>
                <SelectTrigger className="h-6 text-[10px] bg-white/5 border-white/10 text-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="clear"><span className="flex items-center gap-1"><Sun className="w-3 h-3" /> Clear</span></SelectItem>
                  <SelectItem value="cloudy"><span className="flex items-center gap-1"><Cloud className="w-3 h-3" /> Cloudy</span></SelectItem>
                  <SelectItem value="rain"><span className="flex items-center gap-1"><CloudRain className="w-3 h-3" /> Rain</span></SelectItem>
                  <SelectItem value="snow"><span className="flex items-center gap-1"><CloudSnow className="w-3 h-3" /> Snow</span></SelectItem>
                </SelectContent>
              </Select>
            </div>
            {worldSettings.weatherType !== 'clear' && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label className="text-[9px] text-white/30 uppercase">Intensity</Label>
                  <span className="text-[9px] text-white/25 font-mono">{worldSettings.weatherIntensity.toFixed(1)}</span>
                </div>
                <Slider
                  value={[worldSettings.weatherIntensity]}
                  onValueChange={([v]) => setWorldSettings({ weatherIntensity: v })}
                  min={0.1}
                  max={1}
                  step={0.1}
                  className="py-0.5"
                />
              </div>
            )}
          </div>
        )}
      </div>

      <Separator className="bg-white/5" />

      {/* Ambient Light */}
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <Label className="text-[10px] text-white/40 uppercase">Ambient Light</Label>
          <span className="text-[10px] text-white/30 font-mono">{worldSettings.ambientLightIntensity.toFixed(2)}</span>
        </div>
        <Slider
          value={[worldSettings.ambientLightIntensity]}
          onValueChange={([v]) => setWorldSettings({ ambientLightIntensity: v })}
          min={0}
          max={2}
          step={0.05}
          className="py-1"
        />
      </div>

      {/* Baseplate Size */}
      <div className="space-y-1">
        <Label className="text-[10px] text-white/40 uppercase">Baseplate Size</Label>
        <Input
          type="number"
          value={worldSettings.baseplateSize}
          onChange={(e) => setWorldSettings({ baseplateSize: parseFloat(e.target.value) || 512 })}
          className="h-6 text-[10px] bg-white/5 border-white/10 text-white"
        />
      </div>

      {/* Gravity */}
      <div className="space-y-1">
        <Label className="text-[10px] text-white/40 uppercase">Gravity</Label>
        <Input
          type="number"
          value={worldSettings.gravity}
          onChange={(e) => { const v = handleNumberInput(e.target.value); if (v !== undefined) setWorldSettings({ gravity: v }); }}
          className="h-6 text-[10px] bg-white/5 border-white/10 text-white"
        />
      </div>

      {/* Max Players */}
      <div className="space-y-1">
        <Label className="text-[10px] text-white/40 uppercase">Max Players</Label>
        <Input
          type="number"
          value={worldSettings.maxPlayers}
          onChange={(e) => setWorldSettings({ maxPlayers: parseInt(e.target.value) || 10 })}
          className="h-6 text-[10px] bg-white/5 border-white/10 text-white"
        />
      </div>

      {/* Spawn Point Position */}
      <Vector3Input
        label="Spawn Point"
        value={worldSettings.spawnPointPosition}
        onChange={(v) => setWorldSettings({ spawnPointPosition: v })}
      />
    </div>
  );
}

// ─── Main Properties Panel ───

export function PropertiesPanel() {
  const { selectedIds, objects, updateObject, addBodyMover, addConsoleMessage, ungroupSelected, deleteSelected, setGroupPosition, setGroupSize, setGroupRotation } = useStudioStore();

  // v1.7: the Logic panel is retired. The Code editor (blocks) is the only
  // way to build rules now, opened from THIS header next to Properties.
  const [showCodeEditor, setShowCodeEditor] = useState(false);

  const selectedPart = useMemo(() => {
    if (selectedIds.length !== 1) return null;
    const obj = objects.get(selectedIds[0]);
    if (obj && isPart(obj)) return obj;
    return null;
  }, [selectedIds, objects]);

  const handleUpdate = useCallback((updates: Partial<StudioPart>) => {
    if (!selectedPart) return;
    updateObject(selectedPart.id, updates as any);
  }, [selectedPart, updateObject]);

  // Calculate mass from part properties
  const computedMass = useMemo(() => {
    if (!selectedPart) return 0;
    return calculateMass(selectedPart.type, selectedPart.size, selectedPart.material, selectedPart.density);
  }, [selectedPart]);

  const handleAddBodyMover = useCallback((type: BodyMoverType) => {
    if (!selectedPart) return;
    const mover: BodyMover = {
      id: `bm_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      type,
      enabled: true,
      force: type === 'BodyForce' ? { x: 0, y: 9.81, z: 0 } : undefined,
      velocity: type === 'BodyVelocity' ? { x: 0, y: 0, z: 0 } : undefined,
      maxForce: type === 'BodyVelocity' || type === 'BodyPosition' ? { x: 10000, y: 10000, z: 10000 } : undefined,
      P: 5000,
      D: 500,
      position: type === 'BodyPosition' ? { x: 0, y: 10, z: 0 } : undefined,
      cframe: type === 'BodyGyro' ? { x: 0, y: 0, z: 0 } : undefined,
      maxTorque: type === 'BodyGyro' || type === 'BodyAngularVelocity' ? { x: 10000, y: 10000, z: 10000 } : undefined,
      angularVelocity: type === 'BodyAngularVelocity' ? { x: 0, y: 1, z: 0 } : undefined,
      location: type === 'BodyThrust' ? { x: 0, y: 0, z: 0 } : undefined,
    };
    addBodyMover(selectedPart.id, mover);
    addConsoleMessage('info', `Added ${type} to ${selectedPart.name}`);
  }, [selectedPart, addBodyMover, addConsoleMessage]);

  if (selectedIds.length === 0) {
    return (
      <div className="h-full flex flex-col border-l" style={{ background: 'var(--wb-bg-card-solid)', borderColor: 'var(--wb-border-subtle)' }}>
        <div className="flex items-center px-3 py-2 wb-studio-head">
          <h3 className="text-xs font-semibold uppercase tracking-wider">Properties</h3>
        </div>
        <div className="flex-1 overflow-y-auto studio-panel p-3">
          <WorldSettingsPanel />
        </div>
      </div>
    );
  }

  if (selectedIds.length > 1) {
    return (
      <div className="h-full flex flex-col border-l" style={{ background: 'var(--wb-bg-card-solid)', borderColor: 'var(--wb-border-subtle)' }}>
        <div className="flex items-center px-3 py-2 wb-studio-head">
          <h3 className="text-xs font-semibold uppercase tracking-wider">Properties</h3>
        </div>
        <div className="flex-1 flex items-center justify-center p-4">
          <p className="text-[10px] text-white/20 text-center">{selectedIds.length} objects selected</p>
        </div>
      </div>
    );
  }

  if (!selectedPart) {
    // A group (StudioModel) is selected - show group properties
    const selectedModel = selectedIds.length === 1
      ? objects.get(selectedIds[0]) as StudioModel | undefined
      : undefined;

    if (selectedModel && 'children' in selectedModel) {
      const childCount = selectedModel.children.length;
      // v1.1: the group now behaves "almost like a single object" (user
      // request). We compute the AABB of all child parts (read-only
      // Position + Size + a representative Rotation) and show it in the
      // panel as the group's spatial summary. The user-editable fields
      // (Color, Material, Transparency, Reflectance) live just below and
      // APPLY TO ALL CHILDREN at once, so editing the group is the same
      // gesture as editing a part.
      const childParts = selectedModel.children
        .map((cid) => objects.get(cid))
        .filter((c): c is StudioPart => !!c && isPart(c));
      const firstChild = childParts[0];
      const groupColor = firstChild?.color ?? '#4a90d9';
      const groupMaterial = firstChild?.material ?? 'Plastic';
      const groupTransparency = firstChild?.transparency ?? 0;
      const groupReflectance = firstChild?.reflectance ?? 0;

      // Compute the AABB of all child parts (group's "size + center").
      // Falls back to (0,0,0) size and the first child's position when
      // the group is empty or has only non-part children.
      const aabb = childParts.length > 0
        ? childParts.reduce(
            (acc, p) => {
              const hx = p.size.x / 2, hy = p.size.y / 2, hz = p.size.z / 2;
              acc.minX = Math.min(acc.minX, p.position.x - hx);
              acc.minY = Math.min(acc.minY, p.position.y - hy);
              acc.minZ = Math.min(acc.minZ, p.position.z - hz);
              acc.maxX = Math.max(acc.maxX, p.position.x + hx);
              acc.maxY = Math.max(acc.maxY, p.position.y + hy);
              acc.maxZ = Math.max(acc.maxZ, p.position.z + hz);
              return acc;
            },
            { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity }
          )
        : { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
      const groupCenter = {
        x: (aabb.minX + aabb.maxX) / 2,
        y: (aabb.minY + aabb.maxY) / 2,
        z: (aabb.minZ + aabb.maxZ) / 2,
      };
      const groupSize = {
        x: aabb.maxX - aabb.minX,
        y: aabb.maxY - aabb.minY,
        z: aabb.maxZ - aabb.minZ,
      };
      // v1.1: rotation summary - we show the first child's rotation as a
      // representative read-only value. Group rotation editing is a much
      // larger feature (it would require rotating every child around the
      // group's pivot), and the user's request was "almost everything a
      // single object can have" - we leave rotation editing to the
      // TransformControls gizmo, which already handles group rotation.
      const groupRotation = firstChild?.rotation ?? { x: 0, y: 0, z: 0 };

      return (
        <div className="h-full flex flex-col border-l" style={{ background: 'var(--wb-bg-card-solid)', borderColor: 'var(--wb-border-subtle)' }}>
          <div className="flex items-center px-3 py-2 wb-studio-head">
            <FolderTree className="w-3.5 h-3.5 mr-2" />
            <h3 className="text-xs font-semibold uppercase tracking-wider">Group</h3>
          </div>
          <div className="flex-1 overflow-y-auto studio-panel p-3 space-y-4">
            {/* Group name */}
            <div className="space-y-1.5">
              <Label className="text-[9px] text-white/40 uppercase tracking-wider">Name</Label>
              <Input
                value={selectedModel.name}
                onChange={(e) => updateObject(selectedModel.id, { name: e.target.value })}
                className="h-6 text-[10px] bg-white/5 border-white/10 text-white/80"
              />
            </div>

            {/* Child count */}
            <div className="space-y-1.5">
              <Label className="text-[9px] text-white/40 uppercase tracking-wider">Objects</Label>
              <p className="text-[10px] text-white/60">{childCount} object{childCount !== 1 ? 's' : ''} in group</p>
            </div>

            <Separator className="bg-white/5" />

            {/* v1.2 (user request): Position is now EDITABLE. Typing a new
                center moves all child parts by the same delta (so the
                whole group translates). Implemented via setGroupPosition
                in the store, which uses transformPartsBulk under one
                undo-gesture. */}
            <Vector3Input
              label="Position"
              value={groupCenter}
              onChange={(v) => setGroupPosition(selectedModel.id, v)}
              rules={sizeFieldRules}
            />

            {/* v1.2 (user request): Size is now EDITABLE. Typing a new
                size scales all child sizes + pivot-relative positions by
                the per-axis ratio (so the group grows around its center
                like the gizmo's group scale path). */}
            <Vector3Input
              label="Size"
              value={groupSize}
              onChange={(v) => setGroupSize(selectedModel.id, v)}
              rules={sizeFieldRules}
            />

            {/* v1.2 (user request): Rotation is now EDITABLE. Typing a
                new rotation rotates all child positions around the group
                pivot AND adds the rotation delta to each child's own
                rotation. The displayed value is the first child's
                rotation as a representative. */}
            <Vector3Input
              label="Rotation"
              value={groupRotation}
              onChange={(v) => setGroupRotation(selectedModel.id, v)}
              rules={rotationFieldRules}
            />

            <Separator className="bg-white/5" />

            {/* Group-level color - applies to all children */}
            <div className="space-y-1.5">
              <Label className="text-[9px] text-white/40 uppercase tracking-wider flex items-center gap-1">
                <Palette className="w-3 h-3" /> Color All
              </Label>
              <DeferredColorPicker
                value={groupColor}
                onChange={(color) => {
                  selectedModel.children.forEach(childId => {
                    updateObject(childId, { color });
                  });
                }}
                label="Apply to all"
              />
            </div>

            {/* Group-level material - applies to all children */}
            <div className="space-y-1.5">
              <Label className="text-[9px] text-white/40 uppercase tracking-wider">Material All</Label>
              <Select
                value={groupMaterial}
                onValueChange={(material) => {
                  const mat = getMaterialProps(material);
                  selectedModel.children.forEach(childId => {
                    updateObject(childId, { material: material as MaterialType, friction: mat.friction, elasticity: mat.elasticity });
                  });
                }}
              >
                <SelectTrigger className="h-6 text-[10px] bg-white/5 border-white/10 text-white/60">
                  <SelectValue placeholder="Apply to all" />
                </SelectTrigger>
                <SelectContent>
                  {getMaterialNames().map((name) => (
                    <SelectItem key={name} value={name} className="text-[10px]">
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* v1.1: Transparency All - applies to all children */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label className="text-[10px] text-white/40 uppercase">Transparency All</Label>
                <span className="text-[10px] text-white/30 font-mono">{groupTransparency.toFixed(2)}</span>
              </div>
              <Slider
                value={[groupTransparency]}
                onValueChange={([v]) => {
                  selectedModel.children.forEach(childId => {
                    updateObject(childId, { transparency: v });
                  });
                }}
                min={0}
                max={1}
                step={0.01}
                className="py-1"
              />
            </div>

            {/* v1.1: Reflectance All - applies to all children */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label className="text-[10px] text-white/40 uppercase">Reflectance All</Label>
                <span className="text-[10px] text-white/30 font-mono">{groupReflectance.toFixed(2)}</span>
              </div>
              <Slider
                value={[groupReflectance]}
                onValueChange={([v]) => {
                  selectedModel.children.forEach(childId => {
                    updateObject(childId, { reflectance: v });
                  });
                }}
                min={0}
                max={1}
                step={0.01}
                className="py-1"
              />
            </div>

            <Separator className="bg-white/5" />

            {/* Ungroup button */}
            <button
              onClick={() => ungroupSelected()}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded text-[10px] bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 transition-colors"
            >
              <Ungroup className="w-3 h-3" /> Ungroup
            </button>

            {/* Delete group + children */}
            <button
              onClick={() => deleteSelected()}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded text-[10px] bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors"
            >
              <Trash2 className="w-3 h-3" /> Delete Group
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="h-full flex flex-col border-l" style={{ background: 'var(--wb-bg-card-solid)', borderColor: 'var(--wb-border-subtle)' }}>
        <div className="flex items-center px-3 py-2 wb-studio-head">
          <h3 className="text-xs font-semibold uppercase tracking-wider">Properties</h3>
        </div>
        <div className="flex-1 flex items-center justify-center p-4">
          <p className="text-[10px] text-white/20 text-center">No properties available</p>
        </div>
      </div>
    );
  }

  const partIcon = (() => {
    switch (selectedPart.type) {
      case 'Block': return <Box className="w-4 h-4" />;
      case 'Sphere': return <Circle className="w-4 h-4" />;
      case 'Wedge': return <Triangle className="w-4 h-4" />;
      case 'Cylinder': return <Cylinder className="w-4 h-4" />;
      case 'Spawn': return <MapPin className="w-4 h-4" />;
    }
  })();

  // v7.7: screen UI elements (StarterUI) show screen-space fields and
  // hide everything physical (position/size/rotation in world studs,
  // material, physics sliders, the anchored/cancollide/camera checks).
  const isScreenUiPart = isUiPartType(selectedPart.type);
  const pct = (v: number | undefined, d: number) => Math.round((typeof v === 'number' && Number.isFinite(v) ? v : d) * 1000) / 10;
  const patchRect = (patch: Partial<{ x: number; y: number; w: number; h: number }>) => {
    const r = selectedPart.screenRect ?? { x: 0.5, y: 0.5, w: 0.18, h: 0.08 };
    handleUpdate({ screenRect: { ...r, ...patch } } as any);
  };
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));

  const bodyMoverTypes: { type: BodyMoverType; label: string; color: string }[] = [
    { type: 'BodyForce', label: 'Force', color: 'text-red-400' },
    { type: 'BodyVelocity', label: 'Velocity', color: 'text-blue-400' },
    { type: 'BodyPosition', label: 'Position', color: 'text-green-400' },
    { type: 'BodyGyro', label: 'Gyro', color: 'text-purple-400' },
    { type: 'BodyThrust', label: 'Thrust', color: 'text-orange-400' },
    { type: 'BodyAngularVelocity', label: 'AngVel', color: 'text-cyan-400' },
  ];

  return (
    <div className="h-full flex flex-col border-l" style={{ background: 'var(--wb-bg-card-solid)', borderColor: 'var(--wb-border-subtle)' }}>
      {/* v1.7: Code button lives right next to the Properties title now
          (it used to sit at the bottom of the retired Logic panel). */}
      {showCodeEditor && createPortal(
        <CodeEditorDialog onClose={() => setShowCodeEditor(false)} />,
        document.body,
      )}
      <div className="flex items-center gap-2 px-3 py-2 wb-studio-head">
        <h3 className="text-xs font-semibold uppercase tracking-wider">Properties</h3>
        <div className="flex-1" />
        <button
          onClick={() => setShowCodeEditor(true)}
          className="flex items-center gap-1 text-[10px] px-2 py-1 rounded bg-white/15 hover:bg-white/25 text-white border-2 border-[#1a1a1a] transition-colors font-bold"
          title={`Code rules on "${selectedPart.name}". Build them by dragging blocks`}
        >
          <Code className="w-3 h-3" /> Code
        </button>
      </div>
      <div className="flex-1 overflow-y-auto studio-panel p-3 space-y-3">
        {/* Name & Type */}
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-indigo-400">{partIcon}</span>
            <span className="text-xs text-white/60">{selectedPart.type}</span>
            {selectedPart.isSpawnPoint && (
              <span className="text-[8px] px-1.5 py-0.5 rounded bg-green-500/20 text-green-400 border border-green-500/20">Spawn</span>
            )}
          </div>
          <div className="space-y-0.5">
            <Label className="text-[10px] text-white/40">Name</Label>
            <Input
              value={selectedPart.name}
              onChange={(e) => handleUpdate({ name: e.target.value })}
              className="h-6 text-xs bg-white/5 border-white/10 text-white"
            />
          </div>
          {/* v7.6: the text a UI element (Button/Text/Panel) displays. */}
          {isUiPartType(selectedPart.type) && (
            <div className="space-y-0.5">
              <Label className="text-[10px] text-white/40">Text</Label>
              <Input
                value={selectedPart.label ?? ''}
                onChange={(e) => handleUpdate({ label: e.target.value })}
                placeholder="What it says on screen"
                className="h-6 text-xs bg-white/5 border-white/10 text-white"
              />
            </div>
          )}
        </div>

        <Separator className="bg-white/5" />

        {isScreenUiPart ? (
          <>
            {/* ─── Screen UI: position IS the position on the screen ─── */}
            <div className="space-y-1">
              <Label className="text-[10px] text-sky-400/70 uppercase font-semibold tracking-wider">Screen UI</Label>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-0.5">
                  <Label className="text-[10px] text-white/40">Position X (%)</Label>
                  <Input
                    type="number" step={0.1} min={0} max={100}
                    value={pct(selectedPart.screenRect?.x, 50)}
                    onChange={(e) => patchRect({ x: clamp(Number(e.target.value), 0, 100) / 100 })}
                    className="h-6 text-xs bg-white/5 border-white/10 text-white"
                  />
                </div>
                <div className="space-y-0.5">
                  <Label className="text-[10px] text-white/40">Position Y (%)</Label>
                  <Input
                    type="number" step={0.1} min={0} max={100}
                    value={pct(selectedPart.screenRect?.y, 50)}
                    onChange={(e) => patchRect({ y: clamp(Number(e.target.value), 0, 100) / 100 })}
                    className="h-6 text-xs bg-white/5 border-white/10 text-white"
                  />
                </div>
                <div className="space-y-0.5">
                  <Label className="text-[10px] text-white/40">Width (%)</Label>
                  <Input
                    type="number" step={0.1} min={1} max={100}
                    value={pct(selectedPart.screenRect?.w, 18)}
                    onChange={(e) => patchRect({ w: clamp(Number(e.target.value), 1, 100) / 100 })}
                    className="h-6 text-xs bg-white/5 border-white/10 text-white"
                  />
                </div>
                <div className="space-y-0.5">
                  <Label className="text-[10px] text-white/40">Height (%)</Label>
                  <Input
                    type="number" step={0.1} min={1} max={100}
                    value={pct(selectedPart.screenRect?.h, 8)}
                    onChange={(e) => patchRect({ h: clamp(Number(e.target.value), 1, 100) / 100 })}
                    className="h-6 text-xs bg-white/5 border-white/10 text-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-0.5">
                  <Label className="text-[10px] text-white/40">Rotation (deg)</Label>
                  <Input
                    type="number" step={1} min={0} max={359}
                    value={Math.round(selectedPart.screenRotation ?? 0)}
                    onChange={(e) => handleUpdate({ screenRotation: ((Math.round(Number(e.target.value) || 0) % 360) + 360) % 360 } as any)}
                    className="h-6 text-xs bg-white/5 border-white/10 text-white"
                  />
                </div>
                <div className="space-y-0.5">
                  <Label className="text-[10px] text-white/40">Layer (higher on top)</Label>
                  <Input
                    type="number" step={1} min={-10} max={100}
                    value={Math.round(selectedPart.uiLayer ?? 0)}
                    onChange={(e) => handleUpdate({ uiLayer: Math.round(clamp(Number(e.target.value), -10, 100)) } as any)}
                    className="h-6 text-xs bg-white/5 border-white/10 text-white"
                  />
                </div>
              </div>
              <div className="space-y-0.5">
                <Label className="text-[10px] text-white/40">Corners</Label>
                <Select
                  value={selectedPart.uiCorner ?? 'rounded'}
                  onValueChange={(v) => handleUpdate({ uiCorner: v as 'sharp' | 'rounded' } as any)}
                >
                  <SelectTrigger className="h-6 text-[10px] bg-white/5 border-white/10 text-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-[#252536] border-white/10">
                    <SelectItem value="rounded" className="text-[10px] text-white/70 focus:text-white focus:bg-white/5">Rounded corners</SelectItem>
                    <SelectItem value="sharp" className="text-[10px] text-white/70 focus:text-white focus:bg-white/5">Sharp corners</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Position */}
            <Vector3Input
              label="Position"
              value={selectedPart.position}
              onChange={(v) => handleUpdate({ position: v })}
            />

            {/* Size */}
            <Vector3Input
              label="Size"
              value={selectedPart.size}
              onChange={(v) => handleUpdate({ size: v })}
              rules={sizeFieldRules}
            />

            {/* Rotation */}
            <Vector3Input
              label="Rotation"
              value={selectedPart.rotation}
              onChange={(v) => handleUpdate({ rotation: v })}
              rules={rotationFieldRules}
            />
          </>
        )}

        <Separator className="bg-white/5" />

        {/* Color */}
        <div className="space-y-1">
          <Label className="text-[10px] text-white/40 uppercase">Color</Label>
          <div className="flex items-center gap-2">
            <DeferredColorPicker
              value={selectedPart.color}
              onChange={(v) => handleUpdate({ color: v })}
              size="md"
            />
            <Input
              value={selectedPart.color}
              onChange={(e) => handleUpdate({ color: e.target.value })}
              className="h-6 text-[10px] bg-white/5 border-white/10 text-white font-mono flex-1"
            />
          </div>
        </div>

        {/* Material (not for screen UI - a 2D element has no material) */}
        <div className="space-y-1" style={isScreenUiPart ? { display: 'none' } : undefined}>
          <Label className="text-[10px] text-white/40 uppercase">Material</Label>
          <Select
            value={selectedPart.material}
            onValueChange={(v) => {
              const mat = getMaterialProps(v);
              handleUpdate({ material: v as MaterialType, friction: mat.friction, elasticity: mat.elasticity });
            }}
          >
            <SelectTrigger className="h-6 text-[10px] bg-white/5 border-white/10 text-white">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-[#252536] border-white/10 max-h-48">
              {getMaterialNames().map((name) => (
                <SelectItem key={name} value={name} className="text-[10px] text-white/70 focus:text-white focus:bg-white/5">
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Transparency */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label className="text-[10px] text-white/40 uppercase">Transparency</Label>
            <span className="text-[10px] text-white/30 font-mono">{selectedPart.transparency.toFixed(2)}</span>
          </div>
          <Slider
            value={[selectedPart.transparency]}
            onValueChange={([v]) => handleUpdate({ transparency: v })}
            min={0}
            max={1}
            step={0.01}
            className="py-1"
          />
        </div>

        {/* Reflectance (not for screen UI) */}
        <div className="space-y-1" style={isScreenUiPart ? { display: 'none' } : undefined}>
          <div className="flex items-center justify-between">
            <Label className="text-[10px] text-white/40 uppercase">Reflectance</Label>
            <span className="text-[10px] text-white/30 font-mono">{selectedPart.reflectance.toFixed(2)}</span>
          </div>
          <Slider
            value={[selectedPart.reflectance]}
            onValueChange={([v]) => handleUpdate({ reflectance: v })}
            min={0}
            max={1}
            step={0.01}
            className="py-1"
          />
        </div>

        <Separator className="bg-white/5" style={isScreenUiPart ? { display: 'none' } : undefined} />

        {/* ─── Physics Properties (3D parts only - screen UI is never physical) ─── */}
        {!isScreenUiPart && (<>

        <div className="space-y-1">
          <Label className="text-[10px] text-amber-400/60 uppercase font-semibold tracking-wider">Physics</Label>
        </div>

        {/* Mass (read-only, computed) */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label className="text-[10px] text-white/40 uppercase">Mass</Label>
            <span className="text-[10px] text-amber-400/60 font-mono">{computedMass.toFixed(1)} kg</span>
          </div>
          <div className="h-1 bg-white/5 rounded-full">
            <div
              className="h-full bg-amber-500/30 rounded-full"
              style={{ width: `${Math.min(100, (computedMass / 500) * 100)}%` }}
            />
          </div>
        </div>

        {/* Friction */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label className="text-[10px] text-white/40 uppercase">Friction</Label>
            <span className="text-[10px] text-white/30 font-mono">{(selectedPart.friction ?? 0.5).toFixed(2)}</span>
          </div>
          <Slider
            value={[selectedPart.friction ?? 0.5]}
            onValueChange={([v]) => handleUpdate({ friction: v })}
            min={0}
            max={1}
            step={0.01}
            className="py-1"
          />
        </div>

        {/* Elasticity */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label className="text-[10px] text-white/40 uppercase">Elasticity</Label>
            <span className="text-[10px] text-white/30 font-mono">{(selectedPart.elasticity ?? 0.2).toFixed(2)}</span>
          </div>
          <Slider
            value={[selectedPart.elasticity ?? 0.2]}
            onValueChange={([v]) => handleUpdate({ elasticity: v })}
            min={0}
            max={1}
            step={0.01}
            className="py-1"
          />
        </div>

        {/* Density */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label className="text-[10px] text-white/40 uppercase">Density</Label>
            <span className="text-[10px] text-white/30 font-mono">{(selectedPart.density ?? 1.0).toFixed(2)}</span>
          </div>
          <Slider
            value={[selectedPart.density ?? 1.0]}
            onValueChange={([v]) => handleUpdate({ density: v })}
            min={0.1}
            max={10}
            step={0.1}
            className="py-1"
          />
        </div>

        {/* Boolean physics properties */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Checkbox
              checked={selectedPart.anchored}
              onCheckedChange={(v) => handleUpdate({ anchored: !!v })}
              className="border-white/20 data-[state=checked]:bg-amber-500/20 data-[state=checked]:border-amber-500/50"
            />
            <Label className="text-[10px] text-white/60">Anchored</Label>
            <span className="text-[8px] text-white/20 ml-auto">Immune to physics</span>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              checked={selectedPart.canCollide}
              onCheckedChange={(v) => handleUpdate({ canCollide: !!v })}
              className="border-white/20 data-[state=checked]:bg-indigo-500/20 data-[state=checked]:border-indigo-500/50"
            />
            <Label className="text-[10px] text-white/60">CanCollide</Label>
            <span className="text-[8px] text-white/20 ml-auto">
              Physical collision
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              checked={selectedPart.showInWorld !== false}
              onCheckedChange={(v) => handleUpdate({ showInWorld: !!v })}
              className="border-white/20 data-[state=checked]:bg-emerald-500/20 data-[state=checked]:border-emerald-500/50"
            />
            <Label className="text-[10px] text-white/60">Show in World</Label>
            <span className="text-[8px] text-white/20 ml-auto">Render + physics + code</span>
          </div>
          {/* pass 21 (camera rebuild): the camera's "can't look through
              solid objects" check ignores this part even when it's solid.
              The camera retract code treats flagged parts as air, so arena
              glass / cutscene walls never yank the view. Disabled (and
              forced off in the store) the moment CanCollide is off. */}
          <div className="flex items-center gap-2">
            <Checkbox
              checked={!!selectedPart.cameraCanLookThrough}
              onCheckedChange={(v) => handleUpdate({ cameraCanLookThrough: !!v && !!selectedPart.canCollide })}
              disabled={!selectedPart.canCollide}
              className="border-white/20 data-[state=checked]:bg-sky-500/20 data-[state=checked]:border-sky-500/50"
            />
            <Label className="text-[10px] text-white/60">Camera Can Look Through</Label>
            <span className="text-[8px] text-white/20 ml-auto">Camera ignores this part</span>
          </div>
        </div>

        </>)}

        {/* ─── Avatar Modification (character parts only) ─── */}
        {selectedPart.isCharacterPart && (
          <>
            <Separator className="bg-white/5" />
            <div className="space-y-1">
              <Label className="text-[10px] text-pink-400/60 uppercase font-semibold tracking-wider">Avatar Modification</Label>
              <p className="text-[8px] text-white/30">Override this part's properties with each player's avatar at runtime</p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <Checkbox
                  checked={!!selectedPart.modifyColorToAvatar}
                  onCheckedChange={(v) => handleUpdate({ modifyColorToAvatar: !!v })}
                  className="border-white/20 data-[state=checked]:bg-pink-500/20 data-[state=checked]:border-pink-500/50"
                />
                <Label className="text-[10px] text-white/60">Modify Color to Player's Avatar</Label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  checked={!!selectedPart.modifySizeToAvatar}
                  onCheckedChange={(v) => handleUpdate({ modifySizeToAvatar: !!v })}
                  className="border-white/20 data-[state=checked]:bg-pink-500/20 data-[state=checked]:border-pink-500/50"
                />
                <Label className="text-[10px] text-white/60">Modify Size to Player's Avatar</Label>
              </div>
              {(selectedPart.characterPartType === 'face') && (
                <div className="flex items-center gap-2">
                  <Checkbox
                    checked={!!selectedPart.modifyFaceToAvatar}
                    onCheckedChange={(v) => handleUpdate({ modifyFaceToAvatar: !!v })}
                    className="border-white/20 data-[state=checked]:bg-pink-500/20 data-[state=checked]:border-pink-500/50"
                  />
                  <Label className="text-[10px] text-white/60">Modify Face to Player's Avatar</Label>
                </div>
              )}
              {/* Item key override field - for face/torso/legs */}
              {(selectedPart.characterPartType === 'face' || selectedPart.characterPartType === 'torso' ||
                selectedPart.characterPartType === 'leftLeg' || selectedPart.characterPartType === 'rightLeg') && (
                <div className="space-y-1">
                  <Label className="text-[9px] text-white/40">Avatar Item Key (optional)</Label>
                  <input
                    type="text"
                    value={selectedPart.avatarItemKey || ''}
                    onChange={(e) => handleUpdate({ avatarItemKey: e.target.value })}
                    placeholder={selectedPart.characterPartType === 'face' ? 'e.g. FACE-1' : selectedPart.characterPartType === 'torso' ? 'e.g. SHIRT-3' : 'e.g. PANTS-2'}
                    className="w-full bg-black/30 border border-white/10 rounded px-2 py-1 text-[10px] text-white/80 placeholder-white/20 focus:outline-none focus:border-pink-500/50"
                  />
                </div>
              )}
            </div>
          </>
        )}

        <Separator className="bg-white/5" />

        {/* ─── Effects ─── */}

        <div className="space-y-1">
          <Label className="text-[10px] text-orange-400/60 uppercase font-semibold tracking-wider">Effects</Label>
        </div>

        {(selectedPart.effects || []).map((effect) => (
          <EffectEditor key={effect.id} partId={selectedPart.id} effect={effect} />
        ))}

        <Separator className="bg-white/5" />

        {/* ─── BodyMovers ─── */}

        <div className="space-y-1">
          <Label className="text-[10px] text-blue-400/60 uppercase font-semibold tracking-wider">BodyMovers</Label>
        </div>

        {/* Existing body movers */}
        {(selectedPart.bodyMovers ?? []).map((mover) => (
          <BodyMoverEditor key={mover.id} partId={selectedPart.id} mover={mover} />
        ))}

        {/* Add BodyMover dropdown */}
        <div className="flex flex-wrap gap-1">
          {bodyMoverTypes.map(({ type, label, color }) => (
            <button
              key={type}
              onClick={() => handleAddBodyMover(type)}
              className="flex items-center gap-1 px-2 py-1 rounded text-[9px] bg-white/5 hover:bg-white/10 border border-white/5 hover:border-white/10 transition-colors"
            >
              <Plus className={`w-2.5 h-2.5 ${color}`} />
              <span className={color}>{label}</span>
            </button>
          ))}
        </div>

        {/* Joint actions */}
        <Separator className="bg-white/5" />
        <div className="space-y-1">
          <Label className="text-[10px] text-purple-400/60 uppercase font-semibold tracking-wider">Joints</Label>
        </div>
        <div className="flex gap-1">
          <button
            onClick={() => useStudioStore.getState().makeJoints(selectedPart.id)}
            className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded text-[9px] bg-white/5 hover:bg-purple-500/10 border border-white/5 hover:border-purple-500/20 transition-colors text-purple-400/70"
          >
            <Link className="w-3 h-3" />
            Make Joints
          </button>
          <button
            onClick={() => useStudioStore.getState().breakJoints(selectedPart.id)}
            className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded text-[9px] bg-white/5 hover:bg-red-500/10 border border-white/5 hover:border-red-500/20 transition-colors text-red-400/70"
          >
            <Trash2 className="w-3 h-3" />
            Break Joints
          </button>
        </div>
      </div>
    </div>
  );
}
