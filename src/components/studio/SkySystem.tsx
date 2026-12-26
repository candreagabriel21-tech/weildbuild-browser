'use client';

import { useRef, useMemo, useEffect, useState, Suspense } from 'react';
import { useFrame, useThree, useLoader } from '@react-three/fiber';
import * as THREE from 'three';
import { useStudioStore } from '@/lib/studio-store';
import { shadowMapSize } from '@/lib/mobile';
import { loadShadows, VISUAL_SETTINGS_CHANGED } from '@/lib/visual-settings';

// ═══════════════════════════════════════════════════════════
//  SkySystem - classic 2D billboard sky for WeildBuild
// ═══════════════════════════════════════════════════════════

// ─── Helpers ───

function lerpColor(c1: string, c2: string, t: number): string {
  const a = new THREE.Color(c1);
  const b = new THREE.Color(c2);
  a.lerp(b, Math.max(0, Math.min(1, t)));
  return '#' + a.getHexString();
}

/** Returns true if the current timeOfDay qualifies as "night" */
function isNightTime(timeOfDay: number): boolean {
  return timeOfDay < 5.5 || timeOfDay > 20.5;
}

/** Returns 0-1 factor: 1 = full night, 0 = full day, smooth transition at dawn/dusk */
function nightFactor(timeOfDay: number): number {
  if (timeOfDay < 5) return 1;
  if (timeOfDay < 7) return 1 - (timeOfDay - 5) / 2;
  if (timeOfDay < 19) return 0;
  if (timeOfDay < 21) return (timeOfDay - 19) / 2;
  return 1;
}

// ─── pass 26: continuous sun/moon lighting ───
//
// The user's reports: "objects are pure black when the sun is gone, the
// night are pitch black. Make the sun and moon slowly fade in/away, make
// the moon be a light source (like the sun) but with reduced light."
//
// Both intensities now ramp smoothly across the horizon band (elevation
// ±0.15 ≈ ±1 hour around sunrise/sunset) instead of the old cliff
// (isDaytime ? up-to-1.5 : 0.03), and the moon carries its own reduced
// directional light. The ambient blends to a moonlit floor so the night
// is dark-blue, never black.

export interface SkyLighting {
  /** 0..1 - how "day" it is (smooth across the horizon band). */
  dayFactor: number;
  /** 0..1 - how high the moon is (smooth across the horizon band). */
  moonFactor: number;
  /** Directional sun intensity (stud-lit at noon). */
  sunIntensity: number;
  /** Directional moon intensity - like the sun, reduced. */
  moonIntensity: number;
  /** Ambient intensity - blends to a moonlit night floor, never black. */
  ambientIntensity: number;
  /** Hemisphere intensity (moonlit floor at night). */
  hemiIntensity: number;
}

// ─── v1.2.1 natural-light overhaul (owner's cube-lighting.html reference) ───
// Preset-inspired curve tuned from the reference script's Morning/Noon/
// Sunset/Night values: warm low sun at dawn/dusk, bright neutral noon,
// bluish reduced-intensity "moon" light at night, and a night floor that
// is only SLIGHTLY lighter than true dark (the previous 3x-bright night
// was too flat; midnight now reads as night but stays navigable).
const SUN_MAX_INTENSITY = 2.9;   // reference Noon sunI 2.9 (was 1.5)
const MOON_MAX_INTENSITY = 0.55; // reference Night sunI 0.55 (was 1.35 - too bright)
const NIGHT_AMBIENT_FLOOR = 1.05; // slightly lighter than before (was 0.9): "midnight is a little dark, make it slightly lighter"
const HORIZON_BAND = 0.30; // elevation band (±0.15) the fade spans

export function computeSkyLighting(timeOfDay: number, ambientLightIntensity: number): SkyLighting {
  const sunAngle = ((timeOfDay - 6) / 12) * Math.PI;
  const sunUp = Math.sin(sunAngle);
  const moonUp = Math.sin(sunAngle + Math.PI);
  const dayFactor = THREE.MathUtils.clamp((sunUp + HORIZON_BAND / 2) / HORIZON_BAND, 0, 1);
  const moonFactor = THREE.MathUtils.clamp((moonUp + HORIZON_BAND / 2) / HORIZON_BAND, 0, 1);
  return {
    dayFactor,
    moonFactor,
    sunIntensity: Math.pow(dayFactor, 1.2) * SUN_MAX_INTENSITY,
    moonIntensity: moonFactor * MOON_MAX_INTENSITY,
    ambientIntensity: THREE.MathUtils.lerp(NIGHT_AMBIENT_FLOOR, ambientLightIntensity, dayFactor),
    // v1.2.1: reference hemisphere strengths (Night hemiI .35, day .45-.55)
    hemiIntensity: THREE.MathUtils.lerp(0.35, 0.5, dayFactor),
  };
}

/** 0..1 sprite fade across the horizon (fully gone slightly below it). */
export function horizonFade(elevation: number): number {
  return THREE.MathUtils.clamp((elevation + 0.06) / 0.12, 0, 1);
}

// ─── Sky dome - gradient sphere ───

function SkyDome() {
  const worldSettings = useStudioStore((s) => s.worldSettings);

  // ALWAYS use timeOfDay for visual state - dayNightEnabled only controls
  // whether time advances automatically, not the visual appearance.
  const skyColors = useMemo(() => {
    // v1.2.1 (user request): rain gives the sky + clouds a slight
    // gray-ish visual tint. Applied as a lerp toward gray on whatever the
    // gradient resolves to, so custom sky colors still show through.
    const RAIN_TINT = 0.45; // 0 = no tint, 1 = full gray
    const applyRainTint = (c: string): string => {
      if (worldSettings.weatherType !== 'rain') return c;
      return lerpColor(c, '#7d8894', RAIN_TINT);
    };
    const stops: [number, string, string][] = [
      [0, '#06061a', '#0d0d2b'],
      [4, '#080822', '#111133'],
      [5, '#1a1040', '#2a1a4a'],
      [6, '#3a2060', '#ff6633'],
      [7, '#7744aa', '#ff8844'],
      [8, '#4477cc', '#ffaa66'],
      [9, worldSettings.skyColorTop, worldSettings.skyColorBottom],
      [16, worldSettings.skyColorTop, worldSettings.skyColorBottom],
      [17, '#cc6644', '#ff7733'],
      [18, '#993344', '#ff5522'],
      [19, '#442255', '#cc4422'],
      [20, '#1a1040', '#442233'],
      [21, '#0a0820', '#151530'],
      [24, '#06061a', '#0d0d2b'],
    ];

    const t = worldSettings.timeOfDay;
    if (t <= stops[0][0]) return { top: stops[0][1], bottom: stops[0][2] };
    if (t >= stops[stops.length - 1][0]) return { top: stops[stops.length - 1][1], bottom: stops[stops.length - 1][2] };
    for (let i = 0; i < stops.length - 1; i++) {
      if (t >= stops[i][0] && t < stops[i + 1][0]) {
        const blend = (t - stops[i][0]) / (stops[i + 1][0] - stops[i][0]);
        const top = lerpColor(stops[i][1], stops[i + 1][1], blend);
        const bottom = lerpColor(stops[i][2], stops[i + 1][2], blend);
        // v1.2.1: gray-ish tint while it rains (daytime hours only).
        if (t >= 7 && t < 18) {
          return { top: applyRainTint(top), bottom: applyRainTint(bottom) };
        }
        return { top, bottom };
      }
    }
    // v1.2.1: rain tint the final gradient (daytime colors only - the
    // night palette already reads as dark/rainy).
    const resolved = { top: worldSettings.skyColorTop, bottom: worldSettings.skyColorBottom };
    if (t >= 7 && t < 18) {
      return { top: applyRainTint(resolved.top), bottom: applyRainTint(resolved.bottom) };
    }
    return resolved;
  }, [worldSettings.skyColorTop, worldSettings.skyColorBottom, worldSettings.timeOfDay, worldSettings.weatherType]);

  const shaderMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTopColor: { value: new THREE.Color(skyColors.top) },
        uBottomColor: { value: new THREE.Color(skyColors.bottom) },
        uExponent: { value: 0.6 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          // v13.6: use the OBJECT-SPACE position (not world space) for the
          // gradient direction. The dome now follows the camera in play mode
          // (see SkyFollowGroup) - world-space positions would skew the
          // horizon the moment you walk away from the origin.
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uBottomColor;
        uniform float uExponent;
        varying vec3 vDir;
        void main() {
          float h = normalize(vDir).y;
          float t = max(pow(max(h, 0.0), uExponent), 0.0);
          vec3 col = mix(uBottomColor, uTopColor, t);
          float horizonGlow = exp(-abs(h) * 8.0) * 0.15;
          col += uBottomColor * horizonGlow;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
  }, []);

  useEffect(() => {
    if (shaderMaterial) {
      shaderMaterial.uniforms.uTopColor.value.set(skyColors.top);
      shaderMaterial.uniforms.uBottomColor.value.set(skyColors.bottom);
    }
  }, [skyColors, shaderMaterial]);

  return (
    <mesh material={shaderMaterial} renderOrder={-1000}>
      <sphereGeometry args={[480, 32, 32]} />
    </mesh>
  );
}

// ─── Billboard helper - always faces the camera ───

function BillboardGroup({ position, children }: { position: [number, number, number]; children: React.ReactNode }) {
  const groupRef = useRef<THREE.Group>(null);
  const { camera } = useThree();

  useFrame(() => {
    if (groupRef.current) {
      groupRef.current.quaternion.copy(camera.quaternion);
    }
  });

  return (
    <group ref={groupRef} position={position}>
      {children}
    </group>
  );
}

// ─── Sun - flat 2D billboard sprite ───

function Sun() {
  const worldSettings = useStudioStore((s) => s.worldSettings);

  const sunAngle = useMemo(() => {
    return ((worldSettings.timeOfDay - 6) / 12) * Math.PI;
  }, [worldSettings.timeOfDay]);

  const sunDistance = 350;
  const sunX = Math.cos(sunAngle) * sunDistance;
  const sunY = Math.sin(sunAngle) * sunDistance;

  // pass 26: the sun fades in/out across the horizon instead of popping,
  // and stays mounted a little below it so the fade is visible.
  const sunElev = sunY / sunDistance;
  const fade = horizonFade(sunElev);
  const isVisible = worldSettings.sunEnabled && sunY > -30 && fade > 0.001;

  // Sun texture - disc + glow fully contained within canvas bounds
  // Canvas is 256x256, center at 128. We keep all content within ~100px
  // from center so there's a 28px transparent margin to avoid edge clipping.
  const sunTexture = useMemo(() => {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    // Start fully transparent
    ctx.clearRect(0, 0, size, size);

    const cx = size / 2, cy = size / 2, r = size * 0.22;
    const c = new THREE.Color(worldSettings.sunColor);
    const r255 = Math.round(c.r * 255);
    const g255 = Math.round(c.g * 255);
    const b255 = Math.round(c.b * 255);

    // Outer glow - fades to fully transparent, stays within canvas
    const outerGrad = ctx.createRadialGradient(cx, cy, r * 0.8, cx, cy, r * 2.8);
    outerGrad.addColorStop(0, `rgba(${r255},${g255},${b255},0.3)`);
    outerGrad.addColorStop(0.3, `rgba(${r255},${g255},${b255},0.12)`);
    outerGrad.addColorStop(0.6, `rgba(${r255},${g255},${b255},0.03)`);
    outerGrad.addColorStop(1, `rgba(${r255},${g255},${b255},0)`);
    ctx.fillStyle = outerGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 2.8, 0, Math.PI * 2);
    ctx.fill();

    // Sun disc - solid bright circle
    const discGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    discGrad.addColorStop(0, '#ffffff');
    discGrad.addColorStop(0.3, '#fffbe8');
    discGrad.addColorStop(0.7, worldSettings.sunColor);
    discGrad.addColorStop(1, `rgba(${r255},${g255},${b255},0.0)`);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = discGrad;
    ctx.fill();

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }, [worldSettings.sunColor]);

  if (!isVisible) return null;

  const size = 30 * worldSettings.sunSize;

  return (
    <BillboardGroup position={[sunX, sunY, 0]}>
      <mesh>
        <planeGeometry args={[size, size]} />
        <meshBasicMaterial
          map={sunTexture}
          transparent
          depthWrite={false}
          alphaTest={0.01}
          opacity={fade}
        />
      </mesh>
      {/* Directional light from the sun - smooth across the horizon band
          (pass 26: the old heightFactor * 1.8 clipped at 0 below the
          horizon with a hard pop at dawn/dusk). */}
      <directionalLight
        position={[0, 0, 0]}
        intensity={computeSkyLighting(worldSettings.timeOfDay, 1).sunIntensity}
        color={worldSettings.sunColor}
      />
    </BillboardGroup>
  );
}

// ─── Moon - flat 2D billboard sprite using custom PNG texture ───

function MoonInner() {
  const worldSettings = useStudioStore((s) => s.worldSettings);

  const moonAngle = useMemo(() => {
    return ((worldSettings.timeOfDay - 6) / 12) * Math.PI + Math.PI;
  }, [worldSettings.timeOfDay]);

  const moonDistance = 350;
  const moonX = Math.cos(moonAngle) * moonDistance;
  const moonY = Math.sin(moonAngle) * moonDistance;
  const moonZ = 60;

  // pass 26: the moon fades in/out across the horizon like the sun.
  const moonElev = moonY / moonDistance;
  const fade = horizonFade(moonElev);
  const isVisible = worldSettings.moonEnabled && moonY > -30 && fade > 0.001;

  // Load the custom moon PNG texture
  const moonTexture = useLoader(THREE.TextureLoader, '/textures/moon.png');

  if (!isVisible) return null;

  const size = 24 * worldSettings.moonSize;

  return (
    <BillboardGroup position={[moonX, moonY, moonZ]}>
      {/* Moon sprite - toneMapped={false} so it's always bright regardless of scene lighting */}
      <mesh>
        <planeGeometry args={[size, size]} />
        <meshBasicMaterial
          map={moonTexture}
          transparent
          depthWrite={false}
          alphaTest={0.01}
          toneMapped={false}
          opacity={fade}
        />
      </mesh>
      {/* pass 26: moonlight is a DIRECTIONAL light like the sun, reduced
          (the old pointLight was 350 studs away with a 600 range - it lit
          nothing, which is why night was pitch black). Inside the follow
          group it gets retargeted exactly like the sun's light. */}
      <directionalLight
        position={[0, 0, 0]}
        intensity={computeSkyLighting(worldSettings.timeOfDay, 1).moonIntensity}
        color="#7aa2ff"
      />
    </BillboardGroup>
  );
}

function Moon() {
  return (
    <Suspense fallback={null}>
      <MoonInner />
    </Suspense>
  );
}

// ─── Stars ───

function Stars() {
  const worldSettings = useStudioStore((s) => s.worldSettings);
  const pointsRef = useRef<THREE.Points>(null);

  const { positions, count } = useMemo(() => {
    const count = Math.max(0, Math.floor(worldSettings.starCount));
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random()); // upper hemisphere only
      const r = 450;
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    return { positions: pos, count };
  }, [worldSettings.starCount]);

  // Stars visibility always based on timeOfDay - whether day/night cycle
  // is on or off. dayNightEnabled only controls time advancement.
  const starOpacity = useMemo(() => {
    if (!worldSettings.starsEnabled) return 0;
    return nightFactor(worldSettings.timeOfDay);
  }, [worldSettings.timeOfDay, worldSettings.starsEnabled]);

  useFrame((state) => {
    if (!pointsRef.current || starOpacity < 0.01) return;
    const mat = pointsRef.current.material as THREE.PointsMaterial;
    mat.opacity = starOpacity * (0.85 + Math.sin(state.clock.elapsedTime * 0.7) * 0.15);
  });

  if (starOpacity < 0.01 || count === 0) return null;

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <float32BufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        size={1.5}
        color="#ffffff"
        transparent
        opacity={starOpacity}
        sizeAttenuation
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
  );
}

// ─── Clouds - Minecraft-style volumetric tile layer (v1.2 rework) ───
//
// The old system was 2D billboard sprites ("posters"). The owner replaced
// it with Minecraft-style clouds: a greedy-meshed voxel layer built from
// the weildbuild_clouds.png map (1 px = 3x1.5x3 unit block, 80%
// transparency), drifting with the wind and tiling seamlessly forever.
// Implementation: components/studio/MinecraftClouds.tsx + the baked mesh
// public/textures/clouds_mesh.bin (see lib/game-engine/clouds.ts).
//
// IMPORTANT: MinecraftClouds is mounted OUTSIDE SkyFollowGroup - the cloud
// LAYER is world-fixed (clouds stay in place, they never follow the
// player); only the 3x3 tile grid re-centers around the camera as it
// crosses tile borders (invisible - the pattern is periodic).

import { MinecraftClouds } from './MinecraftClouds';

// ─── Weather particles (rain / snow) ───

function WeatherParticles() {
  const worldSettings = useStudioStore((s) => s.worldSettings);
  const pointsRef = useRef<THREE.Points>(null);
  const velocitiesRef = useRef<Float32Array | null>(null);

  const isRain = worldSettings.weatherType === 'rain';
  const isSnow = worldSettings.weatherType === 'snow';
  const count = isRain || isSnow ? Math.floor(worldSettings.weatherIntensity * 4000) : 0;

  const positions = useMemo(() => {
    if (count === 0) return new Float32Array(0);
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 250;
      pos[i * 3 + 1] = Math.random() * 90;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 250;
    }
    velocitiesRef.current = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      velocitiesRef.current[i] = isRain ? (18 + Math.random() * 12) : (0.8 + Math.random() * 2);
    }
    return pos;
  }, [count, isRain, isSnow]);

  useFrame((_, delta) => {
    if (!pointsRef.current || count === 0 || !velocitiesRef.current) return;
    const posAttr = pointsRef.current.geometry.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const vels = velocitiesRef.current;
    for (let i = 0; i < count; i++) {
      arr[i * 3 + 1] -= vels[i] * delta;
      if (isRain) arr[i * 3] += Math.sin(delta * i * 0.01) * 0.15;
      if (isSnow) {
        const t = Date.now() * 0.001;
        arr[i * 3] += Math.sin(t + i) * 0.03;
        arr[i * 3 + 2] += Math.cos(t + i * 0.5) * 0.03;
      }
      if (arr[i * 3 + 1] < 0) {
        arr[i * 3 + 1] = 80 + Math.random() * 10;
        arr[i * 3] = (Math.random() - 0.5) * 250;
        arr[i * 3 + 2] = (Math.random() - 0.5) * 250;
      }
    }
    posAttr.needsUpdate = true;
  });

  if (count === 0) return null;

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <float32BufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      {/* v1.2.1 (user request): bigger, bluer raindrops (0.15 -> 0.3,
          #aabbdd -> #5b8dd6) and bigger snowflakes (0.35 -> 0.7). */}
      <pointsMaterial
        size={isRain ? 0.3 : 0.7}
        color={isRain ? '#5b8dd6' : '#ffffff'}
        transparent
        opacity={0.6}
        sizeAttenuation
        depthWrite={false}
      />
    </points>
  );
}

// ─── Adaptive lighting ───

function AdaptiveLighting() {
  const worldSettings = useStudioStore((s) => s.worldSettings);

  // pass 13 (perf): the user's shadow quality setting (Settings → Graphics).
  // 0 = off (no castShadow on the sun -> the whole shadow pass is skipped,
  // the single biggest frame win on weak devices), 1 = near-only, 2 = full.
  const [shadowMode, setShadowMode] = useState<0 | 1 | 2>(() => loadShadows());
  useEffect(() => {
    const on = () => setShadowMode(loadShadows());
    window.addEventListener(VISUAL_SETTINGS_CHANGED, on);
    return () => window.removeEventListener(VISUAL_SETTINGS_CHANGED, on);
  }, []);
  const shadowsOn = shadowMode !== 0;

  const sunAngle = useMemo(() => {
    return ((worldSettings.timeOfDay - 6) / 12) * Math.PI;
  }, [worldSettings.timeOfDay]);

  // pass 26: continuous sun/moon lighting (see computeSkyLighting). The
  // old code CLIFFED at sundown (up to 1.5 → 0.03) and cut the ambient to
  // 12% - that double drop is why "objects are pure black when the sun is
  // gone". Now everything ramps across the horizon band and the ambient
  // blends to a moonlit-blue floor, so night is dark but readable.
  const lighting = computeSkyLighting(worldSettings.timeOfDay, worldSettings.ambientLightIntensity);
  const isDaytime = lighting.dayFactor > 0.5;

  // v1.2.1: warm-grade ramp from the reference (Morning #ffd9a3, Noon
  // #fff6e8, Sunset #ff9d4d, Night moon #7aa2ff).
  const lightColor = useMemo(() => {
    const t = worldSettings.timeOfDay;
    if (t < 5 || t > 21) return '#7aa2ff';   // night: bluish moonlight
    if (t < 6) return lerpColor('#7aa2ff', '#ff9d4d', t - 5);
    if (t < 7) return lerpColor('#ff9d4d', '#ffd9a3', t - 6);
    if (t < 9) return lerpColor('#ffd9a3', '#fff6e8', (t - 7) / 2);
    if (t < 16) return '#fff6e8';             // noon: bright neutral-warm
    if (t < 18) return lerpColor('#fff6e8', '#ff9d4d', (t - 16) / 2);
    if (t < 19) return lerpColor('#ff9d4d', '#ff7a33', t - 18);
    if (t < 20) return lerpColor('#ff7a33', '#4d3a5c', t - 19);
    return lerpColor('#4d3a5c', '#7aa2ff', t - 20);
  }, [worldSettings.timeOfDay]);

  const lightPos = useMemo(() => {
    const dist = 120;
    return [
      Math.cos(sunAngle) * dist,
      Math.max(8, Math.sin(sunAngle) * dist),
      40,
    ] as [number, number, number];
  }, [sunAngle]);

  const hemiSkyColor = useMemo(() => {
    const t = worldSettings.timeOfDay;
    if (t < 5 || t > 21) return '#0a0a2e';
    if (t < 7) return lerpColor('#1a1a4a', worldSettings.skyColorTop, (t - 5) / 2);
    if (t > 19) return lerpColor(worldSettings.skyColorTop, '#0a0a2e', (t - 19) / 2);
    return worldSettings.skyColorTop;
  }, [worldSettings.timeOfDay, worldSettings.skyColorTop]);

  const hemiGroundColor = useMemo(() => {
    const t = worldSettings.timeOfDay;
    if (t < 5 || t > 21) return '#080818';
    if (t < 7) return lerpColor('#111122', worldSettings.skyColorBottom, (t - 5) / 2);
    if (t > 19) return lerpColor(worldSettings.skyColorBottom, '#111122', (t - 19) / 2);
    return worldSettings.skyColorBottom;
  }, [worldSettings.timeOfDay, worldSettings.skyColorBottom]);

  return (
    <>
      {/* v1.2.1: night ambient is a soft moonlit blue-gray (slightly
          lighter than before - midnight stays readable). */}
      <ambientLight
        intensity={lighting.ambientIntensity}
        color={lerpColor('#6b7fa8', '#ffffff', lighting.dayFactor)}
      />
      <directionalLight
        position={lightPos}
        intensity={lighting.sunIntensity}
        color={lightColor}
        castShadow={shadowsOn}
        // 1.0.3 PERF (mobile lag): 1024 on touch devices instead of the
        // full 2048 - the shadow pass re-renders the scene every frame
        // the sun moves, and phones feel that. Still reads as "has
        // shadows" at the capped 1.5 DPR.
        // pass 13 (perf): when the user set Shadows: Off, castShadow is
        // false so three.js skips the shadow pass entirely.
        shadow-mapSize-width={shadowMapSize()}
        shadow-mapSize-height={shadowMapSize()}
        shadow-camera-far={500}
        shadow-camera-left={-100}
        shadow-camera-right={100}
        shadow-camera-top={100}
        shadow-camera-bottom={-100}
      />
      <directionalLight
        position={[-lightPos[0] * 0.5, lightPos[1] * 0.6, -lightPos[2]]}
        intensity={THREE.MathUtils.lerp(0.08, 0.25, lighting.dayFactor)}
        color="#667799"
      />
      <hemisphereLight args={[hemiSkyColor, hemiGroundColor, lighting.hemiIntensity]} />
    </>
  );
}

// ─── Day/Night cycle time updater ───

function DayNightCycle() {
  const worldSettings = useStudioStore((s) => s.worldSettings);
  const accumRef = useRef(0);

  useFrame((_, delta) => {
    if (!worldSettings.dayNightEnabled) return;
    // pass 26 (user request): the auto-cycle may only run in GAMES - test
    // play and published play. In the editor the stored time-of-day stays
    // frozen; stopPlayMode restores it, so a test session that runs from
    // midnight to noon leaves the project exactly at midnight.
    if (!useStudioStore.getState().playState.isPlaying) return;
    accumRef.current += delta;
    if (accumRef.current > 0.3) {
      accumRef.current = 0;
      const hoursPerSecond = 24 / worldSettings.dayLength;
      const newTime = (worldSettings.timeOfDay + 0.3 * hoursPerSecond) % 24;
      useStudioStore.getState().setWorldSettings({ timeOfDay: parseFloat(newTime.toFixed(2)) });
    }
  });

  return null;
}

// ─── Scene background ───

function SceneBackgroundUpdater() {
  const { scene } = useThree();

  useEffect(() => {
    scene.background = new THREE.Color('#000000');
    return () => { scene.background = null; };
  }, [scene]);

  return null;
}

// ─── Main SkySystem export ───

/**
 * v13.6: wraps the whole sky (dome, sun, moon, stars, clouds, weather,
 * lighting) in a group that tracks the camera position. You can never walk
 * out of the skybox sphere - the sky, clouds, sun and moon always stay
 * around you, at the same apparent distances.
 *
 * DirectionalLights inside the group are retargeted to the group itself, so
 * their light DIRECTION never changes as you walk (direction = the light's
 * local offset, constant), while their shadow frustum follows the player.
 */
function SkyFollowGroup({ children }: { children: React.ReactNode }) {
  const groupRef = useRef<THREE.Group>(null);
  const { camera } = useThree();

  useFrame(() => {
    if (groupRef.current) {
      // Keep the sky centered on the camera (position only - no rotation,
      // so the sun stays where it is in the world when you turn).
      groupRef.current.position.copy(camera.position);
    }
  });

  // Retarget every directional light in the tree to the follow group. The
  // light direction becomes (light local position -> group center), which is
  // constant - exactly what a sun/moon light should do.
  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    group.traverse((obj) => {
      const light = obj as THREE.DirectionalLight;
      if ((light as any).isDirectionalLight) {
        light.target = group;
      }
    });
  }); // runs after every render - cheap (a few lights) and catches the
       // sun/moon mounting and unmounting across the day/night cycle.

  return <group ref={groupRef}>{children}</group>;
}

export function SkySystem({ followCamera = false }: { followCamera?: boolean }) {
  const sky = (
    <>
      <SkyDome />
      <Stars />
      <AdaptiveLighting />
      <Sun />
      <Moon />
      <WeatherParticles />
    </>
  );
  return (
    <>
      <SceneBackgroundUpdater />
      {followCamera ? <SkyFollowGroup>{sky}</SkyFollowGroup> : sky}
      {/* v1.2: Minecraft-style clouds are WORLD-FIXED (they never follow
          the player) so they live outside the follow group; the tile grid
          re-centers on the camera inside the component itself. */}
      <MinecraftClouds />
      <DayNightCycle />
    </>
  );
}
