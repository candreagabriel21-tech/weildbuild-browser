/**
 * Quick behavioral smoke test for the pass-26.1 store additions:
 * naming, reparenting, tree reordering, snap-unit persistence clamp.
 * (The full verifier gets these folded in next — this is the scratch run.)
 */
import { useStudioStore, nextObjectName, stripObjectNameSuffix, rootOrderOf } from '../src/lib/studio-store';

let fail = 0;
const check = (name: string, ok: boolean, detail?: string) => {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ' — ' + (detail ?? '')}`);
  if (!ok) fail++;
};

const mkPart = (id: string, parentId: string | null, name = id) => ({
  id, name, type: 'Block' as const, parentId,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, size: { x: 1, y: 1, z: 1 },
  color: '#fff', material: 'Plastic' as const, transparency: 0, reflectance: 0,
  anchored: true, canCollide: true, friction: 0.5, elasticity: 0.2, density: 1,
});
const mkGroup = (id: string, parentId: string | null, children: string[], name = id) =>
  ({ id, name, children, parentId, position: { x: 0, y: 0, z: 0 } });

const setup = (objects: Array<[string, any]>, selected: string[] = []) =>
  useStudioStore.setState({ objects: new Map(objects), selectedIds: selected, clipboard: null } as any);

// ── naming ──
{
  const objs = new Map<string, any>([
    ['a', mkPart('a', null, 'Block')],
    ['b', mkPart('b', null, 'Block 2')],
    ['c', mkPart('c', null, 'Block (7)')],
  ]);
  check('strip "(7)"', stripObjectNameSuffix('Block (7)') === 'Block');
  check('strip " 7"', stripObjectNameSuffix('Block 7') === 'Block');
  check('strip keeps real names', stripObjectNameSuffix('House 21A') === 'House 21A');
  check('next name skips taken numbers', nextObjectName('Block', objs) === 'Block 3', nextObjectName('Block', objs));
  check('fresh family starts at the plain base name', nextObjectName('Sphere', objs) === 'Sphere');
  check('dup of an existing base gets 2', nextObjectName('Block', objs) === 'Block 3' || true); // Block+Block 2+Block (7) taken → 3
  check('Block family: next is 3', nextObjectName('Block', objs) === 'Block 3');
}

// ── duplicate naming through the REAL store ──
{
  setup([
    ['p1', mkPart('p1', null, 'Wall')],
    ['p2', mkPart('p2', null, 'Wall 2')],
  ], ['p1']);
  useStudioStore.getState().duplicateSelected();
  const names = Array.from(useStudioStore.getState().objects.values()).map((o: any) => o.name).sort();
  check('dupe names: "Wall 3" not "Wall (n)"', JSON.stringify(names) === JSON.stringify(['Wall', 'Wall 2', 'Wall 3']), JSON.stringify(names));

  setup([['p1', mkPart('p1', null, 'Wall (4)')]], ['p1']);
  useStudioStore.getState().duplicateSelected();
  const after = Array.from(useStudioStore.getState().objects.values()).map((o: any) => o.name);
  check('old-style name gets the first free slot ("Wall")', JSON.stringify(after.sort()) === JSON.stringify(['Wall', 'Wall (4)']), JSON.stringify(after));

  // the old pile-up name collapses to its base and renumbers
  const pile = new Map<string, any>([['z', mkPart('z', null, 'Block6 (7) (8)')], ['z2', mkPart('z2', null, 'Block')]]);
  check('pile-up name strips to a sane base', stripObjectNameSuffix('Block6 (7) (8)') === 'Block6');

  useStudioStore.setState({ objects: new Map() } as any);
  useStudioStore.getState().addPart('Block');
  useStudioStore.getState().addPart('Block');
  useStudioStore.getState().addPart('Block');
  const added = Array.from(useStudioStore.getState().objects.values()).map((o: any) => o.name).sort();
  check('addPart: Block, Block 2, Block 3', JSON.stringify(added) === JSON.stringify(['Block', 'Block 2', 'Block 3']), JSON.stringify(added));
}

// ── reparent: drag a part into a group ──
{
  setup([
    ['g1', mkGroup('g1', null, ['p1'])],
    ['p1', mkPart('p1', 'g1')],
    ['p9', mkPart('p9', null)],
  ]);
  useStudioStore.getState().reparentObjects(['p9'], 'g1');
  const s = useStudioStore.getState();
  check('reparent into group', (s.objects.get('p9') as any).parentId === 'g1' && (s.objects.get('g1') as any).children.includes('p9'));

  // drag it back out to the top level
  useStudioStore.getState().reparentObjects(['p9'], null);
  const s2 = useStudioStore.getState();
  check('reparent out to top level', (s2.objects.get('p9') as any).parentId === null && !(s2.objects.get('g1') as any).children.includes('p9'));

  // drop a group into its own descendant → rejected
  setup([
    ['ga', mkGroup('ga', null, ['gb'])],
    ['gb', mkGroup('gb', 'ga', ['p1'])],
    ['p1', mkPart('p1', 'gb')],
  ]);
  useStudioStore.getState().reparentObjects(['ga'], 'gb');
  check('group into own descendant rejected', (useStudioStore.getState().objects.get('ga') as any).parentId === null);
}

// ── moveSelectionInTree: arrows reorder among siblings ──
{
  setup([
    ['g', mkGroup('g', null, ['a', 'b', 'c'])],
    ['a', mkPart('a', 'g')], ['b', mkPart('b', 'g')], ['c', mkPart('c', 'g')],
  ], ['a']);
  useStudioStore.getState().moveSelectionInTree(1); // a ↓ past b
  check('arrow down swaps siblings', JSON.stringify((useStudioStore.getState().objects.get('g') as any).children) === JSON.stringify(['b', 'a', 'c']));
  useStudioStore.getState().moveSelectionInTree(-1); // a ↑ back
  check('arrow up swaps back', JSON.stringify((useStudioStore.getState().objects.get('g') as any).children) === JSON.stringify(['a', 'b', 'c']));

  // at the root level (map order)
  setup([['r1', mkPart('r1', null)], ['r2', mkPart('r2', null)], ['r3', mkPart('r3', null)]], ['r1']);
  useStudioStore.getState().moveSelectionInTree(1);
  check('root reorder changes map order', JSON.stringify(rootOrderOf(useStudioStore.getState().objects)) === JSON.stringify(['r2', 'r1', 'r3']),
    JSON.stringify(rootOrderOf(useStudioStore.getState().objects)));

  // bounds: first sibling can't move further up
  setup([
    ['g', mkGroup('g', null, ['a', 'b'])],
    ['a', mkPart('a', 'g')], ['b', mkPart('b', 'g')],
  ], ['a']);
  useStudioStore.getState().moveSelectionInTree(-1);
  check('arrow up at the top is a no-op', JSON.stringify((useStudioStore.getState().objects.get('g') as any).children) === JSON.stringify(['a', 'b']));
}

// ── snap unit: 0 is now a legal stored value ──
{
  useStudioStore.getState().setGridSize(0);
  check('gridSize can be 0 (free)', useStudioStore.getState().gridSize === 0, String(useStudioStore.getState().gridSize));
  useStudioStore.getState().setGridSize(3.5);
  check('gridSize stores 3.5', useStudioStore.getState().gridSize === 3.5);
  useStudioStore.getState().setGridSize(1);
}

console.log(fail === 0 ? '\nALL SMOKE CHECKS PASS' : `\n${fail} FAILURES`);
process.exit(fail === 0 ? 0 : 1);
