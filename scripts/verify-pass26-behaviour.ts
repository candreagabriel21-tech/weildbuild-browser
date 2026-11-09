/**
 * verify-pass26-behaviour.ts — the behavioural half of pass 26's proof:
 * the pure helpers (top-most selection, tree repair, auto-save slot
 * rotation, the sky lighting model), the REAL studio store driven through
 * copy/dupe/paste/delete and the play-mode clock snapshot, and the
 * day/night lighting model. Source invariants live in the root
 * scripts/verify-pass26.ts, which also runs this file.
 *
 * Run:  npx tsx scripts/verify-pass26-behaviour.ts   (from platform/)
 */
import { useStudioStore, topMostSelectedIds, repairObjectTreeData, nextObjectName, stripObjectNameSuffix, rootOrderOf } from '../src/lib/studio-store';
import { pickAutoSlot, isAutoDraftId, AUTO_SAVE_SLOT_COUNT } from '../src/lib/local-drafts';
import { computeSkyLighting, horizonFade } from '../src/components/studio/SkySystem';
import { yawPitchFromDir, dirFromYawPitch, shortestYawDelta, clampPitch } from '../src/lib/game-engine/camera-look';
import * as THREE from 'three';

const store = useStudioStore;

let pass = 0, fail = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push(`${name}${detail ? ` — ${detail}` : ''}`); console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}
const near = (a: number, b: number, eps: number) => Math.abs(a - b) <= eps;

// ═══════════════════════════════════════════════════════════════════
console.log('\n=== 1. Pure helpers: top-most selection + tree repair ===');
{
  // A little world: modelA { p1, p2, modelB { p3 } }, plus root part p0.
  const mk = (id: string, parentId: string | null, children?: string[]) =>
    children
      ? { id, name: id, children, parentId, position: { x: 0, y: 0, z: 0 } }
      : { id, name: id, type: 'Block', parentId, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, size: { x: 1, y: 1, z: 1 } };
  const objs = () => new Map<string, any>([
    ['modelA', mk('modelA', null, ['p1', 'p2', 'modelB'])],
    ['modelB', mk('modelB', 'modelA', ['p3'])],
    ['p1', mk('p1', 'modelA')],
    ['p2', mk('p2', 'modelA')],
    ['p3', mk('p3', 'modelB')],
    ['p0', mk('p0', null)],
  ]);

  const ids = (a: string[]) => topMostSelectedIds(objs(), a);
  check('group + its own child selected → only the group processed',
    JSON.stringify(ids(['modelA', 'p1'])) === JSON.stringify(['modelA']));
  check('nested groups + deep child → only the outer group',
    JSON.stringify(ids(['modelA', 'modelB', 'p3'])) === JSON.stringify(['modelA']));
  check('unrelated parts keep both', JSON.stringify(ids(['p0', 'p1'])) === JSON.stringify(['p0', 'p1']));
  check('child alone (parent not selected) is fine',
    JSON.stringify(ids(['modelB'])) === JSON.stringify(['modelB']));

  // repairObjectTreeData
  {
    const m = objs();
    // ghost: p3's parent modelB is gone entirely.
    m.delete('modelB');
    const r = repairObjectTreeData(m);
    check('orphaned part (parent deleted) becomes a visible top-level object', r.get('p3')!.parentId === null);
  }
  {
    const m = objs();
    // stale listing: p0 is listed inside modelA but belongs to nobody.
    m.set('modelA', { ...m.get('modelA')!, children: ['p1', 'p2', 'modelB', 'p0'] });
    const r = repairObjectTreeData(m);
    check('stale child listing dropped from the model it does not belong to',
      !r.get('modelA')!.children.includes('p0') && r.get('p0')!.parentId === null);
  }
  {
    const m = objs();
    // part claims a parent that never listed it (invisible to the explorer,
    // still rendered — the exact ghost report).
    m.set('p0', { ...m.get('p0')!, parentId: 'modelA' });
    const r = repairObjectTreeData(m);
    check('unlisted child becomes top-level (visible again)', r.get('p0')!.parentId === null);
  }
  {
    const m = objs();
    const r = repairObjectTreeData(m);
    check('healthy tree passes through unchanged',
      r.get('modelA') === m.get('modelA') && r.get('p1') === m.get('p1'));
  }
}

// ═══════════════════════════════════════════════════════════════════
console.log('\n=== 2. The REAL store: copy / dupe / paste a group (+ its child) ===');
{
  const mkPart = (id: string, parentId: string | null) => ({
    id, name: id, type: 'Block' as const, parentId,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, size: { x: 1, y: 1, z: 1 },
    color: '#fff', material: 'Plastic' as const, transparency: 0, reflectance: 0,
    anchored: true, canCollide: true, friction: 0.5, elasticity: 0.2, density: 1,
  });
  const setup = () => {
    store.setState({
      objects: new Map<string, any>([
        ['modelA', { id: 'modelA', name: 'A', children: ['p1', 'p2'], parentId: null }],
        ['p1', mkPart('p1', 'modelA')],
        ['p2', mkPart('p2', 'modelA')],
        ['p0', mkPart('p0', null)],
      ]),
      selectedIds: [],
      clipboard: null,
      _playSnapshot: null,
      consoleMessages: [],
    } as any);
  };
  const countClones = (prefix: string) =>
    Array.from(store.getState().objects.keys()).filter((id) => id !== prefix && true).length;
  const isConsistent = () => {
    const s = store.getState();
    // every object with a parent is listed by it; every model child exists
    // and points back.
    for (const [id, obj] of s.objects) {
      if (obj.parentId) {
        const parent = s.objects.get(obj.parentId);
        if (!parent || !(parent as any).children?.includes(id)) return `orphan/unlisted: ${id}`;
      }
      if ((obj as any).children) {
        for (const c of (obj as any).children) {
          if (!s.objects.has(c)) return `dead child id ${c}`;
          if ((s.objects.get(c) as any).parentId !== id) return `child ${c} does not point back`;
        }
      }
    }
    return null;
  };

  // ── duplicate [group + its own child] — the old code produced a loose
  //    ungrouped extra copy of the child. ──
  setup();
  store.setState({ selectedIds: ['modelA', 'p1'] } as any);
  store.getState().duplicateSelected();
  {
    const s = store.getState();
    const newParts = Array.from(s.objects.values()).filter((o: any) => o.type === 'Block' && o.id !== 'p1' && o.id !== 'p2' && o.id !== 'p0');
    const loose = newParts.filter((o: any) => o.parentId === null);
    check('dupe [group + child]: the child exists exactly ONCE (grouped, no loose copy)',
      newParts.length === 2 && loose.length === 0, `${newParts.length} parts, ${loose.length} loose`);
    check('dupe [group + child]: tree is consistent', isConsistent() === null, isConsistent() || '');
  }

  // ── copy [group + its own child] then paste — the clipboard must hold
  //    each object once and the pasted tree must be consistent. ──
  setup();
  store.setState({ selectedIds: ['modelA', 'p1'] } as any);
  store.getState().copySelected();
  {
    const clip = store.getState().clipboard!;
    const ids = clip.objects.map((o: any) => o.id);
    check('copy [group + child]: clipboard holds each object exactly once',
      new Set(ids).size === ids.length && ids.length === 3, JSON.stringify(ids));
    store.getState().pasteClipboard();
    const s = store.getState();
    check('paste: tree is consistent (no ghosts, nothing ungrouped)', isConsistent() === null, isConsistent() || '');
    check('paste: selection is the pasted top-level objects',
      s.selectedIds.length === 1 && (s.objects.get(s.selectedIds[0]) as any)?.children?.length === 2);
  }

  // ── duping TWO groups where one is nested inside the other ──
  setup();
  store.setState({
    objects: new Map<string, any>([
      ['modelA', { id: 'modelA', name: 'A', children: ['p1', 'modelB'], parentId: null }],
      ['modelB', { id: 'modelB', name: 'B', children: ['p2'], parentId: 'modelA' }],
      ['p1', mkPart('p1', 'modelA')],
      ['p2', mkPart('p2', 'modelB')],
    ]),
    selectedIds: ['modelA', 'modelB'],
  } as any);
  store.getState().duplicateSelected();
  {
    const s = store.getState();
    // NOTE: cloned parts carry a (truthy) empty children array — filter
    // by "is a model" (has children, is not a part). A nested dupe
    // legitimately produces TWO new models: the outer clone and the inner
    // one, cloned exactly once each.
    const newModels = Array.from(s.objects.values()).filter((o: any) => o.children && !o.type && o.id !== 'modelA' && o.id !== 'modelB');
    check('dupe [group + nested group]: outer + inner models cloned exactly once each',
      newModels.length === 2, `${newModels.length} new models`);
    check('dupe [group + nested group]: tree is consistent', isConsistent() === null, isConsistent() || '');
  }

  // ── delete a group removes its whole subtree ──
  setup();
  store.setState({ selectedIds: ['modelA'] } as any);
  store.getState().deleteSelected();
  check('delete group removes descendants too', store.getState().objects.size === 1);

  // ── play mode snapshots the editor clock: test-play from midnight to
  //    noon leaves the project at midnight. ──
  setup();
  store.getState().setWorldSettings({ timeOfDay: 0 }); // midnight
  store.getState().startTestPlayMode({ x: 0, y: 5, z: 0 });
  store.getState().setWorldSettings({ timeOfDay: 12 }); // the cycle ran
  check('during play the clock may advance', store.getState().worldSettings.timeOfDay === 12);
  store.getState().stopPlayMode();
  check('stop play restores the EDITOR clock (project stays at midnight)',
    store.getState().worldSettings.timeOfDay === 0, `t=${store.getState().worldSettings.timeOfDay}`);
}

// ═══════════════════════════════════════════════════════════════════
console.log('\n=== 3. Auto-Save rotation (pure slot picker) ===');
{
  const meta = (id: string, updatedAt: number) => ({ id, name: id, description: '', createdAt: updatedAt, updatedAt, objectCount: 1, bytesLen: 1 });
  check('5 rotating slots', AUTO_SAVE_SLOT_COUNT === 5);
  check('empty store → slot 1', pickAutoSlot([], 1000) === 1);
  check('slots 1,2 taken → slot 3', pickAutoSlot([meta('wb-autosave-1', 500), meta('wb-autosave-2', 400)], 1000) === 3);
  check('all taken → the OLDEST is overwritten', pickAutoSlot([
    meta('wb-autosave-1', 500), meta('wb-autosave-2', 400), meta('wb-autosave-3', 100),
    meta('wb-autosave-4', 300), meta('wb-autosave-5', 200),
  ], 1000) === 3);
  check('manual drafts never take an auto slot', pickAutoSlot([meta('draft_x', 1)], 1000) === 1);
  check('isAutoDraftId recognizes only wb-autosave-1..5',
    isAutoDraftId('wb-autosave-3') && !isAutoDraftId('draft_1') && !isAutoDraftId('wb-autosave-6'));
}

// ═══════════════════════════════════════════════════════════════════
console.log('\n=== 4. Day/night lighting (pure model) ===');
{
  const noon = computeSkyLighting(12, 0.4);
  const midnight = computeSkyLighting(0, 0.4);
  check('noon: full sun, no moon', near(noon.sunIntensity, 1.5, 1e-6) && midnight.moonIntensity > noon.moonIntensity);
  check('midnight: moon is the light source, REDUCED vs the sun',
    near(midnight.moonIntensity, 0.45, 1e-6) && midnight.moonIntensity < noon.sunIntensity);
  check('night ambient never pitch black (moonlit floor)', midnight.ambientIntensity >= 0.42 - 1e-9);
  // No cliffs: sun/ambient move smoothly across the whole day.
  let maxSunStep = 0, maxAmbStep = 0;
  for (let t = 0; t < 24; t += 0.01) {
    const a = computeSkyLighting(t, 0.4);
    const b = computeSkyLighting(t + 0.01, 0.4);
    maxSunStep = Math.max(maxSunStep, Math.abs(b.sunIntensity - a.sunIntensity));
    maxAmbStep = Math.max(maxAmbStep, Math.abs(b.ambientIntensity - a.ambientIntensity));
  }
  check(`no sunset cliff (max 0.01h sun step ${maxSunStep.toFixed(4)} < 0.05)`, maxSunStep < 0.05);
  check(`no ambient cliff (max 0.01h step ${maxAmbStep.toFixed(4)} < 0.05)`, maxAmbStep < 0.05);
  check('horizon fade: gone below, full above, half at the line',
    horizonFade(-1) === 0 && horizonFade(1) === 1 && near(horizonFade(0), 0.5, 1e-9));
}


// ═══════════════════════════════════════════════════════════════════
console.log('\n=== 5. pass 26.1: naming, drag-drop reparent, tree reorder, snap 0 ===');
{
  const mkPart = (id: string, parentId: string | null, name = id) => ({
    id, name, type: 'Block' as const, parentId,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, size: { x: 1, y: 1, z: 1 },
    color: '#fff', material: 'Plastic' as const, transparency: 0, reflectance: 0,
    anchored: true, canCollide: true, friction: 0.5, elasticity: 0.2, density: 1,
  });
  const mkGroup = (id: string, parentId: string | null, children: string[]) =>
    ({ id, name: id, children, parentId, position: { x: 0, y: 0, z: 0 } });
  const setup = (objs: Array<[string, any]>, selected: string[] = []) =>
    useStudioStore.setState({ objects: new Map(objs), selectedIds: selected, clipboard: null } as any);

  // naming
  check('naming: strips "(N)" and " N" (repeatedly)',
    stripObjectNameSuffix('Block (7) (8)') === 'Block' && stripObjectNameSuffix('Block 7') === 'Block' && stripObjectNameSuffix('House 21A') === 'House 21A');
  {
    const family = new Map<string, any>([
      ['a', mkPart('a', null, 'Block')], ['b', mkPart('b', null, 'Block 2')], ['c', mkPart('c', null, 'Block (7)')],
    ]);
    check('naming: first free family slot (Block → 3)', nextObjectName('Block', family) === 'Block 3');
    check('naming: fresh family starts at the plain name', nextObjectName('Sphere', family) === 'Sphere');
  }
  {
    setup([['p1', mkPart('p1', null, 'Wall')], ['p2', mkPart('p2', null, 'Wall 2')]], ['p1']);
    useStudioStore.getState().duplicateSelected();
    const names = Array.from(useStudioStore.getState().objects.values()).map((o: any) => o.name).sort();
    check('dupe → "Wall 3" (no more "(n)" pile-up)', JSON.stringify(names) === JSON.stringify(['Wall', 'Wall 2', 'Wall 3']), JSON.stringify(names));
  }
  {
    useStudioStore.setState({ objects: new Map() } as any);
    useStudioStore.getState().addPart('Block');
    useStudioStore.getState().addPart('Block');
    useStudioStore.getState().addPart('Block');
    const added = Array.from(useStudioStore.getState().objects.values()).map((o: any) => o.name).sort();
    check('addPart → Block, Block 2, Block 3', JSON.stringify(added) === JSON.stringify(['Block', 'Block 2', 'Block 3']), JSON.stringify(added));
  }

  // drag-drop reparent (the store action the explorer drives)
  {
    setup([
      ['g1', mkGroup('g1', null, ['p1'])], ['p1', mkPart('p1', 'g1')], ['p9', mkPart('p9', null)],
    ]);
    useStudioStore.getState().reparentObjects(['p9'], 'g1');
    let s = useStudioStore.getState();
    check('reparent: into a group', (s.objects.get('p9') as any).parentId === 'g1' && (s.objects.get('g1') as any).children.includes('p9'));
    useStudioStore.getState().reparentObjects(['p9'], null);
    s = useStudioStore.getState();
    check('reparent: back out to the top level', (s.objects.get('p9') as any).parentId === null && !(s.objects.get('g1') as any).children.includes('p9'));
    setup([
      ['ga', mkGroup('ga', null, ['gb'])], ['gb', mkGroup('gb', 'ga', ['p1'])], ['p1', mkPart('p1', 'gb')],
    ]);
    useStudioStore.getState().reparentObjects(['ga'], 'gb');
    check('reparent: group into its own descendant is rejected', (useStudioStore.getState().objects.get('ga') as any).parentId === null);
  }

  // arrow-key reordering
  {
    setup([
      ['g', mkGroup('g', null, ['a', 'b', 'c'])],
      ['a', mkPart('a', 'g')], ['b', mkPart('b', 'g')], ['c', mkPart('c', 'g')],
    ], ['a']);
    useStudioStore.getState().moveSelectionInTree(1);
    check('arrow down swaps siblings', JSON.stringify((useStudioStore.getState().objects.get('g') as any).children) === JSON.stringify(['b', 'a', 'c']));
    useStudioStore.getState().moveSelectionInTree(-1);
    check('arrow up swaps back', JSON.stringify((useStudioStore.getState().objects.get('g') as any).children) === JSON.stringify(['a', 'b', 'c']));
    setup([['r1', mkPart('r1', null)], ['r2', mkPart('r2', null)], ['r3', mkPart('r3', null)]], ['r1']);
    useStudioStore.getState().moveSelectionInTree(1);
    check('root-level reorder changes display order', JSON.stringify(rootOrderOf(useStudioStore.getState().objects)) === JSON.stringify(['r2', 'r1', 'r3']));
    setup([['g', mkGroup('g', null, ['a', 'b'])], ['a', mkPart('a', 'g')], ['b', mkPart('b', 'g')]], ['a']);
    useStudioStore.getState().moveSelectionInTree(-1);
    check('arrow up at the top is a no-op', JSON.stringify((useStudioStore.getState().objects.get('g') as any).children) === JSON.stringify(['a', 'b']));
  }

  // snap unit: 0 is a legal stored value (free movement)
  {
    useStudioStore.getState().setGridSize(0);
    check('snap unit 0 stores as 0', useStudioStore.getState().gridSize === 0);
    useStudioStore.getState().setGridSize(1);
  }
}

// ═══════════════════════════════════════════════════════════════════
console.log('\n=== 6. pass 27: axis-gizmo look turn (pure math) ===');
{
  const v = new THREE.Vector3();
  const look = (x: number, y: number, z: number, keepYaw = 0.7) => yawPitchFromDir(x, y, z, keepYaw);

  // Clicking each gizmo ball aims the view EXACTLY along that axis.
  const axes: Array<[string, number, number, number]> = [
    ['+X', 1, 0, 0], ['-X', -1, 0, 0], ['+Y', 0, 1, 0], ['-Y', 0, -1, 0], ['+Z', 0, 0, 1], ['-Z', 0, 0, -1],
  ];
  for (const [name, x, y, z] of axes) {
    const { yaw, pitch } = look(x, y, z);
    const d = dirFromYawPitch(yaw, pitch, v);
    check(`${name} click ends up looking along ${name}`, near(d.x, x, 1e-9) && near(d.y, y, 1e-9) && near(d.z, z, 1e-9),
      `got (${d.x.toFixed(3)}, ${d.y.toFixed(3)}, ${d.z.toFixed(3)})`);
  }
  // Straight up/down is unclamped (a drag afterwards re-clamps).
  {
    const up = look(0, 1, 0, 0.7);
    check('+Y click looks EXACTLY straight up (no clamp at 1.55)', near(up.pitch, Math.PI / 2, 1e-9));
    check('+Y click keeps the current facing (yaw preserved)', near(up.yaw, 0.7, 1e-9));
  }
  // Round-trip for a generic direction (non-unit input tolerated).
  {
    const { yaw, pitch } = look(3, -4, 5);
    const d = dirFromYawPitch(yaw, pitch, v).normalize();
    const n = new THREE.Vector3(3, -4, 5).normalize();
    check('non-unit direction round-trips', near(d.x, n.x, 1e-9) && near(d.y, n.y, 1e-9) && near(d.z, n.z, 1e-9));
  }
  // Short-way turns (the animation interpolates yaw by this delta).
  check('turn takes the short way around (0 → 2π-0.1 turns back 0.1)', near(shortestYawDelta(0, 2 * Math.PI - 0.1), -0.1, 1e-9));
  check('short-way for plain turns (1 → 2 is +1)', near(shortestYawDelta(1, 2), 1, 1e-9));
  check('short-way across the wrap (3 → -3 is +0.283…)', near(shortestYawDelta(3, -3), 2 * Math.PI - 6, 1e-9));
  // Pitch clamp still guards drags.
  check('clampPitch bounds to ±1.55', clampPitch(5) === 1.55 && clampPitch(-5) === -1.55);
}

console.log(`\n${'='.repeat(60)}\n${pass} passed, ${fail} failed`);
if (fail > 0) { console.log('FAILURES:\n' + failures.map(f => `  - ${f}`).join('\n')); }
process.exit(fail > 0 ? 1 : 0);
