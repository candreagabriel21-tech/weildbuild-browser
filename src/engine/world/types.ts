// WeildBuild engine, world model.
// The shape of a saved world. Field names are the ones every existing creation uses, so old
// worlds load unchanged; `normalizeWorld` fills in anything missing.

export type PartType = "Block" | "Sphere" | "Wedge" | "Cylinder" | "Spawn" | "Button" | "Sign" | "Panel" | "Text";

export const PART_TYPES: PartType[] = ["Block", "Sphere", "Wedge", "Cylinder", "Spawn", "Button", "Sign", "Panel", "Text"];
export const SCREEN_UI_TYPES: PartType[] = ["Button", "Sign", "Panel", "Text"];
export const SOLID_TYPES: PartType[] = ["Block", "Sphere", "Wedge", "Cylinder", "Spawn"];

export type MaterialType =
  | "Plastic" | "RoughPlastic" | "Wood" | "WoodPlanks" | "WoodBark" | "Slate" | "Concrete"
  | "Metal" | "CorrodedMetal" | "DiamondPlate" | "Foil" | "Grass" | "Ice"
  | "Brick" | "NormalBricks" | "Sand" | "Fabric" | "Granite" | "Marble"
  | "Cobblestone" | "SmallCobblestone" | "Pebble" | "Stone" | "RoughStone"
  | "RockyGround" | "Dirt" | "Snow" | "Tiles" | "GeometricTiles"
  | "Cardboard" | "Leather" | "Lava" | "Magma" | "Neon" | "Wireframe" | "Studs";

export const MATERIALS: MaterialType[] = [
  "Plastic", "RoughPlastic", "Wood", "WoodPlanks", "WoodBark", "Slate", "Concrete", "Metal", "CorrodedMetal", "DiamondPlate",
  "Foil", "Grass", "Ice", "Brick", "NormalBricks", "Sand", "Fabric", "Granite", "Marble", "Cobblestone",
  "SmallCobblestone", "Pebble", "Stone", "RoughStone", "RockyGround", "Dirt", "Snow", "Tiles", "GeometricTiles", "Cardboard",
  "Leather", "Lava", "Magma", "Neon", "Wireframe", "Studs",
];

/** Materials that have a textured albedo/normal/roughness set under /textures/<name>/ */
export const TEXTURED_MATERIALS: MaterialType[] = [
  "Brick", "Cardboard", "Carpet" as MaterialType, "Cobblestone", "Concrete", "DiamondPlate", "Dirt", "Foil", "GeometricTiles", "Granite",
  "Grass", "Ice", "Lava", "Leather", "Magma", "Marble", "Metal", "NormalBricks", "Pebble", "RockyGround", "RoughStone",
  "Slate" as MaterialType, "SmallCobblestone", "Snow", "Stone", "Studs", "Tiles", "Wood", "WoodBark", "WoodPlanks",
].filter((m): m is MaterialType => (MATERIALS as string[]).includes(m));

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type BodyMoverType = "BodyForce" | "BodyVelocity" | "BodyGyro" | "BodyPosition" | "BodyThrust" | "BodyAngularVelocity";

export interface BodyMover {
  id: string;
  type: BodyMoverType;
  enabled: boolean;
  force?: Vec3;
  velocity?: Vec3;
  maxForce?: Vec3;
  P?: number;
  D?: number;
  maxTorque?: Vec3;
  position?: Vec3;
  angularVelocity?: Vec3;
  duration?: number;
}

export type JointType = "Weld" | "Motor" | "Snap" | "Glue" | "Rotate" | "Hinge" | "Rope";

export interface Joint {
  id: string;
  type: JointType;
  partAId: string;
  partBId: string;
  enabled: boolean;
  motorSpeed?: number;
  motorMaxTorque?: number;
  length?: number;
}

export interface PartEffect {
  id: string;
  type: "Fire" | "Smoke" | "Light";
  color: string;
  size: number;
  enabled: boolean;
  brightness?: number;
  range?: number;
  opacity?: number;
}

export interface WeluScript {
  id: string;
  name: string;
  code: string;
  enabled: boolean;
}

export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StudioPart {
  id: string;
  name: string;
  type: PartType;
  label?: string;
  isScreenUi?: boolean;
  screenRect?: ScreenRect;
  screenRotation?: number;
  uiLayer?: number;
  position: Vec3;
  size: Vec3;
  /** Degrees. */
  rotation: Vec3;
  color: string;
  material: MaterialType;
  transparency: number;
  reflectance: number;
  anchored: boolean;
  canCollide: boolean;
  cameraCanLookThrough?: boolean;
  canSelectViewport?: boolean;
  friction: number;
  elasticity: number;
  density: number;
  children: string[];
  parentId: string | null;
  bodyMovers: BodyMover[];
  effects?: PartEffect[];
  isSpawnPoint?: boolean;
  isCharacterPart?: boolean;
  characterPartType?: "head" | "torso" | "leftArm" | "rightArm" | "leftLeg" | "rightLeg" | "face";
  showInWorld?: boolean;
  objectVariables?: Record<string, number | string>;
  weluScripts?: WeluScript[];
  /** Kept for round-trip with old saves; rules are not executed by this version. */
  rules?: unknown[];
}

/** A group ("Model"). Its transform is derived from its leaf parts. */
export interface StudioModel {
  id: string;
  name: string;
  children: string[];
  parentId: string | null;
}

export type StudioObject = StudioPart | StudioModel;

export function isPart(o: StudioObject | undefined | null): o is StudioPart {
  return !!o && "type" in o;
}

export interface WorldSettings {
  skyColorTop: string;
  skyColorBottom: string;
  ambientLightIntensity: number;
  baseplateSize: number;
  gravity: number;
  maxPlayers: number;
  spawnPointPosition: Vec3;
  sunEnabled: boolean;
  sunColor: string;
  sunSize: number;
  moonEnabled: boolean;
  moonColor: string;
  moonSize: number;
  cloudsEnabled: boolean;
  cloudColor: string;
  cloudDensity: number;
  cloudSpeed: number;
  windDirection: number;
  starsEnabled: boolean;
  starCount: number;
  dayNightEnabled: boolean;
  timeOfDay: number;
  dayLength: number;
  weatherType: "clear" | "rain" | "snow";
  weatherIntensity: number;
  cameraFollowCharacter: boolean;
  cameraCharacterLookLock: boolean;
  cameraCanOrbit: boolean;
  cameraCanLookThroughObjects: boolean;
}

export interface PhysicsSettings {
  gravity: number;
  collisionsEnabled: boolean;
  waterForce: number;
  waterDirection: Vec3;
}

export interface TerrainLayer {
  name: string;
  color: string;
  thickness: number;
}

export interface SerializedHeightmap {
  width: number;
  length: number;
  cellSize: number;
  seed: number;
  /** Row-major: heights[x * length + z]. */
  heights: number[];
  paintColors?: [number, string][];
}

export interface TerrainConfig {
  seed: number;
  width: number;
  length: number;
  cellSize: number;
  baseHeight: number;
  amplitude: number;
  frequency: number;
  octaves: number;
  seaLevel: number;
  preset: "Nature" | "Mountain" | "Island" | "Field" | "Flat";
}

export interface WaterBody {
  id: string;
  name: string;
  position: Vec3;
  size: Vec3;
  color: string;
  transparency: number;
  flowDirection: Vec3;
  currentStrength: number;
  waveAmplitude: number;
  enabled: boolean;
}

export type TreeVariant = "oak" | "birch" | "pine" | "cactus";

export interface TreeInstance {
  id: string;
  position: Vec3;
  variant: TreeVariant;
  scale: number;
  seed: number;
}

export interface InventoryItem {
  id: string;
  name: string;
  sourceType: "part" | "group";
  objects: StudioObject[];
  rootId: string;
  createdAt: number;
}

export interface StudioProjectState {
  objects: StudioObject[];
  joints: Joint[];
  worldSettings: WorldSettings;
  physicsSettings: PhysicsSettings;
  terrainHeightmap: SerializedHeightmap | null;
  terrainConfig: TerrainConfig;
  waterBodies: WaterBody[];
  treeInstances: TreeInstance[];
  terrainLayers: TerrainLayer[];
  terrainColor: string;
  waterColor: string;
  globalVariables: Record<string, number | string | boolean>;
  globalTimers: Array<{ id: string; name: string; interval: number; repeat: "once" | "every"; enabled: boolean }>;
  gameRules?: unknown[];
  gameWeluScripts?: WeluScript[];
  inventory?: InventoryItem[];
  hotbarItemIds?: (string | null)[];
  avatar: { skin: string; face: string | null; shirt: string | null; left_leg: string | null; right_leg: string | null };
  schemaVersion: 1;
  gameMode?: "build-to-survive" | "tower-sword-fight" | null;
}

export const DEFAULT_WORLD_SETTINGS: WorldSettings = {
  skyColorTop: "#6fa8ff",
  skyColorBottom: "#d7ecff",
  ambientLightIntensity: 0.6,
  baseplateSize: 512,
  gravity: -35,
  maxPlayers: 10,
  spawnPointPosition: { x: 0, y: 0.15, z: 0 },
  sunEnabled: true,
  sunColor: "#fff4d6",
  sunSize: 1,
  moonEnabled: true,
  moonColor: "#dfe8ff",
  moonSize: 0.8,
  cloudsEnabled: true,
  cloudColor: "#ffffff",
  cloudDensity: 0.6,
  cloudSpeed: 1,
  windDirection: 0,
  starsEnabled: true,
  starCount: 400,
  dayNightEnabled: false,
  timeOfDay: 12,
  dayLength: 240,
  weatherType: "clear",
  weatherIntensity: 0,
  cameraFollowCharacter: true,
  cameraCharacterLookLock: false,
  cameraCanOrbit: true,
  cameraCanLookThroughObjects: true,
};

export const DEFAULT_PHYSICS: PhysicsSettings = { gravity: -35, collisionsEnabled: true, waterForce: 8, waterDirection: { x: 0, y: 1, z: 0 } };
