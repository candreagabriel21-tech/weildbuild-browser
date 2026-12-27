# WeildBuild auto-update system (v1.12)

This document explains how WeildBuild detects, downloads, and installs
updates from GitHub, how the calm/panic/delayed scheduler works, what
every error code means, and exactly what the maintainer needs to do to
ship a new release.

> Scope: cross-platform - the same UI + state machine + version-check
> run in the browser (Vercel deploy), inside the Tauri desktop app,
> and inside the Capacitor mobile shell. The actual file replacement
> is only possible in the desktop app; the web build runs a faithful
> mock installer so the whole UI is testable today.

---

## 1. Files added by this feature

| Path | Role |
| --- | --- |
| `src/lib/updater/errors.ts` | `UpdaterError` class + the error codes (UPD/NET/FIL/SYS) + `truncateFileList` + `formatBytes`. |
| `src/lib/updater/version.ts` | Parses `wb-version.json` (flexible: `version = "x.y.z"`, JSON, or bare) + semver compare. |
| `src/lib/updater/github.ts` | Fetches `wb-version.json` from the repo, with the 2-minute timeout and the jsDelivr → raw mirror fallback. |
| `src/lib/updater/scheduler.ts` | The calm (2 min) / panic (1 min) / delayed (5 min) state machine. Guarantees never more than one check in flight. |
| `src/lib/updater/installer.ts` | The install backend: estimate size → estimate storage → storage check → fetch files → install files. Has a mock flow (web) and a `setTauriUpdater()` hook for the real desktop flow. |
| `src/lib/updater/popup-gate.ts` | The single switch that blocks other in-app pop-ups while the update pop-up is open, and re-fires them on release. |
| `src/lib/updater/store.ts` | The Zustand store that ties the checker, scheduler, installer, and pop-up lifecycle together. Also exposes `getLiveVersion()` so `APP_VERSION_DISPLAY` can stay live. |
| `src/lib/updater/tauri-bridge.ts` | Lazy-loaded only inside the Tauri shell; plugs the Rust-side `updater_*` commands into the installer. |
| `src/components/app/UpdatePopup.tsx` | The in-app card: prompt / installing / success / error states, blue XP-style bar, sounds. |
| `src-tauri/src/lib.rs` | Added `updater_check`, `updater_install`, `updater_restart` commands and registered `tauri-plugin-updater` + `tauri-plugin-process`. |
| `src-tauri/Cargo.toml` | Added `tauri-plugin-updater`, `tauri-plugin-process`, `serde`, `serde_json`. |
| `src-tauri/tauri.conf.json` | Added the `plugins.updater` block (endpoints + pubkey placeholder) and `bundle.createUpdaterArtifacts: true`. |
| `src-tauri/tauri-update.json` | Sample manifest the Tauri updater plugin reads. Replace the `signature` + `url` fields per release (see §6). |
| `public/wb-version.json` | The file clients poll. Stamped by `scripts/sync-version.mjs` on every `dev`/`build`/`build:desktop`. **Commit + push this with every release.** |
| `public/sounds/effects/install_success.mp3` | Plays when the install card reaches the **Success!** state. |
| `public/sounds/effects/install_error.mp3` | Plays when the install card reaches the **Oh snap-** state. |
| `src/app/layout.tsx` | Renders `<UpdatePopup />` in the root layout, above the announcement letter and notification cards, below moderation/connection pop-ups. |
| `src/app/page.tsx` | Boots the updater on first paint, feeds `inGame`/`inStudio` context, leaves `isLaunch` after 8 s. |
| `src/components/app/SettingsView.tsx` | About card now shows the live version + a **Check for updates** button. |
| `src/components/studio/StudioLayout.tsx` | Studio status bar shows the live version. |
| `src/components/app/AnnouncementLetter.tsx` | Defers letters that arrive while the update pop-up is open; surfaces them on release. |
| `src/components/app/NotificationPopup.tsx` | Defers notification cards the same way. |
| `src/lib/server-config.ts` | `APP_VERSION_DISPLAY` now reads `pkg.version` (was a hardcoded `"1.0.0"` artifact). |
| `scripts/sync-version.mjs` | Now also stamps `public/wb-version.json` alongside the splash, tauri.conf, and Cargo files. |

---

## 2. The check cadence (calm / panic / delayed)

```
                 ┌─────────────────────────────────────────────┐
                 │   app opened                                │
                 │   ↓                                         │
                 │   boot() → scheduler starts in CALM         │
                 │   ↓                                         │
                 │   first check fires immediately             │
                 └─────────────────────────────────────────────┘

   CALM  (check every 2 min, prompt on new version)
   ──────────────────────────────────────────────────────────────
       │
       │ check fails ───────────────►  PANIC (check every 1 min)
       │                                  │
       │                                  │ next check succeeds
       │                                  │ ──► back to CALM
       │
       │ new version detected
       │  + user is in a game/studio
       │  ──► prompt is HELD (pendingPrompt)
       │       + user leaves game/studio
       │       ──► prompt fires
       │
       │ user clicks "Not Now"
       │  ──► DELAYED (check every 5 min, NO prompt)
       │       + a NEWER version than the one they dismissed
       │         ──► back to CALM, prompt fires
       │       + user clicks "Check for updates" in Settings
       │         ──► forced one-shot check, then back to CALM
```

Hard guarantee: **never more than one check in flight**. The scheduler
aborts an in-flight check before starting a new one, and a re-armed
timer never stacks on top of a still-pending one. This is what
prevents the "opening the app + the 2-min timer both fire at once"
double-check.

The check never blocks the user and never throws a UI on a check
failure - a network blip just flips the cadence to panic and keeps
hunting. Only the install flow surfaces errors.

---

## 3. What `wb-version.json` must contain

A single line, in the format the spec defines:

```
version = "1.1.0"
```

The parser (`src/lib/updater/version.ts`) is flexible: it also accepts
JSON (`{"version": "1.1.0"}`) and a bare quoted string (`"1.1.0"`), so
the file can be flipped to JSON later without breaking clients. The
version is compared with the local `APP_VERSION` (from `package.json`)
using a semver-style comparator; pre-release suffixes (`-beta`,
`-rc.1`) sort below the same version without one, matching what the
existing server-gate code does.

The file is committed to the repo root and served by GitHub raw / jsDelivr.
`scripts/sync-version.mjs` writes it on every build, so the only
action needed to ship a new version is to bump `package.json` and run
`npm run build` (or `dev`) - the script writes
`public/wb-version.json` for you. **You must commit and push it.**

---

## 4. The pop-up lifecycle

```
   idle  ──►  pendingPrompt  ──►  prompt  ──►  installing  ──►  success
    ▲           (held because         │                        │
    │            user is in            │                        │
    │            a game/studio)        │ user clicks            │ user clicks
    │                                 │  "Not Now"             │  "Restart"
    │                                 ▼                        ▼
    │                              delayed (5 min,         app restarted
    │                              no prompt)              (or "Restart later"
    │                                 │                     → back to idle)
    │                                 │
    │                                 │ install error
    │                                 │ during any step
    │                                 ▼
    └──────────────────────────►  error  ──► "Cancel" → idle
                                  (code shown, "Restart" retries)
```

While the pop-up is open (`prompt`, `installing`, `success`, `error`),
**every other in-app pop-up is deferred**: announcement letters are
held in a ref and replayed when the update card closes; notification
cards are queued and replayed in arrival order. This is implemented in
`src/lib/updater/popup-gate.ts` and consumed by `AnnouncementLetter.tsx`
and `NotificationPopup.tsx`.

### Variants

- **Launch context** (the prompt fires from the boot check): the card
  shows only the green **Install now** button (no "Not Now"). Same for
  the success card: only the green **Restart** (no "Restart later"). The
  same for the error card: only the green **Restart** (no "Cancel").
- **In-app context** (the prompt fires from a periodic check): both
  buttons are shown.

The store flips out of "launch" mode after 8 seconds (so a slow first
check doesn't lock the user into the launch variant forever).

### Where the pop-up can appear

Anywhere. The card lives in the root layout at z-index `108`, above the
announcement letter (z-`105`) and the notification cards, below the
moderation/connection pop-ups (z-`110`) - a warning or ban still wins
the screen. The pop-up is *not* shown when the user is in a game or
the studio editor; it waits until they leave.

---

## 5. The install steps + the blue progress bar

The installer runs five steps in order, each visible for at least
0.5 s:

1. **Estimating update size: <size>** - sums the file sizes in the manifest.
2. **Estimating available user storage: <size>** - uses `navigator.storage.estimate()` (falls back to 4 GB if unavailable).
3. **Checking if user has enough storage: <have> / <need>** - throws `UPD-003` if not enough.
4. **Updating: <file>** - fetches each file in turn.
5. **Installing: <file>** - writes each file in turn.

The blue progress bar is a single solid line that grows left → right,
with a subtle white highlight that travels along it (so a near-full bar
still looks alive). It's deliberately NOT the old Windows XP chunked
bar.

When the install finishes, the card flips to **Success!** and
`install_success.mp3` plays. When any step throws, the card flips to
**Oh snap-** and `install_error.mp3` plays. The error code + reason
appear immediately, AT the step that failed (per the spec: a storage
error appears during the storage check, not after everything was done).

---

## 6. Error codes used by the updater

Only the codes the updater actually throws are defined. The full
table in the spec is representative; we add the ones we genuinely
produce here:

| Code | When it fires | Phase |
| --- | --- | --- |
| `UPD-001` | Couldn't determine the update size (manifest is malformed). | estimate_size |
| `UPD-002` | `navigator.storage.estimate()` threw. | estimate_storage |
| `UPD-003` | Available storage is less than the update size. | storage_check |
| `UPD-004` | The remote version file couldn't be retrieved (all mirrors failed). | prepare |
| `UPD-005` | The remote version file exists but doesn't parse. | prepare |
| `NET-001` | `navigator.onLine` is false. | fetch |
| `NET-002` | All GitHub mirrors returned a non-200 / network error. | fetch |
| `NET-003` | The fetch didn't even start within 2 minutes (`server answered too late`). | fetch |
| `FIL-001` | A file fetch failed. The card shows up to two file names (each truncated to 5 chars) and `and N more`. | fetch |
| `FIL-002` | A file wasn't found at its URL. Same truncation rule. | fetch |
| `FIL-003` | A file couldn't be updated. Same truncation rule. | fetch |
| `FIL-004` | A file couldn't be installed. Same truncation rule. | install |
| `FIL-005` | A file is corrupted (`Invalid data type for file: <name>`). | install |
| `SYS-001` | Couldn't complete an internal operation. | prepare |
| `SYS-002` | An operation timed out. | prepare |
| `SYS-003` | Unexpected internal error (the JS `Error.message` is in the detail). | prepare |

The truncation rule for file lists: at most two names are shown, each
truncated to 5 characters (the extension is preserved if it fits); the
rest are counted as `and N more`. So
`["index.js", "app.js", "foo.js", "bar.js"]` becomes
`"index.js, app.js and 2 more"`.

---

## 7. Shipping a new release (maintainer checklist)

For a web-only release:

1. Bump `package.json` `version` to the new number (e.g. `1.2.0`).
2. Run `npm run build` - `scripts/sync-version.mjs` writes:
   - `public/wb-version.json` (the file clients poll)
   - `public/splashscreen.html` (the version label)
   - `src-tauri/tauri.conf.json`
   - `src-tauri/Cargo.toml`
   - `src-tauri/Cargo.lock`
3. Commit + push. Vercel redeploys, clients see the new version on
   their next 2-minute check, the prompt fires.

For a desktop release (the actual file replacement):

1. Generate the updater signing keypair (one-time setup):

   ```bash
   npm run desktop:build  # builds once so the tauri CLI is available
   npx @tauri-apps/cli signer generate -w ~/.tauri/weildbuild.key
   ```

   This writes a private key + a public key. **Keep the private key
   secret.** Set it as the `TAURI_SIGNING_PRIVATE_KEY` env var (and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if you set a password) on your
   build machine / CI.

2. Put the **public key** in `src-tauri/tauri.conf.json` under
   `plugins.updater.pubkey` (replacing `REPLACE_WITH_TAURI_UPDATER_PUBKEY`).

3. Build the desktop bundle:

   ```bash
   npm run desktop:build
   ```

   This produces signed installers under `src-tauri/target/release/`
   and a `.sig` file alongside each one.

4. Create a GitHub Release (tag = `v1.2.0`) and upload every installer
   + its `.sig` file as release assets.

5. Edit `src-tauri/tauri-update.json`:
   - Set `version` to `1.2.0`.
   - Set `pub_date` to the release date.
   - For each platform, set `url` to the release-asset download URL
     and `signature` to the contents of the matching `.sig` file.

6. Commit + push `tauri-update.json`. Desktop clients see the update
   on their next check and the Tauri plugin verifies + installs it.

> The web build's mock installer keeps the whole UI flow testable even
> before keys are configured. The desktop build silently falls back to
> the mock installer if `pubkey` is the placeholder, so `tauri dev` still
> works.

---

## 8. How the live version stays in sync

`APP_VERSION_DISPLAY` (in `src/lib/server-config.ts`) used to be a
hardcoded `"1.0.0"` - an artifact of older trials. It now reads
`pkg.version` directly, so the splash screen, Settings page, studio
status bar and the server-gate banner all show the SAME number, and
`sync-version.mjs` keeps that number stamped everywhere.

For the LIVE post-install version (the freshly installed version
before the app reloads), components use the updater store hook:

```ts
const liveVersion = useUpdater((s) => s.liveVersion) || APP_VERSION_DISPLAY;
```

`SettingsView` and `StudioLayout` both do this, so the moment the
install card flips to **Success!** the version they show jumps to the
new number - even before the user clicks **Restart**.

---

## 9. Testing the flow without keys

The web build always uses the mock installer. To exercise the prompt
end-to-end in the browser:

1. Bump `package.json` `version` to something LOWER than what you'll
   push to the repo (e.g. `0.9.0` locally).
2. `npm run dev` - `sync-version.mjs` writes `public/wb-version.json`
   with `0.9.0`, but the GitHub repo still has the real `1.1.0`. The
   updater sees `1.1.0 > 0.9.0` and prompts.
3. Click **Install now** - the mock installer runs through all five
   steps with the blue bar, then plays `install_success.mp3`.
4. Click **Restart later** - the version shown in Settings / the
   studio bar jumps to `1.1.0` immediately, no reload needed.

To test the launch-context variant, just refresh the page while the
local version is below the remote one - the boot check fires the
prompt in launch context (only the green button is shown).

To test the pop-up gate, trigger an announcement letter (the admin
panel sends one) while the update card is open - the letter appears
only after the update card closes.
