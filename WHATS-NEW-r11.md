# What's New in WeildBuild r11 (client build)

Game version stays **1.0.0** (this is a source update, not a version bump).
Works best with **server v1.9.1+** (the Vote page needs it; everything else
runs fine against older servers).

## Vote page (new sidebar button, right under Settings)

- **View and vote on update ideas posted by admins.** Each idea shows its
  title, description, who posted it and the date.
- **Anonymous Yes/No voting with thumbs**: click the thumbs-up to vote Yes,
  the thumbs-down to vote No. Click the same thumb again to take your vote
  back; click the other one to switch. Only the totals are ever shown -
  nobody, not even admins, can see who voted what.
- **Admins** (and the top admin) get a "Post an update idea" card at the
  top of the page: title + description, then it goes live for everyone.
  The author (or the top admin) can delete an idea with a two-tap confirm.

## In-game chat, without leaving the game

- In a game's **Players panel**, clicking a player's name (or the little
  chat icon next to it) now opens a **tiny DM chat card** right on top of
  the game. Type and send without leaving - it is the exact same
  conversation as the Friends page, so messages sent in-game show up there
  and vice versa.
- The eye icon still opens the full profile view (friend requests, accept,
  block, all of it), and the chat card has its own little eye button too.
- While that chat card is open, new messages from that player refresh the
  thread silently instead of popping up (same rule as the Friends page).

## The announcement letter got the WeildBuild look

- The old parchment-and-wax-seal style is gone. The letter now opens with
  the **WeildBuild square logo** (the same one used for the app icon and
  OS notifications), a bold **WeildBuild Update** heading, and a small
  **"From: (user) on (date)"** line.
- **No clock time anymore** - players around the world live in different
  time zones, so a time would only confuse. The notification inbox rows
  for announcements show the date only as well.
- Then the title in big text, the message, and the same two buttons
  (Go to Inbox / Got it!), restyled to match the app's dark slate +
  indigo look.

## Signup agreement

- Creating an account now requires ticking a small checkbox:
  **"I agree to the Terms, Rules and Privacy Policy."**
- **Terms**, **Rules** and **Privacy Policy** are links - on the web they
  open in a new tab, so your half-filled signup form keeps its text. The
  Create Account button stays disabled until the box is ticked.
- Present on both signup forms (the landing page dialog and the app's
  auth screen).

## /rules text updates

- "Keep it clean." is now **"No swearing."** (the rest of the line is
  unchanged: the chat system filters profanity, bypassing the filter is
  not allowed).
- The intro paragraph now reads "...These rules apply across the entire
  WeildBuild platform, **including the website**, the studio, published
  games, chat, profiles, and any user-generated content."

## Server that goes with it

`weildbuild-server-v1.9.1.zip` - adds the `/api/votes` routes and the two
new vote tables (added automatically on boot, no manual migration). See
SERVER-UPGRADE.md in the server zip.
