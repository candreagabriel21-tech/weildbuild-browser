/**
 * rapier-esbuild-test.mjs - pass 27, Rapier phase 1: prove the SERVER
 * bundling path can inline @dimforge/rapier3d-compat exactly the way
 * server/scripts/build-world-runtime.mjs inlines cannon-es today
 * (bundle: true, platform: node, format: cjs, everything inline - the
 * gamehost worker then requires the single file).
 *
 * Bundles a mini world-sim (init + world + bodies + step + assert) and
 * executes the bundle with node. If this passes, the future
 * RapierPhysicsWorld drops into the worker bundle with no bundler
 * changes.
 *
 * Run:  node scripts/rapier-esbuild-test.mjs   (from platform/)
 */
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'wb-rapier-esbuild-'));

try {
  const outfile = join(tmp, 'rapier-bundle-test.cjs');
  const result = await build({
    stdin: {
      // A miniature of what the world-runtime worker will do: import the
      // compat package (the only dependency style that differs from the
      // cannon bundle) and run a real simulation.
      contents: `
        const RAPIER = require('@dimforge/rapier3d-compat');
        (async () => {
          await RAPIER.init();
          const world = new RAPIER.World({ x: 0, y: -35, z: 0 });
          world.timestep = 1 / 60;
          const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
          world.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.5, 50), ground);
          const box = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 10, 0));
          world.createCollider(RAPIER.ColliderDesc.cuboid(1, 1, 1), box);
          for (let i = 0; i < 240; i++) world.step();
          const y = box.translation().y;
          if (Math.abs(y - 1) > 0.05) { console.error('box did not land: y=' + y); process.exit(1); }
          console.log('BUNDLED RAPIER OK: box landed at y=' + y.toFixed(3) + ', rapier ' + RAPIER.version());
        })().catch((e) => { console.error(e); process.exit(1); });
      `,
      resolveDir: here,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    target: 'node18',
    format: 'cjs',
    outfile,
    external: [], // same rule as the world-runtime bundler: inline everything
    minify: false,
    sourcemap: false,
    logLevel: 'warning',
  });
  if (result.errors.length > 0) { console.error('esbuild errors:', result.errors); process.exit(1); }

  const out = execFileSync('node', [outfile], { encoding: 'utf8', timeout: 120000 });
  process.stdout.write(out);
  console.log('✓ esbuild single-file bundle (platform=node, cjs, fully inlined) runs in plain Node');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
