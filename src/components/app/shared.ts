// ==================== SHARED CONSTANTS & UTILITIES ====================
// This file contains constants, types, and utility functions shared across
// multiple component files extracted from page.tsx.
// SINGLE SOURCE OF TRUTH for ITEM_COLORS - all other files must import from here.

import type { AvatarData } from "@/lib/store";

// ==================== GUEST ACCOUNTS ====================
// v2.1: the server's guest accounts are ALWAYS named "Guest-NNNN" and real
// registrations can never contain a dash (validateUsername only allows
// letters/digits/underscore, see server/src/db/users.ts), so this prefix
// test is a reliable, zero-request way to spot a guest anywhere on the
// client. Used to hide the social buttons (add friend / block / private
// message) aimed AT a guest: those actions are meaningless on ephemeral
// accounts and only confuse normal players.
export function isGuestUsername(username: string | null | undefined): boolean {
  return typeof username === "string" && /^Guest-\d+$/.test(username);
}

// ==================== ITEM COLORS ====================
// Single source of truth - do NOT duplicate this map in other files.
// Import getItemColor() from this file instead.
export const ITEM_COLORS: Record<string, string> = {
  // Faces
  "FACE-1": "#FFD700",  // Smile Face (pixel smile, default)
  "FACE-2": "#87CEEB",  // Pity Face
  "FACE-3": "#FFD700",  // Spooked Face
  "FACE-4": "#87CEEB",  // Smug Face
  "FACE-5": "#7B8794",  // Tired Face
  "FACE-6": "#00BFFF",  // Neutral Face
  "FACE-7": "#8B4513",  // Girl Face
  "FACE-8": "#9370DB",  // Surprised Guy
  "FACE-9": "#FF4500",  // Happy Face
  "FACE-11": "#32CD32", // Meanie Face
  "FACE-12": "#FF6347", // Sad Face
  "FACE-13": "#4169E1", // Angry Face
  "FACE-14": "#FF1493", // Question Face
  "FACE-15": "#00CED1", // Looking Up
  "FACE-16": "#FF8C00", // Neutral Boy
  "FACE-17": "#8A2BE2", // Man Smile
  "FACE-18": "#2E8B57", // Girl Smile
  "FACE-19": "#DC143C", // Calm Face
  "FACE-20": "#4B0082", // Fury Face
  "FACE-21": "#8B4513", // Bearded Face
  // Shirts
  "SHIRT-1": "#CC0000", "SHIRT-2": "#FF9B0F", "SHIRT-3": "#228B22", "SHIRT-4": "#6A0DAD",
  "SHIRT-5": "#FFD700", "SHIRT-6": "#191970", "SHIRT-7": "#FFB6C1", "SHIRT-8": "#006994",
  "SHIRT-9": "#706e6e", // Plain Shirt
  // Pants
  "PANTS-1": "#2196F3", "PANTS-2": "#0D1B2A", "PANTS-3": "#556B2F", "PANTS-4": "#FF6347",
  "PANTS-5": "#F5F5F5", "PANTS-6": "#7B2D8E", "PANTS-7": "#ffc430", // Golden Legs
};

// ==================== ITEM TYPE HELPERS ====================

/** Get the display color for an item (used for shirt/pants 3D rendering) */
export function getItemColor(itemId: string): string {
  return ITEM_COLORS[itemId] || "#888";
}

/** Get the human-readable type name without appending it to the item name */
export function getItemTypeName(type: string): string {
  switch (type) {
    case "face": return "Face";
    case "shirt": return "Shirt";
    case "pants": return "Pants";
    default: return type.charAt(0).toUpperCase() + type.slice(1);
  }
}

/** Get the local image path for a face item. ALL faces use /items/faces/FACE-N.png */
export function getFaceImagePath(faceId: string): string {
  return `/items/faces/${faceId}.png`;
}

// ==================== PRICE FORMATTING ====================

/** Format price for display: 1000 → "1k", 1000000 → "1M", 0 → "Free" */
export function formatPrice(price: number): string {
  if (price === 0) return "Free";
  if (price >= 1_000_000) return `${(price / 1_000_000).toFixed(1).replace('.0', '')}M`;
  if (price >= 1_000) return `${(price / 1_000).toFixed(1).replace('.0', '')}k`;
  return price.toString();
}

// ==================== TEXT MODERATION ====================
export const BANNED_WORDS = ["fuck", "shit", "ass", "bitch", "dick", "piss", "crap", "damn", "hell", "bastard", "slut", "whore", "nigger", "nigga", "fag", "retard", "idiot", "stupid", "dumb", "moron", "pussy", "cock", "penis", "vagina", "sex", "porn", "nude", "nsfw", "kill", "die", "suicide", "murder", "rape", "terrorist", "nazi"];

// v13.10: common inflections, so "fucking"/"shitty"/"fucker" are caught too
// (the user's example: "This is fucking cool" -> "This is ******* cool").
// Carefully curated to avoid false positives: "assert"/"assess"/"assist"/
// "assembly"/"classic"/"bass" etc. still pass (backtracking + word
// boundaries keep them safe - verified in test-chat-masking.mjs).
const WORD_SUFFIXES = "(?:ing|ed|er|ers|es|s|y|ty|hole|head|wipe)?";

export function moderateText(text: string): string {
  if (!text) return text;
  let moderated = text;
  for (const word of BANNED_WORDS) {
    try {
      const regex = new RegExp(`\\b${word}${WORD_SUFFIXES}\\b`, "gi");
      // v13.10: FULL asterisks, one per letter of the MATCHED word (so the
      // mask is exactly as long as what was typed - "fucking" -> *******),
      // and the reader can't tell which word it was. The old f****** style
      // kept the first letter readable.
      moderated = moderated.replace(regex, (m) => "*".repeat(m.length));
    } catch {}
  }
  return moderated;
}

export function isTextClean(text: string): boolean {
  if (!text) return true;
  const lower = text.toLowerCase();
  return !BANNED_WORDS.some(w => {
    try {
      const regex = new RegExp(`\\b${w}\\b`, 'i');
      return regex.test(lower);
    } catch {
      return false;
    }
  });
}

// ==================== DEFAULT AVATAR ====================
// FACE-1 = Smile Face (the iconic pixel smile) is the default face
export const DEFAULT_AVATAR: AvatarData = { skin: "#f8ff6d", face: "FACE-1", shirt: "SHIRT-1", left_leg: "PANTS-1", right_leg: "PANTS-1" };

// Default items every new user owns
export const DEFAULT_OWNED_ITEMS = ["FACE-1", "SHIRT-1", "PANTS-1"];

// ==================== BODY DIMENSIONS ====================
export const TORSO_HEIGHT = 1.0;
export const TORSO_WIDTH = 0.875;
export const TORSO_DEPTH = 0.6;
export const HEAD_WIDTH = 0.625;
export const HEAD_HEIGHT = 0.625;
export const HEAD_DEPTH = 0.6;
export const ARM_WIDTH = 0.4375;
export const ARM_HEIGHT = 0.975;
export const ARM_DEPTH = 0.5;
export const LEG_WIDTH = 0.4375;
export const LEG_HEIGHT = 0.875;
export const LEG_DEPTH = 0.5;
export const ARM_GAP = 0.02;
export const HEAD_GAP = 0.05;
export const LEG_GAP = 0.05;

export const UNEQUIPPED_TORSO_COLOR = "#CC0000";
export const UNEQUIPPED_LEGS_COLOR = "#2196F3";

export const SKIN_COLORS = [
  { name: "Porcelain", color: "#f5f0e6" }, { name: "Ivory", color: "#faf0e6" }, { name: "Light Gray", color: "#d1d1d1" },
  { name: "Vanilla Cream", color: "#f5d6b4" }, { name: "Peach", color: "#ffcba4" }, { name: "Beige", color: "#d4b896" },
  { name: "Caramel", color: "#d4a373" }, { name: "Tan", color: "#d2a679" }, { name: "Bronze", color: "#a0785a" },
  { name: "Coffee Ground", color: "#8d5524" }, { name: "Espresso", color: "#5c4033" }, { name: "Wenge", color: "#3d2314" },
  { name: "Ocean Blue", color: "#7dd3fc" }, { name: "Sky Blue", color: "#38bdf8" }, { name: "Electric Blue", color: "#3b82f6" },
  { name: "Navy", color: "#1e3a5f" }, { name: "Cyan", color: "#22d3ee" }, { name: "Teal", color: "#14b8a6" },
  { name: "Coral Red", color: "#f87171" }, { name: "Cherry Red", color: "#dc2626" }, { name: "Rose", color: "#fb7185" },
  { name: "Sunset Orange", color: "#fb923c" }, { name: "Tangerine", color: "#f97316" }, { name: "Apricot", color: "#fdba74" },
  { name: "Lemon Cream", color: "#f8ff6d" },
  { name: "Pale Yellow", color: "#fef9c3" }, { name: "Buttercup", color: "#fef08a" }, { name: "Sunflower", color: "#fde047" },
  { name: "Canary", color: "#facc15" }, { name: "Golden Yellow", color: "#eab308" }, { name: "Amber", color: "#d97706" },
  { name: "Mint Green", color: "#86efac" }, { name: "Lime", color: "#84cc16" }, { name: "Forest Green", color: "#22c55e" },
  { name: "Emerald", color: "#10b981" }, { name: "Olive", color: "#68a357" },
  { name: "Lavender", color: "#a78bfa" }, { name: "Grape Purple", color: "#c084fc" }, { name: "Violet", color: "#8b5cf6" },
  { name: "Royal Purple", color: "#7c3aed" }, { name: "Magenta", color: "#d946ef" },
  { name: "Soft Pink", color: "#f9a8d4" }, { name: "Bubblegum", color: "#ec4899" }, { name: "Strawberry Pink", color: "#f472b6" },
  { name: "Salmon", color: "#fa8072" },
  { name: "Silver", color: "#c0c0c0" }, { name: "Gold", color: "#fbbf24" }, { name: "Charcoal", color: "#374151" },
  { name: "Slate", color: "#64748b" }, { name: "Pure Light", color: "#ffffff" }, { name: "Night", color: "#1a1a1a" },
];

// ==================== SCRIPT TYPES (used by GamePlayer/GameWorld) ====================
export type ScriptEvent = "on_start" | "on_click" | "on_touch" | "on_key_press"
  | "on_variable_change" | "on_timer" | "on_player_join" | "on_player_die"
  | "on_item_collect" | "on_checkpoint" | "on_collide" | "on_proximity" | "on_custom_event";

export type ScriptAction = "destroy_self" | "destroy_object" | "change_color" | "change_size" | "move_to"
  | "rotate_to" | "set_variable" | "play_sound" | "show_message"
  | "teleport_player" | "give_item" | "take_damage" | "heal"
  | "spawn_object" | "enable_object" | "disable_object" | "change_transparency"
  | "change_material" | "apply_force" | "set_timer" | "trigger_event"
  | "open_door" | "close_door" | "start_animation" | "show_dialog"
  | "wait" | "if_branch";

export interface ScriptCondition {
  type: "variable_equals" | "variable_greater" | "variable_less" | "has_item" | "custom";
  variable?: string;
  value?: any;
}

export interface ScriptRule {
  id: string;
  event: ScriptEvent;
  action: ScriptAction;
  params: Record<string, any>;
  condition?: ScriptCondition;
  enabled: boolean;
  collapsed?: boolean;
}

// ==================== MATERIAL CONSTANTS (used by WorldPrimitive) ====================
// pass 19: values now mirror materials.ts exactly (studio and play mode
// match). SmoothPlastic is removed. The 14 new materials added. Metalness
// lowered for Metal/DiamondPlate/Foil/CorrodedMetal so the albedo shows
// instead of rendering black (high metalness suppresses diffuse without an
// env map). MATERIAL_COLOR_TINT is empty - pass 19 binds the albedo for
// every textured material, so the texture's own colour shows through a
// white base; the old tints would have over-darkened it.
export const MATERIAL_ROUGHNESS: Record<string, number> = { plastic: 0.5, roughplastic: 0.7, neon: 0.0, glass: 0.05, wood: 0.8, woodplanks: 0.85, woodbark: 0.9, metal: 0.3, diamondplate: 0.4, grass: 0.9, sand: 0.95, ice: 0.1, slate: 0.9, concrete: 0.95, brick: 0.85, normalbricks: 0.85, fabric: 0.95, granite: 0.85, marble: 0.3, corrodedmetal: 0.7, foil: 0.1, cobblestone: 0.9, smallcobblestone: 0.9, pebble: 0.85, stone: 0.85, roughstone: 0.95, rockyground: 0.9, dirt: 0.95, snow: 0.6, tiles: 0.3, geometrictiles: 0.4, cardboard: 0.9, leather: 0.7, lava: 0.5, magma: 0.6, wireframe: 0.6, studs: 0.6 };
export const MATERIAL_EMISSIVE: Record<string, boolean> = { neon: true };
export const MATERIAL_METALNESS: Record<string, number> = { plastic: 0, roughplastic: 0, neon: 0, glass: 0.1, wood: 0, woodplanks: 0, woodbark: 0, metal: 0.3, diamondplate: 0.4, grass: 0, sand: 0, ice: 0.1, slate: 0.1, concrete: 0, brick: 0, normalbricks: 0, fabric: 0, granite: 0.1, marble: 0.1, corrodedmetal: 0.4, foil: 0.3, cobblestone: 0, smallcobblestone: 0, pebble: 0, stone: 0.1, roughstone: 0, rockyground: 0, dirt: 0, snow: 0, tiles: 0.1, geometrictiles: 0.1, cardboard: 0, leather: 0, lava: 0, magma: 0, wireframe: 0, studs: 0 };
export const MATERIAL_COLOR_TINT: Record<string, string | null> = {};
export const MATERIAL_OPACITY: Record<string, number> = { glass: 0.35, ice: 0.7 };

/**
 * PBR texture set per platform material (lowercase key). Mirrors the
 * `textureSet` field on the studio MaterialDefinition. When set,
 * WorldPrimitive loads /textures/<textureSet>/{albedo,normal,roughness}.<ext>
 * via useLoader (build-safe, lazy, CDN-cached). <ext> is .jpg for the
 * photographic PBR sets and .png for the synthetic wireframe_grid (see
 * TEXTURE_EXT below). Omitted = flat colour.
 *
 * pass 19: all 32 of the owner's texture sets are mapped - the 14 that had
 * no material in pass 18 (WoodBark, NormalBricks, SmallCobblestone, Stone,
 * RoughStone, RockyGround, Dirt, Snow, Tiles, GeometricTiles, Cardboard,
 * Leather, Lava, Magma) are now first-class materials. 'brick' pulls from
 * square_bricks.zip; every other folder matches its source zip name.
 */
export const MATERIAL_TEXTURE_SET: Record<string, string> = {
  // pass 20: the plastic PBR set moved to RoughPlastic; plain Plastic is
  // texture-less now, so it has no entry here (WorldPrimitive loads no map).
  roughplastic: 'plastic',
  wood: 'wood',
  woodplanks: 'wood_planks',
  woodbark: 'wood_bark',
  slate: 'slate_roof_tiles',
  concrete: 'concrete',
  metal: 'metal',
  corrodedmetal: 'rust',
  diamondplate: 'diamond_plate',
  foil: 'foil',
  grass: 'grass',
  ice: 'ice',
  brick: 'brick',
  normalbricks: 'normal_bricks',
  sand: 'sand',
  fabric: 'carpet',
  granite: 'granite',
  marble: 'marble',
  cobblestone: 'cobblestone',
  smallcobblestone: 'small_cobblestone',
  pebble: 'pebble',
  stone: 'stone',
  roughstone: 'rough_stone',
  rockyground: 'rocky_ground',
  dirt: 'dirt',
  snow: 'snow',
  tiles: 'tiles',
  geometrictiles: 'geometric_tiles',
  cardboard: 'cardboard',
  leather: 'leather',
  lava: 'lava',
  magma: 'magma',
  studs: 'studs',
  wireframe: 'wireframe_grid',
};

/**
 * File extension for a texture set's maps. Photographic PBR sets are JPG
 * (1024², ~10× smaller than PNG); the synthetic wireframe_grid is PNG
 * (lossless, sharp grid lines). The loaders and the MaterialPicker swatch
 * both read this so a single source of truth decides .jpg vs .png.
 */
export const TEXTURE_EXT: Record<string, 'jpg' | 'png'> = {
  wireframe_grid: 'png',
};

/**
 * Materials whose albedo map should be bound to the mesh (so the texture's
 * own colour shows). pass 19: EVERY textured material binds the albedo -
 * the owner's fix for "barely visible" textures was to render the
 * albedo/color over a white base instead of dropping it (pass 18) and
 * relying on normal/roughness bumps alone. The material's default colour is
 * #ffffff so white × albedoRGB = albedoRGB (the natural texture colour);
 * the part colour picker still tints if the user picks one. Every textured
 * material is listed here explicitly.
 */
export const MATERIAL_USE_ALBEDO: Record<string, boolean> = {
  roughplastic: true, wood: true, woodplanks: true, woodbark: true, slate: true,
  concrete: true, metal: true, corrodedmetal: true, diamondplate: true,
  foil: true, grass: true, ice: true, brick: true, normalbricks: true,
  sand: true, fabric: true, granite: true, marble: true, cobblestone: true,
  smallcobblestone: true, pebble: true, stone: true, roughstone: true,
  rockyground: true, dirt: true, snow: true, tiles: true, geometrictiles: true,
  cardboard: true, leather: true, lava: true, magma: true, wireframe: true,
  studs: true,
};

/**
 * Fixed world-space tile size in studs. When set, the texture tiles at
 * exactly this size on every face regardless of part dimensions (e.g.
 * wireframe tiles at 10 studs so one tile shows the full 1-stud minor +
 * 10-stud major grid). When unset, WorldPrimitive derives tile size from
 * the part's longest axis (1 stud for small parts, growing up to 2 studs
 * for big walls - the "max 2:1 stretch" cap).
 * v1.2.1 (user request): studs tiles at 2 studs so the stud pattern
 * renders 2x bigger in the game world (matches the studio's
 * textureTileStuds override in game-engine/materials.ts).
 */
export const MATERIAL_TEXTURE_TILE_STUDS: Record<string, number> = {
  wireframe: 10,
  studs: 2,
};

/**
 * Materials whose emissive glow should follow the part's own colour (so a
 * blue Neon part glows blue, not the fixed red the material definition
 * would otherwise force). WorldPrimitive sets `emissive = finalColor` for
 * these. Neon is the only entry.
 */
export const MATERIAL_EMISSIVE_MATCHES_COLOR: Record<string, boolean> = {
  neon: true,
};

/**
 * Per-stud tiling count for textured materials (legacy field - pass 17
 * derives tile size from part size with a 2:1 growth cap, plus
 * MATERIAL_TEXTURE_TILE_STUDS for fixed-size tiles like the wireframe grid).
 */
export const MATERIAL_TEXTURE_REPEAT: Record<string, number> = {
  roughplastic: 1, wood: 1, woodplanks: 1, woodbark: 1, slate: 1, concrete: 1,
  metal: 1, corrodedmetal: 1, diamondplate: 1, foil: 1, grass: 1, ice: 1,
  brick: 1, normalbricks: 1, sand: 1, fabric: 1, granite: 1, marble: 1,
  cobblestone: 1, smallcobblestone: 1, pebble: 1, stone: 1, roughstone: 1,
  rockyground: 1, dirt: 1, snow: 1, tiles: 1, geometrictiles: 1,
  cardboard: 1, leather: 1, lava: 1, magma: 1,
};


export function rgbToHex(r: number, g: number, b: number): string {
  return `#${Math.round(r * 255).toString(16).padStart(2, "0")}${Math.round(g * 255).toString(16).padStart(2, "0")}${Math.round(b * 255).toString(16).padStart(2, "0")}`;
}

// ==================== PHYSICS CONSTANTS ====================
export const GRAVITY = -0.025;
export const JUMP_FORCE = 0.32;
export const MOVE_SPEED = 0.18;
export const PLAYER_HEIGHT = LEG_HEIGHT + TORSO_HEIGHT + HEAD_GAP + HEAD_HEIGHT;
// pass 14 (collision = visuals): the touch-probe half-width now matches the
// REAL hitbox arm span (1.4 / 2 = 0.7) instead of the legacy 0.25 - parts
// fire when_touched exactly when they touch the visible character.
export const PLAYER_RADIUS = 0.7;
export const GROUND_SKIN = 0.15;
export const STEP_HEIGHT = 0.6;

// ==================== MOBILE CONTROLS ====================
export const mobileInputRef = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  sprint: false, // 1.0: hold-to-sprint (mobile SPRINT button)
  cameraYawDelta: 0,
  cameraPitchDelta: 0,
};

export function isTouchDevice(): boolean {
  if (typeof window === "undefined") return false;
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
}

// D-pad button style constants
export const DPAD_BTN_SIZE = 52;
export const DPAD_GAP = 4;

// ==================== REMOTE PLAYER DATA ====================
// 1.0.1: PlayerAnimState rides along with every game:move broadcast so
// OTHER players see the same body animations (walk swing, jump pose,
// death explosion, sprint speed). All fields optional - remote rendering
// falls back to position-delta inference when the game host is older
// and doesn't relay the anim state.
export interface PlayerAnimState {
  walking?: boolean;
  jumping?: boolean;
  dying?: boolean;
  sprint?: boolean;
}

export interface RemotePlayerData {
  socketId: string;
  username: string;
  position: [number, number, number];
  rotation: [number, number, number];
  avatar: AvatarData;
  /** Broadcast body-animation state (server v1.4.5+). */
  anim?: PlayerAnimState;
  /** v6.2.2: server-known health (for the HP bar above their head).
   * Undefined until the first snapshot that mentions this player. */
  hp?: number;
  /** pass 13 (bug 2): the BTS tool this player holds, so others see it on
   *  their fist. Only set inside Build to Survive; undefined elsewhere. */
  btsTool?: 'hammer' | 'pickaxe' | 'wrench' | null;
}
