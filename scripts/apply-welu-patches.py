#!/usr/bin/env python3
"""Apply ALL remaining WeLua/inventory integration patches in one pass."""
import re, sys

ROOT = "/home/z/my-project/platform/extracted/WeildBuild/platform/src"
report = []

def patch(path, old, new, must=True, count=1, regex=False):
    full = f"{ROOT}/{path}"
    try:
        with open(full) as f:
            content = f.read()
    except FileNotFoundError:
        report.append(f"MISS  {path}: file not found")
        return False
    if regex:
        new_content, n = re.subn(old, new, content, count=count)
    else:
        n = content.count(old)
        if n == 0:
            report.append(f"SKIP  {path}: anchor not found: {old[:60]!r}")
            return False
        new_content = content.replace(old, new, count if count else -1)
    with open(full, "w") as f:
        f.write(new_content)
    report.append(f"OK    {path}: {n} replaced")
    return True

# ═══ 1. wb-block-editor.ts — categories for the new actions ═══
patch("lib/wb-block-editor.ts",
  "  add_rule: 'variables',\n};",
  """  add_rule: 'variables',

  // WeLua pass: inventory + world actions
  give_item: 'players',
  remove_item: 'players',
  drop_item: 'players',
  set_gravity: 'physics',
  set_time_of_day: 'looks',
  set_weather: 'looks',
  weld_parts: 'physics',
  break_joints: 'physics',
  apply_impulse: 'motion',
  set_visible: 'looks',
};""")

# ═══ 2. weildcode-engine.ts ═══
# 2a. imports
patch("lib/weildcode-engine.ts",
  "import { playSound, playCue } from './sounds';",
  """import { playSound, playCue } from './sounds';
import { WB_CAMERA_BRIDGE } from './welu/welu-runtime';
import { playerInventory } from './player-inventory';""")

# 2b. isRunning guards (edit-mode rules never fire)
patch("lib/weildcode-engine.ts",
  "  handleDestroyed(partId: string): void {",
  "  handleDestroyed(partId: string): void {\n    if (!this.isRunning) return; // fix: edit-mode deletes never ran rules before")
patch("lib/weildcode-engine.ts",
  "  handlePropertyChanged(partId: string, property: string): void {",
  "  handlePropertyChanged(partId: string, property: string): void {\n    if (!this.isRunning) return; // fix: editing properties in EDIT mode never fired rules")

# 2c. part-level on_timer rules now get scheduled (they never fired)
patch("lib/weildcode-engine.ts",
  """    // v7 FIX: game-level on_timer rules were never scheduled anywhere (only
    // part rules were), so a timer attached to a GAME rule silently never
    // fired. Schedule them here; updateTimers already knows the partId === ''
    // game path.""",
  """    // FIX (WeLua pass): PART-level on_timer rules were also never scheduled
    // (nothing ever called fireTrigger(..., 'on_timer')), so timers on parts
    // silently never fired. Schedule every part's timer rules here too.
    state.objects.forEach((obj) => {
      if (!isPart(obj)) return;
      for (const rule of obj.rules || []) {
        if (rule.enabled && rule.trigger.type === 'on_timer') this.setupTimer(rule, obj.id);
      }
    });

    // v7 FIX: game-level on_timer rules were never scheduled anywhere (only
    // part rules were), so a timer attached to a GAME rule silently never
    // fired. Schedule them here; updateTimers already knows the partId === ''
    // game path.""")

# 2d. camera placeholder -> real implementation + new actions.
#     The placeholder text appears in BOTH executeGameAction and executeAction.
PLACEHOLDER = """      case 'camera_follow_character':
      case 'camera_characterlook_lock':
      case 'camera_can_orbit':
      case 'camera_can_look_through':
      case 'camera_position':
      case 'camera_yaw':
      case 'camera_pitch': {
        useStudioStore.getState().addConsoleMessage(
          'info',
          `[WeildCode] Camera action "${action.type}" is a placeholder (pass 21) - not wired to the camera yet.`,
        );
        break;
      }"""

GAME_IMPL = """      case 'camera_follow_character':
      case 'camera_characterlook_lock':
      case 'camera_can_orbit':
      case 'camera_can_look_through':
      case 'camera_position':
      case 'camera_yaw':
      case 'camera_pitch': {
        this.executeCameraAction(action);
        break;
      }
      case 'give_item': {
        const inv = (globalThis as any).__wbPlayerInventory;
        const name = this.paramString('', action.params.itemName, '');
        if (inv && name && inv.giveItemByName) inv.giveItemByName(name);
        break;
      }
      case 'remove_item': {
        const inv = (globalThis as any).__wbPlayerInventory;
        const name = this.paramString('', action.params.itemName, '');
        if (inv && name && inv.removeItemByName) inv.removeItemByName(name);
        break;
      }
      case 'drop_item': {
        const inv = (globalThis as any).__wbPlayerInventory;
        const name = this.paramString('', action.params.itemName, '');
        if (inv && inv.dropItemByName) inv.dropItemByName(name || undefined as any);
        break;
      }
      case 'set_gravity': {
        const g = Math.max(-200, Math.min(0, this.paramNumber('', action.params.gravity, -35)));
        useStudioStore.getState().setPhysicsSettings({ gravity: g });
        useStudioStore.getState().setWorldSettings({ gravity: g });
        break;
      }
      case 'set_time_of_day': {
        const t = ((this.paramNumber('', action.params.timeOfDay, 12) % 24) + 24) % 24;
        useStudioStore.getState().setWorldSettings({ timeOfDay: t });
        break;
      }
      case 'set_weather': {
        const w = String(action.params.weatherType || 'rain');
        if (['clear', 'cloudy', 'rain', 'snow'].includes(w)) {
          useStudioStore.getState().setWorldSettings({ weatherType: w as any });
        }
        break;
      }"""

PART_IMPL = """      case 'camera_follow_character':
      case 'camera_characterlook_lock':
      case 'camera_can_orbit':
      case 'camera_can_look_through':
      case 'camera_position':
      case 'camera_yaw':
      case 'camera_pitch': {
        this.executeCameraAction(action);
        break;
      }
      case 'give_item': {
        const inv = (globalThis as any).__wbPlayerInventory;
        const name = this.paramString(partId, action.params.itemName, '');
        if (inv && name && inv.giveItemByName) inv.giveItemByName(name);
        break;
      }
      case 'remove_item': {
        const inv = (globalThis as any).__wbPlayerInventory;
        const name = this.paramString(partId, action.params.itemName, '');
        if (inv && name && inv.removeItemByName) inv.removeItemByName(name);
        break;
      }
      case 'drop_item': {
        const inv = (globalThis as any).__wbPlayerInventory;
        const name = this.paramString(partId, action.params.itemName, '');
        if (inv && inv.dropItemByName) inv.dropItemByName(name || undefined as any);
        break;
      }
      case 'set_gravity': {
        const g = Math.max(-200, Math.min(0, this.paramNumber(partId, action.params.gravity, -35)));
        useStudioStore.getState().setPhysicsSettings({ gravity: g });
        useStudioStore.getState().setWorldSettings({ gravity: g });
        break;
      }
      case 'set_time_of_day': {
        const t = ((this.paramNumber(partId, action.params.timeOfDay, 12) % 24) + 24) % 24;
        useStudioStore.getState().setWorldSettings({ timeOfDay: t });
        break;
      }
      case 'set_weather': {
        const w = String(action.params.weatherType || 'rain');
        if (['clear', 'cloudy', 'rain', 'snow'].includes(w)) {
          useStudioStore.getState().setWorldSettings({ weatherType: w as any });
        }
        break;
      }
      case 'weld_parts': {
        const targetName = this.paramString(partId, action.params.targetName, '');
        const target = targetName ? this.findPartByName(targetName) : null;
        if (target && isPart(target) && target.id !== partId) {
          useStudioStore.getState().addJoint({
            id: `joint_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            type: 'Weld', partAId: partId, partBId: target.id, enabled: true,
          });
        }
        break;
      }
      case 'break_joints': {
        useStudioStore.getState().breakJoints(partId);
        break;
      }
      case 'apply_impulse': {
        const f = this.paramVector(partId, action.params.force, { x: 0, y: 50, z: 0 });
        const world = (globalThis as any).__weildPhysicsWorld;
        if (world?.addImpulse) world.addImpulse(partId, f, 0.25);
        break;
      }
      case 'set_visible': {
        useStudioStore.getState().updateObject(partId, { showInWorld: action.params.enabled !== false } as any);
        break;
      }"""

# The placeholder exists twice (executeGameAction + executeAction). Replace
# the LAST occurrence with the part version, the FIRST with the game version.
with open(f"{ROOT}/lib/weildcode-engine.ts") as f:
    eng = f.read()
if eng.count(PLACEHOLDER) >= 2:
    # replace last
    idx = eng.rfind(PLACEHOLDER)
    eng = eng[:idx] + PART_IMPL + eng[idx + len(PLACEHOLDER):]
    # replace first remaining
    idx = eng.find(PLACEHOLDER)
    eng = eng[:idx] + GAME_IMPL + eng[idx + len(PLACEHOLDER):]
    with open(f"{ROOT}/lib/weildcode-engine.ts", "w") as f:
        f.write(eng)
    report.append("OK    weildcode-engine.ts: camera + new actions (both switches)")
elif eng.count(PLACEHOLDER) == 1:
    eng = eng.replace(PLACEHOLDER, PART_IMPL)
    with open(f"{ROOT}/lib/weildcode-engine.ts", "w") as f:
        f.write(eng)
    report.append("OK    weildcode-engine.ts: camera + new actions (one switch)")
else:
    report.append("SKIP  weildcode-engine.ts: camera placeholder anchor not found")

# 2e. executeCameraAction helper + handleKeyPress, inserted before stop()
patch("lib/weildcode-engine.ts",
  "  stop() {\n    this.isRunning = false;",
  """  /** pass 21 camera actions, now WIRED: the four behaviour flags write
   *  worldSettings (which the play camera reads every frame); position /
   *  yaw / pitch write the WB_CAMERA_BRIDGE one-shot that
   *  GamePlayerCharacter applies the next frame (cutscene shots). */
  private executeCameraAction(action: WeildCodeAction) {
    const store = useStudioStore.getState();
    switch (action.type) {
      case 'camera_follow_character':
        store.setWorldSettings({ cameraFollowCharacter: action.params.enabled !== false });
        break;
      case 'camera_characterlook_lock':
        store.setWorldSettings({ cameraCharacterLookLock: action.params.enabled !== false });
        break;
      case 'camera_can_orbit':
        store.setWorldSettings({ cameraCanOrbit: action.params.enabled !== false });
        break;
      case 'camera_can_look_through':
        store.setWorldSettings({ cameraCanLookThroughObjects: action.params.enabled !== false });
        break;
      case 'camera_position': {
        const p = this.paramVector('', action.params.position, { x: 0, y: 8, z: 14 });
        WB_CAMERA_BRIDGE.position = p;
        WB_CAMERA_BRIDGE.nonce++;
        break;
      }
      case 'camera_yaw': {
        WB_CAMERA_BRIDGE.yaw = ((this.paramNumber('', action.params.yaw, 0) % 360) + 360) % 360;
        WB_CAMERA_BRIDGE.nonce++;
        break;
      }
      case 'camera_pitch': {
        WB_CAMERA_BRIDGE.pitch = Math.max(-85, Math.min(85, this.paramNumber('', action.params.pitch, 15)));
        WB_CAMERA_BRIDGE.nonce++;
        break;
      }
      default: break;
    }
  }

  /** on_key_pressed: fires on every part rule (and game rules) whose key
   *  matches. Called by the play viewport's key handler. */
  handleKeyPress(key: string): void {
    if (!this.isRunning) return;
    const lower = key.toLowerCase();
    const state = useStudioStore.getState();
    state.objects.forEach((obj) => {
      if (!isPart(obj)) return;
      for (const rule of obj.rules || []) {
        if (!rule.enabled || rule.trigger.type !== 'on_key_pressed') continue;
        const param = String(rule.trigger.params.key ?? '').trim().toLowerCase();
        if (param && param !== lower) continue;
        this.executeActions(obj.id, rule.actions, rule.id);
      }
    });
    for (const rule of state.gameRules || []) {
      if (!rule.enabled || rule.trigger.type !== 'on_key_pressed') continue;
      const param = String(rule.trigger.params.key ?? '').trim().toLowerCase();
      if (param && param !== lower) continue;
      this.withActor(undefined, () => this.executeGameActions(rule.actions, rule.id));
    }
  }

  stop() {
    this.isRunning = false;""")

# ═══ 3. Viewport3D.tsx — lifecycle + click bridge ═══
patch("components/studio/Viewport3D.tsx",
  r"(import \{ weildCodeEngine \} from ['\"][^'\"]+['\"];)",
  r"\1\nimport { weluRuntime } from '@/lib/welu/welu-runtime';\nimport { playerInventory } from '@/lib/player-inventory';",
  regex=True)
patch("components/studio/Viewport3D.tsx",
  "      weildCodeEngine.stop();",
  "      weildCodeEngine.stop();\n      weluRuntime.stop();\n      playerInventory.stop();")
patch("components/studio/Viewport3D.tsx",
  "        weildCodeEngine.start();\n        addConsoleMessage('info', 'WeildCode engine started. Rules are now active.');",
  """        weildCodeEngine.start();
        weluRuntime.start();
        playerInventory.start();
        addConsoleMessage('info', 'WeildCode + WeLua engines started. Rules and scripts are active.');""")
patch("components/studio/Viewport3D.tsx",
  "        weildCodeEngine.handleClick(part.id);",
  "        weildCodeEngine.handleClick(part.id);\n        weluRuntime.handleClick(part.id);")

# ═══ 4. CharacterPartsRenderer.tsx — click bridge ═══
patch("components/studio/CharacterPartsRenderer.tsx",
  r"(import \{ weildCodeEngine \} from ['\"][^'\"]+['\"];)",
  r"\1\nimport { weluRuntime } from '@/lib/welu/welu-runtime';",
  regex=True)
patch("components/studio/CharacterPartsRenderer.tsx",
  "              weildCodeEngine.handleClick(part.id);",
  "              weildCodeEngine.handleClick(part.id);\n              weluRuntime.handleClick(part.id);")

# ═══ 5. GamePlayer.tsx — player event bridges ═══
patch("components/app/GamePlayer.tsx",
  r"(import \{ weildCodeEngine \} from ['\"][^'\"]+['\"];)",
  r"\1\nimport { weluRuntime } from '@/lib/welu/welu-runtime';",
  regex=True)
patch("components/app/GamePlayer.tsx",
  "    try { weildCodeEngine.setLocalUsername(user.username); } catch { /* rules must never break play */ }",
  "    try { weildCodeEngine.setLocalUsername(user.username); } catch { /* rules must never break play */ }\n    try { weluRuntime.setLocalUsername(user.username); } catch { /* ignore */ }")
patch("components/app/GamePlayer.tsx",
  "          try { weildCodeEngine.handlePlayerLeft(user.username); } catch { /* ignore */ }",
  "          try { weildCodeEngine.handlePlayerLeft(user.username); } catch { /* ignore */ }\n          try { weluRuntime.handlePlayerLeft(user.username); } catch { /* ignore */ }")
patch("components/app/GamePlayer.tsx",
  "      try { weildCodeEngine.handlePlayerJoined(user.username); } catch { /* rules must never break play */ }",
  "      try { weildCodeEngine.handlePlayerJoined(user.username); } catch { /* rules must never break play */ }\n      try { weluRuntime.handlePlayerJoined(user.username); } catch { /* ignore */ }")

# ═══ 6. RibbonToolbar.tsx — stop paths ═══
patch("components/studio/RibbonToolbar.tsx",
  r"(import \{ weildCodeEngine \} from ['\"][^'\"]+['\"];)",
  r"\1\nimport { weluRuntime } from '@/lib/welu/welu-runtime';\nimport { playerInventory } from '@/lib/player-inventory';",
  regex=True)
with open(f"{ROOT}/components/studio/RibbonToolbar.tsx") as f:
    rt = f.read()
n = rt.count("weildCodeEngine.stop();")
rt = rt.replace("weildCodeEngine.stop();", "weildCodeEngine.stop(); weluRuntime.stop(); playerInventory.stop();")
with open(f"{ROOT}/components/studio/RibbonToolbar.tsx", "w") as f:
    f.write(rt)
report.append(f"OK    RibbonToolbar.tsx: {n} stop sites patched")

# ═══ 7. StudioPlayViewport.tsx — the big wiring ═══
patch("components/studio/StudioPlayViewport.tsx",
  "import { weildCodeEngine } from '@/lib/weildcode-engine';",
  """import { weildCodeEngine } from '@/lib/weildcode-engine';
import { weluRuntime } from '@/lib/welu/welu-runtime';
import { playerInventory, WB_INVENTORY_BRIDGE, WB_INVENTORY_ARM_OVERRIDE } from '@/lib/player-inventory';
import { PlayerInventoryHotbar } from './PlayerInventoryHud';
import { HeldInventoryItem, InventoryAimSync } from './HeldInventoryItem';""")

# 7b. bridge writes (after the BTS bridge block)
patch("components/studio/StudioPlayViewport.tsx",
  "        BTS_PLAYER_BRIDGE.grounded = isGrounded.current;\n      }",
  """        BTS_PLAYER_BRIDGE.grounded = isGrounded.current;
      }
      // WeLua pass: the inventory bridge (held items follow the player in
      // EVERY game mode — written every frame like the TSF/BTS bridges).
      {
        camera.getWorldDirection(_btsCamDir);
        WB_INVENTORY_BRIDGE.x = playerPos.current[0];
        WB_INVENTORY_BRIDGE.y = playerPos.current[1];
        WB_INVENTORY_BRIDGE.z = playerPos.current[2];
        WB_INVENTORY_BRIDGE.bodyYaw = playerRot.current;
        WB_INVENTORY_BRIDGE.camX = _btsCamDir.x;
        WB_INVENTORY_BRIDGE.camY = _btsCamDir.y;
        WB_INVENTORY_BRIDGE.camZ = _btsCamDir.z;
      }""")

# 7c. arm override chain
patch("components/studio/StudioPlayViewport.tsx",
  "        rightArmRotationRef={gameMode === 'tower-sword-fight' ? TSF_ARM_OVERRIDE : gameMode === 'build-to-survive' ? BTS_ARM_OVERRIDE : undefined}",
  "        rightArmRotationRef={gameMode === 'tower-sword-fight' ? TSF_ARM_OVERRIDE : gameMode === 'build-to-survive' ? BTS_ARM_OVERRIDE : WB_INVENTORY_ARM_OVERRIDE}")

# 7d. held item + aim sync in the scene
patch("components/studio/StudioPlayViewport.tsx",
  "        gameMode={gameMode}\n        tsfManager={tsfManager ?? undefined}\n      />",
  """        gameMode={gameMode}
        tsfManager={tsfManager ?? undefined}
      />

      {/* WeLua pass: the player's held inventory item + the aim bridge
          for the E-key grab raycast. */}
      <InventoryAimSync />
      <HeldInventoryItem />""")

# 7e. keys 1-4 / E grab / Q drop + click-to-use + welu onKey
patch("components/studio/StudioPlayViewport.tsx",
  "  // v13.4: loading overlay while a big map mounts progressively",
  """  // ─── WeLua pass: inventory keys + click-to-use + WeLua key events ───
  // 1-4 select/deselect hotbar items (clicking the selected slot again
  // deselects it — handled inside the manager), E grabs the part/group
  // under the cursor into the inventory, Q drops the held item back into
  // the world, left-click USES the held item (arm swing + when_used).
  useEffect(() => {
    const isTyping = (e: Event) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable);
    };
    const lastMouse = { x: 0, y: 0, overCanvas: false };
    const trackMouse = (e: MouseEvent) => {
      lastMouse.x = e.clientX; lastMouse.y = e.clientY;
      lastMouse.overCanvas = !!(e.target as HTMLElement)?.closest?.('canvas');
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e) || e.repeat) return;
      const key = e.key.toLowerCase();
      // WeLua onKey hears every key (game + part scripts)
      try { weluRuntime.handleKeyDown(key); } catch { /* ignore */ }
      try { weildCodeEngine.handleKeyPress(key); } catch { /* ignore */ }
      const n = parseInt(e.key, 10);
      if (n >= 1 && n <= 4) { playerInventory.selectSlot(n - 1); return; }
      if (key === 'e') {
        const aim = (window as any).__wbInventoryAimState;
        playerInventory.grabFromWorld(aim ?? null);
        return;
      }
      if (key === 'q') { playerInventory.dropSelected(); return; }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const t = e.target as HTMLElement;
      if (t.closest('button') || t.closest('input') || t.closest('a')) return;
      // using an item takes the click
      playerInventory.use();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', trackMouse);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', trackMouse);
    };
  }, []);

  // v13.4: loading overlay while a big map mounts progressively""")

# 7f. HUD mount
patch("components/studio/StudioPlayViewport.tsx",
  "      <ScreenMessageOverlay />",
  """      <ScreenMessageOverlay />

      {/* WeLua pass: the player's item bar (4 slots + backpack button).
          Hidden in the embedded TSF/BTS game modes (they have their own). */}
      <PlayerInventoryHotbar active={!gameMode} />""")

# ═══ 8. ObjectExplorer.tsx — real inventory folder + send action ═══
patch("components/studio/ObjectExplorer.tsx",
  '''          <CollapsibleFolder label="Inventory" icon={<Backpack className="w-3.5 h-3.5" />} count={0} accentColor="text-amber-400/60" defaultOpen={false}>
            <div className="px-4 py-3 text-center"><Backpack className="w-5 h-5 text-white/10 mx-auto mb-1" /><p className="text-[10px] text-white/20">Player inventory items</p><p className="text-[10px] text-white/15">will appear here</p></div>''',
  '''          <CollapsibleFolder label="Inventory" icon={<Backpack className="w-3.5 h-3.5" />} count={inventoryItems.length} accentColor="text-amber-400/60" defaultOpen={false}>
            {inventoryItems.length === 0 && (
              <div className="px-4 py-3 text-center"><Backpack className="w-5 h-5 text-white/10 mx-auto mb-1" /><p className="text-[10px] text-white/20">Right-click a part or group and pick</p><p className="text-[10px] text-white/15">"Send to Inventory" to fill this</p></div>
            )}
            {inventoryItems.map((item) => (
              <div key={item.id} className="group flex items-center gap-1.5 px-2 py-1 mx-2 mb-1 rounded bg-amber-500/5 border-l-2 border-amber-400/40 hover:bg-amber-500/10 cursor-pointer" title={`${item.sourceType} item — spawns back into the world when clicked`}>
                <Backpack className="w-3 h-3 text-amber-400/70 shrink-0" />
                <span className="text-xs text-white/70 truncate flex-1">{item.name}</span>
                <span className="text-[9px] text-white/25">{item.sourceType}</span>
                <button
                  onClick={(e) => { e.stopPropagation(); useStudioStore.getState().spawnInventoryItem(item.id); }}
                  className="opacity-0 group-hover:opacity-100 text-[9px] px-1.5 py-0.5 rounded bg-white/5 text-emerald-300 hover:bg-white/10 border border-white/10"
                  title="Spawn back into the world"
                >spawn</button>
                <button
                  onClick={(e) => { e.stopPropagation(); useStudioStore.getState().removeInventoryItem(item.id); }}
                  className="opacity-0 group-hover:opacity-100 text-white/30 hover:text-red-400"
                  title="Delete item"
                ><Trash2 className="w-3 h-3" /></button>
              </div>
            ))}''')

# 8b. subscribe to inventory in the ObjectExplorer body
patch("components/studio/ObjectExplorer.tsx",
  "  const objects = useStudioStore((s) => s.objects);",
  "  const objects = useStudioStore((s) => s.objects);\n  const inventoryItems = useStudioStore((s) => s.inventory);",
  must=False)

# 8c. context menu entry
patch("components/studio/ObjectExplorer.tsx",
  '<button onClick={() => { useStudioStore.getState().selectObject(obj.id); useStudioStore.getState().duplicateSelected(); setShowContext(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-white/60 hover:bg-white/5"><Copy className="w-3 h-3" /> Duplicate</button>',
  '''<button onClick={() => { useStudioStore.getState().selectObject(obj.id); useStudioStore.getState().duplicateSelected(); setShowContext(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-white/60 hover:bg-white/5"><Copy className="w-3 h-3" /> Duplicate</button>
          <button onClick={() => { useStudioStore.getState().sendObjectToInventory(obj.id); setShowContext(false); }} className="flex items-center gap-2 w-full px-3 py-1.5 text-xs text-amber-400 hover:bg-white/5"><Backpack className="w-3 h-3" /> Send to Inventory</button>''')

# ═══ 9. CodeEditor.tsx — WeLua tab ═══
patch("components/studio/CodeEditor.tsx",
  "} from '@/lib/weildcode-types';",
  "} from '@/lib/weildcode-types';\nimport { WeluCodeEditor } from './WeluCodeEditor';")
patch("components/studio/CodeEditor.tsx",
  "const [mode, setMode] = useState<'object' | 'game'>(",
  "const [mode, setMode] = useState<'object' | 'game' | 'welu'>(")
patch("components/studio/CodeEditor.tsx",
  "const switchMode = (m: 'object' | 'game') => {",
  "const switchMode = (m: 'object' | 'game' | 'welu') => {")
patch("components/studio/CodeEditor.tsx",
  """    const source: WeildCodeRule[] = mode === 'object' && partIdRef.current
      ? ((store.objects.get(partIdRef.current) as any)?.rules ?? [])
      : (store.gameRules ?? []);""",
  """    const source: WeildCodeRule[] = mode === 'welu'
      ? []
      : mode === 'object' && partIdRef.current
        ? ((store.objects.get(partIdRef.current) as any)?.rules ?? [])
        : (store.gameRules ?? []);""")
patch("components/studio/CodeEditor.tsx",
  "    if (appliedRef.current) return;\n    appliedRef.current = true;",
  "    if (appliedRef.current) return;\n    appliedRef.current = true;\n    if (mode === 'welu') return; // the WeLua tab manages its own scripts")
patch("components/studio/CodeEditor.tsx",
  '''              <Users className="w-3 h-3" /> Game rules
            </button>
          </div>''',
  '''              <Users className="w-3 h-3" /> Game rules
            </button>
            <button
              onClick={() => switchMode('welu')}
              className={`px-2.5 py-1 flex items-center gap-1.5 transition-colors ${mode === 'welu' ? 'bg-lime-500/30 text-lime-300' : 'bg-white/5 text-white/50 hover:bg-white/10'}`}
              title="WeLua — real Lua code that runs in your game"
            >
              <Braces className="w-3 h-3" /> WeLua
            </button>
          </div>''')
patch("components/studio/CodeEditor.tsx",
  '''        {/* Body */}
        <div className="flex-1 min-h-0 flex">''',
  '''        {/* Body */}
        {mode === 'welu' && (
          <WeluCodeEditor selectedPart={selectedPart} onClose={close} />
        )}
        <div className="flex-1 min-h-0 flex">''')

# ═══ 10. HeldInventoryItem.tsx — remove the no-op artifact line ═══
patch("components/studio/HeldInventoryItem.tsx",
  "  const viewRef = useRef<{ meshes: HeldMesh[]; center: THREE.Vector3; scale: number } | null>(null);\n  const [, setViewVersion] = useRef({ v: 0 }).current ? [0, () => {}] : [0, () => {}];\n",
  "  const viewRef = useRef<{ meshes: HeldMesh[]; center: THREE.Vector3; scale: number } | null>(null);\n  const [, forceRender] = useState(0);\n")
patch("components/studio/HeldInventoryItem.tsx",
  "import { useEffect, useMemo, useRef } from 'react';",
  "import { useEffect, useRef, useState } from 'react';")
patch("components/studio/HeldInventoryItem.tsx",
  "      heldIdRef.current = heldId;\n      viewRef.current = heldId ? buildHeldView(heldId) : null;",
  "      heldIdRef.current = heldId;\n      viewRef.current?.meshes.forEach((m) => m.geometry.dispose());\n      viewRef.current = heldId ? buildHeldView(heldId) : null;\n      forceRender((v) => v + 1); // re-render with the new meshes")

print("\n".join(report))
fails = [r for r in report if r.startswith("SKIP") or r.startswith("MISS")]
print(f"\n{len(fails)} patch(es) skipped/missed")
