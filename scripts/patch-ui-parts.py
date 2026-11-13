#!/usr/bin/env python3
"""UI parts (Button / Sign / Panel) — the full chain:
studio-store types + defaults → PartMesh labels → toolbar palette →
publish mapping (store.ts / WeildCreateStudio) → GameWorld rendering →
WeLua part.label read/write. Physics already falls back to a box shape."""
import re, sys

BASE = "/home/z/my-project/platform/extracted/WeildBuild/platform/src"
report = []

def patch(path, old, new, label, count=1, regex=False):
    full = f"{BASE}/{path}"
    src = open(full).read()
    if regex:
        n = len(re.findall(old, src))
        if n != count:
            print(f"FAIL {label}: regex found {n}x, expected {count}")
            sys.exit(1)
        src = re.sub(old, new, src, count=count)
    else:
        n = src.count(old)
        if n != count:
            print(f"FAIL {label}: found {n}x, expected {count}")
            sys.exit(1)
        src = src.replace(old, new, count)
    open(full, "w").write(src)
    report.append(f"OK {label}")

# ═══ 1. studio-store.ts ═══
patch("lib/studio-store.ts",
  "export type PartType = 'Block' | 'Sphere' | 'Wedge' | 'Cylinder' | 'Spawn';",
  """export type PartType = 'Block' | 'Sphere' | 'Wedge' | 'Cylinder' | 'Spawn' | 'Button' | 'Sign' | 'Panel';

/** v7.5: the UI part family — clickable boards with text labels that
 *  players add from the Insert Part palette. They resize/rotate/colour
 *  like every other part and fire the usual click/touch rules + WeLua. */
export const UI_PART_TYPES: readonly PartType[] = ['Button', 'Sign', 'Panel'];
export function isUiPartType(type: string): boolean {
  return type === 'Button' || type === 'Sign' || type === 'Panel';
}""",
  "PartType + UI_PART_TYPES")

patch("lib/studio-store.ts",
  "  name: string;\n  type: PartType;\n  position: Vector3;\n  size: Vector3;\n  rotation: Vector3;\n  color: string;",
  "  name: string;\n  type: PartType;\n  /** v7.5: UI parts (Button/Sign/Panel) — the text shown on the part. */\n  label?: string;\n  position: Vector3;\n  size: Vector3;\n  rotation: Vector3;\n  color: string;",
  "StudioPart.label")

patch("lib/studio-store.ts",
  "  Spawn:     { color: '#4a90d9', size: { x: 3, y: 0.3, z: 3 } },  // Blue spawn pad\n};",
  """  Spawn:     { color: '#4a90d9', size: { x: 3, y: 0.3, z: 3 } },  // Blue spawn pad
  // v7.5: UI parts — thin boards, anchored by default (a button you can
  // push across the map is a very confusing button).
  Button:    { color: '#ffc93c', size: { x: 4, y: 1.6, z: 0.6 } },  // Chunky gold button
  Sign:      { color: '#e7e5e4', size: { x: 6, y: 3, z: 0.4 } },    // Big pale signboard
  Panel:     { color: '#6d5ae0', size: { x: 8, y: 5, z: 0.3 } },    // Wide violet panel
};""",
  "PART_DEFAULTS UI entries")

patch("lib/studio-store.ts",
  "      ...defaultPartProps,\n      color: defaults.color,\n      children: [],\n      parentId: null,\n    };",
  "      ...defaultPartProps,\n      color: defaults.color,\n      // v7.5: UI parts carry their text label (Panel starts blank — it is\n      // usually a backing board for other UI parts).\n      ...(isUiPartType(type) && type !== 'Panel' ? { label: type } : {}),\n      children: [],\n      parentId: null,\n    };",
  "addPart label default")

# ═══ 2. Viewport3D.tsx (PartMesh) ═══
patch("components/studio/Viewport3D.tsx",
  "const isBoxLike = part.type === 'Block' || part.type === 'Spawn' || part.type === 'Wedge';",
  "const isBoxLike = part.type === 'Block' || part.type === 'Spawn' || part.type === 'Wedge' || isUiPartType(part.type);",
  "PartMesh isBoxLike")

patch("components/studio/Viewport3D.tsx",
  "      frustumCulled\n    >\n      {materialDef.textureSet ? (",
  "      frustumCulled\n    >\n      {/* v7.5: UI part text label (Button/Sign/Panel — or any part with a\n          label). Children of this mesh live in part-size space, so the\n          label planes are sized straight from part.size. */}\n      {part.label ? <PartLabelMesh label={part.label} size={part.size} /> : null}\n      {materialDef.textureSet ? (",
  "PartMesh label child")

# import (PartLabelMesh + isUiPartType — add next to the studio-store import)
patch("components/studio/Viewport3D.tsx",
  "import { useStudioStore, isPart",
  "import { PartLabelMesh } from '../PartLabelMesh';\nimport { useStudioStore, isPart, isUiPartType",
  "Viewport3D imports", count=1)

# ═══ 3. RibbonToolbar.tsx (palette) ═══
patch("components/studio/RibbonToolbar.tsx",
  "            { type: 'Spawn' as const, icon: <MapPin className=\"w-4 h-4\" style={{color: '#4a90d9'}} />, label: 'Spawn' },",
  """            { type: 'Spawn' as const, icon: <MapPin className=\"w-4 h-4\" style={{color: '#4a90d9'}} />, label: 'Spawn' },
            { type: 'Button' as const, icon: <SquareMousePointer className=\"w-4 h-4\" style={{color: '#ffc93c'}} />, label: 'Button' },
            { type: 'Sign' as const, icon: <Type className=\"w-4 h-4\" style={{color: '#e7e5e4'}} />, label: 'Sign' },
            { type: 'Panel' as const, icon: <Frame className=\"w-4 h-4\" style={{color: '#8b7bff'}} />, label: 'Panel' },""",
  "toolbar palette entries")

# lucide imports: find the lucide-react import line and add the three icons
src = open(f"{BASE}/components/studio/RibbonToolbar.tsx").read()
m = re.search(r"import \{([^}]*)\} from 'lucide-react';", src)
if not m:
    print("FAIL lucide import in RibbonToolbar")
    sys.exit(1)
icons = m.group(1)
need = [i for i in ["SquareMousePointer", "Type", "Frame"] if i not in icons]
if need:
    new_imports = "import {" + icons.rstrip() + ", " + ", ".join(need) + " } from 'lucide-react';"
    src = src.replace(m.group(0), new_imports, 1)
    open(f"{BASE}/components/studio/RibbonToolbar.tsx", "w").write(src)
    report.append(f"OK toolbar icons ({', '.join(need)})")
else:
    report.append("OK toolbar icons (already present)")

# ═══ 4. store.ts (PrimitiveData: shape_type + label) ═══
patch("lib/store.ts",
  '  shape_type: "block" | "sphere" | "cylinder" | "wedge" | "corner_wedge" | "spawn_point"',
  '  shape_type: "block" | "sphere" | "cylinder" | "wedge" | "corner_wedge" | "spawn_point" | "button" | "sign" | "panel"',
  "PrimitiveData shape_type")

src = open(f"{BASE}/lib/store.ts").read()
anchor = '  shape_type: "block" | "sphere" | "cylinder" | "wedge" | "corner_wedge" | "spawn_point" | "button" | "sign" | "panel"\n'
if anchor in src and "label?: string" not in src[:src.find(anchor) + 400]:
    src = src.replace(anchor, anchor + "  /** v7.5: UI part text (Button/Sign/Panel). */\n  label?: string;\n", 1)
    open(f"{BASE}/lib/store.ts", "w").write(src)
    report.append("OK PrimitiveData.label")

# ═══ 5. WeildCreateStudio.tsx (publish mapping, both directions) ═══
src = open(f"{BASE}/components/WeildCreateStudio.tsx").read()
m = re.search(r"const PART_TYPE_MAP: Record<PartType, PrimitiveData\['shape_type'\]> = \{\n(.*?)\n\};", src, re.DOTALL)
if not m:
    print("FAIL PART_TYPE_MAP block")
    sys.exit(1)
if "'Button'" not in m.group(0):
    src = src.replace(m.group(0), m.group(0)[:-3].rstrip().rstrip(',') + ",\n  Button: 'button',\n  Sign: 'sign',\n  Panel: 'panel',\n};", 1)
    open(f"{BASE}/components/WeildCreateStudio.tsx", "w").write(src)
    report.append("OK PART_TYPE_MAP entries")

# reverse map (loading): SHAPE_TYPE_MAP — add reverse entries
m2 = re.search(r"const SHAPE_TYPE_MAP: Record<string, PartType> = \{\n(.*?)\n\};", src, re.DOTALL)
if m2 and "'button'" not in m2.group(0):
    src = open(f"{BASE}/components/WeildCreateStudio.tsx").read()
    src = src.replace(m2.group(0), m2.group(0)[:-3].rstrip().rstrip(',') + ",\n  button: 'Button',\n  sign: 'Sign',\n  panel: 'Panel',\n};", 1)
    open(f"{BASE}/components/WeildCreateStudio.tsx", "w").write(src)
    report.append("OK SHAPE_TYPE_MAP entries")

patch("components/WeildCreateStudio.tsx",
  "    shape_type: part.isSpawnPoint ? 'spawn_point' : (PART_TYPE_MAP[part.type] || 'block'),\n    name: part.name,",
  "    shape_type: part.isSpawnPoint ? 'spawn_point' : (PART_TYPE_MAP[part.type] || 'block'),\n    name: part.name,\n    label: part.label,",
  "studioPartToPrimitive label")

patch("components/WeildCreateStudio.tsx",
  "    name: prim.name || (isSpawn ? 'SpawnLocation' : 'Part'),\n    type: SHAPE_TYPE_MAP[prim.shape_type] || 'Block',",
  "    name: prim.name || (isSpawn ? 'SpawnLocation' : 'Part'),\n    type: SHAPE_TYPE_MAP[prim.shape_type] || 'Block',\n    label: prim.label,",
  "primitiveToStudioPart label")

# ═══ 6. GameWorld.tsx (published renderer) ═══
patch("components/app/GameWorld.tsx",
  '  const isBoxLike = merged.shape_type === "block" || merged.shape_type === "spawn_point" ||\n    merged.shape_type === "wedge" || merged.shape_type === "corner_wedge" || merged.shape_type === "ramp";',
  '  const isBoxLike = merged.shape_type === "block" || merged.shape_type === "spawn_point" ||\n    merged.shape_type === "wedge" || merged.shape_type === "corner_wedge" || merged.shape_type === "ramp" ||\n    merged.shape_type === "button" || merged.shape_type === "sign" || merged.shape_type === "panel";',
  "GameWorld isBoxLike")

# label planes on the block path (button/sign/panel all render via blockGeo)
patch("components/app/GameWorld.tsx",
  '      return <mesh position={[x, y, z]} castShadow receiveShadow rotation={[rx, ry, rz]} onClick={handleClick} geometry={blockGeo}><Suspense fallback={<meshStandardMaterial {...stdMatProps} color={finalColor} />}><WorldPartMaterial textureSet={textureSet} repeatX={textureRepeat.x} repeatY={textureRepeat.y} useAlbedo={useAlbedo} {...stdMatProps} /></Suspense></mesh>;',
  """      return (<>
        <mesh position={[x, y, z]} castShadow receiveShadow rotation={[rx, ry, rz]} onClick={handleClick} geometry={blockGeo}><Suspense fallback={<meshStandardMaterial {...stdMatProps} color={finalColor} />}><WorldPartMaterial textureSet={textureSet} repeatX={textureRepeat.x} repeatY={textureRepeat.y} useAlbedo={useAlbedo} {...stdMatProps} /></Suspense></mesh>
        {/* v7.5: UI part label (Button/Sign/Panel) */}
        {label ? <group position={[x, y, z]} rotation={[rx, ry, rz]}><PartLabelMesh label={label} size={[w, h, d]} /></group> : null}
      </>);""",
  "GameWorld label planes")

# the label variable: define next to isBoxLike
patch("components/app/GameWorld.tsx",
  '  const isBoxLike = merged.shape_type === "block" || merged.shape_type === "spawn_point" ||',
  '  // v7.5: UI part text label (Button/Sign/Panel — falls back to "").\n  const label = typeof (merged as any).label === "string" ? (merged as any).label : "";\n  const isBoxLike = merged.shape_type === "block" || merged.shape_type === "spawn_point" ||',
  "GameWorld label var")

# import PartLabelMesh
src = open(f"{BASE}/components/app/GameWorld.tsx").read()
if "PartLabelMesh" not in src.split("\n")[0:40].__str__():
    m3 = re.search(r"import \* as THREE from 'three';", src)
    if not m3:
        m3 = re.search(r'import \* as THREE from "three";', src)
    if not m3:
        print("FAIL GameWorld THREE import")
        sys.exit(1)
    src = src.replace(m3.group(0), m3.group(0) + "\nimport { PartLabelMesh } from '../PartLabelMesh';", 1)
    open(f"{BASE}/components/app/GameWorld.tsx", "w").write(src)
    report.append("OK GameWorld import")

# ═══ 7. welu-runtime.ts (part.label read/write) ═══
patch("lib/welu/welu-runtime.ts",
  "      case 'name': return part.name;",
  "      case 'name': return part.name;\n      case 'label': return part.label ?? null; // UI parts (Button/Sign/Panel)",
  "welu read label")

patch("lib/welu/welu-runtime.ts",
  "      case 'name': store.updateObject(partId, { name: ip.toString(value) } as Partial<StudioObject>); break;",
  "      case 'name': store.updateObject(partId, { name: ip.toString(value) } as Partial<StudioObject>); break;\n      case 'label': store.updateObject(partId, { label: ip.toString(value) } as Partial<StudioObject>); break; // UI parts",
  "welu write label")

print("\n".join(report))
print(f"\n{len(report)} UI-part patches applied")
