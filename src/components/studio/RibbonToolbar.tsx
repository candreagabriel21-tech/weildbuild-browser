'use client';

import { useStudioStore, StudioTab, ToolMode, PartEffect, isPart, UniverseData, Joint, StudioPart } from '@/lib/studio-store';
import { isUiPartType } from '@/lib/studio-store';
import { findStudioSpawn } from '@/lib/studio-project';
import { weildCodeEngine } from '@/lib/weildcode-engine';
import { weluRuntime } from '@/lib/welu/welu-runtime';
import { playerInventory } from '@/lib/player-inventory';
import {
  encryptWbworld, decryptWbworld, buildWbworldPayload, importWbworldPayload,
  wbworldFileName, wbworldSizeInfo, decodeGameWorld,
} from '@/lib/wbworld';
import {
  listLocalDrafts, saveLocalDraft, loadLocalDraft, deleteLocalDraft,
  renameLocalDraft, getCurrentDraftId, isAutoDraftId,
  type DraftMeta,
} from '@/lib/local-drafts';
import { useAuth, useGames, apiFetch } from '@/lib/store';
import { loadEditorSettings, saveEditorSettings, EDITOR_SETTINGS_CHANGED } from '@/lib/editor-settings';
import {
  MousePointer2,
  Move,
  Maximize2,
  RotateCcw,
  Box,
  Circle,
  Triangle,
  Cylinder,
  ClipboardPaste,
  Copy,
  Scissors,
  Files,
  PaintBucket,
  Palette,
  FolderTree,
  TreePine,
  Lock,
  Unlock,
  Play,
  Square,
  Mountain,
  Waves,
  TreeDeciduous,
  Droplets,
  Wind,
  Eraser,
  Eye,
  Grid3X3,
  Magnet,
  Search,
  Wrench,
  Sparkles,
  Flame,
  Cloud,
  Lightbulb,
  MapPin,
  Terminal,
  Merge,
  Split,
  GitBranch,
  Zap,
  ArrowDown,
  ArrowUp,
  Link,
  Unlink,
  Bomb,
  Settings,
  Activity,
  FolderOpen,
  Download,
  Globe,
  FilePlus,
  FileDown,
  FileUp,
  X,
  Trash2,
  Clock,
  Pencil,
  Check,
  Undo2,
  Redo2,
  Compass,
  User,
  RefreshCw,
  Laptop,
  Save,
  HardDrive,
  Code,
  ChevronRight,
  Gamepad2, SquareMousePointer, Type, Frame, Hand } from 'lucide-react';
import { MaterialPicker } from './MaterialPicker';
import { CodeEditorDialog } from './CodeEditor';
import { ColorPicker } from './ColorPicker';
import { playClickSound } from '@/lib/sounds';
import { useState, useCallback, useMemo, useEffect, useRef, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  restoreStudioState,
  isValidStudioState,
  type StudioProjectState,
} from '@/lib/studio-project';

function ToolButton({ icon, label, active, onClick, size = 'sm', title, disabled }: {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  onClick: () => void;
  size?: 'sm' | 'md';
  title?: string;
  // v1.1: disabled ToolButtons render dimmed and ignore clicks. Used by the
  // guest-gated Publish / Published buttons.
  disabled?: boolean;
}) {
  return (
    <button
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      title={disabled ? (title ? `${title} (disabled: ${label})` : 'Disabled') : (title || label)}
      className={`flex flex-col items-center justify-center gap-1 rounded-md px-2 py-1.5 transition-all duration-200 ${
        disabled ? 'opacity-40 cursor-not-allowed' : 'hover:scale-105'
      } ${
        size === 'sm' ? 'min-w-[44px]' : 'min-w-[52px]'
      } ${
        active
          ? 'text-[#f0ad4e] border border-transparent'
          : 'text-white/60 hover:text-white hover:bg-white/5 border border-transparent'
      }`}
    >
      {icon}
      <span className={`text-[11px] leading-tight font-bold ${active ? 'text-[#f0ad4e]' : ''}`}>{label}</span>
      {/* Active indicator dot */}
      <div className={`w-1.5 h-1.5 rounded-full transition-all duration-200 ${
        active ? 'bg-[#f0ad4e] scale-100' : 'bg-transparent scale-0'
      }`} />
    </button>
  );
}

function PopupCard({ children, className, onClose, triggerRef }: { children: React.ReactNode; className?: string; onClose?: () => void; triggerRef?: React.RefObject<HTMLElement | null> }) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    // Position popup below the trigger element
    const el = triggerRef?.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      setPos({ top: rect.bottom, left: rect.left });
    } else {
      // Fallback: position near the toolbar
      const toolbar = document.querySelector('[data-ribbon-toolbar]');
      if (toolbar) {
        const rect = toolbar.getBoundingClientRect();
        setPos({ top: rect.bottom, left: rect.left + 8 });
      }
    }
  }, [triggerRef]);

  // After the popup is rendered, measure its size and clamp it inside the viewport
  // so Vars/Globals/etc. don't get cut off when their trigger button is near the
  // right edge or bottom of the screen.
  useLayoutEffect(() => {
    if (!pos || !cardRef.current) return;
    const card = cardRef.current;
    const cardRect = card.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const PAD = 8; // px of breathing room from the viewport edge

    let nextLeft = pos.left;
    let nextTop = pos.top + 8; // matches the +8 in the inline style below

    // Right-edge overflow → align popup's right edge with viewport right (minus padding).
    // We also keep at least 16px so the caret stays visible.
    if (nextLeft + cardRect.width > vw - PAD) {
      nextLeft = Math.max(PAD, vw - PAD - cardRect.width);
    }
    // Left-edge underflow (rare, but possible for negative offsets) → push right.
    if (nextLeft < PAD) nextLeft = PAD;

    // Bottom-edge overflow → flip popup ABOVE the trigger instead of below it.
    if (nextTop + cardRect.height > vh - PAD) {
      const triggerRect = triggerRef?.current?.getBoundingClientRect();
      if (triggerRect) {
        // Place above the trigger with a small gap; clamp to viewport top.
        nextTop = Math.max(PAD, triggerRect.top - cardRect.height - 8);
      } else {
        nextTop = Math.max(PAD, vh - PAD - cardRect.height);
      }
    }

    // Only update if we actually moved something - avoids extra renders.
    const finalTop = nextTop - 8; // store as "top before +8 offset" to match style below
    if (finalTop !== pos.top || nextLeft !== pos.left) {
      setPos({ top: finalTop, left: nextLeft });
    }
  }, [pos, triggerRef]);

  if (!pos) return null;

  return createPortal(
    <>
      {/* Backdrop overlay - click to close */}
      <div
        className="fixed inset-0 z-[9998]"
        onClick={onClose}
      />
      {/* Popup card */}
      <div
        ref={cardRef}
        className="fixed z-[9999] animate-[popupFadeIn_150ms_ease-out]"
        style={{
          top: `${pos.top + 8}px`,
          left: `${pos.left}px`,
        }}
      >
        {/* Arrow / caret pointing up toward button */}
        <div className="absolute -top-[6px] left-5 w-3 h-3 rotate-45 backdrop-blur-xl bg-[#1e293b]/85 border-l border-t border-white/10" />
        {/* Card body */}
        <div className={`relative backdrop-blur-xl bg-[#1e293b]/85 border border-white/10 rounded-xl shadow-2xl shadow-black/50 p-4 ${className || ''}`}>
          {children}
        </div>
      </div>
    </>,
    document.body
  );
}

function Separator() {
  return <div className="w-px h-12 bg-white/10 mx-1" />;
}

function RibbonGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-1 pb-1">{children}</div>
      <span className="text-[9px] text-white/30 text-center">{label}</span>
    </div>
  );
}

// v1.1 (user request): Settings tab collapsible grid
//
// The Settings tab (formerly View, plus the contents of the removed Test
// tab) uses a "collapsible grid of all settings and toggles" instead of
// the ribbon's standard icon-button groups. Each section is a small
// Collapsible (Radix) that opens/closes on header click. The expanded
// content is a horizontal row of toggle buttons + inline sliders.

function ToggleSetting({ icon, label, active, onClick }: { icon: React.ReactNode; label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`flex flex-col items-center justify-center gap-0.5 px-2.5 py-1 rounded-md transition-colors min-w-[60px] border ${
        active
          ? 'bg-violet-500/20 text-violet-300 border-violet-500/40'
          : 'bg-white/5 text-white/50 hover:bg-white/10 hover:text-white/80 border-white/5'
      }`}
      title={label}
    >
      {icon}
      <span className="text-[9px] leading-tight text-center whitespace-nowrap">{label}</span>
    </button>
  );
}

function SettingsSection({ title, defaultOpen = false, children }: { title: string; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="flex flex-col rounded-md border border-white/5 bg-white/[0.02]">
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1 px-2 py-1 text-[9px] text-white/50 hover:text-white/80 uppercase tracking-wider font-semibold"
      >
        <ChevronRight className={`w-3 h-3 transition-transform ${open ? 'rotate-90' : ''}`} />
        {title}
      </button>
      {open && <div className="flex items-center gap-1.5 px-2 pb-2 flex-wrap">{children}</div>}
    </div>
  );
}

function PartDropdown({ open, onToggle, onClose }: { open: boolean; onToggle: () => void; onClose: () => void }) {
  const beginPlacement = useStudioStore((s) => s.beginPlacement);
  const pendingPlacement = useStudioStore((s) => s.pendingPlacement);
  const triggerRef = useRef<HTMLDivElement>(null);

  return (
    <div className="relative" ref={triggerRef}>
      <ToolButton
        icon={<Box className="w-4 h-4" />}
        label="Part ▾"
        active={open || !!pendingPlacement}
        onClick={onToggle}
        size="md"
      />
      {open && (
        <PopupCard className="py-2 min-w-[180px] !p-0" onClose={onClose} triggerRef={triggerRef}>
          <div className="px-4 pb-2 border-b border-white/5">
            <span className="text-[10px] text-indigo-400 font-semibold">Insert Part</span>
            <span className="block text-[9px] text-white/30 mt-0.5">Pick an object from below.</span>
          </div>
          {([
            { type: 'Block' as const, icon: <Box className="w-4 h-4" style={{color: '#4ff7f5'}} />, label: 'Block' },
            { type: 'Sphere' as const, icon: <Circle className="w-4 h-4" style={{color: '#f24b4b'}} />, label: 'Sphere' },
            { type: 'Wedge' as const, icon: <Triangle className="w-4 h-4" style={{color: '#f7f54f'}} />, label: 'Wedge' },
            { type: 'Cylinder' as const, icon: <Cylinder className="w-4 h-4" style={{color: '#37e62e'}} />, label: 'Cylinder' },
            { type: 'Spawn' as const, icon: <MapPin className="w-4 h-4" style={{color: '#4a90d9'}} />, label: 'Spawn' },
            { type: 'Button' as const, icon: <SquareMousePointer className="w-4 h-4" style={{color: '#f0ad4e'}} />, label: 'Button' },
            { type: 'Sign' as const, icon: <Type className="w-4 h-4" style={{color: '#e7e5e4'}} />, label: 'Sign' },
            { type: 'Panel' as const, icon: <Frame className="w-4 h-4" style={{color: '#8b7bff'}} />, label: 'Panel' },
            { type: 'Text' as const, icon: <Type className="w-4 h-4" style={{color: '#ffffff'}} />, label: 'Text' },
          ]).map((item) => (
            <button
              key={item.type}
              onClick={() => {
                // v7.6: UI elements are 2D screen elements - they go straight
                // to StarterUI (no 3D spot to pick).
                if (isUiPartType(item.type)) { useStudioStore.getState().addPart(item.type); onClose(); return; }
                beginPlacement(item.type); onClose();
              }}
              className="flex items-center gap-2 w-full px-4 py-2.5 text-sm text-white/70 hover:text-white hover:bg-white/5 transition-colors"
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </PopupCard>
      )}
    </div>
  );
}

function GravityControl({ open, onToggle, onClose }: { open: boolean; onToggle: () => void; onClose: () => void }) {
  const { physicsSettings, setPhysicsSettings, addConsoleMessage } = useStudioStore();
  const triggerRef = useRef<HTMLDivElement>(null);

  return (
    <div className="relative" ref={triggerRef}>
      <ToolButton
        icon={<ArrowDown className="w-4 h-4" />}
        label="Gravity"
        active={open}
        onClick={onToggle}
      />
      {open && (
        <PopupCard className="min-w-[220px]" onClose={onClose} triggerRef={triggerRef}>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] text-white/60">Gravity</span>
              <span className="text-[10px] text-amber-400/60 font-mono">{physicsSettings.gravity.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min={-500}
              max={0}
              value={physicsSettings.gravity}
              onChange={(e) => setPhysicsSettings({ gravity: parseFloat(e.target.value) })}
              className="w-full accent-amber-500"
            />
            <div className="flex justify-between">
              <span className="text-[8px] text-white/20">Zero-G</span>
              <span className="text-[8px] text-white/20">-500</span>
            </div>
            <div className="flex gap-1">
              <button
                onClick={() => { setPhysicsSettings({ gravity: -9.81 }); addConsoleMessage('info', 'Gravity set to default: -9.81'); }}
                className="flex-1 text-[9px] px-2 py-1 bg-white/5 hover:bg-white/10 rounded text-white/60 hover:text-white"
              >
                Default (-9.81)
              </button>
              <button
                onClick={() => { setPhysicsSettings({ gravity: 0 }); addConsoleMessage('info', 'Zero gravity enabled'); }}
                className="flex-1 text-[9px] px-2 py-1 bg-blue-500/10 hover:bg-blue-500/20 rounded text-blue-400/70 hover:text-blue-400 border border-blue-500/10"
              >
                Zero Gravity
              </button>
            </div>
          </div>
        </PopupCard>
      )}
    </div>
  );
}

// v1.3 (user request): the Rope tool with its length popup
//
// Clicking Rope no longer creates the joints immediately - a tiny popup
// first asks "How long should this rope be?" (a number input with a green
// Save button and a red Cancel button). Saving creates the rope joints
// between consecutive selected parts (a chain), each with the typed
// length stored in the joint's new `length` field.
function RopeControl({ open, onToggle, onClose }: { open: boolean; onToggle: () => void; onClose: () => void }) {
  const { selectedIds, objects, addJoint, addConsoleMessage } = useStudioStore();
  const triggerRef = useRef<HTMLDivElement>(null);
  const [lengthText, setLengthText] = useState('5');

  const parsedLength = parseFloat(lengthText);
  const validLength = Number.isFinite(parsedLength) && parsedLength >= 0.05 && parsedLength <= 500;

  const handleSave = () => {
    if (!validLength) return;
    if (selectedIds.length < 2) {
      addConsoleMessage('warn', 'Select at least 2 parts to create a rope');
      onClose();
      return;
    }
    // Create rope joints between consecutive selected parts (chain).
    const state = useStudioStore.getState();
    let created = 0;
    for (let i = 0; i < selectedIds.length - 1; i++) {
      const partA = state.objects.get(selectedIds[i]);
      const partB = state.objects.get(selectedIds[i + 1]);
      if (!partA || !partB) continue;
      const posA = isPart(partA) ? partA.position : { x: 0, y: 0, z: 0 };
      const posB = isPart(partB) ? partB.position : { x: 0, y: 0, z: 0 };
      const joint: Joint = {
        id: `joint_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        type: 'Rope',
        partAId: selectedIds[i],
        partBId: selectedIds[i + 1],
        enabled: true,
        C0: { x: 0, y: 0, z: 0 },
        C1: {
          x: posB.x - posA.x,
          y: posB.y - posA.y,
          z: posB.z - posA.z,
        },
        // v1.3: the length lives in its own field now (the legacy
        // motorMaxTorque smuggling is kept only as a load fallback).
        length: parsedLength,
        motorMaxTorque: parsedLength,
      };
      state.addJoint(joint);
      created++;
    }
    if (created > 0) {
      addConsoleMessage('success', `Created ${created} rope joint${created !== 1 ? 's' : ''} (length: ${parsedLength} studs)`);
    } else {
      addConsoleMessage('warn', 'Select at least 2 parts to create a rope');
    }
    onClose();
  };

  return (
    <div className="relative" ref={triggerRef}>
      <ToolButton
        icon={<Link className="w-4 h-4" />}
        label="Rope"
        active={open}
        onClick={onToggle}
        title="Create a rope between the selected parts (asks for the length first)"
      />
      {open && (
        <PopupCard className="min-w-[240px]" onClose={onClose} triggerRef={triggerRef}>
          <div className="space-y-2">
            <p className="text-[11px] font-bold text-[#f0ad4e] text-center">How long should this rope be?</p>
            <input
              type="number"
              min={0.05}
              max={500}
              step={0.5}
              value={lengthText}
              onChange={(e) => setLengthText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSave(); }}
              autoFocus
              className="w-full h-8 text-xs bg-[#1a1a1a] border-2 border-[#2a2363] focus:border-[#4a86e8] text-white px-2.5 rounded-lg font-semibold outline-none"
            />
            <p className="text-[9px] text-white/35 text-center leading-tight">
              Maximum distance between the parts (studs).<br />The rope goes slack when they come closer.
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => { playClickSound(); handleSave(); }}
                disabled={!validLength || selectedIds.length < 2}
                className="flex-1 h-8 rounded-lg text-[11px] font-extrabold text-[#0c3a1e] border-2 border-[#1a1a1a] shadow-[0_2px_0_#1a1a1a] transition-all active:translate-y-0.5 disabled:opacity-40"
                style={{ background: 'linear-gradient(180deg, #6ff09a 0%, #28a745 100%)' }}
              >
                Save
              </button>
              <button
                onClick={() => { playClickSound(); onClose(); }}
                className="flex-1 h-8 rounded-lg text-[11px] font-extrabold text-white border-2 border-[#1a1a1a] shadow-[0_2px_0_#1a1a1a] transition-all active:translate-y-0.5"
                style={{ background: 'linear-gradient(180deg, #ff9a8a 0%, #dc3545 100%)' }}
              >
                Cancel
              </button>
            </div>
          </div>
        </PopupCard>
      )}
    </div>
  );
}

function ExplosionControl({ open, onToggle, onClose }: { open: boolean; onToggle: () => void; onClose: () => void }) {
  const { createExplosion, addConsoleMessage, selectedIds, objects } = useStudioStore();
  const [radius, setRadius] = useState(15);
  const [pressure, setPressure] = useState(500);
  const triggerRef = useRef<HTMLDivElement>(null);

  const handleExplode = () => {
    // Explode at selected part or origin
    let pos = { x: 0, y: 5, z: 0 };
    if (selectedIds.length > 0) {
      const obj = objects.get(selectedIds[0]);
      if (obj && 'position' in obj) pos = { ...obj.position };
    }
    createExplosion(pos, radius, pressure);
    addConsoleMessage('info', `Boom! Explosion (radius ${radius}, pressure ${pressure}).`);
    onClose();
  };

  return (
    <div className="relative" ref={triggerRef}>
      <ToolButton
        icon={<Bomb className="w-4 h-4" />}
        label="Explode"
        active={open}
        onClick={onToggle}
      />
      {open && (
        <PopupCard className="min-w-[220px]" onClose={onClose} triggerRef={triggerRef}>
          <div className="space-y-2">
            <span className="text-[10px] text-white/60 font-semibold">Explosion Settings</span>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[9px] text-white/40">Blast Radius</span>
                <span className="text-[9px] text-red-400/60 font-mono">{radius}</span>
              </div>
              <input
                type="range"
                min={1}
                max={50}
                value={radius}
                onChange={(e) => setRadius(parseFloat(e.target.value))}
                className="w-full accent-red-500"
              />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[9px] text-white/40">Blast Pressure</span>
                <span className="text-[9px] text-red-400/60 font-mono">{pressure}</span>
              </div>
              <input
                type="range"
                min={100}
                max={2000}
                value={pressure}
                onChange={(e) => setPressure(parseFloat(e.target.value))}
                className="w-full accent-red-500"
              />
            </div>
            <button
              onClick={handleExplode}
              className="w-full text-[10px] px-2 py-1.5 bg-red-500/20 hover:bg-red-500/30 rounded text-red-400 font-semibold border border-red-500/20"
            >
              💥 Create Explosion
            </button>
          </div>
        </PopupCard>
      )}
    </div>
  );
}

// Fire Effect Popup
function FireControl({ open, onToggle, onClose }: { open: boolean; onToggle: () => void; onClose: () => void }) {
  const { selectedIds, addEffect, addConsoleMessage } = useStudioStore();
  const [color, setColor] = useState('#ff6600');
  const [size, setSize] = useState(1);
  const triggerRef = useRef<HTMLDivElement>(null);

  const handleApply = () => {
    if (selectedIds.length === 0) {
      addConsoleMessage('warn', 'Select a part first to add Fire');
      onClose();
      return;
    }
    selectedIds.forEach((id) => {
      addEffect(id, {
        id: `effect_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        type: 'Fire',
        color,
        size,
        enabled: true,
        brightness: 2,
        range: 10,
      });
    });
    onClose();
  };

  return (
    <div className="relative" ref={triggerRef}>
      <ToolButton icon={<Flame className="w-4 h-4" />} label="Fire" active={open} onClick={onToggle} />
      {open && (
        <PopupCard className="min-w-[220px]" onClose={onClose} triggerRef={triggerRef}>
          <div className="space-y-2">
            <span className="text-[10px] text-orange-400 font-semibold">Fire Effect</span>
            <div className="space-y-1">
              <span className="text-[9px] text-white/40">Color</span>
              <div className="flex items-center gap-2">
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="w-8 h-6 rounded border border-white/10 cursor-pointer bg-transparent" />
                <span className="text-[9px] text-white/30 font-mono">{color}</span>
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[9px] text-white/40">Size</span>
                <span className="text-[9px] text-orange-400/60 font-mono">{size.toFixed(1)}</span>
              </div>
              <input type="range" min={0.1} max={5} step={0.1} value={size} onChange={(e) => setSize(parseFloat(e.target.value))} className="w-full accent-orange-500" />
            </div>
            <button onClick={handleApply} className="w-full text-[10px] px-2 py-1.5 bg-orange-500/20 hover:bg-orange-500/30 rounded text-orange-400 font-semibold border border-orange-500/20">
              Add Fire
            </button>
          </div>
        </PopupCard>
      )}
    </div>
  );
}

// Smoke Effect Popup
function SmokeControl({ open, onToggle, onClose }: { open: boolean; onToggle: () => void; onClose: () => void }) {
  const { selectedIds, addEffect, addConsoleMessage } = useStudioStore();
  const [color, setColor] = useState('#888888');
  const [size, setSize] = useState(1);
  const [opacity, setOpacity] = useState(0.3);
  const triggerRef = useRef<HTMLDivElement>(null);

  const handleApply = () => {
    if (selectedIds.length === 0) {
      addConsoleMessage('warn', 'Select a part first to add Smoke');
      onClose();
      return;
    }
    selectedIds.forEach((id) => {
      addEffect(id, {
        id: `effect_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        type: 'Smoke',
        color,
        size,
        enabled: true,
        opacity,
      });
    });
    onClose();
  };

  return (
    <div className="relative" ref={triggerRef}>
      <ToolButton icon={<Cloud className="w-4 h-4" />} label="Smoke" active={open} onClick={onToggle} />
      {open && (
        <PopupCard className="min-w-[220px]" onClose={onClose} triggerRef={triggerRef}>
          <div className="space-y-2">
            <span className="text-[10px] text-gray-400 font-semibold">Smoke Effect</span>
            <div className="space-y-1">
              <span className="text-[9px] text-white/40">Color</span>
              <div className="flex items-center gap-2">
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="w-8 h-6 rounded border border-white/10 cursor-pointer bg-transparent" />
                <span className="text-[9px] text-white/30 font-mono">{color}</span>
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[9px] text-white/40">Size</span>
                <span className="text-[9px] text-gray-400/60 font-mono">{size.toFixed(1)}</span>
              </div>
              <input type="range" min={0.1} max={5} step={0.1} value={size} onChange={(e) => setSize(parseFloat(e.target.value))} className="w-full accent-gray-500" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[9px] text-white/40">Opacity</span>
                <span className="text-[9px] text-gray-400/60 font-mono">{opacity.toFixed(2)}</span>
              </div>
              <input type="range" min={0.05} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(parseFloat(e.target.value))} className="w-full accent-gray-500" />
            </div>
            <button onClick={handleApply} className="w-full text-[10px] px-2 py-1.5 bg-gray-500/20 hover:bg-gray-500/30 rounded text-gray-400 font-semibold border border-gray-500/20">
              Add Smoke
            </button>
          </div>
        </PopupCard>
      )}
    </div>
  );
}

// Light Effect Popup
function LightControl({ open, onToggle, onClose }: { open: boolean; onToggle: () => void; onClose: () => void }) {
  const { selectedIds, addEffect, addConsoleMessage } = useStudioStore();
  const [color, setColor] = useState('#ffffff');
  const [brightness, setBrightness] = useState(3);
  const [range, setRange] = useState(15);
  const triggerRef = useRef<HTMLDivElement>(null);

  const handleApply = () => {
    if (selectedIds.length === 0) {
      addConsoleMessage('warn', 'Select a part first to add Light');
      onClose();
      return;
    }
    selectedIds.forEach((id) => {
      addEffect(id, {
        id: `effect_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        type: 'Light',
        color,
        size: 1,
        enabled: true,
        brightness,
        range,
      });
    });
    onClose();
  };

  return (
    <div className="relative" ref={triggerRef}>
      <ToolButton icon={<Lightbulb className="w-4 h-4" />} label="Light" active={open} onClick={onToggle} />
      {open && (
        <PopupCard className="min-w-[220px]" onClose={onClose} triggerRef={triggerRef}>
          <div className="space-y-2">
            <span className="text-[10px] text-yellow-400 font-semibold">Light Effect</span>
            <div className="space-y-1">
              <span className="text-[9px] text-white/40">Color</span>
              <div className="flex items-center gap-2">
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="w-8 h-6 rounded border border-white/10 cursor-pointer bg-transparent" />
                <span className="text-[9px] text-white/30 font-mono">{color}</span>
              </div>
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[9px] text-white/40">Brightness</span>
                <span className="text-[9px] text-yellow-400/60 font-mono">{brightness.toFixed(1)}</span>
              </div>
              <input type="range" min={0.1} max={10} step={0.1} value={brightness} onChange={(e) => setBrightness(parseFloat(e.target.value))} className="w-full accent-yellow-500" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[9px] text-white/40">Range</span>
                <span className="text-[9px] text-yellow-400/60 font-mono">{range.toFixed(0)}</span>
              </div>
              <input type="range" min={1} max={60} step={1} value={range} onChange={(e) => setRange(parseFloat(e.target.value))} className="w-full accent-yellow-500" />
            </div>
            <button onClick={handleApply} className="w-full text-[10px] px-2 py-1.5 bg-yellow-500/20 hover:bg-yellow-500/30 rounded text-yellow-400 font-semibold border border-yellow-500/20">
              Add Light
            </button>
          </div>
        </PopupCard>
      )}
    </div>
  );
}

// Spawn Point Popup
function SpawnControl({ open, onToggle, onClose }: { open: boolean; onToggle: () => void; onClose: () => void }) {
  const { addSpawnPoint, addConsoleMessage } = useStudioStore();
  const [team, setTeam] = useState('Neutral');
  const triggerRef = useRef<HTMLDivElement>(null);

  const handleInsert = () => {
    addSpawnPoint({ team });
    addConsoleMessage('info', `SpawnLocation added (Team: ${team})`);
    onClose();
  };

  return (
    <div className="relative" ref={triggerRef}>
      <ToolButton icon={<MapPin className="w-4 h-4" />} label="Spawn" active={open} onClick={onToggle} />
      {open && (
        <PopupCard className="min-w-[220px]" onClose={onClose} triggerRef={triggerRef}>
          <div className="space-y-2">
            <span className="text-[10px] text-green-400 font-semibold">Spawn Location</span>
            <div className="space-y-1">
              <span className="text-[9px] text-white/40">Team</span>
              <div className="flex gap-1">
                {['Neutral', 'Blue', 'Red'].map((t) => (
                  <button
                    key={t}
                    onClick={() => setTeam(t)}
                    className={`flex-1 text-[9px] px-2 py-1 rounded border transition-colors ${
                      team === t
                        ? 'bg-green-500/20 text-green-400 border-green-500/30'
                        : 'bg-white/5 text-white/40 border-white/10 hover:bg-white/10'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
            <button onClick={handleInsert} className="w-full text-[10px] px-2 py-1.5 bg-green-500/20 hover:bg-green-500/30 rounded text-green-400 font-semibold border border-green-500/20">
              Insert Spawn Point
            </button>
          </div>
        </PopupCard>
      )}
    </div>
  );
}

// Scale Tool
// Simple toolbar button - just activates the Scale tool. The interactive
// face handles appear on the selected part in the 3D viewport (see
// FaceScaleHandles in Viewport3D.tsx). No popup needed.
function ScaleControl() {
  const { activeTool, setActiveTool } = useStudioStore();
  const isActive = activeTool === 'Scale';
  return (
    <ToolButton
      icon={<Maximize2 className="w-4 h-4" />}
      label="Scale"
      active={isActive}
      onClick={() => setActiveTool('Scale')}
    />
  );
}

// Script Editor Popup
function ScriptControl({ open, onToggle, onClose }: { open: boolean; onToggle: () => void; onClose: () => void }) {
  const { addConsoleMessage, objects, updateObject, addEffect } = useStudioStore();
  const triggerRef = useRef<HTMLDivElement>(null);
  const [code, setCode] = useState(`// WeildBuild Script (Read-Only Sandbox)
// API Reference:
// game.findPart(name) - find a part by name (read-only)
// game.getAllParts() - get array of all parts (read-only)
// game.onTouch(partName, callback) - register touch handler
// print(msg) - output to console
// wait(seconds) - pause execution (max 5s total runtime)
// Part properties: .position, .size, .color, .transparency, .anchored, .name

print("Hello from WeildBuild!");

// Example: Find a part
let spawn = game.findPart("SpawnLocation");
if (spawn) {
  print("Found spawn at: " + JSON.stringify(spawn.position));
}

// Example: List all parts
let allParts = game.getAllParts();
print("Total parts: " + allParts.length);

// Example: Delayed action
// wait(2);
// print("2 seconds later!");
`);

  const handleRun = async () => {
    addConsoleMessage('info', '--- Script execution started ---');

    // 5-second timeout for script execution
    const SCRIPT_TIMEOUT_MS = 5000;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('Script timed out (5s limit)')), SCRIPT_TIMEOUT_MS);
    });

    try {
      // Create a READ-ONLY view of the store - no mutation methods exposed
      const getReadOnlyStore = () => {
        const state = useStudioStore.getState();
        // Build a read-only snapshot of objects (Map → array of plain objects)
        const readOnlyObjects: any[] = [];
        state.objects.forEach((obj) => {
          if (isPart(obj)) {
            readOnlyObjects.push({
              id: obj.id,
              name: obj.name,
              type: obj.type,
              position: { ...obj.position },
              size: { ...obj.size },
              color: obj.color,
              anchored: obj.anchored,
              transparency: obj.transparency,
              material: obj.material,
            });
          }
        });
        return {
          objects: readOnlyObjects,
          selectedIds: [...state.selectedIds],
        };
      };

      const game = {
        findPart: (name: string) => {
          const store = getReadOnlyStore();
          return store.objects.find((obj: any) => obj.name === name) || null;
        },
        getAllParts: () => {
          const store = getReadOnlyStore();
          return store.objects;
        },
        onTouch: (partName: string, callback: (partName: string) => void) => {
          addConsoleMessage('info', `[Script] onTouch registered for "${partName}". It will trigger during play mode.`);
          if (!(window as any).__weildTouchHandlers) (window as any).__weildTouchHandlers = {};
          (window as any).__weildTouchHandlers[partName] = callback;
        },
      };

      const print = (msg: any) => addConsoleMessage('info', `[Script] ${String(msg)}`);
      const wait = (seconds: number) => new Promise(resolve => setTimeout(resolve, seconds * 1000));

      // Execute as async function with timeout
      const asyncFn = new Function('game', 'print', 'wait', `return (async () => { ${code} })()`);
      await Promise.race([asyncFn(game, print, wait), timeoutPromise]);
      addConsoleMessage('success', '--- Script execution completed ---');
    } catch (e: any) {
      // Try to extract line number from error
      let lineInfo = '';
      if (e.stack) {
        const lineMatch = e.stack.match(/<anonymous>:(\d+):(\d+)/);
        if (lineMatch) {
          // Subtract 2 because the async wrapper adds 2 lines at the top
          const line = parseInt(lineMatch[1]) - 2;
          const col = parseInt(lineMatch[2]);
          lineInfo = ` (line ${line}, col ${col})`;
        }
      }
      addConsoleMessage('error', `Script error: ${e.message}${lineInfo}`);
    } finally {
      clearTimeout(timeoutId);
    }
    onClose();
  };

  return (
    <div className="relative" ref={triggerRef}>
      <ToolButton icon={<Terminal className="w-4 h-4" />} label="Script" active={open} onClick={onToggle} />
      {open && (
        <PopupCard className="min-w-[420px]" onClose={onClose} triggerRef={triggerRef}>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] text-cyan-400 font-semibold">Script Editor</span>
              <button onClick={onClose} className="text-white/40 hover:text-white"><X className="w-3 h-3" /></button>
            </div>
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="w-full h-56 bg-[#1a1a2a] border border-white/10 rounded p-2 text-[10px] font-mono text-white/80 resize-none focus:outline-none focus:border-cyan-500/30"
              spellCheck={false}
            />
            <div className="flex gap-2">
              <button onClick={handleRun} className="flex-1 text-[10px] px-2 py-1.5 bg-cyan-500/20 hover:bg-cyan-500/30 rounded text-cyan-400 font-semibold border border-cyan-500/20">
                ▶ Run Script
              </button>
              <button onClick={onClose} className="text-[10px] px-2 py-1.5 bg-white/5 hover:bg-white/10 rounded text-white/40 border border-white/10">
                Cancel
              </button>
            </div>
          </div>
        </PopupCard>
      )}
    </div>
  );
}

// BodyForce Popup
function BodyForceControl({ open, onToggle, onClose }: { open: boolean; onToggle: () => void; onClose: () => void }) {
  const { selectedIds, addBodyMover, addConsoleMessage } = useStudioStore();
  const [forceX, setForceX] = useState(0);
  const [forceY, setForceY] = useState(9.81);
  const [forceZ, setForceZ] = useState(0);
  const triggerRef = useRef<HTMLDivElement>(null);

  const handleApply = () => {
    if (selectedIds.length === 0) {
      addConsoleMessage('warn', 'Select a part first');
      onClose();
      return;
    }
    selectedIds.forEach((id) => {
      addBodyMover(id, {
        id: `bm_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        type: 'BodyForce',
        enabled: true,
        force: { x: forceX, y: forceY, z: forceZ },
      });
    });
    addConsoleMessage('info', `BodyForce added: (${forceX}, ${forceY}, ${forceZ})`);
    onClose();
  };

  return (
    <div className="relative" ref={triggerRef}>
      <ToolButton icon={<Zap className="w-4 h-4" />} label="BodyForce" active={open} onClick={onToggle} />
      {open && (
        <PopupCard className="min-w-[220px]" onClose={onClose} triggerRef={triggerRef}>
          <div className="space-y-2">
            <span className="text-[10px] text-red-400 font-semibold">BodyForce</span>
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <span className="text-[9px] text-red-400 w-3">X</span>
                <input type="number" step={1} value={forceX} onChange={(e) => setForceX(parseFloat(e.target.value) || 0)} className="w-full h-5 text-[9px] bg-white/5 border border-white/10 text-white px-1" />
              </div>
              <div className="flex items-center gap-1">
                <span className="text-[9px] text-green-400 w-3">Y</span>
                <input type="number" step={1} value={forceY} onChange={(e) => setForceY(parseFloat(e.target.value) || 0)} className="w-full h-5 text-[9px] bg-white/5 border border-white/10 text-white px-1" />
              </div>
              <div className="flex items-center gap-1">
                <span className="text-[9px] text-blue-400 w-3">Z</span>
                <input type="number" step={1} value={forceZ} onChange={(e) => setForceZ(parseFloat(e.target.value) || 0)} className="w-full h-5 text-[9px] bg-white/5 border border-white/10 text-white px-1" />
              </div>
            </div>
            <button onClick={handleApply} className="w-full text-[10px] px-2 py-1.5 bg-red-500/20 hover:bg-red-500/30 rounded text-red-400 font-semibold border border-red-500/20">
              Apply BodyForce
            </button>
          </div>
        </PopupCard>
      )}
    </div>
  );
}

// Terrain Settings Popup Card
// Brush Size / Strength Controls
// Inline ribbon controls for adjusting the active brush's size and strength.
// Both render as a small button that opens a tiny popup with a slider.

function BrushSizeControl() {
  const { brushSettings, setBrushSettings } = useStudioStore();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);

  return (
    <div className="relative" ref={triggerRef}>
      <ToolButton
        icon={<Maximize2 className="w-4 h-4" />}
        label={`Size ${brushSettings.size.toFixed(0)}`}
        active={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <PopupCard className="min-w-[200px]" onClose={() => setOpen(false)} triggerRef={triggerRef}>
          <div className="space-y-2">
            <span className="text-[10px] text-emerald-400 font-semibold">Brush Size</span>
            <div className="flex items-center justify-between">
              <span className="text-[9px] text-white/40">Radius (world units)</span>
              <span className="text-[9px] text-emerald-400/70 font-mono">{brushSettings.size.toFixed(1)}</span>
            </div>
            <input
              type="range"
              min={1}
              max={30}
              step={0.5}
              value={brushSettings.size}
              onChange={(e) => setBrushSettings({ size: parseFloat(e.target.value) })}
              className="w-full accent-emerald-500 h-1"
            />
            <div className="flex gap-1 pt-1">
              {([2, 6, 12, 20].map((s) => (
                <button
                  key={s}
                  onClick={() => setBrushSettings({ size: s })}
                  className="flex-1 text-[9px] px-1 py-1 bg-white/5 hover:bg-emerald-500/20 rounded text-white/60 hover:text-emerald-400 border border-white/10 transition-colors"
                >
                  {s}
                </button>
              )))}
            </div>
          </div>
        </PopupCard>
      )}
    </div>
  );
}

function BrushStrengthControl() {
  const { brushSettings, setBrushSettings } = useStudioStore();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);

  return (
    <div className="relative" ref={triggerRef}>
      <ToolButton
        icon={<Activity className="w-4 h-4" />}
        label={`Str ${(brushSettings.strength * 100).toFixed(0)}%`}
        active={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <PopupCard className="min-w-[200px]" onClose={() => setOpen(false)} triggerRef={triggerRef}>
          <div className="space-y-2">
            <span className="text-[10px] text-emerald-400 font-semibold">Brush Strength</span>
            <div className="flex items-center justify-between">
              <span className="text-[9px] text-white/40">Per-stroke intensity</span>
              <span className="text-[9px] text-emerald-400/70 font-mono">{(brushSettings.strength * 100).toFixed(0)}%</span>
            </div>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={brushSettings.strength}
              onChange={(e) => setBrushSettings({ strength: parseFloat(e.target.value) })}
              className="w-full accent-emerald-500 h-1"
            />
            <div className="flex gap-1 pt-1">
              {([0.1, 0.3, 0.6, 1.0].map((s) => (
                <button
                  key={s}
                  onClick={() => setBrushSettings({ strength: s })}
                  className="flex-1 text-[9px] px-1 py-1 bg-white/5 hover:bg-emerald-500/20 rounded text-white/60 hover:text-emerald-400 border border-white/10 transition-colors"
                >
                  {(s * 100).toFixed(0)}%
                </button>
              )))}
            </div>
            {/* Flatten target height (only visible when flatten brush is active) */}
            {brushSettings.type === 'flatten' && (
              <div className="pt-2 border-t border-white/10 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[9px] text-white/40">Flatten target height</span>
                  <span className="text-[9px] text-emerald-400/70 font-mono">{brushSettings.targetHeight?.toFixed(1) ?? '0'}</span>
                </div>
                <input
                  type="range"
                  min={-10}
                  max={30}
                  step={0.5}
                  value={brushSettings.targetHeight ?? 0}
                  onChange={(e) => setBrushSettings({ targetHeight: parseFloat(e.target.value) })}
                  className="w-full accent-emerald-500 h-1"
                />
              </div>
            )}
          </div>
        </PopupCard>
      )}
    </div>
  );
}

// Paint Color Control
// Inline ribbon control for the Paint brush's color. Shows the current color
// as the button's background; click to open a popup with a color picker.

function PaintColorControl() {
  const { brushPaintColor, setBrushPaintColor, setBrushSettings, brushSettings } = useStudioStore();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);

  // Quick-swatch palette
  const swatches = ['#ff6600', '#ff0000', '#00ff00', '#0088ff', '#ffff00', '#ff00ff', '#ffffff', '#000000', '#8b7355', '#4a7c3f'];

  return (
    <div className="relative" ref={triggerRef}>
      {/* Button shows the current paint color as a swatch */}
      <button
        onClick={() => setOpen(!open)}
        className={`flex flex-col items-center gap-0.5 px-2 py-1 rounded transition-colors hover:bg-white/5 ${open ? 'bg-white/5' : ''}`}
        title={`Paint color: ${brushPaintColor}`}
      >
        <div
          className="w-6 h-6 rounded border-2 border-white/20"
          style={{ backgroundColor: brushPaintColor }}
        />
        <span className="text-[8px] text-white/40">Color</span>
      </button>
      {open && (
        <PopupCard className="min-w-[240px]" onClose={() => setOpen(false)} triggerRef={triggerRef}>
          <div className="space-y-3">
            <span className="text-[10px] text-violet-400 font-semibold">Paint Color Picker</span>
            {/* Large color picker */}
            <div className="space-y-1">
              <span className="text-[9px] text-white/40">Pick any color:</span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={brushPaintColor}
                  onChange={(e) => {
                    setBrushPaintColor(e.target.value);
                    if (brushSettings.type === 'paint') {
                      setBrushSettings({ paintColor: e.target.value });
                    }
                  }}
                  className="w-16 h-10 rounded border border-white/10 cursor-pointer bg-transparent"
                />
                <div className="flex-1">
                  <input
                    type="text"
                    value={brushPaintColor}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (/^#[0-9a-fA-F]{0,6}$/.test(val)) {
                        setBrushPaintColor(val);
                        if (brushSettings.type === 'paint' && val.length === 7) {
                          setBrushSettings({ paintColor: val });
                        }
                      }
                    }}
                    placeholder="#ff6600"
                    className="w-full text-[10px] px-2 py-1.5 bg-white/5 border border-white/10 rounded text-white/70 font-mono"
                  />
                </div>
              </div>
            </div>
            {/* Quick swatches */}
            <div className="space-y-1">
              <span className="text-[9px] text-white/40">Quick swatches:</span>
              <div className="grid grid-cols-5 gap-1.5">
                {swatches.map((c) => (
                  <button
                    key={c}
                    onClick={() => {
                      setBrushPaintColor(c);
                      if (brushSettings.type === 'paint') {
                        setBrushSettings({ paintColor: c });
                      }
                    }}
                    className={`w-8 h-8 rounded border-2 hover:scale-110 transition-transform ${
                      brushPaintColor === c ? 'border-white' : 'border-white/10'
                    }`}
                    style={{ backgroundColor: c }}
                    title={c}
                  />
                ))}
              </div>
            </div>
          </div>
        </PopupCard>
      )}
    </div>
  );
}

// Terrain & Water Settings (v2)
// Full settings popup for the rebuilt terrain system. Includes:
//   • Seed input + Generate button (Minecraft-style reproducible worldgen)
//   • Terrain height controls (base, amplitude, frequency, octaves, sea level)
//   • Size & scaling (grid dimensions, cell size)
//   • Global terrain & water color
//   • Per-water-body list with position, size, color, transparency, flow, current

function TerrainWaterSettingsControl({ open, onToggle, onClose }: { open: boolean; onToggle: () => void; onClose: () => void }) {
  const {
    terrainConfig, setTerrainConfig,
    terrainColor, setTerrainColor,
    waterColor, setWaterColor,
    waterBodies, addWaterBody, updateWaterBody, removeWaterBody,
    treeInstances, activeTreeVariant, setActiveTreeVariant,
    generateTerrain, scatterTrees, clearTrees,
    terrainLayers, updateTerrainLayer, addTerrainLayer, removeTerrainLayer,
    addConsoleMessage,
  } = useStudioStore();
  const triggerRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<'terrain' | 'water' | 'trees'>('terrain');
  const [selectedWaterId, setSelectedWaterId] = useState<string | null>(null);

  const selectedWater = waterBodies.find((w) => w.id === selectedWaterId) ?? waterBodies[0] ?? null;

  return (
    <div className="relative" ref={triggerRef}>
      <ToolButton icon={<Settings className="w-4 h-4" />} label="Settings" active={open} onClick={onToggle} />
      {open && (
        <PopupCard className="min-w-[380px] max-h-[520px] overflow-y-auto" onClose={onClose} triggerRef={triggerRef}>
          <div className="space-y-3">
            <span className="text-[10px] text-emerald-400 font-semibold">Terrain &amp; Water Settings</span>

            {/* Tab switcher */}
            <div className="flex gap-1 border-b border-white/10 pb-1">
              {(['terrain', 'water', 'trees'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`flex-1 text-[9px] px-2 py-1 rounded-t transition-colors ${
                    tab === t ? 'bg-emerald-500/20 text-emerald-400 border-b-2 border-emerald-400' : 'text-white/40 hover:text-white/60'
                  }`}
                >
                  {t === 'terrain' ? `Terrain` : t === 'water' ? `Water (${waterBodies.length})` : `Trees (${treeInstances.length})`}
                </button>
              ))}
            </div>

            {/* Terrain Tab */}
            {tab === 'terrain' && (
              <>
                {/* Seed + Generate */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] text-white/40">Seed (reproducible world)</span>
                    <span className="text-[9px] text-emerald-400/70 font-mono">{terrainConfig.seed}</span>
                  </div>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      value={terrainConfig.seed}
                      onChange={(e) => setTerrainConfig({ seed: parseInt(e.target.value) || 1 })}
                      className="flex-1 text-[10px] px-2 py-1 bg-white/5 border border-white/10 rounded text-white/70"
                    />
                    <button
                      onClick={() => setTerrainConfig({ seed: Math.floor(Math.random() * 99999) + 1 })}
                      className="text-[9px] px-2 py-1 bg-emerald-500/20 hover:bg-emerald-500/30 rounded text-emerald-400 border border-emerald-500/20"
                    >
                      Random
                    </button>
                    <button
                      onClick={() => { generateTerrain(); addConsoleMessage('success', `Terrain generated from seed ${terrainConfig.seed}`); }}
                      className="text-[9px] px-2 py-1 bg-emerald-500/30 hover:bg-emerald-500/40 rounded text-emerald-300 border border-emerald-500/30 font-semibold"
                    >
                      Generate
                    </button>
                  </div>
                </div>

                {/* Preset quick-select */}
                <div className="space-y-1">
                  <span className="text-[9px] text-white/40">Preset</span>
                  <div className="flex gap-1">
                    {(['Nature', 'Mountain', 'Island', 'Field', 'Flat'] as const).map((p) => (
                      <button
                        key={p}
                        onClick={() => {
                          // Apply preset defaults, then regenerate
                          const presetConfigs: Record<typeof p, Partial<typeof terrainConfig>> = {
                            Nature: { amplitude: 8, frequency: 0.05, baseHeight: 0, seaLevel: 1, octaves: 4, islandFalloff: 0 },
                            Mountain: { amplitude: 20, frequency: 0.04, baseHeight: 0, seaLevel: 0, octaves: 5, islandFalloff: 0 },
                            Island: { amplitude: 12, frequency: 0.06, baseHeight: -2, seaLevel: 0, octaves: 4, islandFalloff: 1 },
                            Field: { amplitude: 2, frequency: 0.03, baseHeight: 0, seaLevel: -10, octaves: 3, islandFalloff: 0 },
                            Flat: { amplitude: 0, frequency: 0.05, baseHeight: 0, seaLevel: -10, octaves: 1, islandFalloff: 0 },
                          };
                          setTerrainConfig({ preset: p, ...presetConfigs[p] });
                          generateTerrain();
                        }}
                        className={`flex-1 text-[8px] px-1.5 py-1 rounded border transition-colors ${
                          terrainConfig.preset === p
                            ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                            : 'bg-white/5 text-white/40 border-white/10 hover:bg-white/10'
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Height controls */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] text-white/40">Base Height</span>
                    <span className="text-[9px] text-emerald-400/70 font-mono">{terrainConfig.baseHeight.toFixed(1)}</span>
                  </div>
                  <input type="range" min={-10} max={20} step={0.5} value={terrainConfig.baseHeight} onChange={(e) => setTerrainConfig({ baseHeight: parseFloat(e.target.value) })} className="w-full accent-emerald-500 h-1" />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] text-white/40">Amplitude (height variation)</span>
                    <span className="text-[9px] text-emerald-400/70 font-mono">{terrainConfig.amplitude.toFixed(1)}</span>
                  </div>
                  <input type="range" min={0} max={40} step={0.5} value={terrainConfig.amplitude} onChange={(e) => setTerrainConfig({ amplitude: parseFloat(e.target.value) })} className="w-full accent-emerald-500 h-1" />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] text-white/40">Frequency (noise scale)</span>
                    <span className="text-[9px] text-emerald-400/70 font-mono">{terrainConfig.frequency.toFixed(3)}</span>
                  </div>
                  <input type="range" min={0.01} max={0.3} step={0.005} value={terrainConfig.frequency} onChange={(e) => setTerrainConfig({ frequency: parseFloat(e.target.value) })} className="w-full accent-emerald-500 h-1" />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] text-white/40">Octaves (detail layers)</span>
                    <span className="text-[9px] text-emerald-400/70 font-mono">{terrainConfig.octaves}</span>
                  </div>
                  <input type="range" min={1} max={6} step={1} value={terrainConfig.octaves} onChange={(e) => setTerrainConfig({ octaves: parseInt(e.target.value) })} className="w-full accent-emerald-500 h-1" />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] text-white/40">Sea Level (water surface Y)</span>
                    <span className="text-[9px] text-cyan-400/70 font-mono">{terrainConfig.seaLevel}</span>
                  </div>
                  <input type="range" min={-10} max={20} step={1} value={terrainConfig.seaLevel} onChange={(e) => setTerrainConfig({ seaLevel: parseInt(e.target.value) })} className="w-full accent-cyan-500 h-1" />
                </div>

                {/* Size & scaling */}
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <span className="text-[10px] text-amber-400 font-semibold">Size &amp; Scaling</span>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <span className="text-[9px] text-white/40">Grid Width</span>
                      <input type="number" min={8} max={256} step={4} value={terrainConfig.width} onChange={(e) => setTerrainConfig({ width: Math.max(8, parseInt(e.target.value) || 64) })} className="w-full text-[10px] px-2 py-1 bg-white/5 border border-white/10 rounded text-white/70" />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[9px] text-white/40">Grid Length</span>
                      <input type="number" min={8} max={256} step={4} value={terrainConfig.length} onChange={(e) => setTerrainConfig({ length: Math.max(8, parseInt(e.target.value) || 64) })} className="w-full text-[10px] px-2 py-1 bg-white/5 border border-white/10 rounded text-white/70" />
                    </div>
                    <div className="space-y-1">
                      <span className="text-[9px] text-white/40">Cell Size (units)</span>
                      <input type="number" min={0.5} max={8} step={0.5} value={terrainConfig.cellSize} onChange={(e) => setTerrainConfig({ cellSize: Math.max(0.5, parseFloat(e.target.value) || 2) })} className="w-full text-[10px] px-2 py-1 bg-white/5 border border-white/10 rounded text-white/70" />
                    </div>
                    <div className="space-y-1 flex items-end">
                      <div className="text-[8px] text-white/30 leading-tight">
                        Total: {(terrainConfig.width * terrainConfig.cellSize).toFixed(0)} × {(terrainConfig.length * terrainConfig.cellSize).toFixed(0)} units
                      </div>
                    </div>
                  </div>
                </div>

                {/* Colors */}
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <span className="text-[10px] text-violet-400 font-semibold">Colors</span>
                  <div className="space-y-1">
                    <span className="text-[9px] text-white/40">Terrain Surface Color</span>
                    <div className="flex items-center gap-2">
                      <input type="color" value={terrainColor} onChange={(e) => setTerrainColor(e.target.value)} className="w-8 h-6 rounded border border-white/10 cursor-pointer bg-transparent" />
                      <span className="text-[9px] text-white/30 font-mono">{terrainColor}</span>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[9px] text-white/40">Default Water Color (new bodies)</span>
                    <div className="flex items-center gap-2">
                      <input type="color" value={waterColor} onChange={(e) => setWaterColor(e.target.value)} className="w-8 h-6 rounded border border-white/10 cursor-pointer bg-transparent" />
                      <span className="text-[9px] text-white/30 font-mono">{waterColor}</span>
                    </div>
                  </div>
                </div>

                {/* Terrain Layers - depth bands below the surface, each with its own color */}
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-amber-400 font-semibold">Terrain Layers</span>
                    <button
                      onClick={() => addTerrainLayer()}
                      className="text-[9px] px-2 py-1 bg-amber-500/20 hover:bg-amber-500/30 rounded text-amber-400 border border-amber-500/20"
                    >
                      + Add Layer
                    </button>
                  </div>
                  <p className="text-[9px] text-white/30 leading-snug">
                    Layers are stacked below the surface. Each layer's color shows through when terrain is cut or viewed from the side.
                  </p>
                  {terrainLayers.map((layer, i) => (
                    <div key={i} className="flex items-center gap-2 px-2 py-1.5 bg-white/5 rounded">
                      <input
                        type="color"
                        value={layer.color}
                        onChange={(e) => updateTerrainLayer(i, { color: e.target.value })}
                        className="w-6 h-6 rounded border border-white/10 cursor-pointer bg-transparent shrink-0"
                      />
                      <input
                        type="text"
                        value={layer.name}
                        onChange={(e) => updateTerrainLayer(i, { name: e.target.value })}
                        className="flex-1 min-w-0 text-[10px] px-1.5 py-1 bg-white/5 border border-white/10 rounded text-white/70"
                      />
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[8px] text-white/40">Thick</span>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={layer.thickness}
                          onChange={(e) => updateTerrainLayer(i, { thickness: Math.max(1, parseInt(e.target.value) || 1) })}
                          className="w-10 text-[10px] px-1 py-1 bg-white/5 border border-white/10 rounded text-white/70"
                        />
                      </div>
                      <button
                        onClick={() => removeTerrainLayer(i)}
                        className="text-white/30 hover:text-red-400 transition-colors shrink-0"
                        title="Remove layer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* Water Tab */}
            {tab === 'water' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-cyan-400 font-semibold">Water Bodies</span>
                  <button
                    onClick={() => {
                      const id = addWaterBody();
                      setSelectedWaterId(id);
                    }}
                    className="text-[9px] px-2 py-1 bg-cyan-500/20 hover:bg-cyan-500/30 rounded text-cyan-400 border border-cyan-500/20"
                  >
                    + Add Water Body
                  </button>
                </div>

                {waterBodies.length === 0 && (
                  <div className="text-[10px] text-white/30 text-center py-4 bg-white/[0.02] rounded border border-white/5">
                    No water bodies yet. Click "Add Water Body" to create one.
                  </div>
                )}

                {/* Water body list */}
                {waterBodies.length > 0 && (
                  <div className="space-y-1 max-h-[80px] overflow-y-auto">
                    {waterBodies.map((w) => (
                      <button
                        key={w.id}
                        onClick={() => setSelectedWaterId(w.id)}
                        className={`w-full flex items-center gap-2 px-2 py-1.5 rounded text-left transition-colors ${
                          selectedWater?.id === w.id ? 'bg-cyan-500/15 border border-cyan-500/30' : 'bg-white/5 hover:bg-white/10 border border-transparent'
                        }`}
                      >
                        <Waves className="w-3 h-3 text-cyan-400/70 shrink-0" />
                        <span className="text-[10px] text-white/70 flex-1 truncate">{w.name}</span>
                        <span className="text-[9px] text-white/30">
                          {w.size.x.toFixed(0)}×{w.size.z.toFixed(0)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {/* Selected water body editor */}
                {selectedWater && (
                  <div className="pt-2 border-t border-white/10 space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={selectedWater.name}
                        onChange={(e) => updateWaterBody(selectedWater.id, { name: e.target.value })}
                        className="flex-1 text-[10px] px-2 py-1 bg-white/5 border border-white/10 rounded text-white/70"
                      />
                      <button
                        onClick={() => { removeWaterBody(selectedWater.id); setSelectedWaterId(null); }}
                        className="text-white/30 hover:text-red-400 transition-colors p-1"
                        title="Remove water body"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>

                    {/* Position */}
                    <div className="grid grid-cols-3 gap-1">
                      {(['x', 'y', 'z'] as const).map((axis) => (
                        <div key={axis} className="space-y-0.5">
                          <span className="text-[8px] text-white/40 uppercase">Pos {axis}</span>
                          <input
                            type="number"
                            step={0.5}
                            value={selectedWater.position[axis]}
                            onChange={(e) => updateWaterBody(selectedWater.id, { position: { ...selectedWater.position, [axis]: parseFloat(e.target.value) || 0 } })}
                            className="w-full text-[10px] px-1.5 py-1 bg-white/5 border border-white/10 rounded text-white/70"
                          />
                        </div>
                      ))}
                    </div>

                    {/* Size (width, depth, length) */}
                    <div className="grid grid-cols-3 gap-1">
                      {(['x', 'y', 'z'] as const).map((axis) => (
                        <div key={axis} className="space-y-0.5">
                          <span className="text-[8px] text-white/40 uppercase">{axis === 'y' ? 'Depth' : axis === 'x' ? 'Width' : 'Length'}</span>
                          <input
                            type="number"
                            step={0.5}
                            min={0.5}
                            value={selectedWater.size[axis]}
                            onChange={(e) => updateWaterBody(selectedWater.id, { size: { ...selectedWater.size, [axis]: Math.max(0.5, parseFloat(e.target.value) || 1) } })}
                            className="w-full text-[10px] px-1.5 py-1 bg-white/5 border border-white/10 rounded text-white/70"
                          />
                        </div>
                      ))}
                    </div>

                    {/* Color + transparency */}
                    <div className="space-y-1">
                      <span className="text-[9px] text-white/40">Color</span>
                      <div className="flex items-center gap-2">
                        <input type="color" value={selectedWater.color} onChange={(e) => updateWaterBody(selectedWater.id, { color: e.target.value })} className="w-8 h-6 rounded border border-white/10 cursor-pointer bg-transparent" />
                        <span className="text-[9px] text-white/30 font-mono">{selectedWater.color}</span>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[9px] text-white/40">Transparency (0=solid, 1=invisible)</span>
                        <span className="text-[9px] text-cyan-400/70 font-mono">{selectedWater.transparency.toFixed(2)}</span>
                      </div>
                      <input type="range" min={0} max={0.95} step={0.05} value={selectedWater.transparency} onChange={(e) => updateWaterBody(selectedWater.id, { transparency: parseFloat(e.target.value) })} className="w-full accent-cyan-500 h-1" />
                    </div>

                    {/* Flow direction */}
                    <div className="space-y-1">
                      <span className="text-[9px] text-white/40">Flow Direction</span>
                      <div className="grid grid-cols-4 gap-1">
                        {([
                          { label: '+X', v: { x: 1, y: 0, z: 0 } },
                          { label: '-X', v: { x: -1, y: 0, z: 0 } },
                          { label: '+Z', v: { x: 0, y: 0, z: 1 } },
                          { label: '-Z', v: { x: 0, y: 0, z: -1 } },
                        ]).map(({ label, v }) => {
                          const isActive = selectedWater.flowDirection.x === v.x && selectedWater.flowDirection.z === v.z;
                          return (
                            <button
                              key={label}
                              onClick={() => updateWaterBody(selectedWater.id, { flowDirection: v })}
                              className={`text-[9px] px-1 py-1 rounded border transition-colors ${
                                isActive ? 'bg-cyan-500/20 text-cyan-400 border-cyan-500/30' : 'bg-white/5 text-white/40 border-white/10 hover:bg-white/10'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Current strength */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[9px] text-white/40">Current Strength</span>
                        <span className="text-[9px] text-cyan-400/70 font-mono">{(selectedWater.currentStrength * 100).toFixed(0)}%</span>
                      </div>
                      <input type="range" min={0} max={1} step={0.05} value={selectedWater.currentStrength} onChange={(e) => updateWaterBody(selectedWater.id, { currentStrength: parseFloat(e.target.value) })} className="w-full accent-cyan-500 h-1" />
                    </div>

                    {/* Wave amplitude */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[9px] text-white/40">Wave Amplitude</span>
                        <span className="text-[9px] text-cyan-400/70 font-mono">{selectedWater.waveAmplitude.toFixed(2)}</span>
                      </div>
                      <input type="range" min={0} max={1} step={0.05} value={selectedWater.waveAmplitude} onChange={(e) => updateWaterBody(selectedWater.id, { waveAmplitude: parseFloat(e.target.value) })} className="w-full accent-cyan-500 h-1" />
                    </div>

                    {/* Enabled toggle */}
                    <button
                      onClick={() => updateWaterBody(selectedWater.id, { enabled: !selectedWater.enabled })}
                      className={`w-full text-[9px] px-2 py-1.5 rounded border transition-colors ${
                        selectedWater.enabled
                          ? 'bg-green-500/15 text-green-400 border-green-500/30'
                          : 'bg-white/5 text-white/40 border-white/10'
                      }`}
                    >
                      {selectedWater.enabled ? 'VISIBLE: click to hide' : 'HIDDEN: click to show'}
                    </button>
                  </div>
                )}
              </>
            )}

            {/* Trees Tab */}
            {tab === 'trees' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-green-400 font-semibold">Trees (blocky, stylized)</span>
                  <span className="text-[9px] text-white/30">{treeInstances.length} placed</span>
                </div>

                {/* Active variant selector (used by Place Tree tool) */}
                <div className="space-y-1">
                  <span className="text-[9px] text-white/40">Active Variant (for Place Tree tool)</span>
                  <div className="flex gap-1">
                    {(['oak', 'birch', 'pine', 'cactus'] as const).map((v) => (
                      <button
                        key={v}
                        onClick={() => setActiveTreeVariant(v)}
                        className={`flex-1 text-[9px] px-1.5 py-1 rounded border transition-colors capitalize ${
                          activeTreeVariant === v
                            ? 'bg-green-500/20 text-green-400 border-green-500/30'
                            : 'bg-white/5 text-white/40 border-white/10 hover:bg-white/10'
                        }`}
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Bulk actions */}
                <div className="space-y-2 pt-2 border-t border-white/10">
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      onClick={() => scatterTrees(20)}
                      className="text-[9px] px-2 py-1.5 bg-green-500/20 hover:bg-green-500/30 rounded text-green-400 border border-green-500/20"
                    >
                      Scatter 20
                    </button>
                    <button
                      onClick={() => scatterTrees(50)}
                      className="text-[9px] px-2 py-1.5 bg-green-500/20 hover:bg-green-500/30 rounded text-green-400 border border-green-500/20"
                    >
                      Scatter 50
                    </button>
                  </div>
                  <button
                    onClick={() => clearTrees()}
                    className="w-full text-[9px] px-2 py-1.5 bg-red-500/15 hover:bg-red-500/25 rounded text-red-400 border border-red-500/20"
                  >
                    Clear All Trees
                  </button>
                </div>

                {/* Tree list */}
                {treeInstances.length > 0 && (
                  <div className="pt-2 border-t border-white/10 space-y-1 max-h-[200px] overflow-y-auto">
                    {treeInstances.slice(0, 50).map((t) => (
                      <div key={t.id} className="flex items-center gap-2 px-2 py-1.5 bg-white/5 rounded">
                        <TreeDeciduous className="w-3 h-3 text-green-400/60 shrink-0" />
                        <span className="text-[10px] text-white/70 flex-1 capitalize">{t.variant}</span>
                        <span className="text-[9px] text-white/30">
                          ({t.position.x.toFixed(1)}, {t.position.y.toFixed(1)}, {t.position.z.toFixed(1)})
                        </span>
                        <button
                          onClick={() => useStudioStore.getState().removeTree(t.id)}
                          className="text-white/30 hover:text-red-400 transition-colors"
                          title="Remove tree"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    {treeInstances.length > 50 && (
                      <div className="text-[9px] text-white/30 text-center py-1">
                        +{treeInstances.length - 50} more…
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </PopupCard>
      )}
    </div>
  );
}

// Reset Confirmation Dialog
function ResetConfirmDialog({ onClose }: { onClose: () => void }) {
  const { clearProject, addConsoleMessage, addBaseplate, addSpawnPoint } = useStudioStore();

  const handleReset = () => {
    clearProject();
    // Rebuild the baseplate and spawn point after clearing
    addBaseplate();
    addSpawnPoint();
    addConsoleMessage('info', 'Project reset. Baseplate and spawn point restored.');
    onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60">
      <div className="bg-[#1e293b] border border-white/10 rounded-lg shadow-2xl p-4 w-80 space-y-3">
        <div className="flex items-center gap-2">
          <Trash2 className="w-5 h-5 text-red-400" />
          <h3 className="text-sm font-semibold text-white/90">Reset Universe</h3>
        </div>
        <p className="text-xs text-white/60">Are you sure? This will <strong className="text-red-400">permanently delete</strong> all objects, terrain, universes, scripts, rules, variables, timers, joints, and physics settings in this universe. The editor will return to its default state with only a baseplate and spawn point. <strong className="text-red-400">This action cannot be undone.</strong></p>
        <div className="flex gap-2">
          <button onClick={handleReset} className="flex-1 text-[10px] px-2 py-2 bg-red-500/20 hover:bg-red-500/30 rounded text-red-400 font-semibold border border-red-500/20">
            Reset Project
          </button>
          <button onClick={onClose} className="flex-1 text-[10px] px-2 py-2 bg-white/5 hover:bg-white/10 rounded text-white/60 border border-white/10">
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Publish Dialog
function PublishDialog({ onClose }: { onClose: () => void }) {
  const { addConsoleMessage, editingPublishedGame, worldSettings } = useStudioStore();
  // v13.9: in an edit session (Inventory ▸ Edit) the dialog starts from the
  // published game's real values and clearly says it will UPDATE the game.
  const isEditSession = !!editingPublishedGame;
  const [name, setName] = useState(editingPublishedGame?.name || 'My Game');
  const [description, setDescription] = useState(editingPublishedGame?.description || '');
  // (user request) "Max Players" field in the publish dialog. 1 = singleplayer,
  // 2+ = multiplayer (the lobby Multi badge + filter read this).
  const [maxPlayers, setMaxPlayers] = useState<string>(() => {
    const v = Number(worldSettings?.maxPlayers);
    return Number.isFinite(v) && v >= 1 ? String(Math.min(100, Math.round(v))) : '10';
  });
  const [publishing, setPublishing] = useState(false);
  // v1.2.5: why the last attempt failed - shown here instead of a silent close
  const [publishError, setPublishError] = useState<string | null>(null);

  const handlePublish = async () => {
    if (publishing) return;
    setPublishing(true);
    setPublishError(null);
    // Use the WeildCreateStudio's onCreateGame callback via a custom event.
    // The studio's handlePublishEvent is async (it calls onCreateGame which
    // is a fetch). We listen for 'weildcreate-publish-done' to know when it
    // finished - this keeps the publishing spinner visible and the button
    // disabled for the entire duration of the network call, preventing
    // spam-clicks from creating duplicate games.
    let failedThisAttempt = false;
    const doneHandler = () => {
      setPublishing(false);
      window.removeEventListener('weildcreate-publish-done', doneHandler);
      window.removeEventListener('weildcreate-publish-failed', failedHandler);
      // After a failure the dialog stays open so the player can read why and try again.
      if (!failedThisAttempt) onClose();
    };
    // v1.2.5: the studio reports WHY it failed (database away, too big...)
    const failedHandler = (e: Event) => {
      failedThisAttempt = true;
      setPublishError((e as CustomEvent).detail?.message || 'Publishing failed. Please try again.');
    };
    window.addEventListener('weildcreate-publish-failed', failedHandler);
    window.addEventListener('weildcreate-publish-done', doneHandler);

    try {
      // v1.4: every published game is PUBLIC - the old Public/Private toggle
      // is gone. Private builds stay on the device (File > My Drafts).
      const event = new CustomEvent('weildcreate-publish', {
        detail: {
          name,
          description,
          isPublic: true,
          maxPlayers: Math.max(1, Math.min(100, Math.round(Number(maxPlayers) || 1))),
        },
      });
      window.dispatchEvent(event);
      addConsoleMessage('info', isEditSession ? `Updating "${name}"...` : `Publishing "${name}"...`);
      // Safety net: if the studio never emits 'publish-done' (e.g. component
      // unmounted mid-publish), clear the flag after 30 seconds so the user
      // isn't stuck with a forever-spinning button.
      setTimeout(() => {
        if (publishing) {
          setPublishing(false);
          window.removeEventListener('weildcreate-publish-done', doneHandler);
          window.removeEventListener('weildcreate-publish-failed', failedHandler);
          setPublishError('The server did not answer in time. Your work is safe on this device - please try again.');
          addConsoleMessage('warn', 'Publish timed out. Please try again.');
        }
      }, 30000);
    } catch (e: any) {
      addConsoleMessage('error', `Publish failed: ${e.message}`);
      setPublishing(false);
      window.removeEventListener('weildcreate-publish-done', doneHandler);
      onClose();
    }
  };

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-[#1e293b] border border-white/10 rounded-lg shadow-2xl p-4 w-80 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white/90">{isEditSession ? 'Update Published Game' : 'Publish Game'}</h3>
          <button onClick={onClose} className="text-white/40 hover:text-white"><X className="w-4 h-4" /></button>
        </div>
        {isEditSession && (
          <p className="text-[9px] text-indigo-300/80 bg-indigo-500/10 border border-indigo-500/20 rounded px-2 py-1.5">
            You are editing an existing game - publishing will update it (players keep the same game link).
          </p>
        )}
        <div className="space-y-1">
          <span className="text-[9px] text-white/40">Game Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className="w-full h-7 text-xs bg-white/5 border border-white/10 text-white px-2 rounded" />
        </div>
        <div className="space-y-1">
          <span className="text-[9px] text-white/40">Description</span>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} className="w-full h-16 text-xs bg-white/5 border border-white/10 text-white p-2 rounded resize-none" />
        </div>
        {/* (user request) "Max Players" field in the publish dialog. */}
        <div className="space-y-1">
          <span className="text-[9px] text-white/40">Max Players (1 = singleplayer)</span>
          <input
            type="number"
            min={1}
            max={100}
            value={maxPlayers}
            onChange={(e) => setMaxPlayers(e.target.value)}
            className="w-full h-7 text-xs bg-white/5 border border-white/10 text-white px-2 rounded"
            data-testid="wb-publish-max-players"
          />
        </div>
        <p className="text-[9px] text-white/40 bg-white/5 border border-white/10 rounded px-2 py-1.5">
          Published games are public, everyone can play them. To keep a build private, save it to your device instead (File &gt; My Drafts).
        </p>
        {publishError && (
          <p data-testid="wb-publish-error" className="text-[10px] text-red-300 bg-red-500/10 border border-red-500/30 rounded px-2 py-1.5">
            {publishError}
          </p>
        )}
        <div className="flex gap-2">
          <button onClick={handlePublish} disabled={publishing} className="flex-1 text-[10px] px-2 py-1.5 bg-indigo-500/20 hover:bg-indigo-500/30 rounded text-indigo-400 font-semibold border border-indigo-500/20 disabled:opacity-50">
            {publishing ? (isEditSession ? 'Updating...' : 'Publishing...') : (isEditSession ? 'Update Game' : 'Publish')}
          </button>
          <button onClick={onClose} className="text-[10px] px-2 py-1.5 bg-white/5 hover:bg-white/10 rounded text-white/40 border border-white/10">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

// Universes List (shown in File tab)
function UniversesList() {
  const { universes, currentUniverseId, switchUniverse, deleteUniverse, renameUniverse, addConsoleMessage } = useStudioStore();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  const universesList = useMemo(() => {
    const list: UniverseData[] = [];
    universes.forEach((u) => list.push(u));
    return list;
  }, [universes]);

  const handleSwitch = (universeId: string) => {
    if (universeId === currentUniverseId) return;
    switchUniverse(universeId);
    addConsoleMessage('info', `Switched to universe "${universes.get(universeId)?.name}"`);
  };

  const handleStartRename = (universeId: string) => {
    const universe = universes.get(universeId);
    if (!universe) return;
    setEditingId(universeId);
    setEditName(universe.name);
  };

  const handleFinishRename = () => {
    if (editingId && editName.trim()) {
      renameUniverse(editingId, editName.trim());
    }
    setEditingId(null);
  };

  const handleDelete = (universeId: string) => {
    if (universes.size <= 1) {
      addConsoleMessage('warn', 'Cannot delete the last universe');
      return;
    }
    if (universeId === currentUniverseId) {
      addConsoleMessage('warn', 'Cannot delete the active universe. Switch to another first.');
      return;
    }
    deleteUniverse(universeId);
    addConsoleMessage('info', `Universe deleted`);
  };

  return (
    <div className="flex flex-col gap-1 max-h-[64px] overflow-y-auto min-w-[140px]">
      {universesList.map((universe) => (
        <div
          key={universe.id}
          className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] cursor-pointer transition-colors ${
            universe.id === currentUniverseId
              ? 'bg-indigo-500/20 text-indigo-400 border border-indigo-500/30'
              : 'text-white/50 hover:text-white hover:bg-white/5 border border-transparent'
          }`}
          onClick={() => handleSwitch(universe.id)}
        >
          {editingId === universe.id ? (
            <div className="flex items-center gap-1 flex-1" onClick={(e) => e.stopPropagation()}>
              <input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleFinishRename(); if (e.key === 'Escape') setEditingId(null); }}
                className="flex-1 h-4 text-[10px] bg-white/5 border border-white/10 text-white px-1 rounded"
                autoFocus
              />
              <button onClick={handleFinishRename} className="text-green-400 hover:text-green-300"><Check className="w-3 h-3" /></button>
            </div>
          ) : (
            <>
              <span className="flex-1 truncate">{universe.name}</span>
              <button
                onClick={(e) => { e.stopPropagation(); handleStartRename(universe.id); }}
                className="text-white/20 hover:text-white/60"
                title="Rename"
              >
                <Pencil className="w-3 h-3" />
              </button>
              {universes.size > 1 && universe.id !== currentUniverseId && (
                <button
                  onClick={(e) => { e.stopPropagation(); handleDelete(universe.id); }}
                  className="text-white/20 hover:text-red-400"
                  title="Delete"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </>
          )}
        </div>
      ))}
    </div>
  );
}

// New Universe Dialog
function NewUniverseDialog({ onClose }: { onClose: () => void }) {
  const { addUniverse, addBaseplate, addSpawnPoint, addDefaultCharacterParts, addConsoleMessage, universes } = useStudioStore();
  const [name, setName] = useState('New Universe');

  const maxUniverses = 3;
  const canCreate = universes.size < maxUniverses;

  const handleCreate = () => {
    if (!canCreate) {
      addConsoleMessage('warn', `Maximum ${maxUniverses} universes allowed. Delete one first.`);
      return;
    }
    // Save current scene to its universe, then create a new empty universe
    addUniverse(name);
    // Add a baseplate and spawn point using the proper store functions
    addBaseplate();
    addSpawnPoint();
    // v1.1 (user request - Fix 5): character body parts also appear in a
    // new universe, so the avatar rig is immediately available for the
    // user to edit (was missing - the rig was only added on the very
    // first studio mount, never when switching universes).
    // v1.3: the CharacterRoot part is gone - only the body parts are added.
    addDefaultCharacterParts();
    addConsoleMessage('success', `New universe "${name}" created. Your previous scene has been saved.`);
    onClose();
  };

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-[#1e293b] border border-white/10 rounded-lg shadow-2xl p-4 w-72 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white/90">New Universe</h3>
          <button onClick={onClose} className="text-white/40 hover:text-white"><X className="w-4 h-4" /></button>
        </div>
        <div className="space-y-1">
          <span className="text-[9px] text-white/40">Universe Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className="w-full h-7 text-xs bg-white/5 border border-white/10 text-white px-2 rounded" disabled={!canCreate} />
        </div>
        {!canCreate ? (
          <p className="text-[9px] text-red-400/80">Maximum {maxUniverses} universes reached. Delete an existing universe to create a new one.</p>
        ) : (
          <p className="text-[9px] text-blue-400/70">Creates a new universe within your project ({universes.size}/{maxUniverses}). Your current scene will be saved and you can switch back to it anytime.</p>
        )}
        <div className="flex gap-2">
          <button onClick={handleCreate} disabled={!canCreate} className="flex-1 text-[10px] px-2 py-1.5 bg-violet-500/20 hover:bg-violet-500/30 rounded text-violet-400 font-semibold border border-violet-500/20 disabled:opacity-40 disabled:cursor-not-allowed">
            Create
          </button>
          <button onClick={onClose} className="text-[10px] px-2 py-1.5 bg-white/5 hover:bg-white/10 rounded text-white/40 border border-white/10">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

// v1.4: Local Drafts Dialog (on-device private games)
// Lists every draft saved on THIS device (IndexedDB). Drafts are private
// by design: plain local data that never touches a WeildBuild server.
// Load restores the world 1:1 into the editor.
// pass 26: Snap Unit input (empty-able, 0 = free)
function SnapUnitInput() {
  const gridSize = useStudioStore((s) => s.gridSize);
  const setGridSize = useStudioStore((s) => s.setGridSize);
  const [text, setText] = useState(String(gridSize));
  const [focused, setFocused] = useState(false);
  // While not editing, the field shows the store value directly (external
  // changes from loaded projects / presets appear live); `text` only
  // matters while the field is focused.

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '') {
      setGridSize(0); // empty = no snapping
    } else {
      const v = parseFloat(trimmed);
      setGridSize(Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0);
    }
  };

  return (
    <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-white/5 border border-white/10">
      <span className="text-[9px] text-white/40 uppercase tracking-wider">Snap Unit</span>
      <input
        type="text"
        inputMode="decimal"
        value={focused ? text : String(gridSize)}
        onChange={(e) => setText(e.target.value)}
        onFocus={() => { setFocused(true); setText(String(gridSize)); }}
        onBlur={() => { setFocused(false); commit(text); }}
        onKeyDown={(e) => { if (e.key === 'Enter') { commit(text); (e.target as HTMLInputElement).blur(); } }}
        className="w-16 h-6 px-1.5 text-[10px] bg-white/5 border border-white/10 focus:border-white/30 text-white rounded font-mono outline-none"
        title="How many studs each snap step is. 0 or empty = no snapping (hold G while dragging to invert)"
      />
      <span className="text-[9px] text-white/30">studs</span>
    </div>
  );
}

// pass 26: Editor settings (device-level)
// Auto-Save Interval drives the rotating AutoSave-1..5 snapshots; Dupe
// Offset is how far a duplicated/pasted object lands from its original.
function EditorSettingsSection() {
  const [settings, setSettings] = useState(loadEditorSettings);
  const [intervalText, setIntervalText] = useState(String(loadEditorSettings().autoSaveIntervalMin));
  const [dupeText, setDupeText] = useState(String(loadEditorSettings().dupeOffset));

  useEffect(() => {
    const on = () => setSettings(loadEditorSettings());
    window.addEventListener(EDITOR_SETTINGS_CHANGED, on);
    return () => window.removeEventListener(EDITOR_SETTINGS_CHANGED, on);
  }, []);

  const commitInterval = (raw: string) => {
    const trimmed = raw.trim();
    const next = saveEditorSettings({
      autoSaveIntervalMin: trimmed === '' ? 0 : Math.min(60, Math.max(0, parseFloat(trimmed) || 0)),
    });
    setIntervalText(String(next.autoSaveIntervalMin));
    setSettings(next);
  };

  const commitDupe = (raw: string) => {
    const trimmed = raw.trim();
    const next = saveEditorSettings({
      dupeOffset: trimmed === '' ? 0 : Math.min(50, Math.max(0, parseFloat(trimmed) || 0)),
    });
    setDupeText(String(next.dupeOffset));
    setSettings(next);
  };

  return (
    <SettingsSection title="Editor" defaultOpen>
      <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-white/5 border border-white/10">
        <Clock className="w-3.5 h-3.5 text-amber-400" />
        <span className="text-[9px] text-white/40 uppercase tracking-wider">Auto-Save Interval</span>
        <input
          type="text"
          inputMode="decimal"
          value={intervalText}
          onChange={(e) => setIntervalText(e.target.value)}
          onBlur={(e) => commitInterval(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') commitInterval((e.target as HTMLInputElement).value); }}
          className="w-14 h-6 px-1.5 text-[10px] bg-white/5 border border-white/10 focus:border-white/30 text-white rounded font-mono outline-none"
          title="Minutes between Auto-Saves (the 5 rotating AutoSave-1..5 slots). 0 turns auto-saving off."
        />
        <span className="text-[9px] text-white/30">min</span>
        <span className="text-[9px] text-white/25">{settings.autoSaveIntervalMin === 0 ? 'off' : 'rotating ×5'}</span>
      </div>
      <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-white/5 border border-white/10">
        <Files className="w-3.5 h-3.5 text-emerald-400" />
        <span className="text-[9px] text-white/40 uppercase tracking-wider">Dupe Offset</span>
        <input
          type="text"
          inputMode="decimal"
          value={dupeText}
          onChange={(e) => setDupeText(e.target.value)}
          onBlur={(e) => commitDupe(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') commitDupe((e.target as HTMLInputElement).value); }}
          className="w-14 h-6 px-1.5 text-[10px] bg-white/5 border border-white/10 focus:border-white/30 text-white rounded font-mono outline-none"
          title="How far (studs) a duplicated or pasted object lands from its original"
        />
        <span className="text-[9px] text-white/30">studs</span>
      </div>
    </SettingsSection>
  );
}

function LocalDraftsDialog({ onClose }: { onClose: () => void }) {
  const { addConsoleMessage } = useStudioStore();
  const [drafts, setDrafts] = useState<DraftMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const currentId = getCurrentDraftId();
  // pass 26: Save asks for a name (the user's "save a draft with a desired
  // name") and splits the list into My Saves (manual) and Auto-Saves (the
  // 5 rotating slots).
  const [saveName, setSaveName] = useState(() => {
    const s = useStudioStore.getState();
    const universeName = s.currentUniverseId
      ? (s.universes.get(s.currentUniverseId)?.name || '')
      : '';
    return (s.editingPublishedGame?.name || universeName || 'My Game').slice(0, 60);
  });
  const [savingDraft, setSavingDraft] = useState(false);

  const handleSaveNamed = async () => {
    if (savingDraft) return;
    setSavingDraft(true);
    try {
      const s = useStudioStore.getState();
      const name = (saveName || '').trim() || 'My Game';
      const meta = await saveLocalDraft({
        id: getCurrentDraftId(),
        name,
        description: s.editingPublishedGame?.description || '',
      });
      addConsoleMessage('success', `Draft "${meta.name}" saved on this device (${meta.objectCount} objects, ${(meta.bytesLen / 1024).toFixed(1)} KB).`);
      await refresh();
    } catch (e: any) {
      addConsoleMessage('error', `Draft save failed: ${e?.message || e}`);
    }
    setSavingDraft(false);
  };

  const mySaves = drafts.filter((d) => !isAutoDraftId(d.id));
  const autoSaves = drafts.filter((d) => isAutoDraftId(d.id)).sort((a, b) => {
    // Auto-Saves read in slot order: AutoSave-1, -2, ... (the rotation).
    const slot = (m: DraftMeta) => parseInt((/^wb-autosave-(\d)$/.exec(m.id)?.[1] || '9'), 10);
    return slot(a) - slot(b);
  });

  // `loading` starts true and flips false after the initial mount load
  // below (state is only set from the promise continuation, never
  // synchronously inside the effect body). Later refreshes (after
  // delete/rename, from event handlers) reuse `refresh` and just swap the
  // list - local IndexedDB reads are fast enough to not need a spinner.
  const refresh = async () => {
    setDrafts(await listLocalDrafts());
    setLoading(false);
  };

  useEffect(() => {
    let cancelled = false;
    listLocalDrafts().then((list) => {
      if (cancelled) return;
      setDrafts(list);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const handleLoad = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    try {
      const meta = await loadLocalDraft(id);
      addConsoleMessage('success', `Loaded draft "${meta.name}" (${meta.objectCount} objects) from this device.`);
      onClose();
    } catch (e: any) {
      addConsoleMessage('error', e?.message || 'Could not load that draft.');
    }
    setBusyId(null);
  };

  const handleDelete = async (id: string, name: string) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await deleteLocalDraft(id);
      addConsoleMessage('info', `Deleted draft "${name}" from this device.`);
      await refresh();
    } catch (e: any) {
      addConsoleMessage('error', e?.message || 'Could not delete that draft.');
    }
    setBusyId(null);
  };

  const handleRename = async (id: string) => {
    if (!renameText.trim()) { setRenamingId(null); return; }
    await renameLocalDraft(id, renameText.trim());
    setRenamingId(null);
    await refresh();
  };

  const fmtTime = (ts: number) => {
    const d = new Date(ts);
    const sameDay = new Date().toDateString() === d.toDateString();
    return sameDay
      ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  };

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-[#1e293b] border border-white/10 rounded-lg shadow-2xl p-4 w-[460px] max-h-[70vh] flex flex-col space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-white/90">My Drafts</h3>
          </div>
          <button onClick={onClose} className="text-white/40 hover:text-white"><X className="w-4 h-4" /></button>
        </div>
        <p className="text-[9px] text-white/35 leading-relaxed">
          Drafts live in this browser only (saved on this device, never uploaded). Publish from the File tab to share a game with everyone.
        </p>
        {/* pass 26: save a draft with the name you choose. */}
        <div className="flex items-center gap-1.5">
          <input
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveNamed(); }}
            maxLength={60}
            className="flex-1 h-8 px-2.5 text-xs bg-white/5 border border-white/10 focus:border-emerald-500/40 text-white rounded outline-none"
            placeholder="Draft name..."
          />
          <button
            onClick={() => void handleSaveNamed()}
            disabled={savingDraft}
            className="flex items-center justify-center gap-1.5 px-3 h-8 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/25 text-[11px] font-semibold transition-colors disabled:opacity-50"
            title="Save the current world as a draft on this device"
          >
            <Save className="w-3.5 h-3.5" /> {savingDraft ? 'Saving...' : 'Save Draft'}
          </button>
        </div>
        {loading ? (
          <div className="py-6 text-center text-[10px] text-white/30">Loading drafts...</div>
        ) : drafts.length === 0 ? (
          <div className="py-6 text-center">
            <Laptop className="w-6 h-6 text-white/10 mx-auto mb-1" />
            <p className="text-[10px] text-white/25">No drafts on this device yet</p>
            <p className="text-[10px] text-white/20">Save one with the button above</p>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto studio-panel space-y-1 pr-1">
            <div className="flex items-center gap-1.5 pt-1 pb-0.5">
              <span className="text-[10px] font-bold text-white/60 uppercase tracking-wider">My Saves</span>
              <span className="text-[9px] text-white/25">{mySaves.length}</span>
            </div>
            {mySaves.map((d) => (
              <div key={d.id}
                className={`flex items-center gap-2 px-2 py-1.5 rounded border transition-colors ${d.id === currentId ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-white/[0.03] border-white/5 hover:bg-white/5'}`}
              >
                <HardDrive className="w-3.5 h-3.5 text-emerald-400/60 shrink-0" />
                {renamingId === d.id ? (
                  <input
                    autoFocus
                    value={renameText}
                    onChange={(e) => setRenameText(e.target.value)}
                    onBlur={() => void handleRename(d.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void handleRename(d.id); if (e.key === 'Escape') setRenamingId(null); }}
                    className="flex-1 h-6 text-xs bg-white/10 border border-white/20 text-white px-1.5 rounded"
                  />
                ) : (
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-white/80 truncate">{d.name}</span>
                      {d.id === currentId && <span className="text-[8px] text-emerald-400/80 shrink-0">open</span>}
                    </div>
                    <span className="text-[9px] text-white/30">{d.objectCount} objects, {(d.bytesLen / 1024).toFixed(1)} KB, {fmtTime(d.updatedAt)}</span>
                  </div>
                )}
                <div className="flex items-center gap-1 shrink-0">
                  <button onClick={() => { setRenamingId(d.id); setRenameText(d.name); }}
                    className="text-white/30 hover:text-white/70 transition-colors" title="Rename">
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button onClick={() => void handleDelete(d.id, d.name)} disabled={busyId === d.id}
                    className="text-white/30 hover:text-red-400 transition-colors disabled:opacity-40" title="Delete from this device">
                    <Trash2 className="w-3 h-3" />
                  </button>
                  <button onClick={() => void handleLoad(d.id)} disabled={busyId === d.id}
                    className="text-[9px] px-2 py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400 border border-emerald-500/20 transition-colors disabled:opacity-40">
                    {busyId === d.id ? '...' : 'Load'}
                  </button>
                </div>
              </div>
            ))}
            <div className="flex items-center gap-1.5 pt-2 pb-0.5">
              <span className="text-[10px] font-bold text-amber-300/70 uppercase tracking-wider">Auto-Saves</span>
              <span className="text-[9px] text-white/25">{autoSaves.length}/5</span>
            </div>
            <p className="text-[9px] text-white/25 leading-snug pb-1">
              A rotating snapshot every auto-save interval (max 5, then they overwrite the oldest). Loading one never overwrites the slot it came from.
            </p>
            {autoSaves.length === 0 && (
              <p className="text-[10px] text-white/20 pl-1">No auto-saves yet</p>
            )}
            {autoSaves.map((d) => (
              <div key={d.id}
                className={`flex items-center gap-2 px-2 py-1.5 rounded border transition-colors ${d.id === currentId ? 'bg-amber-500/10 border-amber-500/30' : 'bg-white/[0.03] border-white/5 hover:bg-white/5'}`}
              >
                <Clock className="w-3.5 h-3.5 text-amber-400/60 shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-white/80 truncate">{d.name}</span>
                  </div>
                  <span className="text-[9px] text-white/30">{d.objectCount} objects, {(d.bytesLen / 1024).toFixed(1)} KB, {fmtTime(d.updatedAt)}</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button onClick={() => void handleDelete(d.id, d.name)} disabled={busyId === d.id}
                    className="text-white/30 hover:text-red-400 transition-colors disabled:opacity-40" title="Delete from this device">
                    <Trash2 className="w-3 h-3" />
                  </button>
                  <button onClick={() => void handleLoad(d.id)} disabled={busyId === d.id}
                    className="text-[9px] px-2 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 border border-amber-500/20 transition-colors disabled:opacity-40">
                    {busyId === d.id ? '...' : 'Load'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <button onClick={onClose} className="text-[10px] px-2 py-1.5 bg-white/5 hover:bg-white/10 rounded text-white/50 border border-white/10">
          Close
        </button>
      </div>
    </div>
  );
}

// Published Games Dialog (v1.3: fully revamped, user request)
//
// The old dialog was a plain list with a "Load" button per row. It now has
// the fun candy UI style and shows your games as CARDS (same look as the
// home tab's game cards: thumbnail, name, plays) - but with EDIT and DELETE
// buttons instead of Play:
//   • Edit   = loads the full studio state AND opens an edit session
//              (setEditingPublishedGame), so Save/Publish UPDATES the game
//              instead of creating a copy.
//   • Delete = DELETE /games?id=... (inline confirm), then the card
//              disappears from the list.
function LoadPublishedDialog({ onClose }: { onClose: () => void }) {
  const { addConsoleMessage, loadProject, setEditingPublishedGame } = useStudioStore();
  const { user } = useAuth();
  const [games, setGames] = useState<any[]>([]);
  const [loadingGames, setLoadingGames] = useState(true);
  const [manualId, setManualId] = useState('');
  // Track which game ID is currently being loaded (string) or null.
  // Using the game ID instead of a boolean lets us disable ONLY the card
  // being loaded while keeping other cards clickable.
  const [loadingGame, setLoadingGame] = useState<string | null>(null);
  // Which card is showing its inline delete confirmation.
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  // Which game is currently being deleted (spinner state).
  const [deletingGame, setDeletingGame] = useState<string | null>(null);

  const fetchGames = useCallback(async () => {
    try {
      // v13.8 FIX: this used to be a RELATIVE fetch('/api/games') - in the
      // desktop app there is no local server, so it always failed with
      // "Failed to fetch" and published games could never be loaded.
      // apiFetch targets the real Main Server (and sends the session token).
      const data = await apiFetch('/games');
      const allGames = Array.isArray(data) ? data : [];
      // Filter to current user's games only
      const myGames = user ? allGames.filter((g: any) => g.creator === user.username) : [];
      setGames(myGames);
    } catch (e: any) {
      addConsoleMessage('error', `Failed to fetch games: ${e.message}`);
    }
    setLoadingGames(false);
  }, [user, addConsoleMessage]);

  useEffect(() => {
    fetchGames();
  }, [fetchGames]);

  const handleEditGame = async (gameId: string) => {
    if (loadingGame) return;  // already loading - prevent spam-clicks
    setConfirmingDelete(null);
    setLoadingGame(gameId);
    try {
      const game = await apiFetch(`/games?id=${gameId}`);

      // PRIMARY PATH: full studio state (1:1 restore)
      // v2.0: games ship their world as PLAIN studioState JSON; older
      // v1.x rows (encrypted world_b64 blobs) are decrypted by the
      // decodeGameWorld fallback. The studioState snapshot is the SINGLE
      // source of truth - it captures every object (including character
      // parts + baseplate), all joints, world settings, terrain,
      // WeildCode rules, etc. Using restoreStudioState here means the
      // editor reloads EXACTLY what was saved when the game was published.
      const studioState = await decodeGameWorld(game);
      if (studioState) {
        restoreStudioState(studioState);
        const objCount = studioState.objects.length;
        // v1.3: open an EDIT SESSION so the floating Save button and
        // Publish UPDATE this game instead of creating a new copy.
        setEditingPublishedGame({
          id: game.id || gameId,
          name: game.name || 'Untitled Game',
          description: game.description || '',
          isPublic: game.public !== false,
        });
        addConsoleMessage('success', `Editing "${game.name || gameId}" (${objCount} objects). Save will UPDATE this game.`);
        setLoadingGame(null);
        onClose();
        return;
      }

      // LEGACY FALLBACK: primitives only (pre-studioState games)
      // Old games saved before the studioState fix only have a downgraded
      // `primitives` array. We can't recover character parts, baseplate flag,
      // joints, terrain, or WeildCode rules from this - only basic geometry.
      // We still explicitly skip 'player' shape_type primitives because
      // the legacy converter cannot reconstruct the Player folder structure.
      if (game.primitives) {
        const studioObjects: any[] = [];
        for (const prim of game.primitives) {
          if (prim.shape_type === 'player') continue;
          const color = Array.isArray(prim.color) && prim.color.length >= 3
            ? `#${Math.round(prim.color[0] * 255).toString(16).padStart(2, '0')}${Math.round(prim.color[1] * 255).toString(16).padStart(2, '0')}${Math.round(prim.color[2] * 255).toString(16).padStart(2, '0')}`
            : '#4a90d9';
          studioObjects.push({
            id: prim.id || `obj_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
            name: prim.name || 'Part',
            type: ({ block: 'Block', sphere: 'Sphere', wedge: 'Wedge', cylinder: 'Cylinder' } as any)[prim.shape_type] || 'Block',
            position: { x: prim.position?.[0] ?? 0, y: prim.position?.[1] ?? 0, z: prim.position?.[2] ?? 0 },
            size: { x: prim.size?.[0] ?? 4, y: prim.size?.[1] ?? 1, z: prim.size?.[2] ?? 4 },
            rotation: { x: prim.rotation?.[0] ?? 0, y: prim.rotation?.[1] ?? 0, z: prim.rotation?.[2] ?? 0 },
            color,
            material: ({ plastic: 'Plastic', neon: 'Neon', wood: 'Wood', metal: 'Metal', grass: 'Grass', sand: 'Sand', ice: 'Ice', slate: 'Slate' } as any)[prim.material || 'plastic'] || 'Plastic',
            transparency: prim.transparency ?? 0,
            reflectance: prim.reflectance ?? 0,
            anchored: prim.anchored ?? true,
            canCollide: true,
            friction: 0.5,
            elasticity: 0.2,
            density: 1.0,
            children: [],
            parentId: null,
            bodyMovers: [],
            effects: [],
            isSpawnPoint: prim.shape_type === 'spawn_point',
          });
        }
        loadProject({ objects: studioObjects });
        setEditingPublishedGame({
          id: game.id || gameId,
          name: game.name || 'Untitled Game',
          description: game.description || '',
          isPublic: game.public !== false,
        });
        addConsoleMessage('warn', `Editing legacy game "${game.name || gameId}" (basic parts only). Re-publish to capture the full state.`);
      } else {
        addConsoleMessage('warn', 'Game has no objects');
      }
    } catch (e: any) {
      addConsoleMessage('error', `Failed to load game: ${e.message}`);
    }
    setLoadingGame(null);
    onClose();
  };

  const handleDeleteGame = async (game: any) => {
    if (deletingGame) return;
    setDeletingGame(game.id);
    try {
      await apiFetch(`/games?id=${encodeURIComponent(game.id)}`, { method: 'DELETE' });
      setGames((prev) => prev.filter((g) => g.id !== game.id));
      // v6.4: keep the GLOBAL games store in sync too - the Home tab
      // renders from it, and this dialog used to update only its own local
      // list, so a game deleted here kept showing on Home until a full
      // page refresh (user report).
      try {
        useGames.setState((s) => ({
          games: s.games.filter((g) => g.id !== game.id),
          currentGame: s.currentGame?.id === game.id ? null : s.currentGame,
        }));
      } catch { /* the local list above already updated */ }
      addConsoleMessage('success', `Deleted published game "${game.name || game.id}"`);
      setConfirmingDelete(null);
    } catch (e: any) {
      addConsoleMessage('error', `Failed to delete game: ${e.message}`);
    }
    setDeletingGame(null);
  };

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/60 p-3">
      <div
        className="w-[min(740px,96vw)] max-h-[88vh] flex flex-col rounded-2xl overflow-hidden border-[3px] border-[#1a1a1a] shadow-[0_6px_0_#1a1a1a,0_16px_40px_rgba(0,0,0,.5)]"
        style={{ background: 'linear-gradient(180deg, #1c1747 0%, #14102f 100%)' }}
      >
        {/* Sticker header */}
        <div
          className="flex items-center justify-between px-4 py-3 border-b-[2.5px] border-[#1a1a1a]"
          style={{ background: 'linear-gradient(180deg, #2a2363 0%, #1c1747 100%)' }}
        >
          <div className="flex items-center gap-2.5">
            <Globe className="w-5 h-5 text-[#f0ad4e]" />
            <h3
              className="text-lg font-extrabold text-[#f0ad4e] tracking-wide"
              style={{ fontFamily: 'var(--font-display)', textShadow: '0 2px 0 #1a1a1a' }}
            >
              Your Published Games
            </h3>
            <span className="wb-tag wb-tag-pink">{games.length} game{games.length !== 1 ? 's' : ''}</span>
          </div>
          <button
            onClick={() => { playClickSound(); onClose(); }}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-white/70 hover:text-white bg-white/10 hover:bg-white/20 border-2 border-[#1a1a1a] shadow-[0_2px_0_#1a1a1a] transition-all active:translate-y-0.5"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Game cards grid (same card look as the home tab, Edit + Delete instead of Play) */}
        <div className="flex-1 overflow-y-auto p-4 min-h-0 studio-panel">
          {loadingGames ? (
            <div className="flex flex-col items-center justify-center py-12 gap-3">
              <div className="w-9 h-9 rounded-full border-4 border-white/15 border-t-[#f0ad4e] animate-spin" />
              <p className="text-xs text-white/40 font-bold">Loading your games...</p>
            </div>
          ) : games.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 gap-2 text-center">
              <Globe className="w-10 h-10 text-white/15" />
              <p className="text-sm text-white/50 font-bold">No published games yet.</p>
              <p className="text-xs text-white/30 font-semibold">Publish a game from the File tab first!</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {games.map((game: any, i: number) => {
                const isLoading = loadingGame === game.id;
                const isDeleting = deletingGame === game.id;
                const isConfirming = confirmingDelete === game.id;
                return (
                  <div
                    key={game.id}
                    className={`rounded-xl overflow-hidden border-[2.5px] border-[#1a1a1a] bg-[#181233] shadow-[0_3px_0_#1a1a1a] flex flex-col transition-opacity ${isLoading || isDeleting ? 'opacity-60' : ''}`}
                  >
                    {/* Thumbnail header (same style as the home tab cards) */}
                    <div className={`h-28 relative flex items-center justify-center overflow-hidden border-b-[2.5px] border-[#1a1a1a] wb-thumb-${(i % 6) + 1}`}>
                      {game.thumbnail ? (
                        <img
                          src={game.thumbnail}
                          alt={game.name}
                          className="absolute inset-0 w-full h-full object-cover"
                          onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                        />
                      ) : (
                        <Gamepad2 className="w-9 h-9 text-white/70 drop-shadow-[0_2px_0_rgba(36,30,99,0.4)]" />
                      )}
                      {isLoading && (
                        <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                          <div className="w-7 h-7 rounded-full border-4 border-white/20 border-t-[#f0ad4e] animate-spin" />
                        </div>
                      )}
                      {isDeleting && (
                        <div className="absolute inset-0 bg-[#dc3545]/40 flex items-center justify-center">
                          <div className="w-7 h-7 rounded-full border-4 border-white/30 border-t-white animate-spin" />
                        </div>
                      )}
                    </div>
                    {/* Body: name, plays, actions */}
                    <div className="p-2.5 flex-1 flex flex-col">
                      <h4 className="font-extrabold text-sm text-white truncate" style={{ fontFamily: 'var(--font-display)' }}>
                        {game.name || 'Untitled'}
                      </h4>
                      <p className="text-[10px] text-white/35 font-semibold mt-0.5 truncate">{game.description || 'No description'}</p>
                      <p className="text-[10px] text-white/45 font-semibold mt-1.5 flex items-center gap-1">
                        <Eye className="w-3 h-3" /> {game.plays || 0} plays
                      </p>

                      {isConfirming ? (
                        /* Inline delete confirmation (replaces the buttons) */
                        <div className="mt-2 rounded-lg border-2 border-[#dc3545]/50 bg-[#dc3545]/10 p-2">
                          <p className="text-[10px] font-bold text-[#ff9a8a] text-center leading-tight">Delete this game forever?</p>
                          <div className="grid grid-cols-2 gap-1.5 mt-1.5">
                            <button
                              onClick={() => { playClickSound(); handleDeleteGame(game); }}
                              disabled={!!deletingGame}
                              className="h-7 rounded-lg text-[10px] font-extrabold text-white border-2 border-[#1a1a1a] shadow-[0_2px_0_#1a1a1a] transition-all active:translate-y-0.5 disabled:opacity-50"
                              style={{ background: 'linear-gradient(180deg, #ff9a8a 0%, #dc3545 100%)' }}
                            >
                              Yes, delete
                            </button>
                            <button
                              onClick={() => { playClickSound(); setConfirmingDelete(null); }}
                              disabled={!!deletingGame}
                              className="h-7 rounded-lg text-[10px] font-extrabold text-white/80 bg-white/10 hover:bg-white/20 border-2 border-[#1a1a1a] shadow-[0_2px_0_#1a1a1a] transition-all active:translate-y-0.5 disabled:opacity-50"
                            >
                              No, keep it
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-2 grid grid-cols-2 gap-1.5">
                          <button
                            onClick={() => { playClickSound(); handleEditGame(game.id); }}
                            disabled={!!loadingGame || !!deletingGame}
                            className="h-7 rounded-lg text-[10px] font-extrabold text-[#0c3a1e] border-2 border-[#1a1a1a] shadow-[0_2px_0_#1a1a1a] transition-all active:translate-y-0.5 flex items-center justify-center gap-1 disabled:opacity-50"
                            style={{ background: 'linear-gradient(180deg, #6ff09a 0%, #28a745 100%)' }}
                            title="Open this game in the editor. Save will UPDATE it"
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                          <button
                            onClick={() => { playClickSound(); setConfirmingDelete(game.id); }}
                            disabled={!!loadingGame || !!deletingGame}
                            className="h-7 rounded-lg text-[10px] font-extrabold text-white border-2 border-[#1a1a1a] shadow-[0_2px_0_#1a1a1a] transition-all active:translate-y-0.5 flex items-center justify-center gap-1 disabled:opacity-50"
                            style={{ background: 'linear-gradient(180deg, #ff9a8a 0%, #dc3545 100%)' }}
                            title="Permanently delete this game"
                          >
                            <Trash2 className="w-3 h-3" /> Delete
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer: manual Game ID fallback + close */}
        <div className="px-4 py-3 border-t-[2.5px] border-[#1a1a1a] bg-[#3c3f41] flex items-center gap-2">
          <span className="text-[10px] text-white/40 font-bold shrink-0">Game ID:</span>
          <input
            value={manualId}
            onChange={(e) => setManualId(e.target.value)}
            placeholder="Paste a Game ID to edit..."
            className="flex-1 h-8 text-xs bg-[#1a1a1a] border-2 border-[#2a2363] focus:border-[#4a86e8] text-white px-2.5 rounded-lg font-semibold outline-none min-w-0"
          />
          <button
            onClick={() => { playClickSound(); handleEditGame(manualId.trim()); }}
            disabled={!!loadingGame || !manualId.trim()}
            className="h-8 px-3 rounded-lg text-[10px] font-extrabold text-[#0c3a1e] border-2 border-[#1a1a1a] shadow-[0_2px_0_#1a1a1a] transition-all active:translate-y-0.5 disabled:opacity-50"
            style={{ background: 'linear-gradient(180deg, #6ff09a 0%, #28a745 100%)' }}
          >
            {loadingGame ? 'Loading...' : 'Edit'}
          </button>
          <button
            onClick={() => { playClickSound(); onClose(); }}
            className="h-8 px-3 rounded-lg text-[10px] font-extrabold text-white bg-white/10 hover:bg-white/20 border-2 border-[#1a1a1a] shadow-[0_2px_0_#1a1a1a] transition-all active:translate-y-0.5"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

// Main Ribbon Toolbar

export function RibbonToolbar() {
  const {
    activeTool, setActiveTool, activeTab, setActiveTab,
    addPart, duplicateSelected, deleteSelected, groupSelected, ungroupSelected,
    selectedIds, playState,
    snapToGrid, setSnapToGrid, addConsoleMessage, objects,
    physicsSettings, setPhysicsSettings, terrainSettings, setTerrainSettings,
    setShowTerrain, groupModeIds, setGroupModeIds, unionModeIds, setUnionModeIds, clearSelection,
    copySelected, cutSelected, pasteClipboard, clipboard,
    simulationState,
    showExplorer, setShowExplorer, showProperties, setShowProperties, showOutput, setShowOutput,
    showAxisGizmo, setShowAxisGizmo, showCharacterPreview, setShowCharacterPreview,
    // v1.1: gridSize + setter, used by the new snap-unit slider in the
    // Settings tab. (Was previously only changed programmatically - the
    // user wanted a slider so the snap step can be 0.25, 0.5, 1, 2 or 5.)
    gridSize, setGridSize,
    stopPlayMode, startPlayMode, startTestPlayMode, startSimulationMode, stopSimulationMode,
    // Terrain v2 hooks
    terrainConfig, setTerrainConfig, brushSettings, setBrushSettings,
    brushPaintColor, setBrushPaintColor,
    terrainLayers, updateTerrainLayer, addTerrainLayer, removeTerrainLayer,
  } = useStudioStore();

  const { showTerrain: isTerrainShown } = useStudioStore();

  // v1.1 (user request): publish/published buttons are disabled for guests
  // with a friendly hint. The guest guard already lives in WeildCreateStudio's
  // handlePublishEvent (it bails with a console message), but the user
  // wouldn't see that until AFTER clicking Publish and filling the form.
  // Disabling the buttons up front is the friendlier path the user asked for.
  const { user: studioUser } = useAuth();
  const isGuest = !!(studioUser as any)?.is_guest;
  const guestPublishHint = "Create an account to publish games!";

  const anchoredCount = useMemo(() => {
    if (selectedIds.length === 0) return false;
    return selectedIds.every(id => {
      const obj = objects.get(id);
      return obj && 'anchored' in obj && obj.anchored;
    });
  }, [selectedIds, objects]);

  // Mutual-exclusion popup state
  const [activePopup, setActivePopup] = useState<string | null>(null);
  const materialTriggerRef = useRef<HTMLDivElement>(null);
  const colorTriggerRef = useRef<HTMLDivElement>(null);

  const openPopup = useCallback((name: string) => {
    setActivePopup((prev) => prev === name ? null : name);
  }, []);

  const closePopup = useCallback(() => {
    setActivePopup(null);
  }, []);

  // Escape key to close any open popup
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activePopup) {
        closePopup();
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [activePopup, closePopup]);

  // v13.7: Esc exits the editor
  // v1.0: the Esc-exits-the-editor confirmation dialog was removed - Esc
  // is now reserved for the studio tools (canceling block placement,
  // closing popups, leaving group mode), so nothing opens that dialog
  // anymore. Leaving the studio happens through the Exit button in the
  // floating bar (WeildCreateStudio), which runs the same clean shutdown.

  // v1.1 (user request): hold G to invert snapping while dragging
  // Track whether the mouse button is currently held down. When it is,
  // G-press should INVERT snapping (not toggle Group mode). When it
  // isn't, G-press keeps its old meaning (enter / confirm Group mode).
  // The keyup handler clears snapInvert regardless - it's a transient
  // modifier, never a sticky state.
  const mouseDownRef = useRef(false);
  useEffect(() => {
    const onDown = (e: PointerEvent | MouseEvent) => {
      if (e.button === 0) mouseDownRef.current = true;
    };
    const onUp = (e: PointerEvent | MouseEvent) => {
      if (e.button === 0) mouseDownRef.current = false;
      // v1.1: any mouseup also clears snapInvert (safety in case the keyup
      // fired before the mouseup - the drag was the only thing making it
      // meaningful anyway).
      useStudioStore.getState().setSnapInvert(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't capture shortcuts when typing in inputs
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      // v13.7: Esc during Test Play / Simulation stops it (like closing a
      // game). Everything else about play mode keeps its keys (WASD etc).
      if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const s = useStudioStore.getState();
        if (s.playState.isPlaying) {
          weildCodeEngine.stop(); weluRuntime.stop(); playerInventory.stop();
          s.stopPlayMode();
          addConsoleMessage('info', 'Stopped test play (Esc). State restored.');
          return;
        }
        if (s.simulationState.isSimulating) {
          s.stopSimulationMode();
          addConsoleMessage('info', 'Simulation stopped (Esc). State restored.');
          return;
        }
      }

      if (playState.isPlaying) return; // Don't intercept during play mode

      const ctrl = e.ctrlKey || e.metaKey;

      // v1.1 (user request): Undo / Redo keyboard shortcuts
      // Ctrl+Z = undo. Ctrl+Y OR Ctrl+Shift+Z = redo (both common
      // conventions). Disabled during play mode (already returned above).
      if (ctrl && !e.altKey && (e.key === 'z' || e.key === 'Z' || e.key === 'y' || e.key === 'Y')) {
        const s = useStudioStore.getState();
        if (e.shiftKey || e.key === 'y' || e.key === 'Y') {
          if (s.redoStack.length > 0) {
            e.preventDefault();
            s.redo();
            addConsoleMessage('info', 'Redo');
          }
        } else {
          if (s.undoStack.length > 0) {
            e.preventDefault();
            s.undo();
            addConsoleMessage('info', 'Undo');
          }
        }
        return;
      }

      // Clipboard shortcuts
      if (ctrl && e.key === 'c') { e.preventDefault(); copySelected(); return; }
      if (ctrl && e.key === 'x') { e.preventDefault(); cutSelected(); return; }
      if (ctrl && e.key === 'v') { e.preventDefault(); pasteClipboard(); return; }
      if (ctrl && e.key === 'd') { e.preventDefault(); duplicateSelected(); return; }

      // Delete - handles both regular parts AND trees/water bodies (selected via explorer)
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.length > 0) {
          e.preventDefault();
          // Check if any selected IDs are tree or water body entries (prefixed)
          let deletedSomething = false;
          selectedIds.forEach((id) => {
            if (id.startsWith('tree_')) {
              useStudioStore.getState().removeTree(id.slice(5));
              deletedSomething = true;
            } else if (id.startsWith('water_')) {
              useStudioStore.getState().removeWaterBody(id.slice(6));
              deletedSomething = true;
            }
          });
          // Also delete any regular parts
          const partIds = selectedIds.filter(id => !id.startsWith('tree_') && !id.startsWith('water_'));
          if (partIds.length > 0) {
            deleteSelected();
            deletedSomething = true;
          }
          if (deletedSomething) {
            useStudioStore.getState().clearSelection();
          }
        }
        return;
      }

      // Tool shortcuts (only when no modifier)
      if (!ctrl) {
        // Escape: first cancel placement mode + Group/Union multi-select
        // modes, then close popups. v1.0: Esc NO LONGER exits the editor -
        // it is reserved for the tools (the placement hint literally says
        // "Esc to cancel"). Leaving the studio happens via the Exit button.
        if (e.key === 'Escape') {
          const s = useStudioStore.getState();
          if (s.pendingPlacement) {
            s.cancelPlacement();
            return;
          }
          if (s.activeTool === 'Group' || s.activeTool === 'Union') {
            s.setActiveTool('Select');
            s.setGroupModeIds([]);
            s.setUnionModeIds([]);
            addConsoleMessage('info', 'Multi-select cancelled');
            return;
          }
          if (activePopup) {
            closePopup();
            return;
          }
          // Nothing to cancel - Esc simply does nothing now.
          return;
        }
        // Enter: confirm Group/Union multi-select modes
        if (e.key === 'Enter') {
          const s = useStudioStore.getState();
          if (s.activeTool === 'Group' && s.groupModeIds.length >= 2) {
            // Re-run the Group click to confirm (it's already in Group mode)
            // Use a microtask to avoid React state batching issues with the keydown handler.
            handleGroupClick();
            e.preventDefault();
            return;
          }
          if (s.activeTool === 'Union' && s.unionModeIds.length >= 2) {
            handleUnionClick();
            e.preventDefault();
            return;
          }
        }
        if (e.key === 'q') { setActiveTool('Select'); clearSelection(); return; }
        if (e.key === 'e') { setActiveTool('Move'); return; }
        if (e.key === 'r') { setActiveTool('Rotate'); return; }
        if (e.key === 's' && !ctrl) { setActiveTool('Scale'); return; }
        // v1.2 (user request): G is PURELY a snap-invert modifier now. It
        // no longer toggles Group mode (group is reachable via the Group
        // button in the Model tab, or the existing keyboard shortcut was
        // removed because the user found the dual behavior confusing).
        // Holding G during a drag inverts the snap setting for that drag
        // only; releasing G restores normal snapping. When NOT dragging,
        // pressing G does nothing.
        if (e.key === 'g' || e.key === 'G') {
          useStudioStore.getState().setSnapInvert(true);
          return;
        }
        if (e.key === 'u') { handleUnionClick(); return; }
        if (e.key === 'f') {
          // v13.6: F to Focus - the old handler only printed a console message
          // and never touched the camera. Now it frames the selected object
          // (see CameraFocusHandler in Viewport3D).
          if (selectedIds.length > 0) {
            const obj = objects.get(selectedIds[0]);
            if (obj && 'position' in obj) {
              useStudioStore.getState().requestCameraFocus(selectedIds[0]);
              addConsoleMessage('info', `Focused on ${'name' in obj ? obj.name : 'object'}`);
            }
          }
          return;
        }
        // v13.6: pressing Alt alone deselects the current selection
        if (e.key === 'Alt' && !ctrl && !e.shiftKey && !e.metaKey && !e.repeat) {
          if (selectedIds.length > 0) {
            e.preventDefault(); // keep the browser/Tauri menu bar out of it
            clearSelection();
          }
          return;
        }
      }
    };

    // v1.1: clear snapInvert on G keyup. Also clear on window blur (in case
    // the user alt-tabs while holding G).
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'g' || e.key === 'G') {
        useStudioStore.getState().setSnapInvert(false);
      }
    };
    const handleBlur = () => {
      useStudioStore.getState().setSnapInvert(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [copySelected, cutSelected, pasteClipboard, duplicateSelected, deleteSelected, selectedIds, objects, playState.isPlaying, clearSelection, setActiveTool, addConsoleMessage, closePopup, groupModeIds, unionModeIds, activeTool]);

  // Play / Test / Simulate Handlers
  // These use the atomic store functions. The key design principle:
  // On STOP, we call weildCodeEngine.stop() FIRST (synchronous, cancels its rAF),
  // then the store's stopPlayMode()/stopSimulationMode() which sets isPlaying=false
  // BEFORE restoring the snapshot - so no useFrame loop can overwrite restored state.

  // 1.0.1: two test modes are back, like the classic studio:
  //   • Test Run  = physics-only preview IN the editor canvas (the editor stays
  //     usable, the "Playing" pill shows) - the former "Play" button.
  //   • Test Play = the FULL-SCREEN game player (v13.11 flow): the editor
  //     unmounts, the real GamePlayer runs your game, Back returns to the
  //     studio with your work intact. In the standalone /studio route (no
  //     WeildCreateStudio parent to launch it), it falls back to the in-studio
  //     play view so the button always does something sensible.
  const handlePlay = () => {
    if (playState.isPlaying) {
      // Stop play mode - stop engine first, then atomic store stop
      weildCodeEngine.stop(); weluRuntime.stop(); playerInventory.stop();
      stopPlayMode();
      addConsoleMessage('info', 'Stopped test run. State restored.');
    } else {
      // Stop simulation if active before starting play mode (mutual exclusion)
      if (simulationState.isSimulating) {
        stopSimulationMode();
      }

      startPlayMode();
      addConsoleMessage('info', 'Playing! Physics active, unanchored parts will respond to gravity.');
    }
  };

  const handleTestPlay = () => {
    if (playState.isPlaying) {
      // Stop play mode - stop engine first, then atomic store stop
      weildCodeEngine.stop(); weluRuntime.stop(); playerInventory.stop();
      stopPlayMode();
      addConsoleMessage('info', 'Stopped test play. State restored.');
      return;
    }

    // Stop simulation if active before starting test play (mutual exclusion)
    if (simulationState.isSimulating) {
      stopSimulationMode();
    }

    // 1.0.1: ask the app shell to launch the FULL-SCREEN GamePlayer. The
    // WeildCreateStudio wrapper listens for this event (cancelable). If
    // nobody claims it (standalone /studio route), fall back to the
    // in-studio play view below so the button still works everywhere.
    const ev = new CustomEvent('weildcreate-testplay', { cancelable: true });
    window.dispatchEvent(ev);
    if (ev.defaultPrevented) {
      addConsoleMessage('info', 'Test Play: launching the full-screen game player...');
      return;
    }

    // Fallback: in-studio test play (same real engine, embedded in the
    // center panel - the editor stays mounted).
    const { objects: currentObjects, worldSettings } = useStudioStore.getState();
    const spawnPos = findStudioSpawn(currentObjects, worldSettings);
    startTestPlayMode(spawnPos);
    useStudioStore.getState().restartPartReveal();
    addConsoleMessage('info', 'Test Play: Physics + Character active! Use WASD to move, Space to jump.');
  };

  const handleSimulate = () => {
    if (simulationState.isSimulating) {
      // Stop simulation - atomic store stop
      stopSimulationMode();
      addConsoleMessage('info', 'Simulation stopped. State restored.');
    } else {
      // Stop play mode if active before starting simulation (mutual exclusion)
      if (playState.isPlaying) {
        weildCodeEngine.stop(); weluRuntime.stop(); playerInventory.stop();
        stopPlayMode();
      }

      startSimulationMode();
      addConsoleMessage('info', 'Simulation started. Unanchored parts will respond to gravity.');
    }
  };

  // v1.0 (r12): File > Export writes the current world as a TINY
  // encrypted .wbworld file (WBWD1 header + deflateRaw + AES-256-GCM)
  // instead of the old plain-text JSON. Same full studio state as the
  // old Save to Computer - objects, joints, terrain, water, trees,
  // WeildCode rules, variables, physics, sky - just compressed + sealed.
  const handleExportWorld = async () => {
    try {
      const s = useStudioStore.getState();
      const universeName = s.currentUniverseId
        ? (s.universes.get(s.currentUniverseId)?.name || "")
        : "";
      // The edit-session label wins (it is what Save would publish
      // under), then the current universe's name, then a generic default.
      const name =
        s.editingPublishedGame?.name || universeName || "My World";
      const payload = buildWbworldPayload(name, s.editingPublishedGame?.description || "");
      const bytes = await encryptWbworld(payload);
      const blob = new Blob([bytes], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = wbworldFileName(name);
      a.click();
      URL.revokeObjectURL(url);
      addConsoleMessage(
        "success",
        `Exported "${name}" as ${wbworldFileName(name)}: ${wbworldSizeInfo(bytes, payload)}. Import it on any device with File > Import.`,
      );
    } catch (err: any) {
      addConsoleMessage("error", `Export failed: ${err?.message || err}`);
    }
  };

  // v1.4→pass 26: on-device private drafts (IndexedDB)
  // The drafts dialog owns the named save now (see LocalDraftsDialog).

  // v1.0 (r12): File > Import reads .wbworld files (the new encrypted
  // binary format) AND legacy .json project files from the old Save to
  // Computer - detected by extension, so nothing old breaks.
  const handleImportWorld = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".wbworld,.json";
    input.onchange = async (e: any) => {
      const file = e.target.files?.[0];
      if (!file) return;

      // New format: .wbworld (encrypted binary)
      if (file.name.toLowerCase().endsWith(".wbworld")) {
        try {
          const payload = await decryptWbworld(await file.arrayBuffer());
          const meta = importWbworldPayload(payload);
          addConsoleMessage(
            "success",
            `Imported world "${meta.name}" (${payload.studioState.objects.length} objects). Full state restored 1:1.`,
          );
        } catch (err: any) {
          addConsoleMessage("error", `Import failed: ${err?.message || err}`);
        }
        return;
      }

      // Legacy .json project file (old Save to Computer)
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const data = JSON.parse(ev.target?.result as string);
          if (isValidStudioState(data)) {
            // v13.4 full-fidelity project file: restores terrain, trees,
            // WeildCode variables, physics + world settings 1:1. Big maps
            // show the loading screen while parts mount in batches.
            restoreStudioState(data as StudioProjectState);
            addConsoleMessage("success", `Loaded project: ${data.objects.length} objects (full state restored)`);
          } else if (data.objects) {
            // Legacy file (old Save to Computer format or exported map):
            // objects + joints only. Still loads fine.
            useStudioStore.getState().loadProject({ objects: data.objects });
            if (data.joints) {
              data.joints.forEach((j: Joint) => useStudioStore.getState().addJoint(j));
            }
            if (data.worldSettings) {
              useStudioStore.getState().setWorldSettings(data.worldSettings);
            }
            if (data.terrainSettings) {
              useStudioStore.getState().setTerrainSettings(data.terrainSettings);
            }
            addConsoleMessage("success", `Loaded project: ${data.objects.length} objects`);
          } else {
            addConsoleMessage("error", "Unrecognized project file");
          }
        } catch (err: any) {
          addConsoleMessage("error", `Failed to load: ${err.message}`);
        }
      };
      reader.readAsText(file);
    };
    input.click();
  };

  const tabs: { id: StudioTab; label: string }[] = [
    { id: 'File', label: 'File' },
    { id: 'Home', label: 'Home' },
    { id: 'Model', label: 'Model' },
    { id: 'Terrain', label: 'Terrain' },
    // v1.1 (user request): the View tab was renamed to Settings, and the
    // standalone Test tab was removed. The gravity slider, collisions
    // toggle and Test Play button all moved into the Settings tab so
    // everything related to "how the editor and the simulation behave"
    // lives in one place. (Test Play is ALSO still reachable via the
    // floating action bar on /studio and /create.)
    { id: 'Settings', label: 'Settings' },
  ];

  const hasSelection = selectedIds.length > 0;
  const multiSelected = selectedIds.length > 1;

  // Handle Group click - if multiple items are selected, group them directly;
  // otherwise enter Group tool mode for incremental selection
  const handleGroupClick = () => {
    if (activeTool === 'Group') {
      // Confirm group
      if (groupModeIds.length >= 2) {
        // Set selection to group mode ids, then group
        const store = useStudioStore.getState();
        store.selectObject(null); // Clear first
        groupModeIds.forEach((id) => store.selectObject(id, true));
        // Now group the selected items
        store.groupSelected();
      }
      setActiveTool('Select');
      setGroupModeIds([]);
    } else if (selectedIds.length >= 2) {
      // Multiple items already selected - group them directly
      groupSelected();
      addConsoleMessage('info', `Grouped ${selectedIds.length} objects`);
    } else {
      // No multi-selection - enter Group tool mode for incremental selection
      setActiveTool('Group');
      // Start with current selection
      setGroupModeIds([...selectedIds]);
      clearSelection();
      addConsoleMessage('info', 'Group mode: Click parts to add, Enter to confirm, Escape to cancel');
    }
  };

  // Perform the actual union operation on an array of part ids.
  // Replaces the parts with a single bounding-box block that visually represents
  // the union. (WeildBuild solid modeling is approximate - we use a bounding box,
  // not true CSG, for performance and to keep the engine simple.)
  const performUnion = useCallback((partIds: string[]) => {
    const state = useStudioStore.getState();
    const parts = partIds
      .map((id) => state.objects.get(id))
      .filter((o): o is StudioPart => !!o && isPart(o));
    if (parts.length < 2) {
      addConsoleMessage('warn', 'Select at least 2 parts to Union');
      return;
    }
    // Compute bounding box of all selected parts
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    parts.forEach((p) => {
      const hw = p.size.x / 2, hh = p.size.y / 2, hd = p.size.z / 2;
      minX = Math.min(minX, p.position.x - hw); maxX = Math.max(maxX, p.position.x + hw);
      minY = Math.min(minY, p.position.y - hh); maxY = Math.max(maxY, p.position.y + hh);
      minZ = Math.min(minZ, p.position.z - hd); maxZ = Math.max(maxZ, p.position.z + hd);
    });
    // Remove original parts, create union block
    partIds.forEach((id) => state.removeObject(id));
    state.addPart('Block');
    const newId = useStudioStore.getState().selectedIds[0];
    if (newId) {
      useStudioStore.getState().updateObject(newId, {
        position: { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 },
        size: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ },
        color: parts[0].color,
        material: parts[0].material,
        name: `Union_${parts.length}`,
      });
      addConsoleMessage('success', `Union created from ${parts.length} parts`);
    }
  }, [addConsoleMessage]);

  // Handle Union click - mirrors handleGroupClick UX: if 2+ parts are selected,
  // union them immediately; otherwise enter Union tool mode for incremental selection.
  const handleUnionClick = () => {
    if (activeTool === 'Union') {
      // Confirm union
      if (unionModeIds.length >= 2) {
        performUnion([...unionModeIds]);
      }
      setActiveTool('Select');
      setUnionModeIds([]);
    } else if (selectedIds.length >= 2) {
      performUnion([...selectedIds]);
    } else {
      // Enter Union tool mode for incremental selection (same UX as Group)
      setActiveTool('Union');
      setUnionModeIds([...selectedIds]);
      clearSelection();
      addConsoleMessage('info', 'Union mode: Click parts to add, Enter to confirm, Escape to cancel');
    }
  };

  return (
    <div className="border-b" style={{ background: 'var(--wb-bg-card-solid)', borderBottom: '2.5px solid #1a1a1a' }} data-ribbon-toolbar>
      {/* Tab bar */}
      <div className="flex items-center border-b border-white/5">
        <div className="flex items-center px-2 py-1 gap-0.5">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 text-sm font-bold transition-colors ${
                activeTab === tab.id
                  ? 'text-[#f0ad4e] border-b-[3px] border-[#f0ad4e] bg-white/[0.04]'
                  : 'text-white/50 hover:text-white/80'
              }`}
              style={{ fontFamily: 'var(--font-display), "Trebuchet MS", sans-serif' }}
            >
              {tab.label}
            </button>
          ))}
          {/* Undo/Redo buttons */}
          <div className="ml-auto flex items-center gap-1 px-2">
            <button
              onClick={() => useStudioStore.getState().undo()}
              disabled={useStudioStore.getState().undoStack.length === 0}
              className="p-1.5 rounded hover:bg-white/5 text-white/40 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              title="Undo"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              onClick={() => useStudioStore.getState().redo()}
              disabled={useStudioStore.getState().redoStack.length === 0}
              className="p-1.5 rounded hover:bg-white/5 text-white/40 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              title="Redo"
            >
              <Redo2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Ribbon content - popups render via fixed positioning above the toolbar */}
      <div className="relative flex items-start px-2 py-2 gap-1 overflow-x-auto">
        {/* File Tab */}
        {activeTab === 'File' && (
          <>
            <RibbonGroup label="Save">
              <ToolButton
                icon={<Globe className="w-4 h-4" />}
                label="Publish"
                disabled={isGuest}
                title={isGuest ? guestPublishHint : 'Publish your game to the WeildBuild platform'}
                onClick={() => {
                  if (isGuest) {
                    addConsoleMessage('warn', guestPublishHint);
                    return;
                  }
                  openPopup('publish');
                }}
              />
              {/* v1.2 (user request): the inline "Create an account to publish
                  games!" hint next to the Publish button was removed. The
                  tooltip on the disabled button still carries the message. */}
              {/* v1.1: Save/Load to Computer are now Export/Import of
                  tiny encrypted .wbworld files (legacy .json still imports). */}
              <ToolButton icon={<FileDown className="w-4 h-4" />} label="Export" onClick={() => void handleExportWorld()} title="Export this world as a tiny encrypted .wbworld file" />
              <ToolButton icon={<FileUp className="w-4 h-4" />} label="Import" onClick={handleImportWorld} title="Import a .wbworld world file (or a legacy .json project)" />
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Project">
              <ToolButton icon={<FilePlus className="w-4 h-4" />} label="New" onClick={() => openPopup('newUniverse')} />
              <ToolButton
                icon={<Globe className="w-4 h-4" />}
                label="Published"
                disabled={isGuest}
                title={isGuest ? guestPublishHint : 'Open a game you have already published'}
                onClick={() => {
                  if (isGuest) {
                    addConsoleMessage('warn', guestPublishHint);
                    return;
                  }
                  openPopup('loadPublished');
                }}
              />
              {/* v1.6: My Drafts is the home of drafts now. Save Draft lives
                  inside the dialog (user request). */}
              <ToolButton icon={<Laptop className="w-4 h-4" />} label="My Drafts" onClick={() => openPopup('localDrafts')} title="Drafts saved on this device. Save, load, rename or delete them here" />
              <ToolButton icon={<Trash2 className="w-4 h-4" />} label="Reset" onClick={() => openPopup('resetConfirm')} />
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Universes">
              <UniversesList />
            </RibbonGroup>
          </>
        )}

        {/* Home Tab */}
        {activeTab === 'Home' && (
          <>
            <RibbonGroup label="Clipboard">
              <ToolButton icon={<ClipboardPaste className="w-4 h-4" />} label="Paste" active={!!clipboard} onClick={() => pasteClipboard()} />
              <ToolButton icon={<Copy className="w-4 h-4" />} label="Copy" active={false} onClick={() => copySelected()} />
              <ToolButton icon={<Scissors className="w-4 h-4" />} label="Cut" active={false} onClick={() => { if (hasSelection) cutSelected(); }} />
              <ToolButton icon={<Files className="w-4 h-4" />} label="Dupe" active={false} onClick={() => duplicateSelected()} />
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Tools">
              {/* v1.2.1 (user request): Free hand tool - no selection or
                  interaction with any part in the 3D viewport. */}
              <ToolButton icon={<Hand className="w-4 h-4" />} label="Free hand" active={activeTool === 'FreeHand'} onClick={() => setActiveTool('FreeHand')} />
              <ToolButton icon={<MousePointer2 className="w-4 h-4" />} label="Select" active={activeTool === 'Select'} onClick={() => setActiveTool('Select')} />
              <ToolButton icon={<Move className="w-4 h-4" />} label="Move" active={activeTool === 'Move'} onClick={() => setActiveTool('Move')} />
              <ScaleControl />
              <ToolButton icon={<RotateCcw className="w-4 h-4" />} label="Rotate" active={activeTool === 'Rotate'} onClick={() => setActiveTool('Rotate')} />
              <ToolButton icon={<Trash2 className="w-4 h-4" />} label="Delete" active={activeTool === 'Delete'} onClick={() => setActiveTool('Delete')} />
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Insert">
              <PartDropdown open={activePopup === 'parts'} onToggle={() => openPopup('parts')} onClose={closePopup} />
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Edit">
              {/* v1.6: the real Blockly code editor. With a part selected it
                  edits that part's rules; without one it opens on GAME rules
                  (player join/leave, chat). */}
              <ToolButton icon={<Code className="w-4 h-4" />} label="Code" active={activePopup === 'blockEditor'} onClick={() => openPopup('blockEditor')} title="Code editor. Build rules by dragging blocks (object or game rules)" />
              <div className="relative" ref={materialTriggerRef}>
                <ToolButton icon={<PaintBucket className="w-4 h-4" />} label="Material" active={activePopup === 'material'} onClick={() => openPopup('material')} />
                {activePopup === 'material' && (
                  <PopupCard onClose={closePopup} triggerRef={materialTriggerRef}>
                    <MaterialPicker onClose={closePopup} />
                  </PopupCard>
                )}
              </div>
              <div className="relative" ref={colorTriggerRef}>
                <ToolButton icon={<Palette className="w-4 h-4" />} label="Color" active={activePopup === 'color'} onClick={() => openPopup('color')} />
                {activePopup === 'color' && (
                  <PopupCard onClose={closePopup} triggerRef={colorTriggerRef}>
                    <ColorPicker onClose={closePopup} />
                  </PopupCard>
                )}
              </div>
              <ToolButton icon={<FolderTree className="w-4 h-4" />} label="Group" active={activeTool === 'Group'} onClick={handleGroupClick} />
              <ToolButton icon={<TreePine className="w-4 h-4" />} label="Ungroup" onClick={() => {
                // Only ungroup if a group (StudioModel) is selected
                const hasGroupSelected = selectedIds.some(id => {
                  const obj = objects.get(id);
                  return obj && !isPart(obj) && 'children' in obj;
                });
                if (hasGroupSelected) {
                  ungroupSelected();
                  addConsoleMessage('info', 'Ungrouped selection');
                } else {
                  addConsoleMessage('warn', 'Select a group to ungroup');
                }
              }} />
              <ToolButton icon={<Lock className="w-4 h-4" />} label="Anchor" active={anchoredCount} onClick={() => {
                selectedIds.forEach((id) => {
                  const obj = objects.get(id);
                  if (obj && 'anchored' in obj) {
                    useStudioStore.getState().updateObject(id, { anchored: !obj.anchored } as any);
                  }
                });
              }} />
            </RibbonGroup>
          </>
        )}

        {/* Model Tab */}
        {activeTab === 'Model' && (
          <>
            <RibbonGroup label="Tools">
              <ToolButton icon={<MousePointer2 className="w-4 h-4" />} label="Select" active={activeTool === 'Select'} onClick={() => setActiveTool('Select')} />
              <ToolButton icon={<Move className="w-4 h-4" />} label="Move" active={activeTool === 'Move'} onClick={() => setActiveTool('Move')} />
              <ScaleControl />
              <ToolButton icon={<RotateCcw className="w-4 h-4" />} label="Rotate" active={activeTool === 'Rotate'} onClick={() => setActiveTool('Rotate')} />
              <ToolButton icon={<Trash2 className="w-4 h-4" />} label="Delete" active={activeTool === 'Delete'} onClick={() => setActiveTool('Delete')} />
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Parts">
              <PartDropdown open={activePopup === 'parts'} onToggle={() => openPopup('parts')} onClose={closePopup} />
              <div className="relative" ref={materialTriggerRef}>
                <ToolButton icon={<PaintBucket className="w-4 h-4" />} label="Material" active={activePopup === 'material'} onClick={() => openPopup('material')} />
                {activePopup === 'material' && (
                  <PopupCard onClose={closePopup} triggerRef={materialTriggerRef}>
                    <MaterialPicker onClose={closePopup} />
                  </PopupCard>
                )}
              </div>
              <div className="relative" ref={colorTriggerRef}>
                <ToolButton icon={<Palette className="w-4 h-4" />} label="Color" active={activePopup === 'color'} onClick={() => openPopup('color')} />
                {activePopup === 'color' && (
                  <PopupCard onClose={closePopup} triggerRef={colorTriggerRef}>
                    <ColorPicker onClose={closePopup} />
                  </PopupCard>
                )}
              </div>
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Solid Modeling">
              <ToolButton icon={<Merge className="w-4 h-4" />} label="Union" active={activeTool === 'Union'} onClick={handleUnionClick} />
              {/* v1.3 (user request): the Negate / De-negate buttons were
                  removed from the ribbon. (The store fields stay so old
                  projects with negated parts still load fine - the parts
                  simply keep their stored transparency/collision state.) */}
              <ToolButton icon={<Split className="w-4 h-4" />} label="Separate" onClick={() => {
                if (selectedIds.length !== 1) {
                  addConsoleMessage('warn', 'Select exactly 1 part to separate');
                  return;
                }
                const state = useStudioStore.getState();
                const obj = state.objects.get(selectedIds[0]);
                if (!obj || !('type' in obj)) return;
                const part = obj as StudioPart;
                // Separate: split a part into 2 halves along the longest axis.
                // Preserves the original part type (Block/Sphere/Wedge/Cylinder) -
                // previously this always created a Block, which dropped the shape.
                const longest = part.size.x >= part.size.y && part.size.x >= part.size.z ? 'x' :
                                part.size.y >= part.size.z ? 'y' : 'z';
                const halfSize = { ...part.size };
                halfSize[longest] = part.size[longest] / 2;
                const offset = part.size[longest] / 4;
                // Update original to half
                state.updateObject(selectedIds[0], { size: halfSize, position: {
                  x: part.position.x + (longest === 'x' ? -offset : 0),
                  y: part.position.y + (longest === 'y' ? -offset : 0),
                  z: part.position.z + (longest === 'z' ? -offset : 0),
                }});
                // Create second half - use the SAME type as the original part so the shape
                // is preserved (was previously hardcoded to 'Block').
                state.addPart(part.type);
                const newPartId = useStudioStore.getState().selectedIds[0];
                if (newPartId) {
                  useStudioStore.getState().updateObject(newPartId, {
                    size: halfSize,
                    position: {
                      x: part.position.x + (longest === 'x' ? offset : 0),
                      y: part.position.y + (longest === 'y' ? offset : 0),
                      z: part.position.z + (longest === 'z' ? offset : 0),
                    },
                    color: part.color,
                    material: part.material,
                  });
                  addConsoleMessage('success', `Separated "${part.name}" into 2 ${part.type} parts along ${longest.toUpperCase()} axis`);
                }
              }} />
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Constraints">
              <ToolButton icon={<Link className="w-4 h-4" />} label="Weld" onClick={() => {
                // v13.8: Weld now works like classic building games - select 2+ parts, click
                // Weld, they stick together (a real cannon-es LockConstraint
                // realizes it in play mode - see physics.ts). With exactly ONE
                // part selected it auto-welds to everything it touches/overlaps
                // (the old behavior, now with a small tolerance so parts that
                // merely TOUCH faces weld too).
                if (selectedIds.length === 0) {
                  addConsoleMessage('warn', 'Select 2+ parts to weld them together (or 1 part to weld it to everything it touches)');
                  return;
                }
                if (selectedIds.length === 1) {
                  const made = useStudioStore.getState().makeJoints(selectedIds[0]);
                  if (made === 0) addConsoleMessage('info', 'No touching parts found to weld. Select 2+ parts to weld any pair.');
                  return;
                }
                const state = useStudioStore.getState();
                let made = 0;
                for (let i = 0; i < selectedIds.length - 1; i++) {
                  const partA = state.objects.get(selectedIds[i]);
                  const partB = state.objects.get(selectedIds[i + 1]);
                  if (!partA || !partB || !isPart(partA) || !isPart(partB)) continue;
                  const joint: Joint = {
                    id: `joint_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
                    type: 'Weld',
                    partAId: selectedIds[i],
                    partBId: selectedIds[i + 1],
                    enabled: true,
                    C0: { x: 0, y: 0, z: 0 },
                    C1: {
                      x: partB.position.x - partA.position.x,
                      y: partB.position.y - partA.position.y,
                      z: partB.position.z - partA.position.z,
                    },
                  };
                  state.addJoint(joint);
                  made++;
                }
                if (made > 0) addConsoleMessage('success', `Welded ${selectedIds.length} parts together (${made} joint${made > 1 ? 's' : ''}). They stick now!`);
              }} />
              <ToolButton icon={<Activity className="w-4 h-4" />} label="Motor" onClick={() => {
                if (selectedIds.length < 2) {
                  addConsoleMessage('warn', 'Select at least 2 parts to create a motor joint');
                  return;
                }
                // Create motor joints between consecutive selected parts (chain)
                const state = useStudioStore.getState();
                for (let i = 0; i < selectedIds.length - 1; i++) {
                  const partA = state.objects.get(selectedIds[i]);
                  const partB = state.objects.get(selectedIds[i + 1]);
                  if (!partA || !partB) continue;
                  const posA = isPart(partA) ? partA.position : { x: 0, y: 0, z: 0 };
                  const posB = isPart(partB) ? partB.position : { x: 0, y: 0, z: 0 };
                  const joint: Joint = {
                    id: `joint_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
                    type: 'Motor',
                    partAId: selectedIds[i],
                    partBId: selectedIds[i + 1],
                    enabled: true,
                    C0: { x: 0, y: 0, z: 0 },
                    C1: {
                      x: posB.x - posA.x,
                      y: posB.y - posA.y,
                      z: posB.z - posA.z,
                    },
                    motorSpeed: 5,
                    motorMaxTorque: 10,
                  };
                  state.addJoint(joint);
                }
                addConsoleMessage('success', `Motor joint(s) created for ${selectedIds.length} parts (speed: 5, torque: 10)`);
              }} />
              {/* v1.3 (user request): Rope now opens a popup that asks
                  "How long should this rope be?" before creating the
                  joints (see RopeControl above). */}
              <RopeControl open={activePopup === 'ropeLength'} onToggle={() => openPopup('ropeLength')} onClose={closePopup} />
              <ToolButton icon={<Unlink className="w-4 h-4" />} label="Untie" onClick={() => {
                // Untie: remove ONLY rope joints attached to the selected parts.
                // (Break removes all joint types - Weld, Motor, Rope, etc. - which is
                // destructive when you just want to detach a rope.)
                if (!hasSelection) {
                  addConsoleMessage('warn', 'Select at least 1 part to untie');
                  return;
                }
                const state = useStudioStore.getState();
                let total = 0;
                selectedIds.forEach((id) => {
                  total += state.removeJointsOfType(id, 'Rope');
                });
                if (total === 0) {
                  addConsoleMessage('info', 'No rope joints found on the selected part(s)');
                } else {
                  addConsoleMessage('success', `Removed ${total} rope joint(s)`);
                }
              }} />
              <ToolButton icon={<Unlink className="w-4 h-4" />} label="Break" onClick={() => {
                if (hasSelection) {
                  selectedIds.forEach(id => useStudioStore.getState().breakJoints(id));
                }
              }} />
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Gameplay">
              <ExplosionControl open={activePopup === 'explosion'} onToggle={() => openPopup('explosion')} onClose={closePopup} />
              <FireControl open={activePopup === 'fire'} onToggle={() => openPopup('fire')} onClose={closePopup} />
              <SmokeControl open={activePopup === 'smoke'} onToggle={() => openPopup('smoke')} onClose={closePopup} />
              <LightControl open={activePopup === 'light'} onToggle={() => openPopup('light')} onClose={closePopup} />
              <SpawnControl open={activePopup === 'spawn'} onToggle={() => openPopup('spawn')} onClose={closePopup} />
            </RibbonGroup>
            <Separator />
          </>
        )}

        {/* Terrain Tab - fully rebuilt with brush tools, water bodies, and trees */}
        {activeTab === 'Terrain' && (
          <>
            <RibbonGroup label="Terrain">
              <ToolButton
                icon={<Mountain className="w-4 h-4" />}
                label={isTerrainShown ? 'Hide' : 'Generate'}
                active={isTerrainShown}
                onClick={() => {
                  // First click: generate terrain from current config. Subsequent clicks: toggle visibility.
                  const state = useStudioStore.getState();
                  if (!state.terrainHeightmap) {
                    state.generateTerrain();
                  } else {
                    state.setShowTerrain(!isTerrainShown);
                    addConsoleMessage('info', isTerrainShown ? 'Terrain hidden' : 'Terrain shown');
                  }
                }}
              />
              <ToolButton
                icon={<RefreshCw className="w-4 h-4" />}
                label="Regen"
                onClick={() => {
                  // Re-generate from the current config + seed (useful after editing the heightmap)
                  useStudioStore.getState().generateTerrain();
                }}
              />
              <TerrainWaterSettingsControl open={activePopup === 'terrainSettings'} onToggle={() => openPopup('terrainSettings')} onClose={closePopup} />
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Brushes">
              <ToolButton
                icon={<ArrowUp className="w-4 h-4" />}
                label="Raise"
                active={activeTool === 'BrushRaise'}
                onClick={() => { setActiveTool('BrushRaise'); setBrushSettings({ type: 'raise' }); addConsoleMessage('info', 'Raise brush active. Click or drag on terrain.'); }}
              />
              <ToolButton
                icon={<ArrowDown className="w-4 h-4" />}
                label="Lower"
                active={activeTool === 'BrushLower'}
                onClick={() => { setActiveTool('BrushLower'); setBrushSettings({ type: 'lower' }); addConsoleMessage('info', 'Lower brush active. Click or drag on terrain.'); }}
              />
              <ToolButton
                icon={<Waves className="w-4 h-4" />}
                label="Smooth"
                active={activeTool === 'BrushSmooth'}
                onClick={() => { setActiveTool('BrushSmooth'); setBrushSettings({ type: 'smooth' }); addConsoleMessage('info', 'Smooth brush active. Click or drag on terrain.'); }}
              />
              <ToolButton
                icon={<Grid3X3 className="w-4 h-4" />}
                label="Flatten"
                active={activeTool === 'BrushFlatten'}
                onClick={() => { setActiveTool('BrushFlatten'); setBrushSettings({ type: 'flatten' }); addConsoleMessage('info', 'Flatten brush active. Click or drag on terrain.'); }}
              />
              <ToolButton
                icon={<Eraser className="w-4 h-4" />}
                label="Erode"
                active={activeTool === 'BrushErode'}
                onClick={() => { setActiveTool('BrushErode'); setBrushSettings({ type: 'erode' }); addConsoleMessage('info', 'Erode brush active. Click or drag on terrain.'); }}
              />
              <ToolButton
                icon={<Sparkles className="w-4 h-4" />}
                label="Sculpt"
                active={activeTool === 'BrushSculpt'}
                onClick={() => { setActiveTool('BrushSculpt'); setBrushSettings({ type: 'sculpt' }); addConsoleMessage('info', 'Sculpt brush active. Sharp detail raise.'); }}
              />
              <ToolButton
                icon={<Palette className="w-4 h-4" />}
                label="Paint"
                active={activeTool === 'BrushPaint'}
                onClick={() => {
                  setActiveTool('BrushPaint');
                  setBrushSettings({ type: 'paint', paintColor: brushPaintColor });
                  addConsoleMessage('info', `Paint brush active, painting terrain with ${brushPaintColor}.`);
                }}
              />
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Brush Size">
              <BrushSizeControl />
              <BrushStrengthControl />
              <PaintColorControl />
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Water">
              <ToolButton
                icon={<Waves className="w-4 h-4" />}
                label="Add Water"
                onClick={() => {
                  useStudioStore.getState().addWaterBody();
                }}
              />
              <ToolButton
                icon={<ArrowDown className="w-4 h-4" />}
                label="Flow"
                onClick={() => {
                  // Cycle flow direction on the FIRST water body (the most common case).
                  // Per-body flow is editable in the Terrain & Water Settings popup.
                  const state = useStudioStore.getState();
                  if (state.waterBodies.length === 0) {
                    addConsoleMessage('warn', 'Add a water body first');
                    return;
                  }
                  const body = state.waterBodies[0];
                  const d = body.flowDirection;
                  const next = d.x > 0 ? { x: 0, y: 0, z: 1 } :
                               d.z > 0 ? { x: -1, y: 0, z: 0 } :
                               d.x < 0 ? { x: 0, y: 0, z: -1 } :
                               { x: 1, y: 0, z: 0 };
                  state.updateWaterBody(body.id, { flowDirection: next });
                  addConsoleMessage('info', `Water flow → (${next.x}, ${next.y}, ${next.z})`);
                }}
              />
              <ToolButton
                icon={<Activity className="w-4 h-4" />}
                label="Current"
                onClick={() => {
                  // Cycle current strength on the FIRST water body
                  const state = useStudioStore.getState();
                  if (state.waterBodies.length === 0) {
                    addConsoleMessage('warn', 'Add a water body first');
                    return;
                  }
                  const body = state.waterBodies[0];
                  const next = (body.currentStrength + 0.2) % 1.0;
                  state.updateWaterBody(body.id, { currentStrength: next });
                  addConsoleMessage('info', `Water current strength: ${next.toFixed(2)}`);
                }}
              />
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Trees">
              <ToolButton
                icon={<TreeDeciduous className="w-4 h-4" />}
                label="Place Tree"
                active={activeTool === 'PlaceTree'}
                onClick={() => { setActiveTool('PlaceTree'); addConsoleMessage('info', 'Tree placement tool. Click on terrain to drop a tree.'); }}
              />
              <ToolButton
                icon={<Sparkles className="w-4 h-4" />}
                label="Scatter"
                onClick={() => {
                  // Scatter 20 random trees across the terrain
                  useStudioStore.getState().scatterTrees(20);
                }}
              />
              <ToolButton
                icon={<Trash2 className="w-4 h-4" />}
                label="Clear"
                onClick={() => {
                  useStudioStore.getState().clearTrees();
                }}
              />
            </RibbonGroup>
            <Separator />
            <RibbonGroup label="Presets">
              <ToolButton icon={<TreeDeciduous className="w-4 h-4" />} label="Nature" active={terrainConfig.preset === 'Nature'} onClick={() => {
                setTerrainConfig({ preset: 'Nature', amplitude: 8, frequency: 0.05, baseHeight: 0, seaLevel: 1, octaves: 4, islandFalloff: 0 });
                useStudioStore.getState().generateTerrain();
                addConsoleMessage('info', 'Nature preset applied: rolling hills.');
              }} />
              <ToolButton icon={<Mountain className="w-4 h-4" />} label="Mountain" active={terrainConfig.preset === 'Mountain'} onClick={() => {
                setTerrainConfig({ preset: 'Mountain', amplitude: 20, frequency: 0.04, baseHeight: 0, seaLevel: 0, octaves: 5, islandFalloff: 0 });
                useStudioStore.getState().generateTerrain();
                addConsoleMessage('info', 'Mountain preset applied: tall peaks.');
              }} />
              <ToolButton icon={<Waves className="w-4 h-4" />} label="Island" active={terrainConfig.preset === 'Island'} onClick={() => {
                setTerrainConfig({ preset: 'Island', amplitude: 12, frequency: 0.06, baseHeight: -2, seaLevel: 0, octaves: 4, islandFalloff: 1 });
                useStudioStore.getState().generateTerrain();
                addConsoleMessage('info', 'Island preset applied: surrounded by water.');
              }} />
              <ToolButton icon={<Grid3X3 className="w-4 h-4" />} label="Field" active={terrainConfig.preset === 'Field'} onClick={() => {
                setTerrainConfig({ preset: 'Field', amplitude: 2, frequency: 0.03, baseHeight: 0, seaLevel: -10, octaves: 3, islandFalloff: 0 });
                useStudioStore.getState().generateTerrain();
                addConsoleMessage('info', 'Field preset applied: nearly flat, good for building.');
              }} />
              <ToolButton icon={<Box className="w-4 h-4" />} label="Flat" active={terrainConfig.preset === 'Flat'} onClick={() => {
                setTerrainConfig({ preset: 'Flat', amplitude: 0, frequency: 0.05, baseHeight: 0, seaLevel: -10, octaves: 1, islandFalloff: 0 });
                useStudioStore.getState().generateTerrain();
                addConsoleMessage('info', 'Flat preset applied: completely flat ground.');
              }} />
            </RibbonGroup>
          </>
        )}

        {/* Settings Tab (v1.1: was View, plus everything from the removed Test
            tab. The user wanted a "collapsible grid of all settings and
            toggles" instead of ribbon buttons. The settings are grouped into
            collapsible sections (Display, Panels, Snapping, Physics, Forces);
            each expanded section shows a horizontal row of toggle buttons +
            inline sliders. Click a section header to collapse/expand it. */}
        {activeTab === 'Settings' && (
          <>
            {/* Display & Snapping */}
            <SettingsSection title="Display & Snapping" defaultOpen>
              <ToggleSetting icon={<Magnet className="w-3.5 h-3.5" />} label="Toggle Snapping" active={snapToGrid} onClick={() => setSnapToGrid(!snapToGrid)} />
              {/* v1.2: typeable snap unit. pass 26 (user request): the
                  field can be EMPTIED while typing and accepts 0 (0 = no
                  snapping - free movement/placement; every snap site treats
                  a zero step as a no-op). Range [0, 100]. Hold G while
                  dragging to invert the snap setting. */}
              <SnapUnitInput />
              <ToggleSetting icon={<Compass className="w-3.5 h-3.5" />} label="Show XYZ Axis" active={showAxisGizmo} onClick={() => setShowAxisGizmo(!showAxisGizmo)} />
              <ToggleSetting icon={<User className="w-3.5 h-3.5" />} label="Render Studio Character" active={showCharacterPreview} onClick={() => setShowCharacterPreview(!showCharacterPreview)} />
            </SettingsSection>

            {/* Panels */}
            <SettingsSection title="Panels" defaultOpen>
              <ToggleSetting icon={<Search className="w-3.5 h-3.5" />} label="Show Explorer Panel" active={showExplorer} onClick={() => setShowExplorer(!showExplorer)} />
              <ToggleSetting icon={<Palette className="w-3.5 h-3.5" />} label="Show Properties Panel" active={showProperties} onClick={() => setShowProperties(!showProperties)} />
              <ToggleSetting icon={<Terminal className="w-3.5 h-3.5" />} label="Show Output Panel" active={showOutput} onClick={() => setShowOutput(!showOutput)} />
            </SettingsSection>

            {/* Physics (v1.2: was "Physics & Play" - the Test Run and Test
                Play buttons were removed per user request; Test Play is
                still reachable via the floating action bar on /studio and
                /create. The Forces section was also removed - the explosion
                and body-force popups were rarely used and cluttered the tab.
                v1.3 (user request): the Collisions toggle was removed too.
                Collisions stay ON (the engine default) - the toggle lived in
                physicsSettings and is simply no longer surfaced in the UI. */}
            <SettingsSection title="Physics" defaultOpen>
              {/* Inline gravity slider (no popup) - moved here from the removed Test tab. */}
              <div className="flex items-center gap-2 px-2 py-1 rounded bg-white/5 border border-white/10">
                <ArrowDown className="w-3.5 h-3.5 text-amber-400" />
                <span className="text-[9px] text-white/40 uppercase tracking-wider">Gravity</span>
                <input
                  type="range"
                  min={-500}
                  max={0}
                  value={physicsSettings.gravity}
                  onChange={(e) => setPhysicsSettings({ gravity: parseFloat(e.target.value) })}
                  className="w-28 accent-amber-500"
                  title="World gravity in studs/s². Default is -35.0 (game default)."
                />
                <span className="text-[10px] text-amber-400/80 font-mono w-10">{physicsSettings.gravity.toFixed(1)}</span>
                <button
                  onClick={() => { setPhysicsSettings({ gravity: -35.0 }); addConsoleMessage('info', 'Gravity set to default: -35.0'); }}
                  className="text-[9px] px-2 py-0.5 bg-white/5 hover:bg-white/10 rounded text-white/60 hover:text-white"
                  title="Reset gravity to the game default (-35.0)"
                >
                  Default
                </button>
              </div>
              <ToolButton icon={<Wrench className="w-4 h-4" />} label="Stats" onClick={() => {
                const partCount = Array.from(objects.values()).filter(o => 'type' in o).length;
                const unanchored = Array.from(objects.values()).filter(o => 'anchored' in o && !o.anchored).length;
                addConsoleMessage('info', `Physics Stats: ${partCount} parts, ${unanchored} unanchored, Gravity: ${physicsSettings.gravity.toFixed(1)}`);
              }} />
            </SettingsSection>

            {/* pass 26 (user request): device-level editor settings. */}
            <EditorSettingsSection />
          </>
        )}
      </div>

      {/* Publish dialog */}
      {activePopup === 'publish' && <PublishDialog onClose={closePopup} />}

      {/* Reset confirmation dialog */}
      {activePopup === 'resetConfirm' && <ResetConfirmDialog onClose={closePopup} />}

      {/* New Universe dialog */}
      {activePopup === 'newUniverse' && <NewUniverseDialog onClose={closePopup} />}

      {/* Load Published dialog */}
      {activePopup === 'loadPublished' && <LoadPublishedDialog onClose={closePopup} />}
      {activePopup === 'localDrafts' && <LocalDraftsDialog onClose={closePopup} />}
      {activePopup === 'blockEditor' && createPortal(<CodeEditorDialog onClose={closePopup} />, document.body)}

    </div>
  );
}

