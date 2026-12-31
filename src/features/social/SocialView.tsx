"use client";
// WeildBuild client, feature: social (view). Tabs: Profile, Friends, Requests, Find, Blocked.
// Every action calls the store; the server's push then confirms it on both sides at once.

import { useEffect, useState } from "react";
import { useSocial, type PlayerSearchResult } from "./socialStore";
import { useAuth } from "@/features/auth/authStore";
import { Card, Button, Input, Tag, Empty, IconButton, Dialog } from "@/features/shared/ui";
import { useSettings } from "@/features/settings/settingsStore";
import { useGames } from "@/features/lobby/gamesStore";
import { CharacterPreview } from "@/features/shared/Character";

type Tab = "profile" | "friends" | "requests" | "find" | "blocked";

function PlayerRow({ username, children }: { username: string; children?: React.ReactNode }) {
  const presence = useSocial((s) => s.presence[username]);
  return (
    <div className="flex items-center gap-2 border-b py-2 last:border-b-0" style={{ borderColor: "var(--wb-border-subtle)" }}>
      <div className="h-8 w-8 overflow-hidden" style={{ background: "var(--wb-avatar-bg)" }}>
        <CharacterPreview avatar={null} height={32} rotate={false} />
      </div>
      <div className="flex-1">
        <div className="text-[13px] font-bold">{username}</div>
        <div className="text-[11px]" style={{ color: presence ? "var(--wb-green)" : "var(--wb-text-muted)" }}>{presence ? "Online" : "Offline"}</div>
      </div>
      <div className="flex gap-1">{children}</div>
    </div>
  );
}

export function SocialView() {
  const user = useAuth((s) => s.user);
  const social = useSocial();
  const [tab, setTab] = useState<Tab>("profile");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PlayerSearchResult[] | null>(null);
  const [description, setDescription] = useState(user?.description || "");
  const [profile, setProfile] = useState<PlayerSearchResult | null>(null);
  const saveAccount = useSettings((s) => s.saveAccount);
  const myGames = useGames((s) => s.games.filter((g) => g.creator === user?.username).length);

  useEffect(() => {
    if (!social.loaded && user && !user.is_guest) void social.load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (action: "request" | "cancel" | "accept" | "decline" | "remove" | "block" | "unblock", other: string) => {
    await social.act(action, other);
  };

  const search = async () => {
    if (!query.trim()) return setResults(null);
    setResults(await social.search(query.trim()));
  };

  const relation = (u: string): "me" | "friend" | "incoming" | "outgoing" | "blocked" | "none" => {
    if (u === user?.username) return "me";
    if (social.friends.includes(u)) return "friend";
    if (social.friend_requests.includes(u)) return "incoming";
    if (social.sent_requests.includes(u)) return "outgoing";
    if (social.blocked_users.includes(u)) return "blocked";
    return "none";
  };

  const busy = (k: string) => social.busy !== null && social.busy.endsWith(`:${k}`);

  if (user?.is_guest) {
    // Guests may look people up and open profiles; friendship actions need an account.
    return (
      <div className="flex flex-col gap-3">
        <Card title="Social">
          <div className="p-3 text-[13px]">Guests can search players and open profiles, but can&apos;t add friends. <b>Create a free account</b> to connect with people.</div>
        </Card>
        <Card title="Find players">
          <form className="flex gap-2 p-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Username" className="flex-1" />
            <Button type="submit" variant="blue">Search</Button>
          </form>
          <div className="p-2">
            {results === null ? <Empty>Type a username to search.</Empty> : results.length === 0 ? <Empty>Nobody found.</Empty> : results.map((r) => (
              <PlayerRow key={r.username} username={r.username}>
                <Button variant="gray" className="!py-[2px] !text-[11px]" onClick={() => setProfile(r)}>Profile</Button>
              </PlayerRow>
            ))}
          </div>
        </Card>
        {profile && (
          <Dialog title={profile.username} onClose={() => setProfile(null)} width={380}>
            <div className="flex justify-center"><div className="w-[160px]"><CharacterPreview avatar={profile.avatar} height={180} /></div></div>
            <div className="mt-2 text-center text-[12px]" style={{ color: "var(--wb-text-muted)" }}>{profile.description || "No description yet."}</div>
            <div className="mt-3 flex justify-end"><Button variant="gray" onClick={() => setProfile(null)}>Close</Button></div>
          </Dialog>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="wb-tabs grid grid-cols-5">
        {(["profile", "friends", "requests", "find", "blocked"] as Tab[]).map((t) => (
          <button key={t} type="button" className={`wb-nav-btn ${tab === t ? "wb-active" : ""}`} onClick={() => setTab(t)}>
            {t === "profile" ? "Profile" : t === "friends" ? `Friends (${social.friends.length})` : t === "requests" ? `Requests (${social.friend_requests.length + social.sent_requests.length})` : t === "find" ? "Find" : `Blocked (${social.blocked_users.length})`}
          </button>
        ))}
      </div>

      {tab === "profile" && user && (
        <div className="grid gap-3 md:grid-cols-[260px_1fr]">
          <Card>
            <div className="p-2">
              <CharacterPreview avatar={user.avatar} height={260} />
            </div>
          </Card>
          <div className="flex flex-col gap-3">
            <Card title={user.username} actions={<Tag tone="green">Online</Tag>}>
              <div className="flex flex-col gap-2 p-2">
                <textarea className="wb-input" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Tell others about you…" />
                <div className="flex justify-end">
                  <Button variant="blue" className="!py-[3px]" onClick={() => void saveAccount({ description })}>
                    Save description
                  </Button>
                </div>
              </div>
            </Card>
            <div className="grid grid-cols-3 gap-3">
              <Card title="Games"><div className="p-2 text-center text-[20px] font-bold">{myGames}</div></Card>
              <Card title="Items"><div className="p-2 text-center text-[20px] font-bold">{user.items_owned.length}</div></Card>
              <Card title="Friends"><div className="p-2 text-center text-[20px] font-bold">{social.friends.length}</div></Card>
            </div>
            <Card title="Account Info">
              <dl className="grid grid-cols-[120px_1fr] gap-y-1 p-2 text-[12px]">
                <dt className="font-bold">Joined</dt><dd>{new Date(user.created).toLocaleDateString()}</dd>
                <dt className="font-bold">Role</dt><dd>{user.admin_role === "none" ? "Builder" : user.admin_role === "admin" ? "Admin" : "Top Admin"}</dd>
                <dt className="font-bold">Profile</dt><dd>{user.profile_visible ? "Visible to everyone" : "Hidden"}</dd>
              </dl>
            </Card>
          </div>
        </div>
      )}

      {tab === "friends" && (
        <Card title="Your friends">
          <div className="p-2">
            {social.friends.length === 0 ? <Empty>No friends yet. Use Find to search for players.</Empty> : social.friends.map((f) => (
              <PlayerRow key={f} username={f}>
                <IconButton label="View profile" onClick={() => setProfile({ username: f, description: "", avatar: {}, created: "", admin_role: "none", user_key: null })}>👁</IconButton>
                <Button variant="salmon" className="!py-[2px] !text-[11px]" disabled={busy(f)} onClick={() => void run("remove", f)}>Unfriend</Button>
              </PlayerRow>
            ))}
          </div>
        </Card>
      )}

      {tab === "requests" && (
        <div className="grid gap-3 md:grid-cols-2">
          <Card title={`Incoming (${social.friend_requests.length})`}>
            <div className="p-2">
              {social.friend_requests.length === 0 ? <Empty>No incoming requests.</Empty> : social.friend_requests.map((f) => (
                <PlayerRow key={f} username={f}>
                  <Button variant="green" className="!py-[2px] !text-[11px]" disabled={busy(f)} onClick={() => void run("accept", f)}>Accept</Button>
                  <Button variant="gray" className="!py-[2px] !text-[11px]" disabled={busy(f)} onClick={() => void run("decline", f)}>Decline</Button>
                </PlayerRow>
              ))}
            </div>
          </Card>
          <Card title={`Sent (${social.sent_requests.length})`}>
            <div className="p-2">
              {social.sent_requests.length === 0 ? <Empty>No outgoing requests.</Empty> : social.sent_requests.map((f) => (
                <PlayerRow key={f} username={f}>
                  <Button variant="gray" className="!py-[2px] !text-[11px]" disabled={busy(f)} onClick={() => void run("cancel", f)}>Cancel</Button>
                </PlayerRow>
              ))}
            </div>
          </Card>
        </div>
      )}

      {tab === "find" && (
        <Card title="Find players">
          <form className="flex gap-2 p-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Username" className="flex-1" />
            <Button type="submit" variant="blue">Search</Button>
          </form>
          <div className="p-2">
            {results === null ? <Empty>Type a username to search.</Empty> : results.length === 0 ? <Empty>Nobody found.</Empty> : results.map((r) => {
              const rel = relation(r.username);
              return (
                <PlayerRow key={r.username} username={r.username}>
                  {rel === "me" && <Tag>You</Tag>}
                  {rel === "friend" && <Tag tone="green">Friends</Tag>}
                  {rel === "blocked" && <Tag tone="red">Blocked</Tag>}
                  {rel === "incoming" && <Button variant="green" className="!py-[2px] !text-[11px]" onClick={() => void run("accept", r.username)}>Accept</Button>}
                  {rel === "incoming" && <Button variant="gray" className="!py-[2px] !text-[11px]" onClick={() => void run("decline", r.username)}>Decline</Button>}
                  {rel === "outgoing" && <Button variant="gray" className="!py-[2px] !text-[11px]" onClick={() => void run("cancel", r.username)}>Cancel</Button>}
                  {rel === "none" && <Button variant="blue" className="!py-[2px] !text-[11px]" onClick={() => void run("request", r.username)}>Add</Button>}
                  {rel !== "me" && rel !== "blocked" && <IconButton label="Block" onClick={() => void run("block", r.username)}>⛔</IconButton>}
                </PlayerRow>
              );
            })}
          </div>
        </Card>
      )}

      {tab === "blocked" && (
        <Card title="Blocked players">
          <div className="p-2">
            {social.blocked_users.length === 0 ? <Empty>You have blocked nobody.</Empty> : social.blocked_users.map((b) => (
              <PlayerRow key={b} username={b}>
                <Button variant="gray" className="!py-[2px] !text-[11px]" onClick={() => void run("unblock", b)}>Unblock</Button>
              </PlayerRow>
            ))}
          </div>
        </Card>
      )}

      {profile && (
        <Dialog title={profile.username} onClose={() => setProfile(null)} width={380}>
          <div className="flex justify-center"><div className="w-[160px]"><CharacterPreview avatar={profile.avatar} height={180} /></div></div>
          <div className="mt-2 text-center text-[12px]" style={{ color: "var(--wb-text-muted)" }}>{profile.description || "No description yet."}</div>
          <div className="mt-3 flex justify-end gap-2">
            {relation(profile.username) === "friend" && <Button variant="salmon" onClick={() => { void run("remove", profile.username); setProfile(null); }}>Unfriend</Button>}
            {relation(profile.username) === "incoming" && <Button variant="green" onClick={() => { void run("accept", profile.username); setProfile(null); }}>Accept</Button>}
            {relation(profile.username) === "outgoing" && <Button variant="gray" onClick={() => { void run("cancel", profile.username); setProfile(null); }}>Cancel request</Button>}
            {relation(profile.username) === "none" && <Button variant="blue" onClick={() => { void run("request", profile.username); setProfile(null); }}>Add friend</Button>}
            <Button variant="gray" onClick={() => setProfile(null)}>Close</Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
