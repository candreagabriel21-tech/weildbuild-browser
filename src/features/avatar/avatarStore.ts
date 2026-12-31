// WeildBuild client, feature: avatar (wardrobe store).
// The catalog comes from the server (items + face images); what the user wears is saved on
// their profile. Rendering uses the same colours the server knows (ITEM_COLORS mirror).

import { create } from "zustand";
import { api } from "@/platform/api";
import { reportError } from "@/platform/errors";
import { useAuth, type UserData } from "@/features/auth/authStore";

export interface Item {
  id: string;
  display_name: string;
  item_type: "face" | "shirt" | "pants";
  price: number;
  description: string;
  color: string;
  data: string | null;
}

export type AvatarData = NonNullable<UserData["avatar"]>;

/** Official colours for shirts and pants (kept in sync with the server's catalog). */
export const ITEM_COLORS: Record<string, string> = {
  "SHIRT-1": "#CC0000", "SHIRT-2": "#FF9B0F", "SHIRT-3": "#228B22", "SHIRT-4": "#6A0DAD", "SHIRT-5": "#FFD700",
  "SHIRT-6": "#191970", "SHIRT-7": "#FFB6C1", "SHIRT-8": "#006994", "SHIRT-9": "#706e6e",
  "PANTS-1": "#2196F3", "PANTS-2": "#0D1B2A", "PANTS-3": "#556B2F", "PANTS-4": "#FF6347", "PANTS-5": "#F5F5F5",
  "PANTS-6": "#7B2D8E", "PANTS-7": "#ffc430",
};

export const SKIN_TONES = ["#f8ff6d", "#f5f0e6", "#e8c39e", "#d4a574", "#b07b4f", "#7a4b2a", "#4a2c17", "#c9d9ff", "#ffd1dc", "#b8e3c5"];

export const DEFAULT_AVATAR: AvatarData = { skin: "#f8ff6d", face: "FACE-1", shirt: "SHIRT-1", left_leg: "PANTS-1", right_leg: "PANTS-1" };

/** Face images are static assets shipped with the client (public/items/faces). */
export function faceUrl(id: string | null | undefined): string | null {
  return id ? `/items/faces/${id}.png` : null;
}

export function itemColor(id: string | null | undefined, fallback = "#706e6e"): string {
  return (id && ITEM_COLORS[id]) || fallback;
}

interface AvatarState {
  items: Item[];
  loaded: boolean;
  draft: AvatarData;
  load(): Promise<void>;
  setDraft(patch: Partial<AvatarData>): void;
  resetDraft(): void;
  save(): Promise<string | null>;
}

export const useAvatar = create<AvatarState>((set, get) => ({
  items: [],
  loaded: false,
  draft: { ...DEFAULT_AVATAR },
  load: async () => {
    if (get().loaded) return;
    try {
      const items = await api.request<Item[]>("/items");
      set({ items, loaded: true });
      get().resetDraft();
    } catch (e) {
      reportError("avatar.load", e, "Could not load the wardrobe");
    }
  },
  setDraft: (patch) => set((s) => ({ draft: { ...s.draft, ...patch } })),
  resetDraft: () => {
    const user = useAuth.getState().user;
    set({ draft: { ...DEFAULT_AVATAR, ...(user?.avatar || {}) } });
  },
  save: async () => {
    try {
      const r = await api.request<{ user: UserData }>("/users", { method: "PUT", body: { avatar: get().draft } });
      useAuth.getState().setUser(r.user);
      return null;
    } catch (e) {
      reportError("avatar.save", e, "Could not save your avatar");
      return e instanceof Error ? e.message : "Could not save your avatar.";
    }
  },
}));
