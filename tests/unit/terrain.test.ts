// Unit tests for the ported terrain v2 engine module and the embedded-game
// data files. Pure Node - no DOM, no React, no three.js.
//
//   node --import tsx --test tests/unit/terrain.test.ts

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import {
  PerlinNoise,
  DEFAULT_TERRAIN_CONFIG,
  DEFAULT_TERRAIN_LAYERS,
  generateHeightmap,
  getHeightAt,
  gridToWorld,
  worldToGrid,
  terrainWorldSize,
  getCellColor,
  paintCell,
  clearCellPaint,
  DEFAULT_BRUSH,
  BRUSH_LABELS,
  BRUSH_DESCRIPTIONS,
  applyBrush,
  applyBrushStroke,
  createWaterBody,
  isPointInWater,
  getCurrentForce,
  createTree,
  generateTreeBlocks,
  scatterTrees,
} from '../../src/engine/terrain';
import type {
  TerrainHeightmap,
  TerrainGeneratorConfig,
  TerrainPreset,
  BrushType,
  WaterBody,
  TreeInstance,
  TreeVariant,
} from '../../src/engine/terrain';
import type { StudioObject, StudioPart } from '../../src/data/types';
import {
  BUILD_TO_SURVIVE_ARENA,
  BUILD_TO_SURVIVE_NAME,
  BUILD_TO_SURVIVE_DESC,
  BUILD_TO_SURVIVE_SPAWN,
  BUILD_TO_SURVIVE_MAX_PLAYERS,
  BUILD_TO_SURVIVE_BASE_PLAYS,
  BUILD_TO_SURVIVE_THUMB,
  BTS_PLOTS,
  BTS_DISASTER,
  BTS_DISASTERS,
  BTS_DISASTER_NAMES,
} from '../../src/data/buildToSurviveArena';
import {
  BTS_HAMMER,
  BTS_PICKAXE,
  BTS_WRENCH,
  BTS_TOOL_MODELS,
  BTS_TOOLS,
  BTS_PARTS,
} from '../../src/data/buildToSurviveItems';
import {
  TOWER_SWORD_FIGHT_ARENA,
  TOWER_SWORD_FIGHT_NAME,
  TOWER_SWORD_FIGHT_DESC,
  TOWER_SWORD_FIGHT_SPAWN,
  TOWER_SWORD_FIGHT_MAX_PLAYERS,
  TOWER_SWORD_FIGHT_BASE_PLAYS,
  TOWER_SWORD_FIGHT_THUMB,
} from '../../src/data/towerSwordFightArena';
import {
  TSF_ITEM_MODELS,
  TSF_ROCKET_PART,
  TSF_HOOK_PARTS,
} from '../../src/data/towerSwordFightItems';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const config = (overrides: Partial<TerrainGeneratorConfig> = {}): TerrainGeneratorConfig => ({
  ...DEFAULT_TERRAIN_CONFIG,
  ...overrides,
});

const sum = (h: Float32Array): number => {
  let s = 0;
  for (const v of h) s += v;
  return s;
};

const mean = (h: Float32Array): number => sum(h) / h.length;

const variance = (h: Float32Array): number => {
  const m = mean(h);
  let s = 0;
  for (const v of h) s += (v - m) * (v - m);
  return s / h.length;
};

/** Byte-for-byte height comparison (the generator promises byte-identical output). */
const assertSameHeights = (actual: Float32Array, expected: Float32Array, msg?: string): void => {
  assert.equal(actual.length, expected.length, msg);
  assert.ok(
    Buffer.from(actual.buffer, actual.byteOffset, actual.byteLength)
      .equals(Buffer.from(expected.buffer, expected.byteOffset, expected.byteLength)),
    msg ?? 'heights differ',
  );
};

const assertHeightsDiffer = (a: Float32Array, b: Float32Array): void => {
  assert.equal(a.length, b.length);
  assert.ok(a.some((v, i) => v !== b[i]), 'expected heightmaps to differ');
};

/** Count changed cells and assert `pred` for every cell. */
const compareCells = (
  before: Float32Array,
  after: Float32Array,
  pred: (b: number, a: number) => boolean,
  what: string,
): number => {
  assert.equal(after.length, before.length);
  let changed = 0;
  for (let i = 0; i < before.length; i++) {
    if (before[i] !== after[i]) changed++;
    assert.ok(pred(before[i], after[i]), `${what}: cell ${i} before=${before[i]} after=${after[i]}`);
  }
  return changed;
};

/** Fail if any number anywhere inside `value` is NaN / ±Infinity. */
const assertAllFinite = (value: unknown, path: string, seen = new Set<unknown>()): void => {
  if (typeof value === 'number') {
    assert.ok(Number.isFinite(value), `non-finite number at ${path}: ${value}`);
    return;
  }
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertAllFinite(v, `${path}[${i}]`, seen));
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    assertAllFinite(v, `${path}.${k}`, seen);
  }
};

const isPart = (o: StudioObject): o is StudioPart => 'type' in o;

/** Assert `o` is a part and narrow it to StudioPart. */
const asPart = (o: StudioObject | undefined, what: string): StudioPart => {
  if (!o || !isPart(o)) throw new Error(`${what} must be a part`);
  return o;
};

/** Min/max of the original 3x3 neighbourhood around grid cell (x, z). */
const neighborhoodRange = (hm: TerrainHeightmap, x: number, z: number): [number, number] => {
  let min = Infinity;
  let max = -Infinity;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      const nx = x + dx;
      const nz = z + dz;
      if (nx < 0 || nx >= hm.width || nz < 0 || nz >= hm.length) continue;
      const v = hm.heights[nx * hm.length + nz];
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
  }
  return [min, max];
};

// ---------------------------------------------------------------------------
// noise
// ---------------------------------------------------------------------------

describe('PerlinNoise', () => {
  it('is deterministic for a seed and differs across seeds', () => {
    const a = new PerlinNoise(1234);
    const b = new PerlinNoise(1234);
    const c = new PerlinNoise(1235);
    for (let i = 0; i < 200; i++) {
      const x = i * 0.137;
      const y = i * 0.071;
      const z = i * 0.029;
      assert.equal(b.noise3D(x, y, z), a.noise3D(x, y, z));
      assert.equal(b.noise2D(x, y), a.noise2D(x, y));
    }
    assertHeightsDiffer(
      Float32Array.from({ length: 200 }, (_, i) => c.noise2D(i * 0.137, i * 0.071)),
      Float32Array.from({ length: 200 }, (_, i) => a.noise2D(i * 0.137, i * 0.071)),
    );
  });

  it('stays inside [-1, 1] (fbm) and [0, 1] (ridged)', () => {
    const n = new PerlinNoise(7);
    for (let i = 0; i < 2000; i++) {
      const x = (i % 97) * 0.311;
      const y = Math.floor(i / 97) * 0.173;
      const fbm = n.fbm2D(x, y);
      const ridged = n.ridged2D(x, y);
      const raw = n.noise2D(x, y);
      assert.ok(raw >= -1 && raw <= 1, `noise2D out of range: ${raw}`);
      assert.ok(fbm >= -1 && fbm <= 1, `fbm out of range: ${fbm}`);
      assert.ok(ridged >= 0 && ridged <= 1, `ridged out of range: ${ridged}`);
    }
  });
});

// ---------------------------------------------------------------------------
// generator
// ---------------------------------------------------------------------------

describe('generateHeightmap', () => {
  it('is deterministic: same seed -> byte-identical heights', () => {
    for (const seed of [0, 1, 42, 987654321]) {
      const a = generateHeightmap(config({ seed }));
      const b = generateHeightmap(config({ seed }));
      assertSameHeights(b.heights, a.heights, `seed ${seed} should reproduce identical heights`);
      assert.notStrictEqual(b.heights, a.heights, 'each call must allocate its own buffer');
      assert.equal(b.seed, seed);
    }
  });

  it('produces different terrain for different seeds', () => {
    const a = generateHeightmap(config({ seed: 1 }));
    const b = generateHeightmap(config({ seed: 2 }));
    assertHeightsDiffer(a.heights, b.heights);
  });

  it('stores the grid shape and starts with an empty paint map', () => {
    const hm = generateHeightmap(config({ width: 12, length: 9, cellSize: 3, seed: 5 }));
    assert.equal(hm.width, 12);
    assert.equal(hm.length, 9);
    assert.equal(hm.cellSize, 3);
    assert.equal(hm.heights.length, 12 * 9);
    assert.equal(hm.seed, 5);
    assert.ok(hm.paintColors instanceof Map);
    assert.equal(hm.paintColors.size, 0);
  });

  it('respects amplitude bounds for every preset', () => {
    // height = base + blend * effectiveAmplitude, where
    //   blend = fbm*0.55 + continent*0.3 + ridge*mountainMask*0.6  in  [-0.85, 1.39]
    // (fbm, continent in [-1, 1]; ridge in [0, 1]; mountainMask in [0, 0.9]).
    // Presets scale the effective amplitude: Nature x1, Mountain x1.8, Field x0.25.
    // Island (x0.9) additionally dips the edges by 0.5 * amplitude.
    const maxDeviationFactor: Record<Exclude<TerrainPreset, 'Flat'>, number> = {
      Nature: 1.5, // 1.39
      Mountain: 2.6, // 1.39 * 1.8 = 2.5
      Island: 1.4, // max(1.39 * 0.9, 0.5) = 1.25
      Field: 0.4, // 1.39 * 0.25 = 0.35
    };
    const base = DEFAULT_TERRAIN_CONFIG.baseHeight;
    for (const preset of Object.keys(maxDeviationFactor) as (keyof typeof maxDeviationFactor)[]) {
      for (const amplitude of [0, 1, 8, 25]) {
        const hm = generateHeightmap(config({ preset, amplitude, seed: 99 }));
        for (const h of hm.heights) {
          assert.ok(Number.isFinite(h), `${preset}: non-finite height`);
          assert.ok(
            Math.abs(h - base) <= amplitude * maxDeviationFactor[preset],
            `${preset} amp=${amplitude}: height ${h} deviates more than ${maxDeviationFactor[preset]}x amplitude from base ${base}`,
          );
        }
      }
    }
  });

  it('Flat preset yields exactly baseHeight everywhere', () => {
    const hm = generateHeightmap(config({ preset: 'Flat', seed: 3 }));
    assert.ok(hm.heights.every((h) => h === DEFAULT_TERRAIN_CONFIG.baseHeight));
  });

  it('scales linearly with amplitude', () => {
    // The blend is independent of amplitude, so the spread must scale exactly.
    const spread = (amplitude: number): number => {
      const hm = generateHeightmap(config({ amplitude, seed: 11 }));
      let min = Infinity;
      let max = -Infinity;
      for (const h of hm.heights) {
        min = Math.min(min, h);
        max = Math.max(max, h);
      }
      return max - min;
    };
    const small = spread(4);
    const large = spread(16);
    assert.ok(small > 0, 'terrain with amplitude 4 must not be flat');
    assert.ok(Math.abs(large - small * 4) <= small * 4 * 1e-4, `expected 4x spread, got ${small} -> ${large}`);
  });

  it('exposes coordinate helpers that round-trip', () => {
    const hm = generateHeightmap(config());
    assert.deepEqual(terrainWorldSize(hm), { width: 128, length: 128 });
    const w = gridToWorld(hm, 10, 20);
    assert.deepEqual(w, { x: -43, z: -23 });
    assert.deepEqual(worldToGrid(hm, w.x, w.z), { gx: 10, gz: 20 });
    // gridToWorld is the inverse of worldToGrid for arbitrary points too
    const g = worldToGrid(hm, 12.3, -45.6);
    const back = gridToWorld(hm, g.gx, g.gz);
    assert.ok(Math.abs(back.x - 12.3) < 1e-9 && Math.abs(back.z - -45.6) < 1e-9);
  });

  it('samples heights with interpolation and returns 0 outside', () => {
    const hm = generateHeightmap(config({ seed: 8 }));
    // At a cell centre the bilinear sample is exactly the stored height
    // (interior cells only - see the edge case below).
    for (const [gx, gz] of [[0, 0], [5, 9], [62, 62], [31, 40]] as const) {
      const w = gridToWorld(hm, gx, gz);
      const stored = hm.heights[gx * hm.length + gz];
      assert.equal(getHeightAt(hm, w.x, w.z), stored);
    }
    // The last row/column has no neighbour to interpolate with, so it counts
    // as outside the footprint and reads as 0.
    const edge = gridToWorld(hm, 63, 63);
    assert.equal(getHeightAt(hm, edge.x, edge.z), 0);
    // Between two cells the sample lies between them.
    const w0 = gridToWorld(hm, 10, 10);
    const w1 = gridToWorld(hm, 11, 10);
    const mid = getHeightAt(hm, (w0.x + w1.x) / 2, w0.z);
    const lo = Math.min(hm.heights[10 * hm.length + 10], hm.heights[11 * hm.length + 10]);
    const hi = Math.max(hm.heights[10 * hm.length + 10], hm.heights[11 * hm.length + 10]);
    assert.ok(mid >= lo && mid <= hi, `midpoint ${mid} outside [${lo}, ${hi}]`);
    assert.equal(getHeightAt(hm, 1000, 1000), 0);
    assert.equal(getHeightAt(hm, -1000, 0), 0);
  });

  it('resolves cell colors by layer depth and paint override', () => {
    const hm = generateHeightmap(config({ width: 4, length: 4 }));
    const layers = DEFAULT_TERRAIN_LAYERS;
    // Surface(1) | Dirt(3) | Stone(5) | Bedrock(4)
    assert.equal(getCellColor(hm, 0, 0, layers, '#ffffff'), '#4a7c3f');
    assert.equal(getCellColor(hm, 0, 1, layers, '#ffffff'), '#8b7355');
    assert.equal(getCellColor(hm, 0, 3, layers, '#ffffff'), '#8b7355');
    assert.equal(getCellColor(hm, 0, 4, layers, '#ffffff'), '#6e6e6e');
    assert.equal(getCellColor(hm, 0, 8, layers, '#ffffff'), '#6e6e6e');
    assert.equal(getCellColor(hm, 0, 9, layers, '#ffffff'), '#3a3a3a');
    assert.equal(getCellColor(hm, 0, 500, layers, '#ffffff'), '#3a3a3a');
    assert.equal(getCellColor(hm, 0, 0, [], '#abcdef'), '#abcdef');

    const painted = paintCell(hm, 5, '#ff00ff');
    assert.notStrictEqual(painted, hm);
    assert.equal(hm.paintColors?.size, 0, 'paintCell must not mutate the original');
    assert.equal(getCellColor(painted, 5, 0, layers, '#ffffff'), '#ff00ff');
    assert.equal(getCellColor(painted, 6, 0, layers, '#ffffff'), '#4a7c3f');

    const cleared = clearCellPaint(painted, 5);
    assert.equal(getCellColor(cleared, 5, 0, layers, '#ffffff'), '#4a7c3f');
    assert.equal(getCellColor(painted, 5, 0, layers, '#ffffff'), '#ff00ff', 'clear must be immutable');
    assert.strictEqual(clearCellPaint(cleared, 5), cleared, 'clearing an unpainted cell is a no-op');
  });
});

// ---------------------------------------------------------------------------
// brushes
// ---------------------------------------------------------------------------

describe('brushes', () => {
  const base = (): TerrainHeightmap => generateHeightmap(config({ seed: 7 }));
  const brush = (type: BrushType, extra: Partial<typeof DEFAULT_BRUSH> = {}) => ({
    type,
    size: 24,
    strength: 0.5,
    ...extra,
  });

  it('declare a label and a description for every brush type', () => {
    const types = Object.keys(BRUSH_LABELS) as BrushType[];
    assert.deepEqual(Object.keys(BRUSH_DESCRIPTIONS).sort(), [...types].sort());
    for (const t of types) {
      assert.ok(BRUSH_LABELS[t].length > 0);
      assert.ok(BRUSH_DESCRIPTIONS[t].length > 0);
    }
    assert.deepEqual(types.sort(), ['erode', 'flatten', 'lower', 'paint', 'raise', 'sculpt', 'smooth']);
    assert.equal(DEFAULT_BRUSH.type, 'raise');
    assert.equal(DEFAULT_BRUSH.size, 6);
    assert.equal(DEFAULT_BRUSH.strength, 0.4);
  });

  it('return the same heightmap untouched for zero size or strength', () => {
    const hm = base();
    assert.strictEqual(applyBrush(hm, 0, 0, { type: 'raise', size: 0, strength: 1 }), hm);
    assert.strictEqual(applyBrush(hm, 0, 0, { type: 'raise', size: 10, strength: 0 }), hm);
  });

  it('never mutate the input heightmap', () => {
    const hm = base();
    const snapshot = new Float32Array(hm.heights);
    for (const type of Object.keys(BRUSH_LABELS) as BrushType[]) {
      const out = applyBrush(hm, 0, 0, brush(type, { targetHeight: 3, paintColor: '#123456' }));
      assert.notStrictEqual(out, hm);
      assertSameHeights(hm.heights, snapshot, `${type} mutated the input`);
    }
  });

  it('raise: increases heights inside the radius only', () => {
    const hm = base();
    const out = applyBrush(hm, 0, 0, brush('raise'));
    const changed = compareCells(hm.heights, out.heights, (b, a) => a >= b, 'raise must never lower');
    assert.ok(changed > 0, 'raise must change cells');
    assert.ok(changed < hm.heights.length, 'raise must leave far cells alone');
    assert.ok(sum(out.heights) > sum(hm.heights));
    // cosine falloff: the biggest increase is at the centre and equals strength * 2
    let maxDelta = 0;
    for (let i = 0; i < hm.heights.length; i++) maxDelta = Math.max(maxDelta, out.heights[i] - hm.heights[i]);
    assert.ok(maxDelta > 0.5 && maxDelta <= 1 + 1e-6, `max increase ${maxDelta} should approach strength*2 = 1`);
  });

  it('lower: decreases heights inside the radius only', () => {
    const hm = base();
    const out = applyBrush(hm, 0, 0, brush('lower'));
    const changed = compareCells(hm.heights, out.heights, (b, a) => a <= b, 'lower must never raise');
    assert.ok(changed > 0, 'lower must change cells');
    assert.ok(changed < hm.heights.length, 'lower must leave far cells alone');
    assert.ok(sum(out.heights) < sum(hm.heights));
  });

  it('smooth: reduces variance without overshooting', () => {
    const hm = base();
    const before = variance(hm.heights);
    const single = applyBrush(hm, 0, 0, brush('smooth', { size: 50, strength: 1 }));
    // One pass never overshoots: every new height is a convex combination of
    // the cell and its 3x3 average, so it stays inside that neighbourhood's range.
    let changed = 0;
    for (let x = 0; x < hm.width; x++) {
      for (let z = 0; z < hm.length; z++) {
        const i = x * hm.length + z;
        if (single.heights[i] !== hm.heights[i]) changed++;
        const [lo, hi] = neighborhoodRange(hm, x, z);
        assert.ok(single.heights[i] >= lo && single.heights[i] <= hi, `overshoot at (${x},${z})`);
      }
    }
    assert.ok(changed > 0);
    assert.ok(variance(single.heights) < before, 'variance should drop after one pass');
    // Repeated passes keep flattening the terrain.
    let out = single;
    for (let pass = 0; pass < 2; pass++) {
      out = applyBrush(out, 0, 0, brush('smooth', { size: 50, strength: 1 }));
    }
    const after = variance(out.heights);
    assert.ok(after < variance(single.heights), `variance should keep dropping: ${before} -> ${after}`);
  });

  it('smooth: pulls a spike down and its neighbours up', () => {
    const hm = generateHeightmap(config({ preset: 'Flat', width: 16, length: 16 }));
    const cx = 8;
    const cz = 8;
    const idx = (x: number, z: number): number => x * hm.length + z;
    hm.heights[idx(cx, cz)] = 10;
    const out = applyBrush(hm, 0, 0, { type: 'smooth', size: 20, strength: 1 });
    assert.ok(out.heights[idx(cx, cz)] < 10, 'spike must be lowered');
    assert.ok(out.heights[idx(cx + 1, cz)] > 0, 'neighbour must be raised');
    assert.equal(out.heights[idx(0, 0)], 0, 'far cells untouched');
  });

  it('flatten: moves heights toward the target height', () => {
    const hm = base();
    const target = 5;
    const out = applyBrush(hm, 0, 0, brush('flatten', { targetHeight: target }));
    const changed = compareCells(
      hm.heights,
      out.heights,
      (b, a) => Math.abs(a - target) <= Math.abs(b - target) + 1e-6,
      'flatten must never move away from the target',
    );
    assert.ok(changed > 0);
    // Every changed cell is strictly closer to the target.
    for (let i = 0; i < hm.heights.length; i++) {
      if (hm.heights[i] !== out.heights[i]) {
        assert.ok(Math.abs(out.heights[i] - target) < Math.abs(hm.heights[i] - target));
      }
    }
    // Mean distance to the target across the whole map shrinks.
    const dist = (h: Float32Array): number => {
      let s = 0;
      for (const v of h) s += Math.abs(v - target);
      return s / h.length;
    };
    assert.ok(dist(out.heights) < dist(hm.heights));

    // Without a target height the flatten brush is a no-op (target = current).
    const noop = applyBrush(hm, 0, 0, brush('flatten'));
    assertSameHeights(noop.heights, hm.heights);

    // Exact blend at a known cell: new = old + (target - old) * falloff * strength,
    // falloff = cos(dist / radius * pi / 2). Grid (32,32) sits at world (1, 1).
    const i = 32 * hm.length + 32;
    const falloff = Math.cos((Math.SQRT2 / 24) * (Math.PI / 2));
    const expected = hm.heights[i] + (target - hm.heights[i]) * falloff * 0.5;
    assert.ok(Math.abs(out.heights[i] - expected) < 1e-4, `flatten blend off: ${out.heights[i]} vs ${expected}`);

    // At full strength flatten still never overshoots the target ...
    const full = applyBrush(hm, 0, 0, brush('flatten', { targetHeight: target, strength: 1 }));
    compareCells(
      hm.heights,
      full.heights,
      (b, a) => Math.abs(a - target) <= Math.abs(b - target) + 1e-6,
      'flatten must never overshoot the target',
    );
    // ... and pulls the centre cells almost all the way onto it.
    const expectedFull = hm.heights[i] + (target - hm.heights[i]) * falloff;
    assert.ok(Math.abs(full.heights[i] - expectedFull) < 1e-4);
    assert.ok(Math.abs(full.heights[i] - target) <= Math.abs(hm.heights[i] - target) * 0.01 + 1e-6);
  });

  it('erode: reduces variance and biases downward', () => {
    const hm = base();
    const out = applyBrush(hm, 0, 0, brush('erode', { size: 50, strength: 1 }));
    assert.ok(variance(out.heights) < variance(hm.heights), 'erode should reduce variance');
    assert.ok(mean(out.heights) < mean(hm.heights), 'erode should lower the average');
  });

  it('sculpt: raises with a sharp falloff', () => {
    const hm = base();
    const raised = applyBrush(hm, 0, 0, brush('raise'));
    const sculpted = applyBrush(hm, 0, 0, brush('sculpt'));
    const changed = compareCells(hm.heights, sculpted.heights, (b, a) => a >= b, 'sculpt must never lower');
    assert.ok(changed > 0);
    // Same footprint as raise (falloff > 0 wherever dist < radius), but squared falloff:
    // stronger at the very centre (3s vs 2s) and weaker towards the edge.
    let raisedChanged = 0;
    for (let i = 0; i < hm.heights.length; i++) if (raised.heights[i] !== hm.heights[i]) raisedChanged++;
    assert.equal(changed, raisedChanged);
    let maxRaise = 0;
    let maxSculpt = 0;
    for (let i = 0; i < hm.heights.length; i++) {
      maxRaise = Math.max(maxRaise, raised.heights[i] - hm.heights[i]);
      maxSculpt = Math.max(maxSculpt, sculpted.heights[i] - hm.heights[i]);
    }
    assert.ok(maxSculpt > maxRaise, `sculpt peak ${maxSculpt} should exceed raise peak ${maxRaise}`);
    assert.ok(maxSculpt <= 1.5 + 1e-6, `sculpt peak should approach strength*3 = 1.5`);
  });

  it('paint: changes paint colors, not heights', () => {
    const hm = base();
    const out = applyBrush(hm, 0, 0, brush('paint', { paintColor: '#00ff00' }));
    assertSameHeights(out.heights, hm.heights, 'paint must not touch heights');
    assert.ok(out.paintColors && out.paintColors.size > 0);
    assert.ok([...out.paintColors.values()].every((c) => c === '#00ff00'));
    assert.equal(hm.paintColors?.size ?? 0, 0, 'original paint map must be untouched');
    // Grid (32,32) sits under the brush at the world origin.
    const centerIndex = 32 * out.length + 32;
    assert.equal(out.paintColors?.get(centerIndex), '#00ff00');
    assert.equal(getCellColor(out, centerIndex, 0, DEFAULT_TERRAIN_LAYERS, '#ffffff'), '#00ff00');
  });

  it('applyBrushStroke: applies the brush along a path', () => {
    const hm = base();
    const out = applyBrushStroke(hm, -30, 0, 30, 0, { type: 'raise', size: 10, strength: 0.3 });
    assert.notStrictEqual(out, hm);
    const heightNear = (h: TerrainHeightmap, wx: number, wz: number): number => {
      const g = worldToGrid(h, wx, wz);
      return h.heights[Math.floor(g.gx) * h.length + Math.floor(g.gz)];
    };
    for (const [x, z] of [[-30, 0], [0, 0], [30, 0]] as const) {
      assert.ok(heightNear(out, x, z) > heightNear(hm, x, z), `path point (${x},${z}) should be raised`);
    }
    assert.equal(heightNear(out, 0, 58), heightNear(hm, 0, 58), 'cells far from the path stay put');
  });
});

// ---------------------------------------------------------------------------
// water
// ---------------------------------------------------------------------------

describe('water bodies', () => {
  it('createWaterBody returns an object with a unique id and the documented defaults', () => {
    const w = createWaterBody();
    assert.match(w.id, /^water_/);
    assert.equal(w.name, 'Water Body');
    assert.deepEqual(w.position, { x: 0, y: 0, z: 0 });
    assert.deepEqual(w.size, { x: 40, y: 6, z: 40 });
    assert.equal(w.color, '#2c7be0');
    assert.equal(w.transparency, 0.35);
    assert.deepEqual(w.flowDirection, { x: 1, y: 0, z: 0 });
    assert.equal(w.currentStrength, 0.2);
    assert.equal(w.waveAmplitude, 0.15);
    assert.equal(w.enabled, true);
    assert.notEqual(createWaterBody().id, w.id, 'ids must be unique');
  });

  it('createWaterBody honours overrides and fills in the rest', () => {
    const w = createWaterBody({ id: 'w-1', position: { x: 1, y: 2, z: 3 }, color: '#000000' });
    assert.equal(w.id, 'w-1');
    assert.deepEqual(w.position, { x: 1, y: 2, z: 3 });
    assert.equal(w.color, '#000000');
    assert.equal(w.name, 'Water Body');
    assert.deepEqual(w.size, { x: 40, y: 6, z: 40 });
  });

  it('survive a JSON round-trip without losing data', () => {
    const body: WaterBody = createWaterBody({ id: 'w-json', currentStrength: 0.75, flowDirection: { x: 0, y: -1, z: 2 } });
    const round = JSON.parse(JSON.stringify(body));
    assert.deepEqual(round, body);
    assert.equal(round.id, body.id);
    assert.equal(round.currentStrength, 0.75);
  });

  it('isPointInWater tests the box including its depth', () => {
    const body = createWaterBody({ position: { x: 0, y: 10, z: 0 }, size: { x: 10, y: 6, z: 10 } });
    assert.equal(isPointInWater(body, 0, 10, 0), true); // top surface
    assert.equal(isPointInWater(body, 0, 4, 0), true); // bottom edge
    assert.equal(isPointInWater(body, 5, 7, 5), true); // horizontal edge
    assert.equal(isPointInWater(body, 0, 3.9, 0), false); // below the bottom
    assert.equal(isPointInWater(body, 0, 10.1, 0), false); // above the surface
    assert.equal(isPointInWater(body, 5.1, 7, 0), false); // outside in X
    assert.equal(isPointInWater(body, 0, 7, -5.1), false); // outside in Z
    assert.equal(isPointInWater({ ...body, enabled: false }, 0, 7, 0), false);
  });

  it('getCurrentForce is the normalized flow times strength times 10', () => {
    const body = createWaterBody({ currentStrength: 0.2, flowDirection: { x: 1, y: 0, z: 0 } });
    assert.deepEqual(getCurrentForce(body), { x: 2, y: 0, z: 0 });
    const diag = createWaterBody({ currentStrength: 0.5, flowDirection: { x: 3, y: 0, z: 4 } });
    const f = getCurrentForce(diag);
    assert.ok(Math.abs(f.x - 3) < 1e-9 && Math.abs(f.z - 4) < 1e-9 && f.y === 0);
    assert.deepEqual(getCurrentForce({ ...body, enabled: false }), { x: 0, y: 0, z: 0 });
    assert.deepEqual(getCurrentForce({ ...body, currentStrength: 0 }), { x: 0, y: 0, z: 0 });
    assert.deepEqual(getCurrentForce({ ...body, flowDirection: { x: 0, y: 0, z: 0 } }), { x: 0, y: 0, z: 0 });
  });
});

// ---------------------------------------------------------------------------
// trees
// ---------------------------------------------------------------------------

describe('trees', () => {
  const variants: TreeVariant[] = ['oak', 'birch', 'pine', 'cactus'];

  it('createTree returns an object with a unique id and the documented defaults', () => {
    const t = createTree();
    assert.match(t.id, /^tree_/);
    assert.deepEqual(t.position, { x: 0, y: 0, z: 0 });
    assert.equal(t.variant, 'oak');
    assert.equal(t.scale, 1);
    assert.ok(Number.isInteger(t.seed));
    assert.notEqual(createTree().id, t.id, 'ids must be unique');
  });

  it('createTree honours overrides and survives a JSON round-trip', () => {
    const tree: TreeInstance = createTree({
      id: 't-1',
      variant: 'pine',
      scale: 2,
      seed: 5,
      position: { x: 3, y: 4, z: 5 },
    });
    assert.equal(tree.id, 't-1');
    assert.equal(tree.variant, 'pine');
    assert.equal(tree.scale, 2);
    assert.equal(tree.seed, 5);
    assert.deepEqual(JSON.parse(JSON.stringify(tree)), tree);
  });

  it('generateTreeBlocks is deterministic and blocky for every variant', () => {
    for (const variant of variants) {
      const tree = createTree({ id: `t-${variant}`, variant, seed: 42, position: { x: 1, y: 2, z: 3 } });
      const blocks = generateTreeBlocks(tree);
      assert.ok(blocks.length > 0, `${variant} must have blocks`);
      assert.deepEqual(generateTreeBlocks(tree), blocks, `${variant} blocks must be reproducible`);
      assert.deepEqual(JSON.parse(JSON.stringify(blocks)), blocks);
      assertAllFinite(blocks, `${variant}.blocks`);
      for (const b of blocks) {
        assert.deepEqual(b.size, { x: 1, y: 1, z: 1 });
        assert.match(b.color, /^#[0-9a-f]{6}$/i);
      }
      // The trunk is a vertical column rooted at the tree position.
      const trunk = blocks.filter((b) => b.position.x === 1 && b.position.z === 3);
      assert.ok(trunk.length >= (variant === 'cactus' ? 3 : 4), `${variant} trunk too short`);
      assert.ok(trunk.some((b) => b.position.y === 2), `${variant} trunk must start at the tree base`);
    }
  });

  it('generateTreeBlocks scales block positions and sizes', () => {
    const tree = createTree({ variant: 'oak', seed: 1, scale: 3, position: { x: 10, y: 0, z: 0 } });
    const blocks = generateTreeBlocks(tree);
    assert.ok(blocks.every((b) => b.size.x === 3 && b.size.y === 3 && b.size.z === 3));
    assert.ok(blocks.every((b) => (b.position.x - 10) % 3 === 0 && b.position.y % 3 === 0));
  });

  it('scatterTrees is deterministic, respects the count and skips underwater spots', () => {
    const flat = (_x: number, _z: number): number => 5;
    const a = scatterTrees(30, 123, 100, 80, flat);
    const b = scatterTrees(30, 123, 100, 80, flat);
    const c = scatterTrees(30, 124, 100, 80, flat);
    assert.equal(a.length, 30);
    assert.deepEqual(a.map((t) => t.position), b.map((t) => t.position));
    assert.deepEqual(
      a.map((t) => [t.variant, t.seed]),
      b.map((t) => [t.variant, t.seed]),
    );
    assert.notDeepEqual(a.map((t) => t.position), c.map((t) => t.position));
    assert.equal(new Set(a.map((t) => t.id)).size, 30, 'tree ids must be unique');
    for (const t of a) {
      assert.ok(Math.abs(t.position.x) <= 50 && Math.abs(t.position.z) <= 40, 'tree outside the area');
      assert.equal(t.position.y, 5);
      assert.ok(['oak', 'birch', 'pine'].includes(t.variant), 'default variant list');
      assert.equal(t.scale, 1);
    }
    assert.deepEqual(JSON.parse(JSON.stringify(a)), a);

    const cacti = scatterTrees(12, 5, 50, 50, flat, ['cactus']);
    assert.equal(cacti.length, 12);
    assert.ok(cacti.every((t) => t.variant === 'cactus'));

    const underwater = (_x: number, _z: number): number => -1;
    assert.equal(scatterTrees(10, 1, 100, 100, underwater).length, 0);
  });
});

// ---------------------------------------------------------------------------
// embedded-game data
// ---------------------------------------------------------------------------

describe('embedded-game data', () => {
  it('Build to Survive arena exports more than 20 objects with finite numbers', () => {
    const arena = BUILD_TO_SURVIVE_ARENA;
    assert.ok(arena.objects.length > 20, `only ${arena.objects.length} objects`);
    assert.equal(arena.schemaVersion, 1);
    assert.ok(Array.isArray(arena.joints));
    assertAllFinite(arena, 'BUILD_TO_SURVIVE_ARENA');
    assert.deepEqual(arena.terrainConfig, DEFAULT_TERRAIN_CONFIG);
    // pass 12: the 7 character parts are appended by the module.
    const characterParts = arena.objects.filter((o): o is StudioPart => isPart(o) && !!o.isCharacterPart);
    assert.equal(characterParts.length, 7);
    assert.ok(characterParts.every((p) => p.anchored && !p.canCollide && p.showInWorld));
    // pass 11: the broken claim-marker rules were stripped.
    for (const name of ['Block9', 'Block10', 'Block11', 'Block12']) {
      const marker = asPart(arena.objects.find((o) => o.name === name), name);
      assert.deepEqual(marker.rules, []);
    }
    // Every part has a finite transform.
    for (const o of arena.objects) {
      if (!isPart(o)) continue;
      for (const v of [o.position.x, o.position.y, o.position.z, o.size.x, o.size.y, o.size.z, o.rotation.x, o.rotation.y, o.rotation.z]) {
        assert.ok(Number.isFinite(v), `${o.name} has a non-finite transform value`);
      }
      assert.ok(o.size.x > 0 && o.size.y > 0 && o.size.z > 0, `${o.name} must have a positive size`);
    }
  });

  it('Build to Survive keeps its catalog metadata and plot grid', () => {
    assert.equal(BUILD_TO_SURVIVE_NAME, 'Build to Survive');
    assert.equal(BUILD_TO_SURVIVE_DESC, 'Claim a plot, build a fortress in 2:30, then survive the disaster!');
    assert.deepEqual(BUILD_TO_SURVIVE_SPAWN, [0, 3, 0]);
    assert.equal(BUILD_TO_SURVIVE_MAX_PLAYERS, 4);
    assert.equal(BUILD_TO_SURVIVE_BASE_PLAYS, 64);
    assert.equal(BUILD_TO_SURVIVE_THUMB, '/images/build-to-survive-thumb.jpg');
    assert.equal(BTS_PLOTS.length, 4);
    assert.deepEqual(BTS_PLOTS.map((p) => p.id), ['plot1', 'plot2', 'plot3', 'plot4']);
    assert.equal(BTS_DISASTER.BUILD_TIME_SECONDS, 150);
    assert.deepEqual(BTS_DISASTER.ZOMBIE_SPAWN, [0, 1, 0]);
    assert.deepEqual(BTS_DISASTERS, ['tsunami', 'flood', 'meteorites', 'acid_rain', 'zombies', 'lava', 'tornado']);
    assert.deepEqual(Object.keys(BTS_DISASTER_NAMES).sort(), [...BTS_DISASTERS].sort());
    assertAllFinite(BTS_PLOTS, 'BTS_PLOTS');
    assertAllFinite(BTS_DISASTER, 'BTS_DISASTER');
    assert.ok(existsSync(join(process.cwd(), 'public', BUILD_TO_SURVIVE_THUMB)), 'thumbnail asset missing');
  });

  it('Build to Survive items export more than 20 parts with finite numbers', () => {
    assert.ok(BTS_PARTS.length > 20, `only ${BTS_PARTS.length} parts`);
    assert.deepEqual(Object.keys(BTS_TOOL_MODELS).sort(), ['hammer', 'pickaxe', 'wrench']);
    assert.strictEqual(BTS_TOOL_MODELS.hammer, BTS_HAMMER);
    assert.strictEqual(BTS_TOOL_MODELS.pickaxe, BTS_PICKAXE);
    assert.strictEqual(BTS_TOOL_MODELS.wrench, BTS_WRENCH);
    assert.equal(BTS_TOOLS.length, 3);
    for (const model of [BTS_HAMMER, BTS_PICKAXE, BTS_WRENCH]) {
      assert.ok(model.parts.length > 0);
      assertAllFinite(model, 'tool model');
    }
    assertAllFinite(BTS_PARTS, 'BTS_PARTS');
    assertAllFinite(BTS_TOOLS, 'BTS_TOOLS');
  });

  it('Tower Sword Fight arena exports more than 20 objects with finite numbers', () => {
    const arena = TOWER_SWORD_FIGHT_ARENA;
    assert.ok(arena.objects.length > 20, `only ${arena.objects.length} objects`);
    assert.equal(arena.schemaVersion, 1);
    assert.ok(arena.joints.length > 0);
    assertAllFinite(arena, 'TOWER_SWORD_FIGHT_ARENA');
    for (const o of arena.objects) {
      if (!isPart(o)) continue;
      for (const v of [o.position.x, o.position.y, o.position.z, o.size.x, o.size.y, o.size.z, o.rotation.x, o.rotation.y, o.rotation.z]) {
        assert.ok(Number.isFinite(v), `${o.name} has a non-finite transform value`);
      }
    }
    // pass-4 fixup: the teleport pads are non-colliding.
    const pads = arena.objects.filter((o) => isPart(o) && /^cylinder[1-4]$/i.test(o.name));
    assert.equal(pads.length, 4);
    assert.ok(pads.every((p) => isPart(p) && !p.canCollide));
  });

  it('Tower Sword Fight keeps its catalog metadata and items', () => {
    assert.equal(TOWER_SWORD_FIGHT_NAME, 'Tower Sword Fight');
    assert.equal(TOWER_SWORD_FIGHT_DESC, 'Fight with your swords and try to stay alive for as long as possible!');
    assert.deepEqual(TOWER_SWORD_FIGHT_SPAWN, [44, 37.5, -25]);
    assert.equal(TOWER_SWORD_FIGHT_MAX_PLAYERS, 1);
    assert.equal(TOWER_SWORD_FIGHT_BASE_PLAYS, 189);
    assert.equal(TOWER_SWORD_FIGHT_THUMB, '/images/tower-sword-fight-thumb.jpg');
    assert.ok(existsSync(join(process.cwd(), 'public', TOWER_SWORD_FIGHT_THUMB)), 'thumbnail asset missing');
    assert.deepEqual(Object.keys(TSF_ITEM_MODELS), ['sword', 'bomb', 'bazooka', 'staff', 'hook']);
    for (const [name, model] of Object.entries(TSF_ITEM_MODELS)) {
      assert.ok(model.parts.length > 0, `${name} has no parts`);
      assertAllFinite(model, `TSF_ITEM_MODELS.${name}`);
    }
    assert.ok(TSF_HOOK_PARTS.length > 0);
    assertAllFinite(TSF_ROCKET_PART, 'TSF_ROCKET_PART');
    assertAllFinite(TSF_HOOK_PARTS, 'TSF_HOOK_PARTS');
  });

  it('both arenas share the same serialized studio-state shape', () => {
    for (const arena of [BUILD_TO_SURVIVE_ARENA, TOWER_SWORD_FIGHT_ARENA]) {
      assert.ok(arena.worldSettings && typeof arena.worldSettings === 'object');
      assert.equal(arena.physicsSettings.gravity, -35);
      assert.equal(arena.terrainHeightmap, null);
      assert.deepEqual(arena.waterBodies, []);
      assert.deepEqual(arena.treeInstances, []);
      assert.equal(arena.avatar.skin.length > 0, true);
      assert.equal(arena.terrainLayers.length, 4);
      // Every child link and joint resolves to an object in the same arena.
      // (parentId links are intentionally not checked: the shipped Build to
      // Survive payload references a stripped folder, which the original
      // engine repairs on restore.)
      const ids = new Set(arena.objects.map((o) => o.id));
      for (const o of arena.objects) {
        for (const c of o.children) assert.ok(ids.has(c), `dangling child ${c}`);
      }
      for (const j of arena.joints) {
        assert.ok(ids.has(j.partAId) && ids.has(j.partBId), `joint ${j.id} references a missing part`);
      }
      // The arena state is plain JSON data - it round-trips losslessly.
      assert.deepEqual(JSON.parse(JSON.stringify(arena)), arena);
    }
  });
});
