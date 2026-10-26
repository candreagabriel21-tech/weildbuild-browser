// ═══════════════════════════════════════════════════════════════════
// WeildBuild Block Code - Block catalog (v2.0)
// ═══════════════════════════════════════════════════════════════════
// Single source of truth for every custom block: the JSON definition
// handed to Blockly, the toolbox contents (with default field values
// and number shadows), and the search index - all generated from one
// compact spec list so they can never drift apart.
//
// Block field names deliberately mirror the legacy WeildCode action
// params wherever a block replaces a rule action, so legacy rules can
// convert into blocks 1:1 (see convert-legacy.ts).

export type WbScope = 'object' | 'game';

// ─── Colours per category (dark-friendly hex) ───
export const WB_COL = {
  objEvent: '#d97706',
  gameEvent: '#8b5cf6',
  action: '#3b82f6',
  visual: '#ec4899',
  physics: '#14b8a6',
  player: '#ef4444',
  variable: '#f97316',
  custom: '#84cc16',
  control: '#facc15',
  math: '#10b981',
  logic: '#6366f1',
  text: '#d946ef',
  sensing: '#0891b2',
  search: '#64748b',
};

// ─── Arg helper constructors ───
type WbArgDef =
  | { f: 'dropdown'; name: string; options: [string, string][]; def?: string }
  | { f: 'input'; name: string; def?: string }
  | { f: 'number'; name: string; def?: number }
  | { f: 'colour'; name: string; def?: string }
  | { f: 'value'; name: string; def?: number | string; shadow: 'number' | 'text' | 'none' }
  | { f: 'stmt'; name: string };

const dd = (name: string, options: [string, string][], def?: string): WbArgDef => ({ f: 'dropdown', name, options, def: def ?? options[0][1] });
const txt = (name: string, def = ''): WbArgDef => ({ f: 'input', name, def });
const num = (name: string, def = 0): WbArgDef => ({ f: 'number', name, def });
const col = (name: string, def: string): WbArgDef => ({ f: 'colour', name, def });
const val = (name: string, def: number | string = 0, shadow: 'number' | 'text' | 'none' = 'number'): WbArgDef => ({ f: 'value', name, def, shadow });
const stmt = (name: string): WbArgDef => ({ f: 'stmt', name });

// Shared arg groups
const OBJ_TARGET: WbArgDef[] = [dd('TARGET', [['this object', 'self'], ['object named', 'named']]), txt('NAME')];
const PLAYER_TARGET: WbArgDef[] = [dd('PTARGET', [['triggering player', 'triggering'], ['everyone', 'everyone'], ['random player', 'random'], ['player named', 'named']]), txt('PNAME')];
const XYZ: WbArgDef[] = [val('X'), val('Y'), val('Z')];

const SHAPES: [string, string][] = [['block', 'Block'], ['sphere', 'Sphere'], ['wedge', 'Wedge'], ['cylinder', 'Cylinder']];
const MATERIALS: [string, string][] = ['Plastic', 'SmoothPlastic', 'Wood', 'Slate', 'Concrete', 'Metal', 'CorrodedMetal', 'DiamondPlate', 'Foil', 'Grass', 'Ice', 'Brick', 'Sand', 'Fabric', 'Granite', 'Marble', 'Neon', 'Cobblestone'].map(m => [m, m] as [string, string]);
const WEATHERS: [string, string][] = [['clear', 'clear'], ['cloudy', 'cloudy'], ['rain', 'rain'], ['snow', 'snow']];
const BOOLEANS: [string, string][] = [['true', 'true'], ['false', 'false']];
const EFFECTS: [string, string][] = [['fire', 'Fire'], ['light', 'Light'], ['smoke', 'Smoke']];
const SOUNDS: [string, string][] = [['click', 'click'], ['pop', 'pop'], ['whoosh', 'whoosh'], ['chime', 'chime'], ['alert', 'alert'], ['boom', 'boom']];
const AXES: [string, string][] = [['x', 'x'], ['y', 'y'], ['z', 'z']];
const FACES: [string, string][] = [['top', 'top'], ['bottom', 'bottom'], ['left', 'left'], ['right', 'right'], ['front', 'front'], ['back', 'back'], ['center', 'center']];
const PERIODS: [string, string][] = [['dawn', 'dawn (5-7)'], ['morning', 'morning (7-11)'], ['noon', 'noon (11-13)'], ['afternoon', 'afternoon (13-17)'], ['dusk', 'dusk (17-19)'], ['evening', 'evening (19-22)'], ['midnight', 'midnight (22-5)']];
const CONDITIONS: [string, string][] = [
  ['anchored', 'is anchored'], ['canCollide', 'can collide'], ['hasEffect', 'has an effect'],
  ['hasBodyMover', 'has a body mover'], ['isWelded', 'is welded'], ['isRoped', 'is roped'],
  ['shapeBlock', 'is a Block'], ['shapeSphere', 'is a Sphere'], ['shapeCylinder', 'is a Cylinder'], ['shapeWedge', 'is a Wedge'],
];
const PROPERTIES: [string, string][] = [['any', 'anything'], ['position', 'position'], ['size', 'size'], ['rotation', 'rotation'], ['color', 'color'], ['material', 'material'], ['transparency', 'transparency'], ['reflectance', 'reflectance']];
const VAR_SCOPES: [string, string][] = [['global', 'global variable'], ['object', 'object variable']];

export interface WbBlockSpec {
  type: string;
  cat: string;
  kind: 'hat' | 'stmt' | 'reporter';
  label: string;
  message: string;
  args: WbArgDef[];
  toolbox?: boolean;   // default true
  hideIn?: WbScope[];  // hide from a scope's toolbox
}

// ─── The catalog ───
export const WB_BLOCKS: WbBlockSpec[] = [
  // ── Object events (hats) ──
  { type: 'wb_obj_when_created', cat: 'obj_events', kind: 'hat', label: 'when this object is created', message: 'when this object is created', args: [] },
  { type: 'wb_obj_when_clicked', cat: 'obj_events', kind: 'hat', label: 'when this object is clicked', message: 'when this object is clicked', args: [] },
  { type: 'wb_obj_when_touched', cat: 'obj_events', kind: 'hat', label: 'when something touches this object', message: 'when %1 touches this object', args: [dd('TOUCH', [['anything', 'any'], ['a player', 'player'], ['another object', 'parts']])] },
  { type: 'wb_obj_when_destroyed', cat: 'obj_events', kind: 'hat', label: 'when this object is destroyed', message: 'when this object is destroyed', args: [] },
  { type: 'wb_obj_on_timer', cat: 'obj_events', kind: 'hat', label: 'object timer', message: 'when %1 %2 seconds pass', args: [dd('TIMER_MODE', [['every', 'every'], ['once after', 'once after']]), val('SECONDS', 2)] },
  { type: 'wb_obj_when_var_equals', cat: 'obj_events', kind: 'hat', label: 'when a variable equals a value', message: 'when %1 %2 equals %3', args: [dd('SCOPE', VAR_SCOPES), txt('NAME', 'Score'), val('VALUE', 10, 'number')] },
  { type: 'wb_obj_when_var_changes', cat: 'obj_events', kind: 'hat', label: 'when a variable changes', message: 'when %1 %2 changes', args: [dd('SCOPE', VAR_SCOPES), txt('NAME', 'Score')] },
  { type: 'wb_obj_when_weather_is', cat: 'obj_events', kind: 'hat', label: 'when the weather is', message: 'when the weather is %1', args: [dd('WEATHER', WEATHERS, 'rain')] },
  { type: 'wb_obj_when_time_exact', cat: 'obj_events', kind: 'hat', label: 'when the time is', message: 'when the time is %1 (24h clock)', args: [txt('TIME', '12:00')] },
  { type: 'wb_obj_when_time_period', cat: 'obj_events', kind: 'hat', label: 'when the time of day is', message: 'when the time of day is %1', args: [dd('PERIOD', PERIODS, 'noon')] },
  { type: 'wb_obj_when_coinflip', cat: 'obj_events', kind: 'hat', label: 'coin flip chance', message: 'coin flip: %1% chance, %2', args: [val('CHANCE', 50), dd('REPEAT', [['every second', 'every'], ['once', 'once']])] },
  { type: 'wb_obj_when_condition', cat: 'obj_events', kind: 'hat', label: 'when a condition is true', message: 'when this object %1', args: [dd('CONDITION', CONDITIONS)] },
  { type: 'wb_obj_when_property_changed', cat: 'obj_events', kind: 'hat', label: 'when a property changes', message: 'when %1 changes on this object', args: [dd('PROPERTY', PROPERTIES)] },

  // ── Game events (hats) ──
  { type: 'wb_game_when_started', cat: 'game_events', kind: 'hat', label: 'when the game starts', message: 'when the game starts', args: [] },
  { type: 'wb_game_player_joins', cat: 'game_events', kind: 'hat', label: 'when a player joins', message: 'when a player joins', args: [] },
  { type: 'wb_game_player_joins_named', cat: 'game_events', kind: 'hat', label: 'when a named player joins', message: 'when player with username %1 joins', args: [txt('NAME')] },
  { type: 'wb_game_player_leaves', cat: 'game_events', kind: 'hat', label: 'when a player leaves', message: 'when a player leaves', args: [] },
  { type: 'wb_game_player_leaves_named', cat: 'game_events', kind: 'hat', label: 'when a named player leaves', message: 'when player with username %1 leaves', args: [txt('NAME')] },
  { type: 'wb_game_player_chats', cat: 'game_events', kind: 'hat', label: 'when a player chats', message: 'when a player says anything in chat', args: [] },
  { type: 'wb_game_player_chats_message', cat: 'game_events', kind: 'hat', label: 'when a player says a specific message', message: 'when a player says %1 in chat', args: [txt('MESSAGE')] },
  { type: 'wb_game_on_timer', cat: 'game_events', kind: 'hat', label: 'game timer', message: 'when %1 %2 seconds pass', args: [dd('TIMER_MODE', [['every', 'every'], ['once after', 'once after']]), val('SECONDS', 2)] },
  { type: 'wb_game_when_var_equals', cat: 'game_events', kind: 'hat', label: 'when a variable equals a value', message: 'when global variable %1 equals %2', args: [txt('NAME', 'Score'), val('VALUE', 10, 'number')] },
  { type: 'wb_game_when_var_changes', cat: 'game_events', kind: 'hat', label: 'when a variable changes', message: 'when global variable %1 changes', args: [txt('NAME', 'Score')] },

  // ── Actions ──
  { type: 'wb_move', cat: 'actions', kind: 'stmt', label: 'move an object', message: 'move %1 %2 %3 x %4 y %5 z %6', args: [...OBJ_TARGET, dd('MODE', [['to position', 'absolute'], ['by offset', 'offset']]), ...XYZ] },
  { type: 'wb_rotate', cat: 'actions', kind: 'stmt', label: 'rotate an object', message: 'rotate %1 %2 by x %3 y %4 z %5 degrees', args: [...OBJ_TARGET, ...XYZ] },
  { type: 'wb_resize', cat: 'actions', kind: 'stmt', label: 'resize an object', message: 'resize %1 %2: %3 x %4 y %5 z %6', args: [...OBJ_TARGET, dd('MODE', [['set size', 'absolute'], ['grow by', 'offset'], ['scale by', 'multiply']]), ...XYZ] },
  { type: 'wb_set_color', cat: 'actions', kind: 'stmt', label: 'set color', message: 'set color of %1 %2 to %3', args: [...OBJ_TARGET, col('COLOR', '#ff6600')] },
  { type: 'wb_set_material', cat: 'actions', kind: 'stmt', label: 'set material', message: 'set material of %1 %2 to %3', args: [...OBJ_TARGET, dd('MATERIAL', MATERIALS)] },
  { type: 'wb_set_transparency', cat: 'actions', kind: 'stmt', label: 'set transparency', message: 'set transparency of %1 %2 to %3', args: [...OBJ_TARGET, val('N', 0.5)] },
  { type: 'wb_set_reflectance', cat: 'actions', kind: 'stmt', label: 'set reflectance', message: 'set reflectance of %1 %2 to %3', args: [...OBJ_TARGET, val('N', 0.3)] },
  { type: 'wb_set_anchored', cat: 'actions', kind: 'stmt', label: 'anchor an object', message: 'set %1 %2 anchored: %3', args: [...OBJ_TARGET, dd('BOOL', BOOLEANS, 'true')] },
  { type: 'wb_set_can_collide', cat: 'actions', kind: 'stmt', label: 'set can collide', message: 'set %1 %2 can collide: %3', args: [...OBJ_TARGET, dd('BOOL', BOOLEANS, 'true')] },
  { type: 'wb_create_part', cat: 'actions', kind: 'stmt', label: 'create a part', message: 'create a %1 named %2 at x %3 y %4 z %5 colored %6', args: [dd('SHAPE', SHAPES), txt('NAME', 'NewPart'), ...XYZ, col('COLOR', '#4ff7f5')] },
  { type: 'wb_delete_part', cat: 'actions', kind: 'stmt', label: 'delete an object until reload', message: 'delete %1 %2 (restores on reload)', args: [...OBJ_TARGET] },
  { type: 'wb_create_copy', cat: 'actions', kind: 'stmt', label: 'copy an object', message: 'copy %1 %2 %3 times, offset x %4 y %5 z %6', args: [...OBJ_TARGET, val('COUNT', 1), ...XYZ] },

  // ── Looks and effects ──
  { type: 'wb_add_effect', cat: 'visual', kind: 'stmt', label: 'add fire, light or smoke', message: 'add %1 effect to %2 %3 with color %4 and size %5', args: [dd('EFFECT', EFFECTS), ...OBJ_TARGET, col('COLOR', '#ff6600'), val('SIZE', 3)] },
  { type: 'wb_remove_effect', cat: 'visual', kind: 'stmt', label: 'remove an effect', message: 'remove %1 effect from %2 %3 over %4 seconds', args: [dd('EFFECT', EFFECTS), ...OBJ_TARGET, val('FADE', 1)] },
  { type: 'wb_explode', cat: 'visual', kind: 'stmt', label: 'explode an object', message: 'explode %1 %2 with a %3 blast', args: [...OBJ_TARGET, dd('POWER', [['small', 'small'], ['medium', 'medium'], ['large', 'large'], ['huge', 'huge']], 'medium')] },
  { type: 'wb_play_sound', cat: 'visual', kind: 'stmt', label: 'play a sound', message: 'play sound %1 at volume %2', args: [dd('SOUND', SOUNDS), val('VOL', 0.6)] },
  { type: 'wb_show_message', cat: 'visual', kind: 'stmt', label: 'show a message on screen', message: 'show message %1 to %2 for %3 seconds', args: [val('TEXT', 'Hello, world!', 'text'), ...PLAYER_TARGET, val('DUR', 3)] },
  { type: 'wb_show_name', cat: 'visual', kind: 'stmt', label: 'show text above an object', message: 'show text %1 above %2 %3 for %4 seconds', args: [val('TEXT', 'Hello', 'text'), ...OBJ_TARGET, val('DUR', 5)] },

  // ── Physics and body movers ──
  { type: 'wb_apply_force', cat: 'physics', kind: 'stmt', label: 'push an object with a force', message: 'push %1 %2 with force x %3 y %4 z %5', args: [...OBJ_TARGET, ...XYZ] },
  { type: 'wb_set_velocity', cat: 'physics', kind: 'stmt', label: 'set object velocity', message: 'set velocity of %1 %2 to x %3 y %4 z %5', args: [...OBJ_TARGET, ...XYZ] },
  { type: 'wb_set_spin', cat: 'physics', kind: 'stmt', label: 'set object spin', message: 'set spin of %1 %2 to x %3 y %4 z %5 degrees per second', args: [...OBJ_TARGET, ...XYZ] },
  { type: 'wb_glide_to', cat: 'physics', kind: 'stmt', label: 'glide an object to a position', message: 'glide %1 %2 to x %3 y %4 z %5 over %6 seconds', args: [...OBJ_TARGET, ...XYZ, val('T', 2)] },
  { type: 'wb_launch_player', cat: 'physics', kind: 'stmt', label: 'launch a player', message: 'launch player %1 with force x %2 y %3 z %4', args: [...PLAYER_TARGET, ...XYZ] },
  { type: 'wb_set_player_velocity', cat: 'physics', kind: 'stmt', label: 'set player velocity', message: 'set velocity of player %1 to x %2 y %3 z %4', args: [...PLAYER_TARGET, ...XYZ] },

  // ── Player actions ──
  { type: 'wb_teleport_player', cat: 'player', kind: 'stmt', label: 'teleport a player', message: 'teleport player %1 to x %2 y %3 z %4', args: [...PLAYER_TARGET, ...XYZ] },
  { type: 'wb_teleport_player_to_object', cat: 'player', kind: 'stmt', label: 'teleport a player to an object', message: 'teleport player %1 to %2 %3 at the %4 face', args: [...PLAYER_TARGET, ...OBJ_TARGET, dd('FACE', FACES)] },
  { type: 'wb_set_player_health', cat: 'player', kind: 'stmt', label: 'set or change player health', message: '%1 health of player %2 by %3', args: [dd('MODE', [['add', 'add'], ['set', 'set']], 'add'), ...PLAYER_TARGET, val('N', 10)] },
  { type: 'wb_kill_player', cat: 'player', kind: 'stmt', label: 'kill a player', message: 'kill player %1', args: [...PLAYER_TARGET] },
  { type: 'wb_heal_player', cat: 'player', kind: 'stmt', label: 'fully heal a player', message: 'fully heal player %1', args: [...PLAYER_TARGET] },

  // ── Variables ──
  { type: 'wb_set_global_var', cat: 'variables', kind: 'stmt', label: 'set a global variable', message: 'set global variable %1 to %2', args: [txt('NAME', 'Score'), val('VALUE', 0, 'number')] },
  { type: 'wb_change_global_var', cat: 'variables', kind: 'stmt', label: 'change a global variable', message: '%1 global variable %2 by %3', args: [dd('MODE', [['add', 'add'], ['subtract', 'subtract'], ['multiply', 'multiply']], 'add'), txt('NAME', 'Score'), val('N', 1)] },
  { type: 'wb_get_global_var', cat: 'variables', kind: 'reporter', label: 'read a global variable', message: 'global variable %1', args: [txt('NAME', 'Score')] },
  { type: 'wb_set_object_var', cat: 'variables', kind: 'stmt', label: 'set an object variable', message: 'set variable %1 of %2 %3 to %4', args: [txt('NAME', 'Health'), ...OBJ_TARGET, val('VALUE', 0, 'number')] },
  { type: 'wb_change_object_var', cat: 'variables', kind: 'stmt', label: 'change an object variable', message: '%1 variable %2 of %3 %4 by %5', args: [dd('MODE', [['add', 'add'], ['subtract', 'subtract'], ['multiply', 'multiply']], 'add'), txt('NAME', 'Health'), ...OBJ_TARGET, val('N', 1)] },
  { type: 'wb_get_object_var', cat: 'variables', kind: 'reporter', label: 'read an object variable', message: 'variable %1 of %2 %3', args: [txt('NAME', 'Health'), ...OBJ_TARGET] },
  { type: 'wb_set_player_var', cat: 'variables', kind: 'stmt', label: 'set a player variable', message: 'set variable %1 of player %2 to %3', args: [txt('NAME', 'Coins'), ...PLAYER_TARGET, val('VALUE', 0, 'number')] },
  { type: 'wb_change_player_var', cat: 'variables', kind: 'stmt', label: 'change a player variable', message: '%1 variable %2 of player %3 by %4', args: [dd('MODE', [['add', 'add'], ['subtract', 'subtract'], ['multiply', 'multiply']], 'add'), txt('NAME', 'Coins'), ...PLAYER_TARGET, val('N', 1)] },
  { type: 'wb_get_player_var', cat: 'variables', kind: 'reporter', label: 'read a player variable', message: 'variable %1 of player %2', args: [txt('NAME', 'Coins'), ...PLAYER_TARGET] },

  // ── Custom rules ──
  { type: 'wb_rule_define', cat: 'custom', kind: 'hat', label: 'define a custom rule', message: 'custom rule %1', args: [txt('NAME', 'my rule')] },
  { type: 'wb_rule_call', cat: 'custom', kind: 'stmt', label: 'run a custom rule', message: 'run custom rule %1', args: [txt('NAME', 'my rule')] },
  { type: 'wb_tell_object', cat: 'custom', kind: 'stmt', label: 'tell an object to run a rule', message: 'tell object named %1 to run custom rule %2', args: [txt('NAME'), txt('RULE', 'my rule')] },

  // ── Control ──
  { type: 'wb_wait', cat: 'control', kind: 'stmt', label: 'wait', message: 'wait %1 seconds', args: [val('T', 1)] },
  { type: 'wb_if', cat: 'control', kind: 'stmt', label: 'if', message: 'if %1', args: [val('COND', '', 'none'), stmt('SUBSTACK')] },
  { type: 'wb_if_else', cat: 'control', kind: 'stmt', label: 'if else', message: 'if %1 then %2 else %3', args: [val('COND', '', 'none'), stmt('SUBSTACK'), stmt('SUBSTACK2')] },
  { type: 'wb_repeat', cat: 'control', kind: 'stmt', label: 'repeat', message: 'repeat %1 times', args: [val('N', 10), stmt('SUBSTACK')] },
  { type: 'wb_loop_while', cat: 'control', kind: 'stmt', label: 'repeat while', message: 'repeat while %1', args: [val('COND', '', 'none'), stmt('SUBSTACK')] },
  { type: 'wb_loop_forever', cat: 'control', kind: 'stmt', label: 'repeat forever', message: 'repeat forever', args: [stmt('SUBSTACK')] },

  // ── Sensing reporters ──
  { type: 'wb_player_triggering', cat: 'sensing', kind: 'reporter', label: 'triggering player', message: 'triggering player', args: [] },
  { type: 'wb_chat_message', cat: 'sensing', kind: 'reporter', label: 'the message that was said', message: 'message that was said', args: [] },
  { type: 'wb_player_named', cat: 'sensing', kind: 'reporter', label: 'a player by username', message: 'player named %1', args: [txt('NAME')] },
  { type: 'wb_random_player', cat: 'sensing', kind: 'reporter', label: 'a random player', message: 'random player', args: [] },
  { type: 'wb_player_count', cat: 'sensing', kind: 'reporter', label: 'player count', message: 'player count', args: [] },
  { type: 'wb_get_object_pos', cat: 'sensing', kind: 'reporter', label: 'position of an object', message: '%1 position of %2 %3', args: [dd('AXIS', AXES), ...OBJ_TARGET] },
  { type: 'wb_get_player_pos', cat: 'sensing', kind: 'reporter', label: 'position of a player', message: '%1 position of player %2', args: [dd('AXIS', AXES), ...PLAYER_TARGET] },
  { type: 'wb_get_player_health', cat: 'sensing', kind: 'reporter', label: 'health of a player', message: 'health of player %1', args: [...PLAYER_TARGET] },
  { type: 'wb_get_time', cat: 'sensing', kind: 'reporter', label: 'current time of day', message: 'time of day (0 to 24)', args: [] },
  { type: 'wb_get_weather', cat: 'sensing', kind: 'reporter', label: 'current weather', message: 'current weather', args: [] },

  // ── Math extras ──
  { type: 'wb_clamp', cat: 'math', kind: 'reporter', label: 'clamp a number between two values', message: 'clamp %1 between %2 and %3', args: [val('X', 0), val('MIN', 0), val('MAX', 100)] },

  // ── Legacy compat (converted old rules only, hidden from toolbox) ──
  { type: 'wb_repeat_every', cat: 'legacy', kind: 'stmt', label: 'legacy repeat every', message: 'every %1 seconds %2', args: [val('SECONDS', 2), stmt('SUBSTACK')], toolbox: false },
];

// ─── Blockly JSON definitions for every custom block ───
export function wbBlocklyDefs(): any[] {
  const defs: any[] = [];
  for (const spec of WB_BLOCKS) {
    const colour = WB_COL[spec.cat as keyof typeof WB_COL] ?? WB_COL.action;
    const args0: any[] = [];
    for (const a of spec.args) {
      if (a.f === 'dropdown') args0.push({ type: 'field_dropdown', name: a.name, options: a.options.map(o => [o[0], o[1]]) });
      else if (a.f === 'input') args0.push({ type: 'field_input', name: a.name, text: a.def ?? '' });
      else if (a.f === 'number') args0.push({ type: 'field_number', name: a.name, value: a.def ?? 0 });
      else if (a.f === 'colour') args0.push({ type: 'field_colour', name: a.name, colour: a.def ?? '#ffffff' });
      else if (a.f === 'value') args0.push({ type: 'input_value', name: a.name });
      else if (a.f === 'stmt') args0.push({ type: 'input_statement', name: a.name });
    }
    const def: any = {
      type: spec.type,
      message0: spec.message,
      args0,
      colour,
      tooltip: spec.label,
      inputsInline: true,
    };
    if (spec.kind === 'hat') { def.nextStatement = null; def.hat = 'cap'; }
    else if (spec.kind === 'stmt') { def.previousStatement = null; def.nextStatement = null; }
    else { def.output = null; }
    defs.push(def);
  }
  return defs;
}

// ─── Toolbox entry for one block (with defaults + shadows) ───
function toolEntry(spec: WbBlockSpec): any {
  const fields: Record<string, any> = {};
  const inputs: Record<string, any> = {};
  for (const a of spec.args) {
    if (a.f === 'dropdown') fields[a.name] = a.def ?? a.options[0][1];
    else if (a.f === 'input') fields[a.name] = a.def ?? '';
    else if (a.f === 'number') fields[a.name] = a.def ?? 0;
    else if (a.f === 'colour') fields[a.name] = a.def ?? '#ffffff';
    else if (a.f === 'value') {
      if (a.shadow === 'number') inputs[a.name] = { shadow: { type: 'math_number', fields: { NUM: Number(a.def) || 0 } } };
      else if (a.shadow === 'text') inputs[a.name] = { shadow: { type: 'text', fields: { TEXT: String(a.def) } } };
    }
  }
  const entry: any = { kind: 'block', type: spec.type };
  if (Object.keys(fields).length) entry.fields = fields;
  if (Object.keys(inputs).length) entry.inputs = inputs;
  return entry;
}

// ─── Standard Blockly blocks exposed in the toolbox ───
const MATH_BLOCKS: any[] = [
  { kind: 'block', type: 'math_number', fields: { NUM: 1 } },
  { kind: 'block', type: 'math_arithmetic', fields: { OP: 'ADD' } },
  { kind: 'block', type: 'math_modulo' },
  { kind: 'block', type: 'math_round', fields: { OP: 'ROUND' } },
  { kind: 'block', type: 'math_single', fields: { OP: 'ABS' } },
  { kind: 'block', type: 'math_trig', fields: { OP: 'SIN' } },
  { kind: 'block', type: 'math_constant', fields: { CONSTANT: 'PI' } },
  { kind: 'block', type: 'math_random_int' },
  { kind: 'block', type: 'math_random_float' },
  { kind: 'block', type: 'math_number_property', fields: { PROPERTY: 'EVEN' } },
];
const LOGIC_BLOCKS: any[] = [
  { kind: 'block', type: 'logic_boolean', fields: { BOOL: 'TRUE' } },
  { kind: 'block', type: 'logic_compare', fields: { OP: 'EQ' } },
  { kind: 'block', type: 'logic_operation', fields: { OP: 'AND' } },
  { kind: 'block', type: 'logic_negate' },
];
const TEXT_BLOCKS: any[] = [
  { kind: 'block', type: 'text', fields: { TEXT: 'hello' } },
  { kind: 'block', type: 'text_join' },
];

// ─── Category tree ───
interface WbCategory { id: string; name: string; colour: string; contents: any[]; hideIn?: WbScope[] }

const CATEGORIES: WbCategory[] = [
  { id: 'obj_events', name: 'Object Events', colour: WB_COL.objEvent, contents: WB_BLOCKS.filter(b => b.cat === 'obj_events').map(toolEntry), hideIn: ['game'] },
  { id: 'game_events', name: 'Game Events', colour: WB_COL.gameEvent, contents: WB_BLOCKS.filter(b => b.cat === 'game_events').map(toolEntry) },
  { id: 'actions', name: 'Actions', colour: WB_COL.action, contents: WB_BLOCKS.filter(b => b.cat === 'actions').map(toolEntry) },
  { id: 'visual', name: 'Looks and Effects', colour: WB_COL.visual, contents: WB_BLOCKS.filter(b => b.cat === 'visual').map(toolEntry) },
  { id: 'physics', name: 'Physics and BodyMovers', colour: WB_COL.physics, contents: WB_BLOCKS.filter(b => b.cat === 'physics').map(toolEntry) },
  { id: 'player', name: 'Player Actions', colour: WB_COL.player, contents: WB_BLOCKS.filter(b => b.cat === 'player').map(toolEntry) },
  { id: 'variables', name: 'Variables', colour: WB_COL.variable, contents: WB_BLOCKS.filter(b => b.cat === 'variables').map(toolEntry) },
  { id: 'custom', name: 'Custom Rules', colour: WB_COL.custom, contents: WB_BLOCKS.filter(b => b.cat === 'custom').map(toolEntry) },
  { id: 'control', name: 'Control', colour: WB_COL.control, contents: WB_BLOCKS.filter(b => b.cat === 'control').map(toolEntry) },
  { id: 'math', name: 'Math', colour: WB_COL.math, contents: [...WB_BLOCKS.filter(b => b.cat === 'math').map(toolEntry), ...MATH_BLOCKS] },
  { id: 'logic', name: 'Logic', colour: WB_COL.logic, contents: LOGIC_BLOCKS },
  { id: 'text', name: 'Text', colour: WB_COL.text, contents: TEXT_BLOCKS },
  { id: 'sensing', name: 'Sensing', colour: WB_COL.sensing, contents: WB_BLOCKS.filter(b => b.cat === 'sensing').map(toolEntry) },
];

// ─── Build the toolbox JSON (scope-aware + optional search filter) ───
export function wbToolbox(scope: WbScope, search?: string): any {
  const q = (search || '').trim().toLowerCase();
  if (q) {
    const matchContents = (contents: any[]) =>
      contents.filter(c => (c.type && (c.type.toLowerCase().includes(q) || blockLabel(c.type).toLowerCase().includes(q))));
    const results: any[] = [];
    for (const cat of CATEGORIES) {
      if (cat.hideIn?.includes(scope)) continue;
      results.push(...matchContents(cat.contents));
    }
    for (const c of [...MATH_BLOCKS, ...LOGIC_BLOCKS, ...TEXT_BLOCKS]) {
      if (c.type.toLowerCase().includes(q)) results.push(c);
    }
    return {
      kind: 'categoryToolbox',
      contents: [{ kind: 'category', name: `Search: ${search?.trim() || ''} (${results.length})`, colour: WB_COL.search, contents: results }],
    };
  }
  return {
    kind: 'categoryToolbox',
    contents: CATEGORIES
      .filter(c => !c.hideIn?.includes(scope))
      .map(c => ({ kind: 'category', name: c.name, colour: c.colour, contents: c.contents })),
  };
}

function blockLabel(type: string): string {
  const spec = WB_BLOCKS.find(b => b.type === type);
  if (spec) return spec.label;
  return type.replace(/^math_|^logic_|^text_|^controls_/, '').replace(/_/g, ' ');
}

// ─── Which hat blocks are valid per scope ───
export function isHatForScope(type: string, scope: WbScope): boolean {
  if (scope === 'object') return type.startsWith('wb_obj_') || type === 'wb_rule_define';
  return type.startsWith('wb_game_') || type === 'wb_rule_define';
}
