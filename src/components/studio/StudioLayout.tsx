'use client';

import { useEffect, useRef, useState } from 'react';
import { RibbonToolbar } from './RibbonToolbar';
import { Viewport3D } from './Viewport3D';
import { StudioPlayViewport } from './StudioPlayViewport';
import { ObjectExplorer } from './ObjectExplorer';
import { PropertiesPanel } from './PropertiesPanel';
import { OutputConsole } from './OutputConsole';
import { useStudioStore } from '@/lib/studio-store';
import { weildCodeEngine } from '@/lib/weildcode-engine';
import { findStudioSpawn } from '@/lib/studio-project';
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from '@/components/ui/resizable';
import { Activity } from 'lucide-react';
import { APP_VERSION_DISPLAY } from '@/lib/server-config';
// v1.12: the studio status bar shows the LIVE version (the freshly
// installed update before the app reloads), falling back to the
// build-time APP_VERSION_DISPLAY on first paint.
import { useUpdater } from '@/lib/updater/store';
import { fpsTier } from '@/lib/fps-status';
import { saveAutoDraft } from '@/lib/local-drafts';
import { getAutoSaveIntervalMs, EDITOR_SETTINGS_CHANGED } from '@/lib/editor-settings';

// ─── Performance HUD (v13.4) ───
// Replaces the old "WeildCreate" logo + text in the top bar with something
// actually useful while building: a live FPS counter. Round 10: the counter
// reads "(fps) FPS - (status)" (e.g. "72 FPS - Perfect") and hovering it
// shows just the status word, the old color-legend hover description is
// gone. Still doubles as a quick answer to "why is it slow" - if FPS drops
// when you look at a dense area, it's rendering; if it drops while physics
// runs, it's simulation.
function PerformanceHud() {
  const [fps, setFps] = useState(0);
  const framesRef = useRef(0);
  const lastSampleRef = useRef(typeof performance !== 'undefined' ? performance.now() : 0);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      framesRef.current++;
      const now = performance.now();
      if (now - lastSampleRef.current >= 500) {
        const seconds = (now - lastSampleRef.current) / 1000;
        setFps(Math.round(framesRef.current / seconds));
        framesRef.current = 0;
        lastSampleRef.current = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const tier = fpsTier(fps);

  return (
    <div
      className="flex items-center gap-2 px-2.5 py-1 rounded-full border"
      style={{ background: 'var(--wb-bg-sidebar)', borderColor: 'var(--wb-border-subtle)' }}
      title={tier.label}
      data-testid="wb-fps-counter"
    >
      <span className={`w-2 h-2 rounded-full ${tier.dot} ${fps < 30 ? 'animate-pulse' : ''}`} />
      <Activity className="w-3.5 h-3.5 text-white/40" />
      <span className={`text-xs font-semibold tabular-nums ${tier.color}`}>
        {fps} FPS - {tier.label}
      </span>
    </div>
  );
}

// ─── pass 26: rotating Auto-Saves (AutoSave-1..5) ───
// Every auto-save interval (Settings → Editor, default 5 minutes, 0 = off)
// the world is snapshotted into the next rotating slot: the first empty
// one, else the OLDEST - exactly the user's spec ("maximum is 5 auto-saves
// before they start to over-write each other"). Skips play/simulation and
// empty worlds, and skips ticks where nothing changed, so idle sessions
// don't burn slots.
function AutoSaveManager() {
  const [intervalMs, setIntervalMs] = useState(getAutoSaveIntervalMs);

  useEffect(() => {
    const on = () => setIntervalMs(getAutoSaveIntervalMs());
    window.addEventListener(EDITOR_SETTINGS_CHANGED, on);
    return () => window.removeEventListener(EDITOR_SETTINGS_CHANGED, on);
  }, []);

  useEffect(() => {
    if (intervalMs <= 0) return; // auto-saving is off
    let lastSavedVersion = -1;
    const tick = async () => {
      const s = useStudioStore.getState();
      if (s.playState.isPlaying || s.simulationState.isSimulating) return;
      if (s.objects.size === 0) return;
      if (lastSavedVersion >= 0 && s.objectsVersion === lastSavedVersion) return; // nothing changed
      lastSavedVersion = s.objectsVersion;
      try {
        const meta = await saveAutoDraft();
        if (meta) s.addConsoleMessage('info', `Auto-saved "${meta.name}" (${meta.objectCount} objects).`);
      } catch {
        /* storage full/unavailable - the manual Save reports details */
      }
    };
    const id = setInterval(() => { void tick(); }, intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);

  return null;
}

// ─── v13.6: In-studio Test Play view ───
// Test Play now runs in the REAL game engine (the same StudioPlayViewport
// the published-games player uses): loading screen with staged physics, the
// CharacterRoot physics hitbox (true collisions - no fake ground, a rotated
// baseplate is a real hill), the follow camera, and the sky that follows
// you. The editor panels and the ribbon stay mounted, so Stop stays one
// click away and script output keeps streaming into the Output console.
function TestPlayView() {
  // Computed ONCE per play session (the component mounts fresh each time).
  // v13.7: the CharacterRoot part is the spawn point - move it in the editor
  // and that's where Test Play starts. Falls back to a Spawn part, then the
  // world setting.
  // v1.12: live version for the status bar (falls back to APP_VERSION_DISPLAY
  // before the updater store hydrates).
  const liveVersion = useUpdater((s) => s.liveVersion) || APP_VERSION_DISPLAY;
  const [spawnPosition] = useState<[number, number, number]>(() => {
    const s = useStudioStore.getState();
    const sp = findStudioSpawn(s.objects, s.worldSettings);
    return [sp.x, sp.y, sp.z];
  });

  // v7.7: an imported .wbworld can carry a built-in game mode - Test Play
  // then runs the matching manager (Build to Survive / Tower Sword Fight).
  const gameMode = useStudioStore((s) => s.gameMode);

  return (
    <div className="w-full h-full relative">
      <StudioPlayViewport spawnPosition={spawnPosition} animationsEnabled gameMode={gameMode ?? undefined} />
    </div>
  );
}

export function StudioLayout() {
  const { playState, simulationState, objects, activeTool, addSpawnPoint, addBaseplate, addDefaultCharacterParts, addConsoleMessage, groupModeIds, setActiveTool, setGroupModeIds, groupSelected, selectObject, showExplorer, showProperties, showOutput } = useStudioStore();

  // Debug/test hook: exposes the studio store + WeildCode engine on window
  // for console diagnostics (harmless - it's all client-side state anyway).
  useEffect(() => {
    (window as any).__wbStudio = useStudioStore;
    (window as any).__wbEngine = weildCodeEngine;
  }, []);

  // Group mode keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (activeTool !== 'Group') return;
      if (e.key === 'Enter') {
        // Confirm group
        if (groupModeIds.length >= 2) {
          selectObject(null);
          groupModeIds.forEach((id) => selectObject(id, true));
          groupSelected();
        }
        setActiveTool('Select');
        setGroupModeIds([]);
      } else if (e.key === 'Escape') {
        // Cancel group mode
        setActiveTool('Select');
        setGroupModeIds([]);
        addConsoleMessage('info', 'Group mode cancelled');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTool, groupModeIds, setActiveTool, setGroupModeIds, groupSelected, selectObject, addConsoleMessage]);

  // Add clean starter map on first load - matches WeildBuild original.
  // pass 15: the "Baseplate" is a plain Block part using the standard
  // Plastic material (the pass-14 Wireframe material was removed - its
  // shader injection broke the Vercel prerender build). It moves, rotates
  // and deletes like any other part - no special cases anywhere.
  useEffect(() => {
    if (objects.size === 0) {
      addBaseplate();
      addSpawnPoint();
      addDefaultCharacterParts();
      addConsoleMessage('success', 'WeildBuild Studio initialized. Insert parts to start building!');
    } else {
      // Ensure character parts exist even when loading an existing project
      const hasCharParts = Array.from(objects.values()).some(
        (obj) => 'isCharacterPart' in obj && (obj as any).isCharacterPart
      );
      if (!hasCharParts) addDefaultCharacterParts();
    }
    // v1.3 (user request): the CharacterRoot part (the old editable hitbox +
    // spawn marker) was DELETED - nothing to ensure anymore. The character
    // spawns at the Spawn part / world setting and uses the standard hitbox.
  }, []);

  const objectCount = objects.size;

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden wb-editor-noselect" style={{ background: 'var(--wb-bg-app)' }}>
      {/* Top bar - v13.4: the old WeildCreate logo + text is now a live
          performance HUD (FPS counter) that actually helps while building.
          1.0.2: the "Playing" pill was removed (user request) - the status
          bar at the bottom already shows Play Mode / Physics state.
          (Full-screen Test Play has its own Back button + HUD.) */}
      <div className="flex items-center gap-3 px-3 py-1.5 border-b" style={{ background: 'var(--wb-bg-sidebar)', borderColor: 'var(--wb-border-subtle)' }}>
        <PerformanceHud />
        {simulationState.isSimulating && !playState.isPlaying && (
          <div className="ml-auto flex items-center gap-2 px-3 py-1 bg-amber-500/10 border border-amber-500/20 rounded-full">
            <div className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            <span className="text-[10px] text-amber-400 font-medium">Simulating. Physics active, editor available</span>
          </div>
        )}
        {activeTool === 'Group' && (
          <div className="ml-auto flex items-center gap-2 px-3 py-1 bg-violet-500/10 border border-violet-500/20 rounded-full">
            <span className="text-[10px] text-violet-400 font-medium">Group Mode: {groupModeIds.length} parts selected. Click parts to add, Enter to confirm, Esc to cancel</span>
          </div>
        )}
      </div>

      {/* Ribbon toolbar */}
      <RibbonToolbar />
      <AutoSaveManager />

      {/* Main content area */}
      <div className="flex-1 min-h-0">
        <ResizablePanelGroup direction="horizontal" className="h-full">
          {/* Object Explorer */}
          {showExplorer && (
            <>
              <ResizablePanel defaultSize={18} minSize={12} maxSize={30} collapsible collapsedSize={0}>
                <ObjectExplorer />
              </ResizablePanel>
              <ResizableHandle withHandle className="bg-white/5 hover:bg-white/10" />
            </>
          )}

          {/* Center: Viewport + Output */}
          <ResizablePanel defaultSize={showExplorer ? (showProperties ? 60 : 75) : (showProperties ? 75 : 100)} minSize={40}>
            <ResizablePanelGroup direction="vertical">
              {/* 3D Viewport - v13.6: during Test Play this is the REAL game
                  engine (StudioPlayViewport), not the editor canvas */}
              <ResizablePanel defaultSize={showOutput ? 80 : 100} minSize={50}>
                {playState.isPlaying && playState.isTestPlay ? <TestPlayView /> : <Viewport3D />}
              </ResizablePanel>

              {showOutput && (
                <>
                  <ResizableHandle withHandle className="bg-white/5 hover:bg-white/10" />
                  <ResizablePanel defaultSize={20} minSize={10} maxSize={40} collapsible collapsedSize={0}>
                    <OutputConsole />
                  </ResizablePanel>
                </>
              )}
            </ResizablePanelGroup>
          </ResizablePanel>

          {showProperties && (
            <>
              <ResizableHandle withHandle className="bg-white/5 hover:bg-white/10" />
              <ResizablePanel defaultSize={22} minSize={15} maxSize={35} collapsible collapsedSize={0}>
                <PropertiesPanel />
              </ResizablePanel>
            </>
          )}
        </ResizablePanelGroup>
      </div>

      {/* Status bar */}
      <div className="flex items-center justify-between px-3 py-1 border-t" style={{ background: 'var(--wb-bg-sidebar)', borderColor: 'var(--wb-border-subtle)' }}>
        <div className="flex items-center gap-4">
          <span className="text-[10px]" style={{ color: 'var(--wb-text-muted)' }}>
            {objectCount} objects
          </span>
          <span className="text-[10px]" style={{ color: 'var(--wb-text-muted)' }}>
            Tool: {activeTool}
          </span>
          {playState.isPlaying && (
            <span className="text-[10px] text-amber-400/40">
              Physics: Active
            </span>
          )}
          {simulationState.isSimulating && !playState.isPlaying && (
            <span className="text-[10px] text-amber-400/40">
              Physics: Simulating
            </span>
          )}
        </div>
        <div className="flex items-center gap-4">
          {playState.isPlaying && (
            <span className="text-[10px] text-indigo-400/60">
              Play Mode
            </span>
          )}
          {simulationState.isSimulating && !playState.isPlaying && (
            <span className="text-[10px] text-amber-400/60">
              Simulation Mode
            </span>
          )}
          <span className="text-[10px]" style={{ color: 'var(--wb-text-muted)' }}>
            WeildBuild {liveVersion}
          </span>
        </div>
      </div>
    </div>
  );
}
