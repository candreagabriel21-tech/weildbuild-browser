# What's New in WeildBuild r10 (client build)

Game version stays **1.0.0** (this is a source update, not a version bump).
Works best with **server v1.9.0+**, but everything except announcements also
runs fine against older servers (features simply wait for the server).

## Shop

- "24K Golden Torso" is now **Gold Torso** ("Midas Touch oh no!", 5 WeBuy)
- "Dark Blue" is now **Navy Blue** ("Stay cool, stay classic.", 5 WeBuy)
- (Names/prices come from the server: they flip live the moment the v1.9.0
  server redeploys - no client update strictly needed for this part.)

## Notifications, fixed for real

- **No more pop-ups while you're already texting that person.** If the chat
  with someone is open, their new DMs just appear in the thread; the pop-up
  only fires when you're somewhere else (or in a game).
- **No more double pop-ups.** Friend requests used to pop twice (once from
  the live socket, once from the 20s heartbeat refresh). All non-DM
  notifications now flow through a single path.
- **Clicking a notification now actually takes you there.** A DM pop-up (or
  its OS/desktop notification) opens that exact conversation - even if it
  has to pull you out of a running game first. Friend pop-ups open the
  friends list. "Tap to open chat and reply" finally means it.

## Notification settings that actually work

Settings > Notifications (all three toggles are now wired to the pop-ups;
the inbox always receives everything, DM pop-ups always show):

- **Friend Requests** - pop-ups for friend requests/acceptances
- **Toast Messages** (new, replaces the dead "Purchases" toggle) - the
  master switch for the small toast pop-ups
- **WeildBuild Updates** (renamed from "Game Updates") - pop-ups for the
  official announcement letters

## Announcements ("WeildBuild Updates")

- Top admins get an **Announcements card** in the Admin panel: write a
  title + message, pick **All players** or **Selected players** (type
  usernames, Enter to add), preview the letter, send.
- Players receive a **small toast**; clicking it (or the inbox row) opens
  the full message as a **letter** with Got it! / Go to Inbox buttons.
- Online players get it instantly; everyone else finds it in their inbox.

## Admin commands (top admin only, in any game's chat)

- `/admin <username>` - make that player an admin
- `/removeadmin <username>` (or `/remove admin <username>`) - remove the
  admin role
- `/removeban <username>` (or `/remove ban <username>`) - remove a ban
- All three also appear in the red Commands panel; the server enforces the
  top-admin rule, so regular admins get a clean "only the top admin"
  message instead of a scary error.

## Profile

- Saving an **unchanged description no longer sends a request** to the
  server - the editor just closes ("No changes to save").

## Studio

- **Esc no longer exits the editor.** It's reserved for the tools: cancel
  block placement, leave group/union mode, close popups, stop Test Play.
  Use the Exit button to leave the studio.
- The placement hint now reads **"Click to place (part). Esc to cancel"**
  (e.g. "Click to place (Block). Esc to cancel").
