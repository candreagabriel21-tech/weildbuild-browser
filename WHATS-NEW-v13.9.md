# WeildBuild v13.9 — What's New

This update is all about **managing your games like a real platform** — update
them whenever you want, delete the ones you don't need — plus a full **admin
moderation system** and a comfier jump.

---

## 1. Edit your published games (Inventory ▸ Games ▸ Edit)

Every game card in the **Inventory ▸ Games** tab now has an **Edit** button.
Click it and the Studio opens with that exact game loaded — every part, joint,
terrain, rule and setting, 1:1 — ready to repair or extend.

- The Publish dialog knows you're editing: it says **"Update Published Game"**,
  comes pre-filled with the game's real name, description and public setting,
  and the button reads **Update Game**.
- Publishing an update **overwrites the same game** — players keep the same
  game, the same play counter, no duplicate copies. Example: publish
  "baseplate", later fix a broken jump — press Edit, repair, Update, done.
- The classic Publish (from a fresh studio session) still creates a brand-new
  game like before. Leaving the studio ends the edit session.

## 2. Delete games permanently (Inventory ▸ Games ▸ Delete)

Next to Edit there's a **Delete** button. It asks for confirmation right on the
card ("Delete forever? This cannot be undone.") — confirm and the game is
removed from the platform for good. No accidental one-tap deletions.

## 3. The character jumps a little higher

Jump impulse was raised from 8.6 to 9.4 (apex ≈ 1.26 studs, about 19% higher).
Obby ledges and small walls are a bit friendlier now, without turning jumps
floaty. Everything else (walk speed, gravity, air control) is untouched.

## 4. Admin tab — ban / unban / warn players

If your account is an admin (`admin` or `top_admin`), a new **Admin** item
appears in the sidebar. It's a full moderation panel:

- **Search** every player account (or browse the 50 most recent).
- **Warn** a player — they receive an official warning in their Notifications
  (amber styling, unmistakable), and a warning counter shows on their row so
  other admins can see the history.
- **Ban** a player with a reason — every active session is killed instantly
  (they're logged out everywhere, mid-session) and their login is blocked with
  the reason shown, e.g. *"Account is banned: Repeated griefing."*
- **Unban** restores access and notifies the player.

Safety rails (enforced by the server, not just hidden buttons): you can't
moderate yourself, only the top admin can moderate other admins, bans require
a reason, and regular players never even see the Admin tab.

## 5. Server fixes shipped with this update (v1.2.0)

- **Game renames now stick.** A database quirk meant renaming a game never
  showed up in the lobby or profile — the old name shadowed the new one.
  Fixed, and existing games are cleaned up automatically on first update.
- New endpoints powering everything above: game delete (creator-or-admin
  permission, same as editing), admin player listing, and the moderation
  endpoint.

---

**For server owners:** this update needs the new server (v1.2.0) for Edit,
Delete and the Admin tab. Client-only improvements (higher jump) work on any
server. Full deployment steps are in the server package's DEPLOY.md.
