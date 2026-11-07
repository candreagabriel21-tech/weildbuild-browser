'use client';

import { useEffect, useCallback, useRef, useState } from 'react';
import { StudioLayout } from '@/components/studio/StudioLayout';
import { useStudioStore, StudioPart, StudioObject, isPart, PartType, MaterialType } from '@/lib/studio-store';
import type { UserData, GameData, PrimitiveData } from '@/lib/store';
import { apiFetch } from '@/lib/store';
import { snapshotStudioState, restoreStudioState, isValidStudioState, findStudioSpawn, type StudioProjectState } from '@/lib/studio-project';
import { captureStudioThumbnail } from '@/components/studio/Viewport3D';
import { buildPublishStudioState, decodeGameWorld } from '@/lib/wbworld';
import {
  saveLocalDraft, loadLocalDraft, getCurrentDraftId, setCurrentDraftId,
} from '@/lib/local-drafts';
import { playClickSound } from '@/lib/sounds';

// ==================== DATA FORMAT BRIDGE ====================

/**
 * Convert a hex color string (#ff0000) to RGB 0-1 array [1, 0, 0]
 */
function hexToRgb01(hex: string): [number, number, number] {
  if (!hex || !hex.startsWith('#') || hex.length < 7) return [0.6, 0.6, 0.75];
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return [r, g, b];
}

/**
 * Convert RGB 0-1 array [1, 0, 0] to hex color string (#ff0000)
 */
function rgb01ToHex(r: number, g: number, b: number): string {
  return `#${Math.round(r * 255).toString(16).padStart(2, '0')}${Math.round(g * 255).toString(16).padStart(2, '0')}${Math.round(b * 255).toString(16).padStart(2, '0')}`;
}

/**
 * Map studio PartType to platform shape_type
 */
const PART_TYPE_MAP: Record<PartType, PrimitiveData['shape_type']> = {
  'Block': 'block',
  'Sphere': 'sphere',
  'Wedge': 'wedge',
  'Cylinder': 'cylinder',
  'Spawn': 'spawn_point',
};

/**
 * Map platform shape_type to studio PartType
 */
const SHAPE_TYPE_MAP: Record<string, PartType> = {
  'block': 'Block',
  'sphere': 'Sphere',
  'wedge': 'Wedge',
  'cylinder': 'Cylinder',
  'corner_wedge': 'Block',
  'spawn_point': 'Spawn',
  'kill_brick': 'Block',
  'speed_pad': 'Block',
  'checkpoint': 'Block',
  'item_pickup': 'Block',
  'truss': 'Block',
  'ramp': 'Block',
  'lava': 'Block',
  'water': 'Block',
  'door': 'Block',
  'teleporter': 'Block',
  'npc': 'Block',
  'player': 'Block',
};

/**
 * Map studio MaterialType (PascalCase) to platform material (lowercase)
 */
const MATERIAL_TO_PLATFORM: Record<string, string> = {
  'Plastic': 'plastic',
  'RoughPlastic': 'roughplastic',
  'Wood': 'wood',
  'WoodPlanks': 'woodplanks',
  'WoodBark': 'woodbark',
  'Slate': 'slate',
  'Concrete': 'concrete',
  'Metal': 'metal',
  'DiamondPlate': 'diamondplate',
  'Grass': 'grass',
  'Ice': 'ice',
  'Brick': 'brick',
  'NormalBricks': 'normalbricks',
  'Sand': 'sand',
  'Fabric': 'fabric',
  'Granite': 'granite',
  'Marble': 'marble',
  'Neon': 'neon',
  'CorrodedMetal': 'corrodedmetal',
  'Foil': 'foil',
  'Cobblestone': 'cobblestone',
  'SmallCobblestone': 'smallcobblestone',
  'Pebble': 'pebble',
  'Stone': 'stone',
  'RoughStone': 'roughstone',
  'RockyGround': 'rockyground',
  'Dirt': 'dirt',
  'Snow': 'snow',
  'Tiles': 'tiles',
  'GeometricTiles': 'geometrictiles',
  'Cardboard': 'cardboard',
  'Leather': 'leather',
  'Lava': 'lava',
  'Magma': 'magma',
  // Wireframe round-trips to itself (it is render-only: the play-mode
  // renderer reads `wireframe: true` from the material definition, so the
  // platform string is just a stable key to look it back up).
  'Wireframe': 'wireframe',
};

/**
 * Map platform material (lowercase) to studio MaterialType (PascalCase)
 */
const MATERIAL_TO_STUDIO: Record<string, MaterialType> = {
  'plastic': 'Plastic',
  'roughplastic': 'RoughPlastic',
  'neon': 'Neon',
  'glass': 'Plastic',
  'wood': 'Wood',
  'woodplanks': 'WoodPlanks',
  'woodbark': 'WoodBark',
  'metal': 'Metal',
  'diamondplate': 'DiamondPlate',
  'grass': 'Grass',
  'sand': 'Sand',
  'ice': 'Ice',
  'slate': 'Slate',
  'concrete': 'Concrete',
  'brick': 'Brick',
  'normalbricks': 'NormalBricks',
  'fabric': 'Fabric',
  'granite': 'Granite',
  'marble': 'Marble',
  'corrodedmetal': 'CorrodedMetal',
  'foil': 'Foil',
  'cobblestone': 'Cobblestone',
  'smallcobblestone': 'SmallCobblestone',
  'pebble': 'Pebble',
  'stone': 'Stone',
  'roughstone': 'RoughStone',
  'rockyground': 'RockyGround',
  'dirt': 'Dirt',
  'snow': 'Snow',
  'tiles': 'Tiles',
  'geometrictiles': 'GeometricTiles',
  'cardboard': 'Cardboard',
  'leather': 'Leather',
  'lava': 'Lava',
  'magma': 'Magma',
  'wireframe': 'Wireframe',
};

/**
 * Convert a StudioPart to platform PrimitiveData for saving
 */
export function studioPartToPrimitive(part: StudioPart): PrimitiveData {
  return {
    id: part.id,
    position: [part.position.x, part.position.y, part.position.z],
    size: [part.size.x, part.size.y, part.size.z],
    color: hexToRgb01(part.color),
    rotation: [part.rotation.x, part.rotation.y, part.rotation.z],
    shape_type: part.isSpawnPoint ? 'spawn_point' : (PART_TYPE_MAP[part.type] || 'block'),
    name: part.name,
    anchored: part.anchored,
    visible: true,
    material: MATERIAL_TO_PLATFORM[part.material] || 'plastic',
    transparency: part.transparency,
    reflectance: part.reflectance,
  };
}

/**
 * Convert platform PrimitiveData to a StudioPart for loading
 */
export function primitiveToStudioPart(prim: PrimitiveData): StudioPart {
  const color = Array.isArray(prim.color) && prim.color.length >= 3
    ? rgb01ToHex(prim.color[0], prim.color[1], prim.color[2])
    : '#4a90d9';

  const isSpawn = prim.shape_type === 'spawn_point';

  return {
    id: prim.id || `obj_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
    name: prim.name || (isSpawn ? 'SpawnLocation' : 'Part'),
    type: SHAPE_TYPE_MAP[prim.shape_type] || 'Block',
    position: {
      x: prim.position?.[0] ?? 0,
      y: prim.position?.[1] ?? 0,
      z: prim.position?.[2] ?? 0,
    },
    size: {
      x: prim.size?.[0] ?? 4,
      y: prim.size?.[1] ?? 1,
      z: prim.size?.[2] ?? 4,
    },
    rotation: {
      x: prim.rotation?.[0] ?? 0,
      y: prim.rotation?.[1] ?? 0,
      z: prim.rotation?.[2] ?? 0,
    },
    color,
    material: MATERIAL_TO_STUDIO[prim.material || 'plastic'] || 'Plastic',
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
    isSpawnPoint: isSpawn,
  };
}

/**
 * Serialize the studio state to a saveable Partial<GameData>.
 *
 * v2.0: this now builds LIGHT METADATA ONLY (name, spawn point, world
 * settings, multiplayer flags). The world itself travels as PLAIN
 * studioState JSON - see buildPublishGameData() - and the server stores
 * it that way (encryption only happens on File > Export, per the
 * user's decision).
 */
export function studioStateToGameData(
  objects: Map<string, StudioObject>,
  name: string = 'Untitled Game',
  description: string = '',
  creator: string = '',
): Partial<GameData> {
  let spawnPoint: number[] | null = null;
  let spawnFound = false;

  objects.forEach((obj) => {
    if (isPart(obj)) {
      // Find the first spawn point for the game's spawn_point
      if (obj.isSpawnPoint && !spawnFound) {
        spawnPoint = [obj.position.x, obj.position.y + obj.size.y / 2 + 1.5, obj.position.z];
        spawnFound = true;
      }
    }
  });

  const worldSettings = useStudioStore.getState().worldSettings;

  // If no spawn point part found, use the world settings spawn point
  if (!spawnFound && worldSettings.spawnPointPosition) {
    spawnPoint = [worldSettings.spawnPointPosition.x, worldSettings.spawnPointPosition.y, worldSettings.spawnPointPosition.z];
  }
  // Final fallback
  if (!spawnPoint) {
    spawnPoint = [0, 0.15, 0];
  }

  // Baseplate color matching the editor baseplate (#3d6666)
  const baseplateColorRgb = hexToRgb01('#3d6666');

  return {
    name,
    description,
    creator,
    public: true,
    // v1.0 (r12): multiplayer is now DERIVED from the world's max players
    // instead of a hardcoded false. The lobby's new Multiplayer/Singleplayer
    // filters key off this flag, and a studio world with room for more than
    // one player (the default is 10) IS a multiplayer world. Quick Create
    // already did the same (its toggle sets max_players 10 vs 1).
    multiplayer: (worldSettings.maxPlayers ?? 10) > 1,
    spawn_point: spawnPoint,
    sky_color_top: hexToRgb01(worldSettings.skyColorTop),
    sky_color_bottom: hexToRgb01(worldSettings.skyColorBottom),
    baseplate_color: baseplateColorRgb,
    baseplate_size: worldSettings.baseplateSize,
    max_players: worldSettings.maxPlayers,
  };
}

/**
 * v2.0: the full publish payload - light metadata + the world as PLAIN
 * studioState JSON. The server stores exactly this (no encryption on
 * the working copy); File > Export is the only encrypted format now.
 */
export async function buildPublishGameData(
  objects: Map<string, StudioObject>,
  name: string = 'Untitled Game',
  description: string = '',
  creator: string = '',
): Promise<Partial<GameData>> {
  const gameData = studioStateToGameData(objects, name, description, creator);
  (gameData as any).studioState = buildPublishStudioState(name, description);
  return gameData;
}

/**
 * Deserialize a game for the studio to load
 */
export function gameDataToStudioState(game: GameData): StudioObject[] {
  const studioObjects: StudioObject[] = [];
  for (const prim of (game.primitives || [])) {
    if (prim.shape_type === 'player') continue;
    studioObjects.push(primitiveToStudioPart(prim));
  }
  return studioObjects;
}

// ==================== WRAPPER COMPONENT ====================

interface WeildCreateStudioProps {
  user: UserData;
  onCreateGame: (game: Partial<GameData>) => Promise<GameData | null>;
  /** v13.9: update an existing published game (edit session) instead of creating. */
  onUpdateGame?: (id: string, game: Partial<GameData>) => Promise<GameData | null>;
  onPlayGame: (game: GameData) => void;
  onExit?: () => void;
  savedState?: any;
  /** 1.0.1: launch the FULL-SCREEN Test Play (v13.11 flow) with the current studio state. */
  onTestPlay?: (state: any) => void;
  /** v13.9: id of the published game to load into the editor for editing (Inventory ▸ Edit). */
  editGameId?: string | null;
}

export default function WeildCreateStudio({
  user,
  onCreateGame,
  onUpdateGame,
  onPlayGame,
  onExit,
  savedState,
  onTestPlay,
  editGameId,
}: WeildCreateStudioProps) {
  const initializedRef = useRef(false);

  // Sync the user's avatar into the studio store so play mode uses the REAL character
  useEffect(() => {
    if (user?.avatar) {
      useStudioStore.getState().setAvatar(user.avatar);
    }
  }, [user?.avatar]);

  // Load saved state or existing game on mount
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    // ─── Returning from Test Play ───
    // When the user clicks "Back" from Test Play, the global studio store
    // ALREADY has their work-in-progress state (the GamePlayer never
    // overwrote it for test play - it only called startTestPlayMode which
    // snapshots + restores). So we should NOT reload from savedState -
    // that would clobber joints, worldSettings, terrain, etc.
    //
    // We only load from savedState if the store is empty (fresh editor
    // session) OR if savedState carries a full studioState snapshot that
    // differs from what's in the store.
    const storeState = useStudioStore.getState();
    const storeHasObjects = storeState.objects.size > 0;

    if (savedState) {
      try {
        // Preferred path: savedState has a full studioState snapshot.
        // Use restoreStudioState for a complete 1:1 restore (objects,
        // joints, worldSettings, terrain, WeildCode rules, etc.).
        if (savedState.studioState && isValidStudioState(savedState.studioState)) {
          // Only restore if the store is empty OR if the snapshot is
          // different from what's already loaded (avoids needlessly
          // clobbering state that's already correct).
          if (!storeHasObjects) {
            restoreStudioState(savedState.studioState as StudioProjectState);
          }
        } else if (savedState.studioObjects && !storeHasObjects) {
          // Legacy partial state (just objects) - only load if store is empty.
          useStudioStore.getState().loadProject({ objects: savedState.studioObjects });
        } else if (savedState.primitives && !storeHasObjects) {
          // Even older legacy state (just primitives) - convert + load.
          const studioObjects = gameDataToStudioState(savedState as GameData);
          useStudioStore.getState().loadProject({ objects: studioObjects });
        }
      } catch (e) {
        console.error('Failed to restore studio state:', e);
      }
    }

    // Ensure a default spawn point exists - same as the one from the parts menu
    const store = useStudioStore.getState();
    const hasSpawn = Array.from(store.objects.values()).some(obj => isPart(obj) && obj.isSpawnPoint);
    if (!hasSpawn) {
      store.addSpawnPoint();
    }

    // v13.4: if we're RETURNING from Test Play, the store still holds the
    // scene but this editor canvas mounts everything fresh - restart the
    // progressive reveal so big maps don't mount in one frozen commit.
    if (useStudioStore.getState().objects.size > 300) {
      useStudioStore.getState().restartPartReveal();
    }
  }, [savedState]);

  // ─── v1.4: on-device private drafts ───
  // RESTORE: a fresh studio session with an empty store reopens the draft
  // that was last open on this device (private builds survive restarts,
  // never having touched a server). Skipped for edit sessions and when a
  // savedState/test-play return already filled the store.
  useEffect(() => {
    if (editGameId) return; // published-game edit session wins
    const store = useStudioStore.getState();
    const storeHasObjects = store.objects.size > 0;
    if (storeHasObjects || store.playState.isPlaying) return;
    const draftId = getCurrentDraftId();
    if (!draftId) return;
    let cancelled = false;
    (async () => {
      try {
        const meta = await loadLocalDraft(draftId);
        if (cancelled) return;
        useStudioStore.getState().addConsoleMessage(
          'success',
          `Reopened your private draft "${meta.name}" (${meta.objectCount} objects) - saved on this device only.`,
        );
      } catch {
        // Draft deleted/corrupt - forget the pointer, start fresh.
        setCurrentDraftId(null);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // AUTOSAVE: every 30s while building (and once on unmount) the current
  // world is snapshotted to the device - encrypted, private, no network.
  // Never during play/simulation (the store is mid-snapshot there).
  const draftNameRef = useRef<string>('My Draft');
  useEffect(() => {
    const saveIfDirty = async (reason: 'interval' | 'exit') => {
      const store = useStudioStore.getState();
      if (store.playState.isPlaying || store.simulationState.isSimulating) return;
      if (store.objects.size === 0) return; // nothing to keep
      const universeName = store.currentUniverseId
        ? (store.universes.get(store.currentUniverseId)?.name || '')
        : '';
      const name = store.editingPublishedGame?.name || universeName || draftNameRef.current;
      draftNameRef.current = name;
      try {
        await saveLocalDraft({ id: getCurrentDraftId(), name, description: store.editingPublishedGame?.description || '' });
      } catch {
        /* storage full/unavailable - the manual Save Draft button reports details */
      }
      if (reason === 'exit') {
        useStudioStore.getState().addConsoleMessage('info', 'Draft auto-saved on this device.');
      }
    };
    const interval = setInterval(() => { void saveIfDirty('interval'); }, 30000);
    const onExit = () => { void saveIfDirty('exit'); };
    window.addEventListener('beforeunload', onExit);
    return () => {
      clearInterval(interval);
      window.removeEventListener('beforeunload', onExit);
      void saveIfDirty('exit');
    };
  }, []);

  // ─── v13.9: Edit session for an ALREADY-PUBLISHED game ───
  // Inventory ▸ Edit mounts the studio with editGameId set. We fetch the
  // published game from the server, restore its full studio state 1:1, and
  // record the session in the studio store (editingPublishedGame) so the
  // Publish/Save flows UPDATE that game instead of creating a new one.
  // When RETURNING from Test Play the store still holds both the in-progress
  // scene AND the matching editingPublishedGame - this effect then skips,
  // so nothing is re-fetched and the user's work is preserved.
  useEffect(() => {
    if (!editGameId) return;
    if (useStudioStore.getState().editingPublishedGame?.id === editGameId) return;
    let cancelled = false;
    (async () => {
      try {
        const game = await apiFetch(`/games?id=${encodeURIComponent(editGameId)}`) as GameData;
        if (cancelled) return;
        const store = useStudioStore.getState();
        if (!game || !game.id) {
          store.addConsoleMessage('error', 'Could not load that game. It may have been deleted.');
          return;
        }
        if (game.creator !== user.username) {
          store.addConsoleMessage('error', 'You can only edit your own games.');
          return;
        }
        // v2.0: the world arrives as PLAIN studioState JSON; older
        // v1.x rows (encrypted world_b64) are decrypted by the fallback.
        const studioState = await decodeGameWorld(game);
        if (studioState) {
          restoreStudioState(studioState);
          const objCount = studioState.objects.length;
          store.addConsoleMessage('success', `Editing "${game.name}" (${objCount} objects). Publish will UPDATE this game.`);
        } else if (game.primitives && game.primitives.length > 0) {
          // Legacy fallback (pre-studioState games) - basic geometry only.
          const studioObjects = gameDataToStudioState(game);
          useStudioStore.getState().loadProject({ objects: studioObjects });
          useStudioStore.getState().addConsoleMessage('warn', `Editing legacy game "${game.name}" (basic parts only; character, joints, terrain and rules were not captured). Re-publish to capture the full state.`);
        } else {
          useStudioStore.getState().addConsoleMessage('warn', `Game "${game.name}" has no objects to load, starting from the current scene.`);
        }
        useStudioStore.getState().setEditingPublishedGame({
          id: game.id,
          name: game.name || 'Untitled Game',
          description: game.description || '',
          isPublic: game.public !== false,
        });
      } catch (e: any) {
        useStudioStore.getState().addConsoleMessage('error', `Failed to load game for editing: ${e.message}`);
      }
    })();
    return () => { cancelled = true; };
  }, [editGameId, user.username]);

  // ─── Save / publish in-flight tracking ───
  // Prevents spam-clicking the floating Save button (or Ctrl+S) from
  // creating duplicate published games. Both the keyboard shortcut and
  // the button check this flag.
  const [saving, setSaving] = useState(false);

  // v1.1 (user request): guests can now SAVE their project as a local draft
  // from the floating Save button. A popup asks for a filename first
  // ("What name should the file have?" with a "My Game..." placeholder),
  // a green Save button and a red Cancel button. The draft goes to
  // IndexedDB (device-local), so guests don't need a server account.
  const [guestSaveOpen, setGuestSaveOpen] = useState(false);
  const [guestSaveName, setGuestSaveName] = useState('My Game');
  const [guestSaving, setGuestSaving] = useState(false);

  const handleGuestSave = useCallback(async () => {
    if (guestSaving) return;
    setGuestSaving(true);
    try {
      const name = (guestSaveName || '').trim() || 'My Game';
      // Reuse the existing local-draft machinery (the same path File > My
      // Drafts > Save Draft uses) so the draft shows up in that list and
      // can be loaded back later.
      await saveLocalDraft({ name, description: 'Saved as a guest' });
      useStudioStore.getState().addConsoleMessage('success', `Saved draft "${name}" to this device. Sign up to publish it!`);
      setGuestSaveOpen(false);
    } catch (e: any) {
      useStudioStore.getState().addConsoleMessage('error', `Could not save draft: ${e?.message || e}`);
    } finally {
      setGuestSaving(false);
    }
  }, [guestSaveName, guestSaving]);

  const handleSave = useCallback(async () => {
    if (saving) return;
    // v1.1 (user request): guests can now SAVE (as a local draft) instead
    // of being told "you can't". The popup below asks for a filename and
    // routes the save into IndexedDB. Logged-in users still publish to
    // the platform as before.
    if (user.is_guest) {
      setGuestSaveOpen(true);
      return;
    }
    setSaving(true);
    try {
      const state = useStudioStore.getState();
      const editing = state.editingPublishedGame;
      // v2.0: the world ships as PLAIN studioState JSON (see
      // buildPublishGameData). File > Export stays encrypted.
      const gameData = await buildPublishGameData(
        state.objects,
        editing?.name || 'Untitled Game',
        editing?.description || 'Created in WeildBuild Studio',
        user.username,
      );
      // 1.0.2: refresh the studio-view thumbnail on every save so edits to
      // the project update the lobby photo too.
      const saveThumb = captureStudioThumbnail();
      if (saveThumb) (gameData as any).thumbnail = saveThumb;
      // v13.9: inside an edit session, Save UPDATES the published game.
      let result: GameData | null = null;
      if (editing && onUpdateGame) {
        result = await onUpdateGame(editing.id, gameData);
        if (result) {
          useStudioStore.getState().addConsoleMessage('success', `Game updated: ${result.name} (${result.id})`);
        } else {
          useStudioStore.getState().addConsoleMessage('error', 'Failed to update game');
        }
      } else {
        result = await onCreateGame(gameData);
        if (result) {
          useStudioStore.getState().addConsoleMessage('success', `Game saved: ${result.name} (${result.id})`);
        } else {
          useStudioStore.getState().addConsoleMessage('error', 'Failed to save game');
        }
      }
    } finally {
      setSaving(false);
    }
  }, [onCreateGame, onUpdateGame, user.username, saving]);

  const handleTestPlay = useCallback(() => {
    const state = useStudioStore.getState();

    // 1.0.1: Test Play is the FULL-SCREEN game player again (the user asked
    // for "the old one (the full screen one)" back - the v13.11 flow). The
    // editor unmounts, the real GamePlayer takes over (loading screen with
    // the spinning cube + fade, HUD, chat, mobile controls - the works),
    // and pressing Back returns here with the work-in-progress intact (the
    // global studio store keeps it; the GamePlayer only snapshots/restores
    // via startTestPlayMode).

    // Deselect any active tool (switch back to Select) so brush/place tools
    // don't carry over into the game view. Also clear the selection so no
    // part appears highlighted in the game.
    state.setActiveTool('Select');
    state.clearSelection();
    state.setGroupModeIds([]);
    state.setUnionModeIds([]);

    const gameData = studioStateToGameData(
      state.objects,
      'Test Play',
      'Test game from WeildBuild Studio',
      user.username,
    );

    const studioObjects: StudioObject[] = [];
    state.objects.forEach((obj) => studioObjects.push(obj));

    const stateForTestPlay = {
      ...gameData,
      studioObjects,
    };

    if (onTestPlay) {
      onTestPlay(stateForTestPlay);
    }
  }, [onTestPlay, user.username]);

  // ─── Publish in-flight tracking ───
  // Prevents spam-clicking Publish from creating duplicate games. The
  // PublishDialog dispatches a 'weildcreate-publish' custom event which
  // handlePublishEvent picks up. We gate on this flag and also broadcast
  // a 'weildcreate-publish-done' event back so the dialog can keep its
  // publishing spinner visible until the network call resolves.
  const [publishing, setPublishing] = useState(false);

  // Listen for custom events from RibbonToolbar
  useEffect(() => {
    const handleTestPlayEvent = (e: Event) => {
      // Claim the event so the ribbon knows the full-screen launcher took
      // over (in the standalone /studio route nobody claims it, and the
      // ribbon falls back to the in-studio play view).
      e.preventDefault();
      handleTestPlay();
    };

    const handlePublishEvent = async (e: Event) => {
      if (publishing) return;
      // v1.0 (r12) GUEST GUARD: same rule as the Save button - publishing
      // needs a real account. Guests keep building + Test Play + exporting
      // .wbworld files (File > Export); only platform publishing is locked.
      if (user.is_guest) {
        useStudioStore.getState().addConsoleMessage('error', "Guests can't publish. Create a free account to publish your worlds!");
        window.dispatchEvent(new CustomEvent('weildcreate-publish-done'));
        return;
      }
      setPublishing(true);
      const customEvent = e as CustomEvent;
      const { name, description, isPublic } = customEvent.detail || {};
      const state = useStudioStore.getState();
      const editing = state.editingPublishedGame;
      // v2.0: the world ships as PLAIN studioState JSON (see
      // buildPublishGameData). File > Export stays encrypted.
      const gameData = await buildPublishGameData(
        state.objects,
        name || editing?.name || 'Untitled Game',
        description ?? editing?.description ?? '',
        user.username,
      );
      if (!isPublic) {
        (gameData as any).public = false;
      } else {
        (gameData as any).public = true;
      }
      // 1.0.2 GAME THUMBNAILS: capture a studio-view photo of the project
      // at publish time - the lobby cards show real pictures instead of
      // the generic console icon. (Fails soft: without it the card simply
      // keeps the classic icon.)
      const thumb = captureStudioThumbnail();
      if (thumb) (gameData as any).thumbnail = thumb;
      try {
        // v13.9: inside an edit session (Inventory ▸ Edit), Publish UPDATES
        // the existing published game instead of creating a new copy.
        let result: GameData | null = null;
        if (editing && onUpdateGame) {
          result = await onUpdateGame(editing.id, gameData);
          if (result) {
            // Keep the session label in sync with any rename in the dialog.
            useStudioStore.getState().setEditingPublishedGame({
              id: editing.id,
              name: result.name || name || editing.name,
              description: description ?? editing.description,
              isPublic: isPublic !== false,
            });
            state.addConsoleMessage('success', `Updated published game: ${result.name} (${result.id})`);
          } else {
            state.addConsoleMessage('error', 'Failed to update game');
          }
        } else {
          result = await onCreateGame(gameData);
          if (result) {
            state.addConsoleMessage('success', `Published: ${result.name} (${result.id})`);
          } else {
            state.addConsoleMessage('error', 'Failed to publish game');
          }
        }
      } finally {
        setPublishing(false);
        // Notify the PublishDialog that the publish finished (success or fail)
        window.dispatchEvent(new CustomEvent('weildcreate-publish-done'));
      }
    };

    window.addEventListener('weildcreate-testplay', handleTestPlayEvent);
    window.addEventListener('weildcreate-publish', handlePublishEvent);

    return () => {
      window.removeEventListener('weildcreate-testplay', handleTestPlayEvent);
      window.removeEventListener('weildcreate-publish', handlePublishEvent);
    };
  }, [handleTestPlay, onCreateGame, onUpdateGame, user.username, publishing]);

  // Listen for keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // v13.3: never trigger shortcuts while typing in a text box
      // (Escape while renaming a part used to exit the whole studio!)
      const activeEl = document.activeElement as HTMLElement | null;
      const typing = !!activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
      // v1.0: Esc NO LONGER exits the editor. Esc is reserved for the studio
      // tools (canceling block placement, closing popups, leaving group
      // mode) - it conflicted with "Esc to cancel" while placing a part.
      // Leave the editor with the Exit button instead.
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSave]);

  return (
    <div className="w-full h-full relative">
      <StudioLayout />
      {/* Floating action bar for platform integration */}
      <div className="absolute top-1 right-3 z-50 flex items-center gap-1.5">
        <button
          onClick={() => { playClickSound(); handleTestPlay(); }}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-white transition-all hover:brightness-110 active:translate-y-0.5 text-xs font-bold"
          style={{ background: 'linear-gradient(180deg, #6ff09a 0%, #3ecf6a 100%)', color: '#0c3a1e', border: '2px solid #0a0724', boxShadow: '0 2.5px 0 #060417, inset 0 1.5px 0 rgba(255,255,255,.35)' }}
          title="Test Play (launches your game full screen, like a published game. Back returns to the studio)"
        >
          <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
            <path d="M6.3 2.841A1.5 1.5 0 004 4.11V15.89a1.5 1.5 0 002.3 1.269l9.344-5.89a1.5 1.5 0 000-2.538L6.3 2.84z" />
          </svg>
          Test Play
        </button>
        <button
          onClick={() => { playClickSound(); handleSave(); }}
          disabled={saving}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${ saving ? 'opacity-60 cursor-not-allowed' : 'hover:brightness-110 active:translate-y-0.5' }`}
          style={{ background: 'linear-gradient(180deg, #7b84ff 0%, #5865f2 100%)', border: '2px solid #0a0724', boxShadow: '0 2.5px 0 #060417, inset 0 1.5px 0 rgba(255,255,255,.25)' }}
          title={
            user.is_guest
              ? 'Save this project as a local draft on your device (guests cannot publish to the platform - sign up for that)'
              : (saving ? 'Saving...' : 'Save game (Ctrl+S)')
          }
        >
          {saving ? (
            <svg className="w-3.5 h-3.5 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
          ) : (
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" />
            </svg>
          )}
          {saving ? 'Saving...' : 'Save'}
        </button>
        {onExit && (
          <button
            onClick={() => { playClickSound(); onExit(); }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all hover:brightness-110 active:translate-y-0.5 text-xs font-bold"
            style={{ background: 'linear-gradient(180deg, #ff9a8a 0%, #ff6b5e 100%)', border: '2px solid #0a0724', boxShadow: '0 2.5px 0 #060417, inset 0 1.5px 0 rgba(255,255,255,.25)' }}
            title="Exit to lobby"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
            Exit
          </button>
        )}
      </div>

      {/* v1.1 (user request): guest save popup. Asks for a filename, has a
          green Save button and a red Cancel button. The draft is saved
          locally (IndexedDB) - guests can keep their work without an account. */}
      {guestSaveOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 200,
            background: 'rgba(10, 7, 36, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          onClick={() => !guestSaving && setGuestSaveOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: 'linear-gradient(180deg, #1c1747 0%, #14102f 100%)',
              border: '3px solid #0a0724',
              borderRadius: 14,
              boxShadow: '0 6px 0 #060417, 0 12px 28px rgba(0,0,0,.55)',
              padding: 22,
              width: 'min(420px, 92vw)',
              color: '#fff',
            }}
          >
            <h3
              style={{
                fontFamily: 'var(--font-display), "Trebuchet MS", sans-serif',
                fontSize: 18,
                fontWeight: 800,
                color: '#ffd75e',
                textShadow: '0 2px 0 #060417',
                margin: 0,
                textAlign: 'center',
              }}
            >
              Save your game
            </h3>
            <p style={{ fontSize: 12, color: '#c8c2f5', textAlign: 'center', margin: '6px 0 16px' }}>
              What name should the file have?
            </p>
            <input
              type="text"
              value={guestSaveName}
              onChange={(e) => setGuestSaveName(e.target.value)}
              placeholder="My Game..."
              maxLength={60}
              autoFocus
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleGuestSave(); } }}
              style={{
                width: '100%',
                background: '#0a0724',
                border: '2px solid #2a2363',
                borderRadius: 8,
                color: '#fff',
                padding: '10px 12px',
                fontSize: 14,
                fontWeight: 600,
                outline: 'none',
              }}
            />
            <p style={{ fontSize: 10, color: '#8b80c0', marginTop: 8, marginBottom: 14 }}>
              Saved on this device as a local draft. Sign up for an account to publish games to the WeildBuild platform.
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                onClick={() => { playClickSound(); handleGuestSave(); }}
                disabled={guestSaving}
                style={{
                  flex: 1,
                  background: 'linear-gradient(180deg, #6ff09a 0%, #3ecf6a 100%)',
                  color: '#0c3a1e',
                  border: '2.5px solid #0a0724',
                  borderRadius: 8,
                  boxShadow: '0 3px 0 #060417, inset 0 1.5px 0 rgba(255,255,255,.35)',
                  padding: '10px 14px',
                  fontSize: 14,
                  fontWeight: 800,
                  cursor: guestSaving ? 'not-allowed' : 'pointer',
                  opacity: guestSaving ? 0.6 : 1,
                }}
              >
                {guestSaving ? 'Saving...' : 'Save'}
              </button>
              <button
                onClick={() => { playClickSound(); setGuestSaveOpen(false); }}
                disabled={guestSaving}
                style={{
                  flex: 1,
                  background: 'linear-gradient(180deg, #ff9a8a 0%, #ff6b5e 100%)',
                  color: '#fff',
                  border: '2.5px solid #0a0724',
                  borderRadius: 8,
                  boxShadow: '0 3px 0 #060417, inset 0 1.5px 0 rgba(255,255,255,.25)',
                  padding: '10px 14px',
                  fontSize: 14,
                  fontWeight: 800,
                  cursor: guestSaving ? 'not-allowed' : 'pointer',
                  opacity: guestSaving ? 0.6 : 1,
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
