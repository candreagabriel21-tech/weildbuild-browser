# WeildBuild v13.2 - What's New (explained in plain words)

This update does three things: it fixes the "Failed to Fetch" bug for real,
it adds a friendly pop-up that explains connection problems, and it removes
every em dash from the app. Here is exactly what changed and why.

## 1. The "Failed to Fetch" bug: what it was, and the fix

**What you saw:** When you tried to create an account, the app said
"Failed to Fetch".

**What that means:** "Failed to Fetch" is the browser's way of saying
"I knocked on a door, and nobody opened."

**Why it happened:** The app had a built-in default address for the Main
Server: `weildbuild-main.onrender.com`. But your actual server on Render is
named "weildbuild-server", so its real address is
`weildbuild-server.onrender.com`. The app was knocking on a door that does
not exist. No door means no answer, and no answer means "Failed to Fetch".

**The fix:** In `src/lib/server-config.ts` I changed the built-in default
address to your real server:

```
https://weildbuild-server.onrender.com
```

Now the app knocks on the right door from the moment it starts. You do not
need a `.env` file for the Main Server anymore.

(If you already made a `.env` file with `NEXT_PUBLIC_API_URL`, it still
works. It just points at the same place now.)

**One thing to double-check:** the Realtime server (chat and friend status)
still defaults to `weildbuild-realtime.onrender.com`. If your Realtime
service on Render has a different address, put this in the `.env` file:

```
NEXT_PUBLIC_REALTIME_URL=https://YOUR-REALTIME-ADDRESS
```

## 2. The new connection pop-up

Before: if the server was asleep or offline, buttons failed with technical
errors and you had to guess what was wrong.

Now: the app checks the Main Server, and if something is wrong, a pop-up
appears that tells you exactly why, in normal human words:

| The pop-up says... | It means... |
|---|---|
| No internet connection | Your device is not connected to the internet at all. |
| The server did not respond | The server is probably sleeping (free servers sleep when nobody plays). Waking up can take up to a minute. |
| The server is too busy | Too many players connected at once, and the server said it is overloaded. |
| Too many requests | The app is sending requests too fast; the server asked it to slow down. |
| The server has a problem (error 500 etc.) | The server answered but it is having internal trouble. Usually fixes itself. |
| Could not reach the server | The server address did not answer at all (sleeping, restarting, or wrong address). |

The pop-up also:

- has a **Try again** button (with a little spinner while it checks)
- has a **Continue anyway** button, if you just want to use the Studio offline
- retries by itself every 20 seconds, and closes by itself the moment the
  server answers (you can watch it heal)
- shows which server address it is checking, so you can confirm it is right
- works on every page of the app, not just the home screen
- opens if ANY action fails while you are using the app (shop, friends,
  saving a game...), not only at startup
- reacts instantly to Wi-Fi: turn your internet off and it pops up with
  "No internet connection"; turn it back on and it re-checks by itself

And everywhere else in the app, the raw browser error "Failed to fetch" is
replaced with a real sentence:

```
Could not reach the WeildBuild server. It might be sleeping or busy, or
your internet might be down. Please try again in a moment.
```

## 3. Em dashes: gone

You asked to replace or remove em dashes (the long dash). I replaced every
one in the app with a normal hyphen. That came to 392 em dashes across 42
files: button labels, tooltips, pop-ups, comments, docs.

Note: the short dashes in number ranges (like the times in the Time of Day
dropdown) use a slightly different character (an "en dash") and were left
alone, because they mean "from ... to ...", not a pause. If you want those
changed too, just say so.

## 4. Version number

The app is now v13.2.0. All version spots are in sync: `package.json`,
`tauri.conf.json`, `server-config.ts`, and the Rust files (`Cargo.toml` had
fallen behind at 13.0.0; it is caught up now).

Your server's minimum client version is 1.14.0. Since 13.2.0 is newer than
1.14.0, the version gate lets you straight in. No server changes are needed
for this update.

## 5. How to install

1. Download the zip and unzip it.
2. Replace your old WeildBuild folder with this one.
3. Open a terminal in the WeildBuild folder and run:

```
npm install
npm run desktop:dev
```

(`npm install` is needed because the zip does not include node_modules.)

## 6. What did NOT change

- The server code (still v1.3, already deployed and running)
- WB Admin CTRL (still v1.3)
- Gameplay, Studio, accounts, shop, friends: all untouched

## 7. Files that changed (for the curious)

```
src/lib/server-config.ts                              new default Main Server URL + v13.2.0
src/lib/connection.ts                                 NEW: turns errors into friendly explanations
src/components/app/ServerConnectionPopup.tsx          NEW: the pop-up itself
src/app/layout.tsx                                    mounts the pop-up on every page
src/app/page.tsx                                      boot check now reports WHY it failed
src/lib/store.ts                                      apiFetch: friendly errors + wakes the pop-up
42 files                                              em dashes replaced with hyphens
package.json / tauri.conf.json / Cargo.toml / lock    version 13.2.0 everywhere
```
