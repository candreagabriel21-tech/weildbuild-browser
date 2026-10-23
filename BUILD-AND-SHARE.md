# Building & Sharing WeildBuild (exe + apk + web + Store)

Good news first: **the 1.0.0 installers are built and live on the download
page** (see the table). This doc explains what they are, how to rebuild
them, and the honest truth about the Windows warning.

## The ready-to-share files (v1.0.0)

| File | What it is | Size |
|------|------------|------|
| `WeildBuild-Setup-1.0.0.exe` | Windows installer (one-click, per-user, no admin) | 121 MB |
| `WeildBuild-1.0.0-android.apk` | Android app (project-signed, installs on any phone) | 50 MB |
| the game folder itself | the WEBSITE/webapp - deploy to Vercel (VERCEL-DEPLOY.md) | - |

Both contain the exact same WeildBuild 1.0.0 web build the Tauri app
ships (`npm run build:desktop` output — r4 features: studio-angle
thumbnails, instant moderation pop-ups, no-internet kick, 10s toasts),
wrapped for easy sharing:

- The **exe** uses an Electron shell that replicates your Tauri flow
  1:1 (splash screen with logo/splash text/cube animation, then the
  1280x800 window; same 6s/30s safety nets). It runs a tiny localhost
  server internally, which your Main Server already allows by design.
  The exe is branded (icon + "WeildBuild Team" version info) with a
  pure-JS resource editor because the build box has no wine (details
  in the rebuild section).
- The **apk** uses a Capacitor (Android WebView) shell. Package name
  `com.weildbuild.app`, real app icon + splash screen generated from
  your logo, Android 6.0+, versionCode 4 / versionName 1.0.0.
- Why not the Tauri binaries? Compiling Tauri for Windows/Android
  needs a Windows PC + heavy cross-toolchains. These wrappers give
  you the same app, shareable today, with zero toolchain on your end.

Both are unsigned (see the warning section below for what that means).

## What friends see when installing

**Windows**: run `WeildBuild-Setup-1.0.0.exe` -> one click -> installs
to their own account (no admin prompt), desktop + Start menu
shortcuts, app launches, shows YOUR splash screen, then the game.
Uninstall cleanly from Add/Remove Programs ("WeildBuild", publisher
"WeildBuild Team"). The setup file's properties show WeildBuild Team
as publisher. If the 1.0.3 version was installed before, its leftover
Add/Remove entry is tidied up automatically.

**Android**: open the apk -> allow "install unknown apps" for your
file manager if asked -> install -> WeildBuild appears in the app
drawer with your logo.

## The Windows warning (the honest part)
There is **no free way** to fully avoid the blue "Windows protected
your PC" SmartScreen window for an unsigned exe. Every indie app ships
through it. What it means and what you can do:

- **What friends see** (first run only): "Windows protected your PC -
  Microsoft Defender SmartScreen prevented an unrecognized app from
  starting." They click **More info > Run anyway** and never see it
  again on that machine. The app itself is fine, and it shows
  **WeildBuild Team** as the name.
- **Why**: a display name is not proof of identity. Only a code-signing
  certificate is.
- **Real fixes, in order of cost**:
  1. **Free**: friends click "More info > Run anyway" once.
  2. **~EUR 30-70/yr**: an OV code-signing certificate from Certum
     (certum.eu; their open-source tier if the repo is public). Sign
     the exe after building, and SmartScreen reputation builds over
     downloads in the following weeks.
  3. **~$300+/yr**: an EV certificate. The warning disappears
     immediately, no reputation period.
  4. **$19 one-time**: the **Microsoft Store** - Store-signed apps
     never show the warning at all. See `STORE-GUIDE.md` (this is the
     route that fully solves the warning problem).
- **If Defender ANTIVIRUS (not SmartScreen) ever false-flags the exe**:
  submit it at https://www.microsoft.com/wdsi/filesubmission - false
  positives on NSIS installers are usually cleared within a day or two.

## The website/webapp (Vercel) - no build box needed

The game folder deploys to Vercel AS-IS (it is a Next.js app; the
official Render server URLs are baked-in defaults, and `vercel.json`
is included). See **VERCEL-DEPLOY.md** for the three one-command deploy
routes. Requires server v1.8.0+ (Vercel origins allowed). Share-link
pages (`/USER-xxxx`) render server-side on Vercel.

## Icon regeneration (after changing the logo)

`scripts/gen-icons.py` (in this folder) rebuilds every icon asset from
`public/logos/icon-512.png`: the Android adaptive foreground/background
layers (cube in the safe zone - fixes the "overstretched" look), the
round launcher icons, and the Windows `.ico` with per-size art (full
logo at 256/64/48, zoomed cube at 32/24/16 - fixes the tiny-size
smudge). The regenerated `.ico` lives at `src-tauri/icons/icon.ico` and
must be copied to `exe-wrapper/build/icon.ico` (sync-wrappers.sh does
it on the next wrapper sync). These fixes land in the NEXT installer
build - the current 1.0.0 installers still carry the old icons.

## Rebuilding the wrappers yourself

If you change the game and want fresh installers (version stays 1.0.0
until you say otherwise):

```bash
# 0. build the web app + sync it into both wrappers
#    (env vars are optional - the defaults ARE the production URLs)
NEXT_PUBLIC_API_URL=https://weildbuild-server.onrender.com \
NEXT_PUBLIC_REALTIME_URL=https://weildbuild-realtime.onrender.com \
  npm run build:desktop          # game dir, -> ./out
bash /home/z/my-project/scripts/sync-wrappers.sh   # out/ -> wrappers

# 1. Windows exe (works on this Linux box, NO wine needed)
cd work/exe-wrapper
npm install
npx electron-builder --win nsis --publish never   # packs dist/win-unpacked
  # NOTE: electron-builder's own final NSIS step needs wine on Linux,
  # so the build is finished with the custom makensis route instead:
env NSISDIR=~/.cache/electron-builder/nsis/nsis-3.0.4.1 \
  ~/.cache/electron-builder/nsis/nsis-3.0.4.1/linux/makensis \
  -NOCD -NOCONFIG -V2 installer.nsi
# -> dist/WeildBuild-Setup-1.0.0.exe
#
# How the branding works without wine:
#   - "win.signAndEditExecutable": false skips electron-builder's
#     rcedit step; the afterPack hook (scripts/after-pack.js) stamps
#     the icon + version info into WeildBuild.exe with pure-JS resedit.
#   - installer.nsi writes the uninstaller at INSTALL time
#     (standard NSIS WriteUninstaller) instead of electron-builder's
#     two-pass "run the half-built installer under wine" trick.

# 2. Android apk
cd work/apk-wrapper
npm install
npx cap sync android
cd android
JAVA_HOME=/home/z/jdk/jdk-21.0.12.1+1 ANDROID_HOME=/home/z/android-sdk \
  ./gradlew assembleRelease --no-daemon
# -> android/app/build/outputs/apk/release/app-release.apk
#    (rename to WeildBuild-1.0.0-android.apk; sandbox java is JRE-only,
#     the real JDK lives in /home/z/jdk)
```

For a **Play-Store-ready** apk later: build a release apk and sign it
with your own keystore:
`keytool -genkey -v -keystore weildbuild.keystore -alias weildbuild -keyalg RSA -keysize 2048 -validity 10000`
then wire it into `android/app/build.gradle` (signingConfigs). Keep the
keystore + passwords safe forever; losing it means a new app identity.

## The canonical Tauri builds (optional, later)
Your project remains a Tauri app. When you have a Windows PC or want
the ~10 MB installer size, build it natively (smaller, uses WebView2):

```bash
npm install
npm run desktop:build -- --bundles nsis
# -> src-tauri/target/release/bundle/nsis/WeildBuild_1.0.0_x64-setup.exe
```

And `.github/workflows/build-desktop.yml` still exists for cloud
builds when GitHub cooperates. The `publisher`/`copyright`/icon config
for WeildBuild Team is already in `src-tauri/tauri.conf.json`.

## 1.0.0 note: the APK signing key was renewed (one-time uninstall)

The original 1.0.3 keystore was lost with the build box, so the 1.0.0
apk is signed with the project's NEW keystore (same credentials, fresh
key), which lives at:

- keystore: `work/apk-wrapper/weildbuild-release.keystore`
- alias: `weildbuild`, store/key password: `weildbuild2026`
- validity: 10000 days

Consequence for players: Android refuses to update 1.0.3 -> 1.0.0 in
place (different signature). Uninstall the old app once, then install
1.0.0. From 1.0.0 onwards, updates install right over it. Keep the
keystore backed up with the source - losing it means another forced
uninstall somewhere down the road. (If you still have the ORIGINAL
1.0.3 keystore in a local `WeildBuild-desktop-1.0.3.zip` copy, send it
over and the apk can be re-signed with it to avoid the reinstall.)
