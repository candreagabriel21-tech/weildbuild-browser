# WeildBuild v13.11 — What's New

This update fixes the three bugs you reported: the missing baseplate, banned
players seeing "Session expired", and servers not working.

---

## 1. The baseplate always spawns when you open the studio

**The bug:** whatever was left in the studio's memory from your LAST session
stayed there after you left. If that scene had no baseplate (you deleted it
while testing, or you had opened a published game with Edit), then every time
you opened the studio afterwards it showed that leftover scene — no baseplate,
no fresh start — because the studio only builds the default map when its
memory is completely empty.

**The fix:** every NORMAL studio session now starts from the fresh default
map (baseplate + spawn + character) — the same thing the exit dialog always
promised ("your changes will be lost"). Delete the baseplate, exit, reopen:
it's back. Edit a published game, exit, reopen: fresh baseplate. Test Play
still returns you to your work-in-progress exactly as before — only leaving
the studio resets the scene.

## 2. Banned players see WHY they're banned

**The bug:** the server correctly blocked banned logins, but sent the block
with a status code the client interpreted as "stale session" — so instead of
the ban message you got **"Session expired. Please log in again."** (Wrong
passwords showed the same confusing message.)

**The fix (two parts):**
- Server v1.4.2 sends banned logins with the right status code, so the login
  screen now shows **"Account is banned: *reason*"** — this part alone fixes
  it for every already-released client.
- Client v13.11 also surfaces real login errors (wrong password now shows
  "Invalid username or password" instead of "Session expired").

## 3. Servers not working — the real cause, found and fixed

**Diagnosis (from your live deployment):** your game hosts are healthy and
awake — but they were trying to register with **the wrong Main Server URL**.
They pointed at `weildbuild-main.onrender.com` (a dead service that answers
404 to everything) instead of your real Main Server
`weildbuild-server.onrender.com`. Registration retried every 15 seconds
forever, never landed in the right database, and every game join answered
"No game servers are currently online".

**What v1.4.2 does about it:**
- **The join error now names the exact fix** — when no game host is
  registered, the message tells you to set `MAIN_SERVER_URL` on the game
  host services to the real Main Server URL (and make `INTERNAL_TOKEN`
  match). The client shows this message in a toast.
- **One-command health checks:** `curl https://<gamehost>/health` now shows
  `registered: true/false`, the `mainUrl` it's using, and the last
  registration error — a wrong URL is visible in seconds, no log diving.
  The Main Server's `/health` also reports how many hosts are registered.
- **Self-healing:** game hosts re-register automatically every 5 minutes,
  and if the registry is ever wiped, the next heartbeat brings the host
  right back.
- **Client:** during a cold start the status honestly says "waking server…"
  instead of flashing "server offline" on the first hiccup, and reconnect
  attempts last long enough for a waking server.

**⚠️ One thing YOU need to do on Render (2 minutes):** on both game host
services (`weildbuild-gamehost-1` and `-2`), set
`MAIN_SERVER_URL=https://weildbuild-server.onrender.com` (your REAL main),
make sure `INTERNAL_TOKEN` matches the Main Server's value, and restart
them. Then check `curl https://weildbuild-gamehost-1.onrender.com/health`
— it should say `"registered": true`. After that, game joins work.
