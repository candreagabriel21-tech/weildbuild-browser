// round-trip validate the generated file through the platform's own logic
import * as fs from 'node:fs';
import { isValidStudioState } from '../src/lib/studio-project';
const data = JSON.parse(fs.readFileSync('/home/z/my-project/download/TowerSwordFight.weild.json', 'utf8'));
console.log('isValidStudioState:', isValidStudioState(data));
console.log('objects:', data.objects.length, '| inventory:', data.inventory?.length, '| hotbar:', data.hotbarItemIds?.filter(Boolean).length);
const ui = data.objects.filter((o: any) => o.type === 'Button');
console.log('Button parts:', ui.length, 'labels:', ui.map((u: any) => u.label).join(', '));
const groups = data.objects.filter((o: any) => !('type' in o));
console.log('groups:', groups.length, 'with children:', groups.filter((g: any) => g.children?.length > 0).length);
