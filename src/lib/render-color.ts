// WeildBuild, render colour pipeline (every react-three-fiber <Canvas>)
//
// WHAT: the tone mapping every 3D canvas in the app uses - the studio
// viewport, play mode, the avatar previews and the item-in-hand preview -
// from ONE place, so they can never drift apart again.
//
// WHY (the "colours are washed up / dull" report, measured): R3F's default
// is ACES filmic tone mapping, which desaturates and hue-shifts everything
// above mid-tone. On the studio's noon light rig (real MeshStandardMaterial,
// headless Chrome, real three r184 - scripts/color-probe in the task
// workspace) a sun-lit part came out as:
//
//     picked #ff0000 (red)   -> #ff653a  (orange)
//     picked #58b94a (green) -> #b0e08c  (pastel)
//     picked #aa66ff (purple)-> #e2a5f0  (pink)
//     picked #a3a2a5 (grey)  -> #d7d4d2  (near white)
//
// i.e. saturation down to 66% of the picked colour and a mean hue error of
// 8.5deg. Half of that was a SECOND sun (the sun billboard carried its own
// unshadowed directional light on top of AdaptiveLighting's - fixed in
// SkySystem.tsx); the other half is ACES itself. With this tone mapping and
// a single sun the same parts render #f63b3b / #54c33d / #a964f4 / #aea9aa:
// saturation 1.05x, hue error 3.2deg, and ground shadows read as shadows
// again (contrast 0.77 -> 0.40).
//
// Khronos "PBR Neutral" keeps colours in the normal range exactly as picked
// and only rolls off the very top, unlike ACES (film look, muted colours) or
// NoToneMapping (clips highlights harshly). Available since three r162.
import * as THREE from 'three';

/** The tone mapping every WeildBuild canvas uses (THREE.NeutralToneMapping). */
export const WB_TONE_MAPPING: THREE.ToneMapping = THREE.NeutralToneMapping;

/**
 * Exposure stays 1.0 on purpose. The daylight brightness is set where it
 * belongs, on the sun itself (SkySystem SUN_MAX_INTENSITY, tuned so a
 * sun-lit surface renders at ~100% of its picked brightness). A global
 * exposure would also scale the blue sky / hemisphere light (tinting every
 * colour) and brighten the NIGHT scene, which has no second sun to compensate
 * for (measured: +50% on shaded faces at exposure 1.25).
 */
export const WB_TONE_MAPPING_EXPOSURE = 1.0;

/** Spread into every <Canvas gl={{ ... }}> in the app. */
export const WB_GL_PROPS = {
  toneMapping: WB_TONE_MAPPING,
  toneMappingExposure: WB_TONE_MAPPING_EXPOSURE,
} as const;
