# What's New — r12 (client) + Server v1.11.0

This release combines the **Votes page**, **Guest mode**, **game filters**, **.wbworld world files** with a fresh batch of refinements: the repositioned guest button, 20 WeBuy starting currency, automatic pink Welcome Letters, and announcement kinds.

> **Server pairing:** this client needs **server v1.11.0** for the Votes page, Welcome Letters and announcement kinds. On older servers everything else works; the Votes page shows "Could not load ideas" until the server is updated.

---

## 1. Guest mode — "Continue as Guest" (repositioned!)

The big green **Continue as Guest** button now lives **right below the "Let's start building!" line** at the top of the login/sign-up card (it used to sit at the bottom, where it stretched the card). The account form follows under an "or use an account" divider.

- No account needed — you get a random name like `Guest7531` and land straight in the app.
- Guests can: build anything in the **Studio**, play games (solo — multiplayer needs an account), browse the lobby, shop and ideas.
- Guests can't (friendly sign-up prompt instead of an error): publish/save games, buy items, use friends & chat, post/vote ideas.
- The session survives page refreshes, and the top bar always shows a **"Playing as guest"** chip + **Sign Up** button that opens the register form directly.
- Signing up or logging in from a guest session converts you to a real player automatically.

## 2. Starting currency: 20 WeBuy

New accounts now start with **20 WeBuy** (was 100) — matching the Welcome Letter's text.

## 3. Automatic pink Welcome Letter

Every new account instantly receives a **pink Welcome Letter** (instead of the orange WeildBuild Update stationery):

> **Welcome to WeildBuild!**
> Hello, (user)! Welcome to WeildBuild! Here's 20 WeBuy to get you started! Unlock new Badges to earn more and spend them in the Shop or other things! Have fun!

It pops as a pink toast right after registration, opens as the pink letter when clicked, and a permanent copy stays in the notification inbox (pink row, "Welcome Letter" eyebrow).

## 4. More announcement kinds (top admin)

The Announcements card in the Admin panel now starts with a **Kind of letter** picker:

- **WeildBuild Update** (the classic default)
- **Announcement**
- **Admin Message**
- **Message**
- **Custom...** — type any kind you want (e.g. "Party Invite" for one specific player)

The kind appears as the eyebrow line on the letter, on the toast, and on the inbox row. Everything else about announcements (recipients, preview, instant delivery) is unchanged.

## 5. The Votes page — ideas + votes + admin controls

A new **Votes** item in the sidebar (between Friends and Settings). Players post feature ideas and upvote the ones they want most.

**For players:**
- **Share an Idea** — title (3-100 chars) + optional description (500 chars); up to 5 ideas per account.
- **Vote button** on every idea card — click to upvote, click again to take it back.
- **"Search Idea..."** search bar — find ideas by title or description.
- Filter chips (All / Open / Approved / Considering / Not Approved / Already Planned) and sorting (Most Votes / Newest).

**For admins** (on every idea card):
- **Status buttons**: Open · Approved · Considering · Not Approved · Already Planned — each shows as a colored badge on the card.
- **Close date**: pick a date & time after which **nobody can vote anymore** (enforced by the server). Cards show "Voting closes ..." before and "Voting closed" (with a lock) after. **Reopen Voting** clears it.
- **Remove** — delete an idea and its votes entirely.

## 6. Game filters (lobby)

Above the game grid: quick filter chips — **All Games · My Games · Multiplayer · Singleplayer** — plus a new **Recently Updated** sort option. Search now also matches creators. When any filter/search/sort is active, all matching games are listed (the plain view keeps the top-8 "Featured Games").

## 7. .wbworld world files (studio)

The File tab's **Save**/**Load** buttons are now **Export**/**Import**:

- **Export** downloads `<world-name>.wbworld` — the full studio state (objects, terrain, water, trees, WeildCode rules/variables, physics, world settings) in the official WBWORLD container format.
- **Import** loads a `.wbworld` file back into the editor 1:1. Legacy `.json` project files from older versions still import fine.

## Technical notes

- **Client** stays at game version 1.0.0 (r12 build). **Server** goes 1.9.0 → **v1.11.0** (new `ideas` + `idea_votes` tables and a `kind` column on notifications — all added automatically by the boot-time schema sync).
- Server hardening: the boot-time `prisma db push` now prefers the repo's own prisma binary over `npx` (some environments fetch a random remote prisma and the schema sync fails).
- Guests joining a multiplayer game get a clear "Playing solo" note instead of a join error.
