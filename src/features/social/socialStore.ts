// WeildBuild client, feature: social (friends store).
// Relationship lists for the signed-in user plus the actions that change them. The server
// pushes `social:update` after EVERY change (made by either side); applying it here is what
// makes an unfriend, decline, cancel or block appear on the other person's screen at once.

import { create } from "zustand";
import { api } from "@/platform/api";
import { reportError } from "@/platform/errors";
import { realtime } from "@/platform/realtime";
import { useAuth } from "@/features/auth/authStore";

export interface Relationship {
  friends: string[];
  friend_requests: string[];
  sent_requests: string[];
  blocked_users: string[];
}

export interface SocialUpdate {
  kind: "request" | "cancel" | "accept" | "decline" | "remove" | "block" | "unblock";
  other: string;
  autoAccepted?: boolean;
  relationship: Relationship;
}

export interface PlayerSearchResult {
  username: string;
  description: string;
  avatar: Record<string, unknown>;
  created: string;
  admin_role: string;
  user_key: string | null;
}

type FriendAction = "request" | "cancel" | "accept" | "decline" | "remove" | "block" | "unblock";

interface SocialState extends Relationship {
  loaded: boolean;
  presence: Record<string, boolean>;
  busy: string | null;
  /** Last change received, for views that show a confirmation. */
  lastChange: SocialUpdate | null;
  load(): Promise<void>;
  /** Run one friend action. Returns the server's error message or null on success. */
  act(action: FriendAction, other: string): Promise<string | null>;
  search(query: string): Promise<PlayerSearchResult[]>;
  apply(update: SocialUpdate): void;
}

function empty(): Relationship {
  return { friends: [], friend_requests: [], sent_requests: [], blocked_users: [] };
}

export const useSocial = create<SocialState>((set, get) => ({
  ...empty(),
  loaded: false,
  presence: {},
  busy: null,
  lastChange: null,
  load: async () => {
    const user = useAuth.getState().user;
    if (!user || user.is_guest) {
      set({ ...empty(), loaded: true });
      return;
    }
    try {
      const r = await api.request<Relationship>("/friends", { method: "GET" });
      set({ ...r, loaded: true });
    } catch (e) {
      reportError("social.load", e, "Could not load your friends");
    }
  },
  act: async (action, other) => {
    set({ busy: `${action}:${other}` });
    try {
      const body: Record<string, unknown> = { action };
      if (action === "request" || action === "cancel") body.to = other;
      else if (action === "accept" || action === "decline") body.from = other;
      else if (action === "remove") body.friend = other;
      else body.target = other;
      const r = await api.request<{ success: boolean; relationship?: Relationship }>("/friends", { method: "POST", body });
      // Apply locally at once; the server's push for our own sockets confirms it.
      if (r.relationship) set({ ...r.relationship, lastChange: { kind: action, other, relationship: r.relationship } });
      return null;
    } catch (e) {
      // Validation answers (400/403/404) are shown inline by the view; only real failures toast.
      const status = e && typeof e === "object" && "status" in e ? (e as { status: number }).status : 0;
      if (status === 0 || status >= 500) reportError("social.act", e, "Could not update friends");
      return e instanceof Error ? e.message : "That did not work.";
    } finally {
      set({ busy: null });
    }
  },
  search: async (query) => {
    try {
      return await api.request<PlayerSearchResult[]>(`/friends?search=${encodeURIComponent(query)}`);
    } catch (e) {
      reportError("social.search", e, "Search failed");
      return [];
    }
  },
  apply: (update) => {
    const me = useAuth.getState().user?.username;
    if (!me) return;
    // The push carries our own fresh relationship; only our own user object changes too.
    set({ ...update.relationship, lastChange: update });
    const auth = useAuth.getState();
    if (auth.user) {
      auth.setUser({ ...auth.user, friends: update.relationship.friends, friend_requests: update.relationship.friend_requests, sent_requests: update.relationship.sent_requests, blocked_users: update.relationship.blocked_users });
    }
  },
}));

/** Wire server pushes into the store. Call once from the shell. */
export function bindSocialToRealtime(): () => void {
  const offSocial = realtime.on("social:update", (p) => useSocial.getState().apply(p as SocialUpdate));
  const offPresence = realtime.on("presence", (p) => {
    const { username, online } = p as { username: string; online: boolean };
    useSocial.setState((s) => ({ presence: { ...s.presence, [username]: online } }));
  });
  return () => {
    offSocial();
    offPresence();
  };
}
