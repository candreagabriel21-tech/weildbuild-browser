// WeildBuild client, API client.
// One function for every request. Failures become AppError with the server's code; connection
// problems, expired sessions and bans are routed to the right popup at once; everything else
// is a toast. Large bodies are gzipped when the browser supports it.

import { API_URL } from "./config";
import { AppError, usePlatform, reportError } from "./errors";
import { local } from "./storage";

export interface ApiOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  /** Overrides the stored session ticket (login/register replies, for example). */
  token?: string | null;
  timeoutMs?: number;
}

export class ApiClient {
  /** Disabled after the server said it cannot read gzipped bodies. */
  private gzipDisabled = false;
  private tokenOverride: string | null = null;

  currentToken(): string | null {
    return this.tokenOverride ?? local.loadSessionToken();
  }

  setToken(token: string | null): void {
    if (token === null) local.clearSessionToken();
    else local.saveSessionToken(token);
  }

  private async encode(body: unknown): Promise<[BodyInit, Record<string, string>]> {
    const json = JSON.stringify(body);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (!this.gzipDisabled && json.length >= 32_000 && typeof CompressionStream !== "undefined") {
      try {
        const stream = new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"));
        const buf = await new Response(stream).arrayBuffer();
        headers["content-encoding"] = "gzip";
        return [buf, headers];
      } catch {
        // fall through to plain JSON
      }
    }
    return [json, headers];
  }

  async request<T>(path: string, opts: ApiOptions = {}): Promise<T> {
    const method = opts.method || "GET";
    const token = opts.token === undefined ? this.currentToken() : opts.token;
    const headers: Record<string, string> = { accept: "application/json" };
    let body: BodyInit | undefined;
    if (opts.body !== undefined) {
      const [encoded, extra] = await this.encode(opts.body);
      body = encoded;
      Object.assign(headers, extra);
    }
    if (token) headers["x-session-token"] = token;

    let res: Response;
    try {
      res = await fetch(`${API_URL}/api${path}`, { method, headers, body, credentials: "include", signal: AbortSignal.timeout(opts.timeoutMs || 20_000) });
    } catch (e) {
      const err = new AppError("Could not reach the WeildBuild server. Check your internet connection.", "network_error");
      usePlatform.getState().setConnection("failed");
      throw err;
    }

    const json = await res.json().catch(() => null) as (Record<string, unknown> & { error?: string; code?: string }) | null;

    if (res.status === 400 && json?.code === "body_unreadable" && headers["content-encoding"] === "gzip") {
      // The server could not inflate the body: retry plain and stop gzipping.
      this.gzipDisabled = true;
      return this.request<T>(path, opts);
    }

    if (!res.ok) {
      const code = json?.code || (res.status === 401 ? "unauthorized" : res.status === 429 ? "rate_limited" : "http_error");
      const err = new AppError(json?.error || `Request failed (${res.status}).`, code, res.status, json || {});
      // A 401 anywhere except a login/register attempt means the ticket is no longer valid.
      if (res.status === 401 && token && !(path === "/auth" && method === "POST")) {
        usePlatform.getState().openPopup("sessionExpired");
      }
      if (err.isBanned) usePlatform.getState().openPopup("banned", { reason: json?.reason ?? json?.error ?? "" });
      if (res.status === 503 && code === "bridge_offline") {
        usePlatform.getState().openPopup("connection", { message: err.message, kind: "offline" });
      }
      throw err;
    }

    usePlatform.getState().setConnection("ok");
    return json as T;
  }

  /** Convenience wrapper that reports failures as toasts and returns null instead of throwing. */
  async tryRequest<T>(path: string, opts: ApiOptions = {}, title = "Request failed"): Promise<T | null> {
    try {
      return await this.request<T>(path, opts);
    } catch (e) {
      reportError(path, e, title);
      return null;
    }
  }
}

export const api = new ApiClient();

/** Plain fetch for non-API endpoints (/health, /version). */
export async function fetchJson<T>(path: string, timeoutMs = 10_000): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" } });
  if (!res.ok) throw new AppError(`Request failed (${res.status}).`, "http_error", res.status);
  return (await res.json()) as T;
}

export function setConnectionToken(token: string | null): void {
  api.setToken(token);
}
