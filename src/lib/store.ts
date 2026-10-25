import { create } from "zustand";
import { API_URL } from "./server-config";
import { classifyConnectionError, notifyConnectionFailure } from "./connection";
import { dispatchModeration, checkBanStatus } from "./moderation";
import { dispatchAppNotification } from "./notifications";

// ==================== TYPES ====================
export interface AvatarData {
  skin: string;
  face: string;
  shirt: string | null;
  left_leg: string | null;
  right_leg: string | null;
}

export interface VisualSettings {
  dark_mode: boolean;
  ui_scale: number;
  animations: boolean;
  reduce_motion: boolean;
  sidebar_position?: 'left' | 'right';
}

export interface UserData {
  username: string;
  avatar: AvatarData;
  webuy: number;
  items_owned: string[];
  friends: string[];
  friend_requests: string[];
  /**
   * 1.0.1: usernames I have OUTGOING friend requests to (server v1.4.5+).
   * friend_requests above = INCOMING (people who sent me one). The two were
   * previously conflated in the UI, which made a received request look like
   * one I had sent. Undefined on older servers - the UI falls back to
   * checking the target's public friend_requests list.
   */
  sent_requests?: string[];
  description: string;
  admin_role: string;
  banned: { is_banned: boolean; reason: string };
  created: string;
  last_login: string;
  notifications: string[];
  profile_visible?: boolean;
  notify_friends?: boolean;
  notify_purchases?: boolean;
  notify_games?: boolean;
  /** v1.0: "Toast Messages" - master switch for the small pop-up toasts. */
  notify_toasts?: boolean;
  blocked_users?: string[];
  language?: string;
  visual_settings?: VisualSettings;
  /** Key-Protocol: Random 8-char key (e.g., "01gT476g"). Full Object Key is `USER-{user_key}`. */
  user_key?: string | null;
}

/**
 * Returns the user's full Object Key (e.g., "USER-01gT476g") based on their user_key.
 * Returns null if user_key is not set.
 */
export function getUserObjectKey(user: UserData | null | undefined): string | null {
  if (!user?.user_key) return null;
  return `USER-${user.user_key}`;
}

export interface ItemData {
  id: string;           // item_key like "FACE-1", "SHIRT-5"
  display_name: string; // "name" field from JSON
  item_type: "face" | "shirt" | "pants";
  price: number;
  description: string;
  creator: string;
  color: string;        // derived from ITEM_COLORS map
  date_created: string; // "year-day-month" format
  data?: string | null; // image path or base64
}

export interface GameData {
  id: string;
  name: string;
  description: string;
  creator: string;
  public: boolean;
  multiplayer: boolean;
  plays: number;
  created: string;
  last_update: string;
  /** 1.0.2: studio-view photo of the project captured by the studio at
   * save/publish time - the same 3/4 top-down angle the editor shows a
   * project at on load-in (JPEG data URL). Shown on lobby game cards;
   * undefined on older games -> classic console icon. */
  thumbnail?: string;
  primitives: PrimitiveData[];
  spawn_point: number[];
  sky_color_top: number[];
  sky_color_bottom: number[];
  baseplate_color: number[];
  baseplate_size: number;
  max_players: number;
  /**
   * Full editor state - the SINGLE source of truth for game play.
   *
   * When present, the GamePlayer loads this into the studio store and runs
   * the SAME engine the editor uses (physics, WeildCode rules, terrain,
   * sky, day/night, weather, bodyMovers, joints, effects - everything).
   *
   * When absent (legacy games saved before this fix), the GamePlayer
   * falls back to converting primitives via the legacy bridge.
   *
   * Type is `any` here to avoid a circular import between store.ts and
   * studio-project.ts. The actual type is StudioProjectState.
   */
  studioState?: any;
}

export interface PrimitiveData {
  id?: string;
  position: number[];
  size: number[];
  color: number[];
  rotation: number[];
  shape_type: "block" | "sphere" | "cylinder" | "wedge" | "corner_wedge" | "spawn_point"
    | "kill_brick" | "speed_pad" | "checkpoint" | "item_pickup" | "truss" | "ramp"
    | "lava" | "water" | "door" | "teleporter" | "npc" | "player";
  name?: string;
  anchored?: boolean;
  locked?: boolean;
  visible?: boolean;
  script?: string;
  material?: string;
  transparency?: number;
  reflectance?: number;
  player_hp?: number;
  player_walk_speed?: number;
  player_jump_force?: number;
}

export interface ChatMessage {
  id?: string;
  sender: string;
  content: string;
  receiver: string;
  timestamp?: string;
}

export interface NotificationData {
  id: string;
  type: "friend_request" | "friend_accepted" | "item_purchased" | "game_created" | "system" | "warning" | "banned" | "unbanned" | "announcement" | "admin_role" | "welcome";
  /** Optional headline (announcement + welcome letters use it as the subject). */
  title?: string;
  /** v1.0 r12: the letter's KIND — the eyebrow line above the title
   * ("WeildBuild Update", "Announcement", "Admin Message", "Message",
   * any custom kind, or "Welcome Letter"). Older servers: undefined. */
  kind?: string;
  message: string;
  from?: string;
  read: boolean;
  timestamp: string;
}

// ==================== IDEA DATA (r12: the Votes page) ====================
export interface IdeaData {
  id: string;
  title: string;
  description: string;
  creator: string;
  /** open | approved | considering | not_approved | already_planned */
  status: string;
  votes: number;
  /** ISO date-time after which voting is closed (null = open forever). */
  closesAt: string | null;
  /** Server-computed: has the close date already passed? */
  closed: boolean;
  createdAt: string;
  updatedAt: string;
  /** Did I upvote this idea? (false for guests / other people's views) */
  voted: boolean;
}

// ==================== VIEW TYPE ====================
export type View = "lobby" | "avatar" | "notifications" | "friends" | "shop" | "inventory" | "settings" | "profile" | "create" | "admin" | "votes";

// ==================== SECURE API FETCH ====================
// All requests go to the official WeildBuild Main Server (see
// server-config.ts - the URL is fixed, users cannot change it).
// The session ticket (JWT) is sent via the X-Session-Token header;
// the server also sets a cookie for browser clients.

// fetch() wrapper: turns network-level failures (the browser's raw
// "Failed to fetch") into a friendly error message and wakes up the
// connection pop-up so the player immediately sees what is wrong.
async function networkFetch(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    const name = (err as any)?.name || "";
    // Timeouts keep their original error so callers can handle them
    if (name === "AbortError" || name === "TimeoutError") throw err;
    notifyConnectionFailure(classifyConnectionError(err));
    throw new Error(
      "Could not reach the WeildBuild server. It might be sleeping or busy, or your internet might be down. Please try again in a moment."
    );
  }
}

export async function apiFetch(path: string, options?: RequestInit) {
  const isGet = !options?.method || options.method === "GET";
  const headers: Record<string, string> = {};
  if (!isGet) headers["Content-Type"] = "application/json";
  // Send the session ticket header (desktop app / cross-origin)
  const st = loadSessionToken();
  if (st) headers["X-Session-Token"] = st;
  const mergedHeaders = { ...headers, ...(options?.headers as Record<string, string> || {}) };

  const res = await networkFetch(`${API_URL}/api${path}`, {
    ...options,
    headers: mergedHeaders,
    credentials: "include", // cookies for browser clients
  });

  // Handle 401 Unauthorized - attempt automatic session recovery before giving up
  if (res.status === 401) {
    // v13.11: /auth POST failures must surface the SERVER's own error.
    // Session recovery makes no sense when the client is ESTABLISHING a
    // session (login/register/changePassword) — and the generic fallback
    // below ("Session expired. Please log in again.") was hiding the real
    // reason: banned players saw "Session expired" instead of "Account is
    // banned: <reason>", and even wrong passwords showed the same confusing
    // message. (Banned logins now also come back as 403 from server v1.4.2,
    // which older clients already display correctly — this covers the rest.)
    if (path === "/auth" && !isGet) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || "Login failed");
    }
    const isWriteOp = !isGet;
    if (isWriteOp) {
      // The session token might be stale (e.g. after password change on another device)
      // but the cookie might still be valid. Try to refresh the token once.
      try {
        const savedToken = loadSessionToken();
        const authHeaders: Record<string, string> = {};
        if (savedToken) authHeaders["X-Session-Token"] = savedToken;
        const sessionCheck = await networkFetch(`${API_URL}/api/auth`, { credentials: "include", headers: authHeaders });
        const sessionData = await sessionCheck.json();
        if (sessionData.authenticated && sessionData.username) {
          // Session cookie is valid! The X-Session-Token header might have been stale.
          // Retry the original request - the cookie will authenticate it this time.
          const retryRes = await networkFetch(`${API_URL}/api${path}`, {
            ...options,
            headers: mergedHeaders,
            credentials: "include",
          });
          if (retryRes.ok) return retryRes.json();
          if (retryRes.status !== 401) {
            // Different error on retry - handle normally
            if (retryRes.status === 429) {
              const body = await retryRes.json().catch(() => ({}));
              throw new Error(body.error || "Too many requests. Please slow down.");
            }
            if (retryRes.status === 403) {
              const body = await retryRes.json().catch(() => ({}));
              throw new Error(body.error || "You don't have permission to do that.");
            }
            const errorBody = await retryRes.json().catch(() => ({ error: `Request failed with status ${retryRes.status}` }));
            throw new Error(errorBody.error || `Request failed with status ${retryRes.status}`);
          }
          // Still 401 after retry - session is truly invalid
        }
      } catch (refreshErr: any) {
        // If the refresh attempt itself threw a non-session error, re-throw it
        if (refreshErr.message && !refreshErr.message.includes("Session expired") && !refreshErr.message.includes("Not authenticated")) {
          throw refreshErr;
        }
      }
      // Session recovery failed - user needs to log in again
      throw new Error("Session expired. Please log in again.");
    }
    // GET request returned 401 - just throw, don't auto-logout
    throw new Error("Not authenticated");
  }

  // Handle 429 Rate Limited
  if (res.status === 429) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || "Too many requests. Please slow down.");
  }

  // Handle 403 Forbidden
  if (res.status === 403) {
    const body = await res.json().catch(() => ({}));
    // v1.4.7: a banned login comes back as 403 with { banned: true, reason }.
    // Attach them to the error so the login flow can raise the BAN POP-UP
    // (same style as the no-internet one) instead of a little error line.
    const err = new Error(body.error || "You don't have permission to do that.");
    if (body.banned) {
      (err as any).banned = true;
      (err as any).banReason = body.reason || "No reason given";
    }
    throw err;
  }

  if (!res.ok) {
    const errorBody = await res.json().catch(() => ({ error: `Request failed with status ${res.status}` }));
    throw new Error(errorBody.error || `Request failed with status ${res.status}`);
  }

  return res.json();
}

// ==================== LOCAL PERSISTENCE HELPERS ====================
// Cache the full user object AND session token in localStorage so we can restore
// instantly on refresh, then verify with the server in the background.

function saveUserToLocal(user: UserData) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem("weildbuild_user", JSON.stringify(user));
  } catch {}
}

export function saveSessionToken(token: string) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem("weildbuild_session", token);
  } catch {}
}

export function loadSessionToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const t = localStorage.getItem("weildbuild_session");
    // Guard against stale tokens from the pre-migration system (64-hex opaque
    // tokens) - the new tickets are JWTs starting with "eyJ".
    if (t && !t.startsWith("eyJ")) return null;
    return t;
  } catch {
    return null;
  }
}

function clearSessionToken() {
  if (typeof window === "undefined") return;
  try { localStorage.removeItem("weildbuild_session"); } catch {}
}

function loadUserFromLocal(): UserData | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem("weildbuild_user");
    if (!raw) return null;
    // Handle both old format (plain username string) and new format (JSON user object)
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && parsed.username) return parsed as UserData;
    // Old format: just a username string - return null, will be re-fetched by refreshUser
    return null;
  } catch {
    // Could be a plain string (old format) that isn't valid JSON
    // e.g. localStorage had "WeildBuild" (just the username)
    // Return null - refreshUser will re-authenticate via the session cookie
    return null;
  }
}

function clearLocalUser() {
  if (typeof window === "undefined") return;
  try { localStorage.removeItem("weildbuild_user"); } catch {}
}

// ─── r12: GUEST SESSION (local only — no server account) ───
// "Continue as Guest" builds a session that lives entirely on this
// device: a random Guest#### name, the default look, and NO server
// calls that need an account. Guests can build in the studio, play
// games and browse the lobby/shop/ideas; saving, publishing, buying,
// friends, chat and voting ask them to create a free account instead.
const GUEST_STORAGE_KEY = "weildbuild_guest";

function saveGuestToLocal(name: string) {
  if (typeof window === "undefined") return;
  try { localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify({ username: name })); } catch {}
}

function loadGuestNameFromLocal(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return typeof parsed?.username === "string" && parsed.username.startsWith("Guest") ? parsed.username : null;
  } catch { return null; }
}

function clearLocalGuest() {
  if (typeof window === "undefined") return;
  try { localStorage.removeItem(GUEST_STORAGE_KEY); } catch {}
}

function makeGuestUser(name: string): UserData {
  const now = new Date().toISOString();
  return {
    username: name,
    avatar: { shirt: "SHIRT-1", left_leg: "PANTS-1", right_leg: "PANTS-1", face: "FACE-1", skin: "#f8ff6d" },
    webuy: 0,
    items_owned: [],
    friends: [],
    friend_requests: [],
    sent_requests: [],
    description: "",
    admin_role: "none",
    banned: { is_banned: false, reason: "" },
    created: now,
    last_login: now,
    notifications: [],
  };
}

// ==================== AUTH STORE ====================
interface AuthState {
  user: UserData | null;
  isLoggedIn: boolean;
  /** r12: the local guest session (null unless playing as a guest). */
  guestUser: UserData | null;
  /** True while the app runs on the local guest session. */
  isGuest: boolean;
  login: (username: string, password: string) => Promise<{ success: boolean; error?: string }>;
  register: (username: string, password: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  updateUser: (updates: Partial<UserData>) => Promise<void>;
  /** r12: enter the app without an account (local session). */
  continueAsGuest: () => void;
  /** r12: leave the guest session (back to the welcome screen). */
  exitGuest: () => void;
}

export const useAuth = create<AuthState>((set, get) => ({
  // Always start as logged out - we'll restore from localStorage in refreshUser()
  // This avoids hydration mismatches between server (no localStorage) and client
  user: null,
  isLoggedIn: false,
  guestUser: null,
  isGuest: false,

  // r12: enter the app as a guest — a local-only session with a random
  // Guest#### name. Survives page refreshes (stored locally) until the
  // guest exits or creates/logs into a real account.
  continueAsGuest: () => {
    const existing = loadGuestNameFromLocal();
    const name = existing || `Guest${Math.floor(1000 + Math.random() * 9000)}`;
    saveGuestToLocal(name);
    set({ guestUser: makeGuestUser(name), isGuest: true });
  },

  // r12: leave the guest session and forget the guest name.
  exitGuest: () => {
    clearLocalGuest();
    set({ guestUser: null, isGuest: false });
  },

  login: async (username, password) => {
    try {
      const result = await apiFetch("/auth", {
        method: "POST",
        body: JSON.stringify({ action: "login", username, password }),
      });
      if (result.success) {
        saveUserToLocal(result.user);
        if (result.sessionToken) saveSessionToken(result.sessionToken);
        clearLocalGuest(); // a guest logging in becomes a real player
        set({ user: result.user, isLoggedIn: true, guestUser: null, isGuest: false });
        return { success: true };
      }
      return { success: false, error: result.error };
    } catch (e: any) {
      // v1.4.7: banned login -> the full-screen BAN POP-UP (with the
      // reason), not a little red error line. It stays on screen until
      // the ban is lifted (the pop-up polls for that itself).
      if (e?.banned) {
        dispatchModeration({ kind: "banned", reason: e.banReason, username });
      }
      return { success: false, error: e.message || "Login failed" };
    }
  },

  register: async (username, password) => {
    try {
      const result = await apiFetch("/auth", {
        method: "POST",
        body: JSON.stringify({ action: "register", username, password }),
      });
      if (result.success) {
        saveUserToLocal(result.user);
        if (result.sessionToken) saveSessionToken(result.sessionToken);
        // A guest who just made an account is a real player now.
        clearLocalGuest();
        set({ user: result.user, isLoggedIn: true, guestUser: null, isGuest: false });
        // r12: pop the pink Welcome Letter right away (server v1.11+ also
        // puts a copy in the inbox — this toast is the instant greeting).
        const w = result.welcome;
        const welcome = w && typeof w.message === "string" ? w : {
          title: "Welcome to WeildBuild!",
          kind: "Welcome Letter",
          message: `Hello, ${username}! Welcome to WeildBuild! Here's 20 WeBuy to get you started! Unlock new Badges to earn more and spend them in the Shop or other things! Have fun!`,
          from: "WeildBuild Team",
        };
        dispatchAppNotification({
          kind: "welcome",
          title: welcome.title || "Welcome to WeildBuild!",
          body: "Tap to read your Welcome Letter.",
          from: welcome.from,
          letter: {
            title: welcome.title || "Welcome to WeildBuild!",
            message: welcome.message,
            from: welcome.from || "WeildBuild Team",
            kind: "Welcome Letter",
            timestamp: new Date().toISOString(),
          },
        });
        return { success: true };
      }
      return { success: false, error: result.error };
    } catch (e: any) {
      return { success: false, error: e.message || "Registration failed" };
    }
  },

  logout: async () => {
    // Call logout API to clear session server-side
    try {
      await apiFetch("/auth", {
        method: "POST",
        body: JSON.stringify({ action: "logout" }),
      });
    } catch (e) {
      console.warn('Logout API call failed - server session may still be active', e);
    }
    clearLocalUser();
    clearSessionToken();
    set({ user: null, isLoggedIn: false });
  },

  refreshUser: async () => {
    // STEP 1: Instantly restore from localStorage cache (avoids flash of logged-out state)
    const cachedUser = loadUserFromLocal();
    const savedToken = loadSessionToken();
    if (cachedUser) {
      set({ user: cachedUser, isLoggedIn: true });
    }

    // STEP 2: Verify session with the server
    // Always check even if we have cached data - the session might have been invalidated
    try {
      const authHeaders: Record<string, string> = {};
      if (savedToken) authHeaders["X-Session-Token"] = savedToken;
      const sessionCheck = await apiFetch("/auth", { headers: authHeaders });
      const sessionData = await sessionCheck;

      if (sessionData.authenticated && sessionData.username) {
        // Session is valid! Fetch fresh user data from server
        try {
          const user = await apiFetch(`/users?username=${sessionData.username}`);
          if (user.username) {
            saveUserToLocal(user);
            set({ user, isLoggedIn: true });
            return;
          }
        } catch {
          // Failed to fetch user data, but session IS valid - keep cached data
          if (cachedUser) {
            set({ user: cachedUser, isLoggedIn: true });
            return;
          }
        }
      }

      // 1.0.1 GHOST-LOGIN FIX: the server answered and said we are NOT
      // authenticated. The old code then "fell back" to fetching the user's
      // PUBLIC profile (/users?username=... needs no auth) and kept the UI
      // logged in as that user - with NO valid session. Every write action
      // (friend add/block/unfriend, messages, purchases...) then failed
      // with 401 and the failure was swallowed, which looked like "the
      // friend system is bugged". A definitive "not authenticated" answer
      // from the server now logs out cleanly instead.
      clearLocalUser();
      clearSessionToken();
      set({ user: null, isLoggedIn: false });

      // r12: no real session — but a guest session saved on this device
      // (someone who hit "Continue as Guest" and refreshed the page) stays
      // active until they exit it or log in for real.
      const guestName = loadGuestNameFromLocal();
      if (guestName) {
        set({ guestUser: makeGuestUser(guestName), isGuest: true });
        return;
      }

      // v1.4.7: was that a BAN? A banned player's sessions are deleted, so
      // from the app's point of view it looks like any expired session.
      // Check the public profile: if the account is banned, raise the ban
      // pop-up (with the reason) instead of quietly landing on the login
      // screen. Never blocks anyone on a network error.
      if (cachedUser?.username) {
        checkBanStatus(cachedUser.username).then((status) => {
          if (status.banned) {
            dispatchModeration({
              kind: "banned",
              reason: status.reason,
              username: cachedUser.username,
            });
          }
        }).catch(() => {});
      }
    } catch {
      // Network error (server unreachable) - don't clear session, keep
      // cached user data so the app stays usable offline. Writes will
      // surface visible errors instead of silently doing nothing.
      if (cachedUser) {
        set({ user: cachedUser, isLoggedIn: true });
      }
    }
  },

  updateUser: async (updates) => {
    const { user } = get();
    if (!user) return;
    try {
      const result = await apiFetch(`/users`, {
        method: "PUT",
        body: JSON.stringify({ username: user.username, ...updates }),
      });
      if (result.username) {
        saveUserToLocal(result);
        set({ user: result });
      }
    } catch (e: any) {
      throw e;
    }
  },
}));

// ==================== ITEMS STORE ====================
interface ItemsState {
  items: ItemData[];
  loading: boolean;
  itemsLoading: boolean;
  fetchItems: (type?: string) => Promise<void>;
  buyItem: (itemId: string) => Promise<{ success: boolean; error?: string }>;
}

export const useItems = create<ItemsState>((set, get) => ({
  items: [],
  loading: false,
  itemsLoading: false,

  fetchItems: async (type) => {
    if (get().itemsLoading) return; // Dedup: already fetching
    set({ loading: true, itemsLoading: true });
    try {
      const query = type ? `?type=${type}` : "";
      const items = await apiFetch(`/items${query}`);
      set({ items: Array.isArray(items) ? items : [], loading: false, itemsLoading: false });
    } catch {
      set({ items: [], loading: false, itemsLoading: false });
    }
  },

  buyItem: async (itemId) => {
    const { user } = useAuth.getState();
    if (!user) return { success: false, error: "Not logged in" };
    try {
      const result = await apiFetch(`/items`, {
        method: "POST",
        body: JSON.stringify({ username: user.username, itemId }),
      });
      if (result.success) {
        // Update items list to reflect new ownership
        set({
          items: get().items.map(item =>
            item.id === itemId ? { ...item, owned: true } : item
          )
        });
        useAuth.setState({ user: result.user });
        saveUserToLocal(result.user);
        return { success: true };
      }
      return { success: false, error: result.error };
    } catch (e: any) {
      return { success: false, error: e.message || "Purchase failed" };
    }
  },
}));

// ==================== GAMES STORE ====================
interface GamesState {
  games: GameData[];
  currentGame: GameData | null;
  loading: boolean;
  gamesLoading: boolean;
  fetchGames: () => Promise<void>;
  fetchGame: (id: string) => Promise<void>;
  createGame: (game: Partial<GameData>) => Promise<GameData | null>;
  updateGame: (id: string, updates: Partial<GameData>) => Promise<GameData | null>;
  /** v13.9: permanently delete one of MY games (creator) or any game (admin). */
  deleteGame: (id: string) => Promise<{ success: boolean; error?: string }>;
}

export const useGames = create<GamesState>((set, get) => ({
  games: [],
  currentGame: null,
  loading: false,
  gamesLoading: false,

  fetchGames: async () => {
    if (get().gamesLoading) return; // Dedup: already fetching
    set({ loading: true, gamesLoading: true });
    try {
      const games = await apiFetch("/games");
      set({ games: Array.isArray(games) ? games : [], loading: false, gamesLoading: false });
    } catch {
      set({ games: [], loading: false, gamesLoading: false });
    }
  },

  fetchGame: async (id) => {
    set({ loading: true });
    try {
      const game = await apiFetch(`/games?id=${id}`);
      set({ currentGame: game.id ? game : null, loading: false });
    } catch {
      set({ currentGame: null, loading: false });
    }
  },

  createGame: async (gameData) => {
    try {
      const result = await apiFetch("/games", {
        method: "POST",
        body: JSON.stringify(gameData),
      });
      if (result.id) {
        set((s) => ({ games: [result, ...s.games] }));
        return result;
      }
      return null;
    } catch {
      return null;
    }
  },

  updateGame: async (id, updates) => {
    try {
      const result = await apiFetch(`/games`, {
        method: "PUT",
        body: JSON.stringify({ id, ...updates }),
      });
      if (result.id) {
        set((s) => ({
          games: s.games.map((g) => (g.id === id ? result : g)),
          currentGame: s.currentGame?.id === id ? result : s.currentGame,
        }));
        return result as GameData;
      }
      return null;
    } catch (e) {
      console.error("Failed to update game:", e);
      return null;
    }
  },

  deleteGame: async (id) => {
    try {
      await apiFetch(`/games?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      set((s) => ({
        games: s.games.filter((g) => g.id !== id),
        currentGame: s.currentGame?.id === id ? null : s.currentGame,
      }));
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message || "Failed to delete game" };
    }
  },
}));

// ==================== FRIENDS STORE ====================
interface FriendsState {
  friendRequests: string[];
  searchResults: Array<{ username: string; avatar?: AvatarData; webuy?: number; description?: string; created?: string }>;
  loading: boolean;
  fetchFriends: (username: string) => Promise<void>;
  sendRequest: (from: string, to: string) => Promise<{ success: boolean; error?: string }>;
  acceptRequest: (username: string, friend: string) => Promise<{ success: boolean; error?: string }>;
  declineRequest: (username: string, friend: string) => Promise<{ success: boolean; error?: string }>;
  removeFriend: (username: string, friend: string) => Promise<{ success: boolean; error?: string }>;
  blockUser: (username: string, target: string) => Promise<{ success: boolean; error?: string }>;
  unblockUser: (username: string, target: string) => Promise<{ success: boolean; error?: string }>;
  searchUsers: (query: string) => Promise<void>;
}

export const useFriends = create<FriendsState>((set) => ({
  friendRequests: [],
  searchResults: [],
  loading: false,

  fetchFriends: async (username) => {
    set({ loading: true });
    try {
      const result = await apiFetch(`/friends?username=${username}`);
      set({ friendRequests: result.friend_requests || [], loading: false });
    } catch {
      set({ loading: false });
    }
  },

  sendRequest: async (from, to) => {
    try {
      const result = await apiFetch("/friends", {
        method: "POST",
        body: JSON.stringify({ action: "request", from, to }),
      });
      return result;
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  acceptRequest: async (username, friend) => {
    try {
      const result = await apiFetch("/friends", {
        method: "POST",
        body: JSON.stringify({ action: "accept", username, friend }),
      });
      return result;
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  declineRequest: async (username, friend) => {
    try {
      const result = await apiFetch("/friends", {
        method: "POST",
        body: JSON.stringify({ action: "decline", username, friend }),
      });
      return result;
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  removeFriend: async (username, friend) => {
    try {
      const result = await apiFetch("/friends", {
        method: "POST",
        body: JSON.stringify({ action: "remove", username, friend }),
      });
      return result;
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  blockUser: async (username, target) => {
    try {
      const result = await apiFetch("/friends", {
        method: "POST",
        body: JSON.stringify({ action: "block", username, target }),
      });
      return result;
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  unblockUser: async (username, target) => {
    try {
      const result = await apiFetch("/friends", {
        method: "POST",
        body: JSON.stringify({ action: "unblock", username, target }),
      });
      return result;
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  },

  searchUsers: async (query) => {
    set({ loading: true });
    try {
      const result = await apiFetch(`/users?search=${encodeURIComponent(query)}`);
      set({ searchResults: Array.isArray(result) ? result : [], loading: false });
    } catch {
      set({ searchResults: [], loading: false });
    }
  },
}));

// ==================== NOTIFICATIONS STORE ====================
interface NotificationsState {
  notifications: NotificationData[];
  unreadCount: number;
  loading: boolean;
  fetchNotifications: (username: string) => Promise<void>;
  markRead: (username: string) => Promise<void>;
}

export const useNotifications = create<NotificationsState>((set) => ({
  notifications: [],
  unreadCount: 0,
  loading: false,

  fetchNotifications: async (username) => {
    set({ loading: true });
    try {
      const result = await apiFetch(`/notifications?username=${username}`);
      const notifs = Array.isArray(result) ? result : [];
      set({
        notifications: notifs,
        unreadCount: notifs.filter((n: NotificationData) => !n.read).length,
        loading: false,
      });
    } catch {
      set({ notifications: [], unreadCount: 0, loading: false });
    }
  },

  markRead: async (username) => {
    try {
      await apiFetch("/notifications", {
        method: "POST",
        body: JSON.stringify({ action: "markRead", username }),
      });
      set((s) => ({
        notifications: s.notifications.map((n) => ({ ...n, read: true })),
        unreadCount: 0,
      }));
    } catch {
      // Silently fail - non-critical operation
    }
  },
}));

// ==================== IDEAS STORE (r12: the Votes page) ====================
// Players post feature ideas and upvote each other's ideas; admins answer
// with a status (Approved / Considering / Not Approved / Already Planned)
// and may set a close date after which nobody can vote anymore. The list
// is PUBLIC — guests browse ideas and only get prompted to sign up when
// they try to post or vote.
interface IdeasState {
  ideas: IdeaData[];
  loading: boolean;
  error: string | null;
  fetchIdeas: () => Promise<void>;
  submitIdea: (title: string, description: string) => Promise<{ success: boolean; error?: string }>;
  voteIdea: (ideaId: string) => Promise<{ success: boolean; error?: string }>;
  /** Admin-only: set status and/or close date. */
  updateIdea: (ideaId: string, updates: { status?: string; closesAt?: string | null }) => Promise<{ success: boolean; error?: string }>;
  /** Admin-only: remove an idea (and its votes). */
  removeIdea: (ideaId: string) => Promise<{ success: boolean; error?: string }>;
}

export const useIdeas = create<IdeasState>((set, get) => ({
  ideas: [],
  loading: false,
  error: null,

  fetchIdeas: async () => {
    if (get().loading) return; // dedup
    set({ loading: true, error: null });
    try {
      const result = await apiFetch("/ideas");
      const ideas = Array.isArray(result) ? result : [];
      set({ ideas, loading: false });
    } catch (e: any) {
      set({ ideas: [], loading: false, error: e?.message || "Could not load ideas" });
    }
  },

  submitIdea: async (title, description) => {
    try {
      const result = await apiFetch("/ideas", {
        method: "POST",
        body: JSON.stringify({ title, description }),
      });
      if (result.id) {
        set({ ideas: [result, ...get().ideas] });
        return { success: true };
      }
      return { success: false, error: result.error || "Could not post the idea" };
    } catch (e: any) {
      return { success: false, error: e?.message || "Could not post the idea" };
    }
  },

  voteIdea: async (ideaId) => {
    try {
      const result = await apiFetch("/ideas/vote", {
        method: "POST",
        body: JSON.stringify({ ideaId }),
      });
      if (result.id) {
        // Swap the updated idea into the list, keeping the current order.
        set({ ideas: get().ideas.map((i) => (i.id === ideaId ? result : i)) });
        return { success: true };
      }
      return { success: false, error: result.error || "Could not vote" };
    } catch (e: any) {
      return { success: false, error: e?.message || "Could not vote" };
    }
  },

  updateIdea: async (ideaId, updates) => {
    try {
      const result = await apiFetch("/ideas", {
        method: "PATCH",
        body: JSON.stringify({ ideaId, ...updates }),
      });
      if (result.id) {
        set({ ideas: get().ideas.map((i) => (i.id === ideaId ? { ...i, ...result } : i)) });
        return { success: true };
      }
      return { success: false, error: result.error || "Could not update the idea" };
    } catch (e: any) {
      return { success: false, error: e?.message || "Could not update the idea" };
    }
  },

  removeIdea: async (ideaId) => {
    try {
      const result = await apiFetch("/ideas", {
        method: "DELETE",
        body: JSON.stringify({ ideaId }),
      });
      if (result.success) {
        set({ ideas: get().ideas.filter((i) => i.id !== ideaId) });
        return { success: true };
      }
      return { success: false, error: result.error || "Could not remove the idea" };
    } catch (e: any) {
      return { success: false, error: e?.message || "Could not remove the idea" };
    }
  },
}));
