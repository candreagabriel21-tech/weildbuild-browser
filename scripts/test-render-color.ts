/**
 * test-render-color.ts - the app's colour pipeline stays "what you pick is
 * what you see" (the "colours are washed up / dull" fix).
 *
 * The fix has two halves, and this pins both as source invariants (same
 * technique as verify-pass25.ts), so neither can quietly come back:
 *
 *   1. Every react-three-fiber <Canvas> uses the shared tone mapping from
 *      lib/render-color.ts (Khronos PBR Neutral) instead of R3F's ACES
 *      default. R3F applies `gl` props to the renderer (applyProps), so the
 *      props must be in every <Canvas gl={{ ... }}> - all six of them.
 *   2. SkySystem has ONE sun: AdaptiveLighting's shadow-casting light. The
 *      sun billboard used to carry a second, unshadowed light with the same
 *      intensity (two suns since pass 26 made it follow SUN_MAX_INTENSITY),
 *      which washed out sun-lit colours and filled every shadow with light.
 *      The Moon keeps its own light (AdaptiveLighting has none for it), and
 *      the "Sun Color" setting still tints the one sun.
 *
 * The measurements behind the chosen values (real three r184, headless
 * Chrome, the studio's noon rig): saturation vs. picked colour 0.66 -> 1.05,
 * mean hue error 8.5deg -> 3.2deg, ground shadow contrast 0.77 -> 0.40.
 *
 * Run:  npx tsx scripts/test-render-color.ts   (from the browser repo)
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { resolve, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import * as THREE from 'three';
import { WB_TONE_MAPPING, WB_TONE_MAPPING_EXPOSURE, WB_GL_PROPS } from '../src/lib/render-color';

let pass = 0, fail = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, extra = '') {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push(name + (extra ? ` (${extra})` : '')); console.log(`  ✗ FAIL ${name} ${extra}`); }
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');
/** Source without comments, so prose that mentions <Canvas> or a light is not mistaken for code. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// ---------------------------------------------------------------- 1. constants
console.log('== lib/render-color.ts ==');
check('tone mapping is Khronos PBR Neutral (not R3F default ACES)', Number(WB_TONE_MAPPING) === Number(THREE.NeutralToneMapping) && Number(WB_TONE_MAPPING) !== Number(THREE.ACESFilmicToneMapping));
check('the installed three.js knows NeutralToneMapping', typeof THREE.NeutralToneMapping === 'number');
check('exposure stays 1.0 (brightness is set on the sun, not globally)', WB_TONE_MAPPING_EXPOSURE === 1 && WB_GL_PROPS.toneMappingExposure === 1);
check('WB_GL_PROPS carries both renderer props', WB_GL_PROPS.toneMapping === WB_TONE_MAPPING && Object.keys(WB_GL_PROPS).sort().join(',') === 'toneMapping,toneMappingExposure');

// ---------------------------------------------------------------- 2. every canvas
console.log('\n== every react-three-fiber <Canvas> uses the shared tone mapping ==');
const filesWithCanvas: string[] = [];
(function walk(dir: string) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== 'node_modules') walk(p); continue; }
    if (/\.tsx$/.test(p) && /<Canvas[\s>]/.test(code(readFileSync(p, 'utf8'))) && /@react-three\/fiber/.test(readFileSync(p, 'utf8'))) filesWithCanvas.push(p);
  }
})(resolve(root, 'src'));
check('found the R3F canvases (expected 4 files, 6 canvases)', filesWithCanvas.length === 4, filesWithCanvas.map((f) => f.replace(root, '')).join(', '));
let canvases = 0, spreads = 0, badGl: string[] = [];
for (const f of filesWithCanvas) {
  const src = code(readFileSync(f, 'utf8'));
  const rel = f.replace(root + '/', '');
  const n = (src.match(/<Canvas[\s>]/g) || []).length;
  const s = (src.match(/\.\.\.WB_GL_PROPS/g) || []).length;
  canvases += n; spreads += s;
  check(`${rel}: ${n} canvas, ${n} gl={{ ...WB_GL_PROPS }}`, n === s && n > 0, `${n} vs ${s}`);
  check(`${rel}: imports WB_GL_PROPS from lib/render-color`, /import \{ WB_GL_PROPS \} from ["']@\/lib\/render-color["']/.test(src));
  for (const m of src.matchAll(/\bgl=\{\{[^}]*\}\}/g)) if (!m[0].includes('WB_GL_PROPS')) badGl.push(`${rel}: ${m[0]}`);
  // the two viewports keep their existing renderer options
  if (/Viewport3D\.tsx$|StudioPlayViewport\.tsx$/.test(rel)) {
    check(`${rel}: keeps antialias / alpha:false / high-performance`, /gl=\{\{ antialias: true, alpha: false, powerPreference: 'high-performance', \.\.\.WB_GL_PROPS \}\}/.test(src));
  }
}
check('six canvases in total', canvases === 6, `${canvases}`);
check('no <Canvas gl={{ ... }}> without the shared tone mapping', badGl.length === 0, badGl.join(' | '));

// ---------------------------------------------------------------- 3. one sun
console.log('\n== SkySystem: one sun, the moon keeps its light ==');
const sky = code(read('src/components/studio/SkySystem.tsx'));
const component = (name: string): string => {
  const i = sky.indexOf(`function ${name}(`);
  if (i < 0) return '';
  // up to the next top-level "function X(" / "export function X("
  const j = sky.slice(i + 1).search(/\n(?:export )?function [A-Z]/);
  return j < 0 ? sky.slice(i) : sky.slice(i, i + 1 + j);
};
const sun = component('Sun'), adaptive = component('AdaptiveLighting'), moonInner = component('MoonInner');
check('Sun() found', sun.length > 0);
check('the sun billboard no longer carries its own directional light', sun.length > 0 && !/<directionalLight/.test(sun));
check('the sun billboard still draws the sun disc', /<BillboardGroup/.test(sun) && /sunTexture/.test(sun));
check('AdaptiveLighting found', adaptive.length > 0);
const sunLights = adaptive.match(/<directionalLight[\s\S]*?\/>/g) || [];
check('AdaptiveLighting has exactly two directional lights (the sun + the fill)', sunLights.length === 2, `${sunLights.length}`);
const theSun = sunLights.find((l) => /intensity=\{lighting\.sunIntensity\}/.test(l)) || '';
check('the sun light uses the day/night intensity curve', /intensity=\{lighting\.sunIntensity\}/.test(theSun));
check('the sun light casts the shadows', /castShadow=\{shadowsOn\}/.test(theSun));
check('the fill light is still there (intensity 0.08..0.25)', sunLights.some((l) => /lerp\(0\.08, 0\.25, lighting\.dayFactor\)/.test(l)));
check('"Sun Color" still tints the one sun (the 50/50 mix the two lights used to make)',
  /const sunLightColor = useMemo\(\s*\(\) => lerpColor\(lightColor, worldSettings\.sunColor, 0\.5\),\s*\[lightColor, worldSettings\.sunColor\],\s*\);/.test(adaptive) && /color=\{sunLightColor\}/.test(theSun));
check('MoonInner keeps its directional light (AdaptiveLighting has no moon)', /<directionalLight[\s\S]*?moonIntensity[\s\S]*?\/>/.test(moonInner));
const sunMax = Number(/const SUN_MAX_INTENSITY = ([0-9.]+);/.exec(sky)?.[1]);
check('SUN_MAX_INTENSITY is one number, compensated for the removed second sun (3.6)', sunMax === 3.6, `${sunMax}`);
check('sunIntensity is derived from SUN_MAX_INTENSITY (one definition)', /sunIntensity: Math\.pow\(dayFactor, 1\.2\) \* SUN_MAX_INTENSITY/.test(sky));
// the single remaining sun in the day rig is the ONLY reader of sunIntensity in a light
const sunIntensityLights = (sky.match(/intensity=\{(?:(?:computeSkyLighting\([^)]*\)|lighting)\.)?sunIntensity\}/g) || []);
check('exactly one light is driven by sunIntensity', sunIntensityLights.length === 1, `${sunIntensityLights.length}`);

console.log(`\n${'='.repeat(60)}\n${pass} passed, ${fail} failed - render colour pipeline`);
if (fail > 0) { console.log('FAILURES:\n' + failures.map((f) => `  - ${f}`).join('\n')); }
process.exit(fail > 0 ? 1 : 0);
