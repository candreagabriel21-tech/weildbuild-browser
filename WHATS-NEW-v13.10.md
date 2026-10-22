# WeildBuild v13.10 — What's New

This update is all about **feeling right in-game**: jumps that clear a full
block, a camera that behaves like the ground is solid, and a chat that never
swallows your messages.

---

## 1. The jump is 50% higher — land on 1×1×1 blocks perfectly

Jump impulse was raised from 9.4 to **11.5** (apex ≈ 1.89 studs, up from 1.26).
That's exactly 50% more height, tuned so a character can jump **onto a
1×1×1-stud block and land on top of it cleanly** — no more head-bumping the
side, no more barely-missing-the-edge. Walk speed, gravity and air control are
untouched, so movement still feels snappy — you just go higher.

## 2. The camera can't see through the baseplate anymore

**The bug:** point the camera downward and it sank straight through the
baseplate — and because the plate is only 1 stud thick, once the camera was
inside it you could see clear through the map into the void. Solid objects
(walls, blocks) blocked the camera correctly, which made the baseplate feel
even weirder.

**The fix** has two layers, both verified in automated tests:

- **Ground-ride** — the camera now rides *on top of* whatever surface is
  behind your character. Pitch the view fully down and instead of diving under
  the map, the camera glides along the ground. Stand on a small block and the
  camera rides *that block* while it's over it — swing past the edge and it
  drops freely again.
- **Inside-push** — if the camera ever does end up inside a solid part (walls,
  ceilings, a fast swing across the plate), it gets pushed out along the
  shortest path, or popped up to the surface when you're standing on that part.

## 3. Chat: messages always send — bad words become asterisks

Before, if you typed a message containing a bad word, the message just
**silently didn't send**. Now the message **always sends**, and any bad word is
replaced by asterisks matching its length:

> You type: `This is fucking cool`
> Everyone sees: `This is ******* cool`

- Inflections are caught too — "fucker", "shitty", "damned" etc. all get
  masked with the same character count.
- Innocent words are safe: "assert", "assist", "assembly", "bass", "classic",
  "assessment" all pass through untouched.
- When your message gets censored you'll see a small heads-up toast
  ("Your message was sent, but some words were censored") so you know why the
  chat shows stars.
- **Direct messages behave the same way now** — no more silent drops there
  either.

## 4. "Server offline" on every join — fixed (server v1.4.1)

The false "server offline" message when joining a game wasn't a client bug:
free-tier game servers sleep, and the Main Server's bookkeeping marked them
offline even though they were perfectly fine — just asleep. **Server v1.4.1**
(deployed separately) now wakes a sleeping server on join and waits for it
(patience up to a full minute for a cold start) instead of reporting it dead.
The client already shows "waking server…" during that window, so what you see
now matches what's actually happening.

---

**For server owners:** deploy **weildbuild-server v1.4.1** to get the join fix.
The client improvements (jump, camera, chat) work on any server version.
