"use client";
// WeildBuild client, feature: admin (view). Players (warn / ban / unban / promote), reports,
// announcements, server status. Only shown to admins; every call is re-checked by the server.

import { useCallback, useEffect, useState } from "react";
import { api } from "@/platform/api";
import { useAuth } from "@/features/auth/authStore";
import { Card, Button, Input, Select, Textarea, Field, Tag, Loading, Empty, ErrorText } from "@/features/shared/ui";
import { usePlatform } from "@/platform/errors";

interface AdminUser {
  username: string;
  admin_role: string;
  banned: { is_banned: boolean; reason: string; until?: string };
  warnings: number;
  created: string;
  last_login: string;
}

interface Report {
  id: string;
  type: string;
  reporter: string;
  target_type: string;
  target_id: string;
  content: string;
  status: string;
  created_at: string;
}

const LETTER_TYPES = ["WeildBuild Update", "Announcement", "Notice", "Admin Message", "Important Message"];

export function AdminView() {
  const me = useAuth((s) => s.user);
  const toast = usePlatform((s) => s.toast);
  const [search, setSearch] = useState("");
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [reports, setReports] = useState<Report[] | null>(null);
  const [status, setStatus] = useState<Record<string, unknown> | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [warnMsg, setWarnMsg] = useState("");
  const [banReason, setBanReason] = useState("");
  const [banMinutes, setBanMinutes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [letter, setLetter] = useState({ category: LETTER_TYPES[0], title: "", message: "", to: "all", usernames: "" });
  const [preview, setPreview] = useState(false);

  const loadUsers = useCallback(async () => {
    try {
      setUsers(await api.request<AdminUser[]>(`/admin/users${search ? `?search=${encodeURIComponent(search)}` : ""}`));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load players");
    }
  }, [search]);

  const loadReports = useCallback(async () => {
    try {
      setReports(await api.request<Report[]>("/admin/reports"));
    } catch {
      setReports([]);
    }
  }, []);

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await api.request<Record<string, unknown>>("/admin/status"));
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
    void loadReports();
    void loadStatus();
  }, [loadUsers, loadReports, loadStatus]);

  const moderate = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.request("/admin/moderate", { method: "POST", body });
      toast("success", ok);
      await loadUsers();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const backup = async () => {
    const r = await api.tryRequest<{ file: string }>("/admin/backup", { method: "POST", body: {} }, "Backup failed");
    if (r) toast("success", "Backup written", r.file);
  };

  const sendLetter = async () => {
    setBusy(true);
    setError(null);
    try {
      const usernames = letter.to === "all" ? "all" : letter.usernames.split(/[\s,]+/).filter(Boolean);
      const r = await api.request<{ recipients: number }>("/admin/announce", { method: "POST", body: { title: letter.title, message: letter.message, category: letter.category, usernames } });
      toast("success", `Letter sent to ${r.recipients} player(s)`);
      setLetter({ ...letter, title: "", message: "" });
      setPreview(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  if (!me || me.admin_role === "none") {
    return (
      <Card title="Admin">
        <Empty>Admin access required.</Empty>
      </Card>
    );
  }
  const top = me.admin_role === "top_admin";

  return (
    <div className="flex flex-col gap-3">
      <Card title="Server status">
        {!status ? (
          <Loading />
        ) : (
          <dl className="grid grid-cols-[140px_1fr] gap-y-1 p-2 text-[12px]">
            <dt className="font-bold">Database</dt>
            <dd>{String(status.db)}</dd>
            <dt className="font-bold">Uptime</dt>
            <dd>{Math.floor(Number(status.uptimeSeconds) / 60)} min</dd>
            <dt className="font-bold">Rooms</dt>
            <dd>{JSON.stringify(status.rooms)}</dd>
            <dt className="font-bold">Sockets</dt>
            <dd>{String(status.sockets)}</dd>
            <dt className="font-bold">Cache</dt>
            <dd>{JSON.stringify(status.cache)}</dd>
          </dl>
        )}
        <div className="p-2">
          <Button variant="blue" className="!py-[2px] !text-[11px]" onClick={() => void backup()}>
            Back up database now
          </Button>
        </div>
      </Card>

      <Card title="Players">
        <form
          className="flex gap-2 p-2"
          onSubmit={(e) => {
            e.preventDefault();
            void loadUsers();
          }}
        >
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search username" className="flex-1" />
          <Button type="submit" variant="blue">
            Search
          </Button>
          <Button variant="gray" onClick={() => void loadUsers()}>
            Refresh
          </Button>
        </form>
        <div className="px-2">
          <ErrorText>{error}</ErrorText>
        </div>
        <div className="p-2">
          {!users ? (
            <Loading />
          ) : users.length === 0 ? (
            <Empty>Nobody found.</Empty>
          ) : (
            users.map((u) => (
              <div key={u.username} className="wb-card-2 mb-1 p-2">
                <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => setExpanded(expanded === u.username ? null : u.username)}>
                  <span className="flex-1 text-[13px] font-bold">{u.username}</span>
                  <Tag tone={u.admin_role === "top_admin" ? "yellow" : u.admin_role === "admin" ? "cyan" : "gray"}>{u.admin_role === "none" ? "player" : u.admin_role}</Tag>
                  {u.banned.is_banned && (
                    <Tag tone="red">
                      banned{u.banned.until ? ` until ${new Date(u.banned.until).toLocaleDateString()}` : ""}
                    </Tag>
                  )}
                  {u.warnings > 0 && (
                    <Tag tone="yellow">
                      {u.warnings} warning{u.warnings > 1 ? "s" : ""}
                    </Tag>
                  )}
                </button>
                {expanded === u.username && u.username !== me.username && (
                  <div className="mt-2 grid gap-2 md:grid-cols-2">
                    <Field label="Warn (message)">
                      <Textarea value={warnMsg} onChange={(e) => setWarnMsg(e.target.value)} />
                    </Field>
                    <div className="flex items-end">
                      <Button variant="yellow" disabled={busy || !warnMsg} onClick={() => void moderate({ action: "warn", username: u.username, message: warnMsg }, "Warning sent")}>
                        Warn
                      </Button>
                    </div>
                    <Field label="Ban reason">
                      <Input value={banReason} onChange={(e) => setBanReason(e.target.value)} />
                    </Field>
                    <div className="flex items-end gap-2">
                      <Input value={banMinutes} onChange={(e) => setBanMinutes(e.target.value)} placeholder="minutes (empty = permanent)" className="w-[180px]" />
                      <Button variant="red" disabled={busy || !banReason} onClick={() => void moderate({ action: "ban", username: u.username, reason: banReason, durationMinutes: banMinutes ? Number(banMinutes) : undefined }, "Player banned")}>
                        Ban
                      </Button>
                      {u.banned.is_banned && (
                        <Button variant="green" disabled={busy} onClick={() => void moderate({ action: "unban", username: u.username }, "Player unbanned")}>
                          Unban
                        </Button>
                      )}
                    </div>
                    {top && (
                      <div className="flex items-end gap-2">
                        {u.admin_role === "none" && (
                          <Button variant="cyan" disabled={busy} onClick={() => void moderate({ action: "make_admin", username: u.username }, "Promoted")}>
                            Make admin
                          </Button>
                        )}
                        {u.admin_role === "admin" && (
                          <Button variant="gray" disabled={busy} onClick={() => void moderate({ action: "remove_admin", username: u.username }, "Demoted")}>
                            Remove admin
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </Card>

      <Card title="Reports">
        <div className="p-2">
          {!reports ? (
            <Loading />
          ) : reports.length === 0 ? (
            <Empty>No reports.</Empty>
          ) : (
            reports.map((r) => (
              <div key={r.id} className="wb-card-2 mb-1 p-2 text-[12px]">
                <div>
                  <Tag tone={r.type === "bug" ? "yellow" : "red"}>{r.type}</Tag> <b>{r.reporter}</b> → {r.target_type} {r.target_id}
                  <span className="float-right" style={{ color: "var(--wb-text-muted)" }}>
                    {new Date(r.created_at).toLocaleString()}
                  </span>
                </div>
                <div className="mt-1 whitespace-pre-wrap">{r.content}</div>
              </div>
            ))
          )}
        </div>
      </Card>

      {top && (
        <Card title="Send an announcement letter">
          <div className="grid gap-2 p-2 md:grid-cols-2">
            <Field label="Type">
              <Input value={letter.category} onChange={(e) => setLetter({ ...letter, category: e.target.value })} list="wb-letter-types" />
              <datalist id="wb-letter-types">
                {LETTER_TYPES.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </Field>
            <Field label="To">
              <Select value={letter.to} onChange={(e) => setLetter({ ...letter, to: e.target.value })}>
                <option value="all">All players</option>
                <option value="list">A list of players</option>
              </Select>
            </Field>
            {letter.to === "list" && (
              <Field label="Usernames (comma separated)">
                <Input value={letter.usernames} onChange={(e) => setLetter({ ...letter, usernames: e.target.value })} />
              </Field>
            )}
            <Field label="Title">
              <Input value={letter.title} onChange={(e) => setLetter({ ...letter, title: e.target.value })} maxLength={100} />
            </Field>
            <Field label="Message">
              <Textarea value={letter.message} onChange={(e) => setLetter({ ...letter, message: e.target.value })} maxLength={2000} />
            </Field>
          </div>
          <div className="flex justify-end gap-2 p-2">
            <Button variant="gray" onClick={() => setPreview(true)} disabled={!letter.title || !letter.message}>
              Preview
            </Button>
            <Button variant="green" onClick={() => void sendLetter()} disabled={busy || !letter.title || !letter.message}>
              Send
            </Button>
          </div>
        </Card>
      )}

      {preview && (
        <Card title={letter.title} actions={<Button variant="gray" className="!py-[2px]" onClick={() => setPreview(false)}>Close</Button>}>
          <div className="p-2">
            <Tag tone="cyan">{letter.category}</Tag>
            <p className="mt-2 whitespace-pre-wrap text-[13px]">{letter.message}</p>
          </div>
        </Card>
      )}
    </div>
  );
}
