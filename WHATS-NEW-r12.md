# What's New in WeildBuild r12 (client build)

Game version stays **1.0.0** (this is a source update, not a version bump).
Works best with **server v1.9.2** (guest mode needs it; the game filters and
.wbworld files are client-only and work against any server).

## Guest mode ("Continue as Guest")

- The login card now has a **green "Continue as Guest" button** above the
  Login / Create Account button. No account, no password, one click.
- You get a **Guest-NNNN identity** and the platform feels normal: build
  in the studio, Test Play, join real game servers, be seen in the Players
  panel and open other people's profiles.
- Guest sessions are read-only where it matters, always with a friendly
  "Create a free account" hint in place:
  - can't publish games (studio Save/Publish explain it in the console)
  - can't buy items (the shop is fully browsable)
  - can't change the avatar (the editor previews, buttons lock)
  - no chat and no DMs (in-game chat UI is hidden; other players also
    can't text a guest - the server says "that player is a guest and
    can't receive messages")
  - can't add friends (searching and viewing people still works)
  - can't change server-synced settings (profile, notification toggles;
    device settings like dark mode, volume and mobile controls keep
    working - they never leave your device)
  - can't vote on update ideas (reading them is fine)
- **Signing out deletes everything**, by design: the account, its session
  and every trace of it on the server. Abandoned guest tabs are swept
  automatically after 24 hours.
- Guests get a **"Create Account" button in the top bar** (and a Guest
  badge by their name in the sidebar). It ends the guest session and
  opens the signup form in one click.
- Guest builders are never held hostage: see the next section - they can
  export their world as a file and import it in a real account later.

## Tiny game files (.wbworld)

- The studio's **File > Save / Load to Computer** buttons are now
  **File > Export / Import**, and they speak a brand-new binary format:
  a `WBWD1` magic header, the whole world **deflate-compressed at max
  level**, then **AES-256-GCM encrypted**. The same content that used to
  be a fat plain-text .json is now a fraction of the size and can't be
  read or edited in a text editor.
- A .wbworld file carries the **complete editor state 1:1**: every object,
  joints, terrain + water + trees, WeildCode rules, global variables and
  timers, physics settings, sky and world settings, even the character.
  Import rebuilds the exact world on any device.
- The console reports the numbers after every export, e.g.
  `"Sky-Islands" exported as Sky-Islands.wbworld: 18.4 KB on disk
  (231.2 KB as plain JSON)`.
- **Old .json project files still import** (detected by extension), so
  nothing from earlier versions is lost. Exports also work in guest
  sessions - build now, sign up later, import and publish.

## Games filters

- The lobby's game browser got two new controls next to the search box:
  - a **mode filter**: All Games / **Multiplayer** / **Singleplayer**
  - an **Oldest** option in the sort dropdown (Most Played, Newest,
    Oldest, Alphabetical) - the platform's very first worlds surface again
- Studio publish now marks worlds with room for more than one player as
  multiplayer (it used to hardcode "singleplayer"), so the filter has
  real data on both sides. Quick Create's toggle behaves the same as
  before (multiplayer = 10 players, singleplayer = 1).

## Notes for the owner

- Deploy **server v1.9.2 together with this client** (normal Render
  redeploy, all three services). The boot-time prisma db push adds the
  new `users.is_guest` column automatically - no manual migration.
- The game host must be redeployed too: the in-game chat guest rules
  live in the game host (an old host would still relay guest chat).
- Everything was verified end-to-end: the full guest lifecycle (create ->
  restrictions -> contrast with real accounts -> DM blocks -> logout
  purge -> sweeper) passed a 29-check live-database test, and the .wbworld
  format passed an encrypt/decrypt/tamper/import roundtrip test.
