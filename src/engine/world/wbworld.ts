// WeildBuild engine, .wbworld file format (File > Export / Import).
// Same bytes as every previous version, so files exported before this rewrite still open:
//   "WBWD1" (5) | version 1 (1) | flags (1, bit0 = deflateRaw) | IV (12) | AES-256-GCM ciphertext + tag
// Compression uses pako (deflateRaw). The key is the shared constant the format has always used.

import { normalizeWorld } from "./normalize";
import type { StudioProjectState } from "./types";

const MAGIC = new Uint8Array([0x57, 0x42, 0x57, 0x44, 0x31]);
const VERSION = 1;
const FLAG_COMPRESSED = 1;
const IV_LENGTH = 12;
const HEADER_LENGTH = 7;
const TAG_LENGTH = 16;
const KEY_MATERIAL = "wb" + "world" + "-v1:" + "9f3k" + "d71q" + "zwx4" + "nc8p" + "2m5v" + "t06y" + "b-key";
const MAX_BYTES = 32 * 1024 * 1024;

let pakoPromise: Promise<typeof import("pako")> | null = null;
async function pako(): Promise<typeof import("pako")> {
  if (!pakoPromise) pakoPromise = import("pako");
  return pakoPromise;
}

async function key(): Promise<CryptoKey> {
  const material = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(KEY_MATERIAL));
  return crypto.subtle.importKey("raw", material, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export interface WbworldPayload {
  format: "wbworld";
  version: 1;
  name: string;
  description: string;
  multiplayer: boolean;
  max_players: number;
  spawn_point: number[];
  studioState: StudioProjectState;
  exportedAt: string;
  exportedBy: string;
}

export function isWbworld(buf: Uint8Array): boolean {
  return buf.length >= HEADER_LENGTH + IV_LENGTH + TAG_LENGTH + 1 && MAGIC.every((b, i) => buf[i] === b) && buf[5] === VERSION;
}

export async function exportWbworld(world: StudioProjectState, name: string, description: string, spawn: [number, number, number], version: string): Promise<Uint8Array> {
  const payload: WbworldPayload = {
    format: "wbworld",
    version: 1,
    name: name.trim() || "My World",
    description: description || "",
    multiplayer: world.worldSettings.maxPlayers > 1,
    max_players: world.worldSettings.maxPlayers,
    spawn_point: spawn,
    studioState: world,
    exportedAt: new Date().toISOString(),
    exportedBy: `WeildBuild ${version}`,
  };
  const { deflateRaw } = await pako();
  const compressed = deflateRaw(new TextEncoder().encode(JSON.stringify(payload)), { level: 9 });
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const header = new Uint8Array(HEADER_LENGTH);
  header.set(MAGIC, 0);
  header[5] = VERSION;
  header[6] = FLAG_COMPRESSED;
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128, additionalData: header }, await key(), new Uint8Array(compressed)));
  const out = new Uint8Array(HEADER_LENGTH + IV_LENGTH + ct.length);
  out.set(header, 0);
  out.set(iv, HEADER_LENGTH);
  out.set(ct, HEADER_LENGTH + IV_LENGTH);
  return out;
}

/** Decrypt a .wbworld file. Throws a readable Error when the file is damaged or not a world. */
export async function importWbworld(buf: Uint8Array): Promise<WbworldPayload> {
  if (buf.length > MAX_BYTES) throw new Error("This file is too large to be a world file.");
  if (!isWbworld(buf)) throw new Error("This is not a .wbworld file (or it was made by a newer version).");
  const flags = buf[6];
  // Copies (not views) so each one owns an ArrayBuffer, as WebCrypto requires.
  const iv = new Uint8Array(buf.subarray(HEADER_LENGTH, HEADER_LENGTH + IV_LENGTH));
  const body = new Uint8Array(buf.subarray(HEADER_LENGTH + IV_LENGTH));
  const header = new Uint8Array(buf.subarray(0, HEADER_LENGTH));
  let plain: Uint8Array;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, tagLength: 128, additionalData: header }, await key(), body));
  } catch {
    throw new Error("This world file is damaged or was altered.");
  }
  const { inflateRaw } = await pako();
  const json = flags & FLAG_COMPRESSED ? inflateRaw(plain) : plain;
  const payload = JSON.parse(new TextDecoder().decode(json)) as WbworldPayload;
  if (payload?.format !== "wbworld" || !payload.studioState) throw new Error("This world file is empty or unreadable.");
  payload.studioState = normalizeWorld(payload.studioState);
  return payload;
}

export function downloadBlob(buf: Uint8Array, filename: string): void {
  const url = URL.createObjectURL(new Blob([buf as BlobPart], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
