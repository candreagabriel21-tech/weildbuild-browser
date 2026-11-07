/**
 * texture-cdn.ts — central texture URL resolution.
 *
 * Textures load from a configurable base URL so you can host the (now 26 MB)
 * PBR pack on any direct-URL CDN (Cloudflare R2, Backblaze B2, Supabase
 * Storage, a Vercel-hosted /public, etc.) and point the app at it via one env
 * var — without touching any component code.
 *
 * Default: the local /textures/ folder (served by Vercel's edge CDN from
 * public/). Set NEXT_PUBLIC_TEXTURE_CDN_URL to override, e.g.
 *   NEXT_PUBLIC_TEXTURE_CDN_URL="https://pub-abc123.r2.dev/textures"
 *
 * Why NOT TeraBox / Mega / Google Drive share links: those are web PREVIEW
 * pages with login walls, not raw image URLs. three.js TextureLoader fetches
 * the URL with fetch() and decodes the bytes as an image — it needs a direct
 * https://.../cobblestone/albedo.jpg URL that returns image/jpeg with
 * permissive CORS headers. Use a real static-asset host.
 *
 * NOTE: the file extension is now .jpg (the user's real PBR pack is JPG), not
 * the .png the procedural generator produced. textureSet folder names are
 * snake_case as zipped (e.g. "corroded_metal" packs as "coroded_metal" — the
 * source zip's spelling is preserved verbatim so nothing has to be renamed).
 */

/** Base URL, no trailing slash. '' means "use local /textures/". */
export const TEXTURE_CDN_BASE = (process.env.NEXT_PUBLIC_TEXTURE_CDN_URL ?? '').replace(/\/+$/, '');

/**
 * Resolve a full texture URL from a material's textureSet + map name.
 * @param textureSet  folder name under /textures/ (snake_case), e.g. "cobblestone"
 * @param map         one of 'albedo' | 'normal' | 'roughness' | 'metalness' | 'ao' | 'emissive'
 * @returns absolute or root-relative URL
 */
export function textureUrl(textureSet: string, map: string): string {
  const file = `${map}.jpg`;
  if (TEXTURE_CDN_BASE) {
    return `${TEXTURE_CDN_BASE}/${textureSet}/${file}`;
  }
  return `/textures/${textureSet}/${file}`;
}

/**
 * The list of map types a given material may have. Not every material ships
 * every map (e.g. metals have metalness; lava has emissive; most have ao).
 * The loader asks useLoader only for the maps that exist for THIS material,
 * so a material without an ao map never tries to fetch one (no 404s, no
 * suspense hangs).
 *
 * Mirrors the keys in public/textures/texture_urls.json.
 */
export const ALL_MAP_TYPES = ['albedo', 'normal', 'roughness', 'metalness', 'ao', 'emissive'] as const;
export type MapType = (typeof ALL_MAP_TYPES)[number];

/**
 * Build the array of URLs to load for a material, skipping maps it doesn't
 * have. `available` is the set of map names the material ships (from
 * texture_urls.json / MATERIAL_TEXTURE_SET).
 */
export function textureUrls(textureSet: string, available: readonly MapType[]): string[] {
  return available.map((m) => textureUrl(textureSet, m));
}
