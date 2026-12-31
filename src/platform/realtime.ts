// WeildBuild client, realtime connection.
// ONE Socket.IO connection per signed-in user. Reconnects by itself, re-authenticates after
// a token change, and lets features subscribe to typed server events. Everything the server
// pushes (social updates, invites, letters, moderation, room traffic) arrives through here.

import { io, type Socket } from "socket.io-client";
import { REALTIME_URL } from "./config";
import { usePlatform } from "./errors";

export type ClientEvent =
  | "ready"
  | "presence"
  | "social:update"
  | "game:invite"
  | "notification:new"
  | "notifications:changed"
  | "announcement:new"
  | "moderation:warning"
  | "moderation:banned"
  | "auth:revoked"
  | "room:joined"
  | "room:playerJoined"
  | "room:playerLeft"
  | "room:playerState"
  | "room:parts"
  | "room:op"
  | "room:chat"
  | "room:authority"
  | "room:closed"
  | "room:left"
  | "room:error";

type Handler = (payload: unknown) => void;

export interface RealtimeState {
  status: "disconnected" | "connecting" | "connected";
  username: string | null;
}

class Realtime {
  private socket: Socket | null = null;
  private token: string | null = null;
  private handlers = new Map<ClientEvent, Set<Handler>>();
  private anyHandlers = new Set<(event: ClientEvent, payload: unknown) => void>();
  private status: RealtimeState["status"] = "disconnected";

  on(event: ClientEvent, handler: Handler): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler);
    return () => set!.delete(handler);
  }

  /** Subscribe to every event (used by the diagnostics view and tests). */
  onAny(handler: (event: ClientEvent, payload: unknown) => void): () => void {
    this.anyHandlers.add(handler);
    return () => this.anyHandlers.delete(handler);
  }

  private emit(event: ClientEvent, payload: unknown): void {
    for (const h of this.handlers.get(event) || []) {
      try {
        h(payload);
      } catch (e) {
        usePlatform.getState().logError(`realtime:${event}`, e);
      }
    }
    for (const h of this.anyHandlers) h(event, payload);
  }

  getStatus(): RealtimeState["status"] {
    return this.status;
  }

  /** The server-side id of this connection (it changes on every reconnect). */
  get socketId(): string | null {
    return this.socket?.id ?? null;
  }

  /** Connect (or re-connect with a new ticket). No-op when already connected with the same ticket. */
  connect(token: string | null, username: string | null): void {
    if (!token) {
      this.disconnect();
      return;
    }
    if (this.socket && this.token === token && this.status !== "disconnected") return;
    this.disconnect();
    this.token = token;
    this.status = "connecting";
    const socket = io(REALTIME_URL, {
      auth: { token },
      transports: ["websocket"],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 5000,
      timeout: 20_000,
      forceNew: true,
    });
    this.socket = socket;
    socket.on("connect", () => {
      this.status = "connected";
    });
    socket.on("ready", (p: unknown) => {
      this.status = "connected";
      this.emit("ready", p);
    });
    socket.on("disconnect", () => {
      if (this.socket === socket) this.status = "disconnected";
    });
    socket.on("reconnect", () => {
      this.status = "connected";
    });
    socket.on("connect_error", (e: Error) => {
      if (this.socket !== socket) return;
      // An invalid ticket is final: tell the app instead of retrying forever.
      if (/session ticket/i.test(e.message)) {
        this.status = "disconnected";
        socket.disconnect();
        this.emit("auth:revoked", { username, reason: "invalid_ticket" });
      }
    });
    for (const event of [
      "presence", "social:update", "game:invite", "notification:new", "notifications:changed", "announcement:new",
      "moderation:warning", "moderation:banned", "auth:revoked", "room:joined", "room:playerJoined", "room:playerLeft",
      "room:playerState", "room:parts", "room:op", "room:chat", "room:authority", "room:closed", "room:left", "room:error",
    ] as ClientEvent[]) {
      socket.on(event, (p: unknown) => this.emit(event, p));
    }
    void username;
  }

  send(event: string, payload?: unknown): void {
    if (!this.socket || this.status !== "connected") return;
    this.socket.emit(event, payload);
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    this.token = null;
    this.status = "disconnected";
  }
}

export const realtime = new Realtime();
