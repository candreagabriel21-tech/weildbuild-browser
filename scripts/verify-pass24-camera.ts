/**
 * verify-pass24-camera.ts - SUPERSEDED (no-op).
 *
 * Pass 25 replaced the pass-21..24 camera occlusion machinery (the
 * sphere-sweep retract functions this script extracted and drove) with a
 * port of Roblox's Popper.lua. The functions under test no longer exist,
 * so this script cannot run; it is kept only so historical references
 * (FIXES.md) resolve.
 *
 * The behavioural proof for the current camera lives in
 * platform/scripts/verify-pass25-camera-popper.ts (42 checks, importing
 * the real module - no string extraction needed), and the source
 * invariants live in scripts/verify-pass25.ts.
 */
console.log('verify-pass24-camera.ts: SUPERSEDED by verify-pass25-camera-popper.ts (pass 25 - popper.lua port). Nothing to run.');
process.exit(0);
