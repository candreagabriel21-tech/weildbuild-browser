// WeildBuild engine, material definitions.
// How each material looks and feels: the look is shared by the studio and the game, the feel
// (friction, elasticity, density) is the default for new parts of that material.
// Textured materials load albedo/normal/roughness maps from /textures/<textureSet>/ (see PartMaterial).

import type { MaterialType } from "./types";

export interface MaterialDef {
  name: MaterialType;
  /** Default colour; textures are tinted by it. */
  color: string;
  roughness: number;
  metalness: number;
  friction: number;
  elasticity: number;
  density: number;
  /** Folder under /textures with albedo/normal/roughness maps, when the material is textured. */
  textureSet?: string;
  /** Studs one texture tile spans (default 1). */
  textureTileStuds?: number;
  opacity?: number;
  emissive?: string;
  emissiveIntensity?: number;
  /** The glow follows the part's own colour (Neon). */
  emissiveMatchesColor?: boolean;
}

const BASE = { color: "#ffffff", metalness: 0 };

export const MATERIAL_DEFS: Record<MaterialType, MaterialDef> = {
  Plastic: { name: "Plastic", ...BASE, roughness: 0.5, friction: 0.5, elasticity: 0.2, density: 1 },
  RoughPlastic: { name: "RoughPlastic", ...BASE, roughness: 0.7, friction: 0.55, elasticity: 0.2, density: 1, textureSet: "plastic" },
  Wood: { name: "Wood", ...BASE, roughness: 0.8, friction: 0.7, elasticity: 0.1, density: 0.6, textureSet: "wood" },
  WoodPlanks: { name: "WoodPlanks", ...BASE, roughness: 0.85, friction: 0.7, elasticity: 0.1, density: 0.55, textureSet: "wood_planks" },
  WoodBark: { name: "WoodBark", ...BASE, roughness: 0.9, friction: 0.7, elasticity: 0.1, density: 0.6, textureSet: "wood_bark" },
  Slate: { name: "Slate", ...BASE, metalness: 0.1, roughness: 0.9, friction: 0.6, elasticity: 0.15, density: 2.5, textureSet: "slate_roof_tiles" },
  Concrete: { name: "Concrete", ...BASE, roughness: 0.95, friction: 0.7, elasticity: 0.1, density: 2.3, textureSet: "concrete" },
  Metal: { name: "Metal", ...BASE, metalness: 0.3, roughness: 0.3, friction: 0.4, elasticity: 0.3, density: 7.8, textureSet: "metal" },
  CorrodedMetal: { name: "CorrodedMetal", ...BASE, metalness: 0.4, roughness: 0.7, friction: 0.6, elasticity: 0.15, density: 5, textureSet: "rust" },
  DiamondPlate: { name: "DiamondPlate", ...BASE, metalness: 0.4, roughness: 0.4, friction: 0.5, elasticity: 0.25, density: 7.8, textureSet: "diamond_plate" },
  Foil: { name: "Foil", ...BASE, metalness: 0.3, roughness: 0.1, friction: 0.3, elasticity: 0.1, density: 2.7, textureSet: "foil" },
  Grass: { name: "Grass", ...BASE, roughness: 0.9, friction: 0.8, elasticity: 0.05, density: 0.3, textureSet: "grass" },
  Ice: { name: "Ice", ...BASE, metalness: 0.1, roughness: 0.1, opacity: 0.7, friction: 0.05, elasticity: 0.05, density: 0.9, textureSet: "ice" },
  Brick: { name: "Brick", ...BASE, roughness: 0.85, friction: 0.7, elasticity: 0.1, density: 1.9, textureSet: "brick" },
  NormalBricks: { name: "NormalBricks", ...BASE, roughness: 0.85, friction: 0.7, elasticity: 0.1, density: 1.9, textureSet: "normal_bricks" },
  Sand: { name: "Sand", ...BASE, roughness: 0.95, friction: 0.9, elasticity: 0.02, density: 1.6, textureSet: "sand" },
  Fabric: { name: "Fabric", ...BASE, roughness: 0.95, friction: 0.9, elasticity: 0.02, density: 0.2, textureSet: "carpet" },
  Granite: { name: "Granite", ...BASE, metalness: 0.1, roughness: 0.85, friction: 0.65, elasticity: 0.12, density: 2.7, textureSet: "granite" },
  Marble: { name: "Marble", ...BASE, metalness: 0.1, roughness: 0.3, friction: 0.4, elasticity: 0.15, density: 2.7, textureSet: "marble" },
  Cobblestone: { name: "Cobblestone", ...BASE, roughness: 0.9, friction: 0.75, elasticity: 0.1, density: 2.5, textureSet: "cobblestone" },
  SmallCobblestone: { name: "SmallCobblestone", ...BASE, roughness: 0.9, friction: 0.75, elasticity: 0.1, density: 2.5, textureSet: "small_cobblestone" },
  Pebble: { name: "Pebble", ...BASE, roughness: 0.85, friction: 0.7, elasticity: 0.12, density: 2.3, textureSet: "pebble" },
  Stone: { name: "Stone", ...BASE, metalness: 0.1, roughness: 0.85, friction: 0.65, elasticity: 0.12, density: 2.7, textureSet: "stone" },
  RoughStone: { name: "RoughStone", ...BASE, roughness: 0.95, friction: 0.7, elasticity: 0.1, density: 2.7, textureSet: "rough_stone" },
  RockyGround: { name: "RockyGround", ...BASE, roughness: 0.9, friction: 0.75, elasticity: 0.1, density: 2.5, textureSet: "rocky_ground" },
  Dirt: { name: "Dirt", ...BASE, roughness: 0.95, friction: 0.8, elasticity: 0.05, density: 1.4, textureSet: "dirt" },
  Snow: { name: "Snow", ...BASE, roughness: 0.6, friction: 0.3, elasticity: 0.05, density: 0.9, textureSet: "snow" },
  Tiles: { name: "Tiles", ...BASE, metalness: 0.1, roughness: 0.3, friction: 0.4, elasticity: 0.15, density: 2.3, textureSet: "tiles" },
  GeometricTiles: { name: "GeometricTiles", ...BASE, metalness: 0.1, roughness: 0.4, friction: 0.5, elasticity: 0.15, density: 2.3, textureSet: "geometric_tiles" },
  Cardboard: { name: "Cardboard", ...BASE, roughness: 0.9, friction: 0.6, elasticity: 0.1, density: 0.3, textureSet: "cardboard" },
  Leather: { name: "Leather", ...BASE, roughness: 0.7, friction: 0.5, elasticity: 0.1, density: 0.9, textureSet: "leather" },
  Lava: { name: "Lava", ...BASE, roughness: 0.5, friction: 0.7, elasticity: 0.1, density: 2.7, textureSet: "lava" },
  Magma: { name: "Magma", ...BASE, roughness: 0.6, friction: 0.7, elasticity: 0.1, density: 2.7, textureSet: "magma" },
  // The classic studded baseplate look; the owner wanted the studs visibly larger (2 studs per tile).
  Studs: { name: "Studs", ...BASE, roughness: 0.6, friction: 0.55, elasticity: 0.15, density: 1.1, textureSet: "studs", textureTileStuds: 2 },
  // Neon glows in the part's own colour.
  Neon: { name: "Neon", color: "#ff4444", roughness: 0, metalness: 0, emissive: "#ff4444", emissiveIntensity: 2, emissiveMatchesColor: true, friction: 0.3, elasticity: 0.2, density: 1 },
  // The baseplate grid: one tile spans 10 studs.
  Wireframe: { name: "Wireframe", ...BASE, roughness: 0.6, friction: 0.5, elasticity: 0.2, density: 1, textureSet: "wireframe_grid", textureTileStuds: 10 },
};

export function materialDef(name: string): MaterialDef {
  return MATERIAL_DEFS[(name as MaterialType)] ?? MATERIAL_DEFS.Plastic;
}

/** Label for the material picker. */
export function materialLabel(name: MaterialType): string {
  return name.replace(/([a-z])([A-Z])/g, "$1 $2");
}
