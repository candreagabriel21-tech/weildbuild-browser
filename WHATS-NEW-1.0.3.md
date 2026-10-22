# WeildBuild 1.0.3 - What's New

The Welcome Update: a cleaner front door, and the mobile build finally
feels like a first-class citizen.

## The Landing Page

- **A minimal welcome screen.** The marketing wall (How to Play steps,
  Studio feature list, Roadmap cards, Showcase, the bottom CTA) is gone.
  The page is now exactly what it should be: "Welcome to..." swooshes
  in, the WeildBuild logo sits dead center, and "Ready to Start
  Playing?" with the join button sits right under it. Same dark look,
  same glow, same button - just no scrolling essay before you can play.
- **New nav links.** How to Play / Studio / Roadmap / Devlogs became
  Devlogs / Rules / Terms / Privacy - the pages people actually need to
  reach from the front door.
- **New tagline.** "Build Anything, Be Anything." is now
  "Let's start building!" (login/register cards and the window title).
- **Fixed on phones.** The old page forced a 730px-wide layout on
  390px screens (a decorative blur circle escaped its container), so
  the whole page slid sideways. It now fits perfectly.

## Mobile (the big one)

- **The launch splash is on mobile too.** The APK used to jump straight
  into the app - no cube, no build-up. Now phones get the exact same
  animated splash as the desktop exe: the bobbing logo, a random yellow
  splash text, the spinning hero cube with the little building cubes
  popping in, the sliding load bar, then a fade into the app.
- **The UI now fits small screens.** The desktop sidebar (a fixed 224px
  rail) used to render on phones too, squeezing the whole app into a
  ~160px sliver. On phones the sidebar is gone and the bottom
  navigation bar owns navigation - every screen now uses the full
  width. Bottom controls also respect the gesture bar on edge-to-edge
  phones.
- **Big performance fix.** The 3D viewports rendered at the phone's
  full ~3x pixel ratio (plus a 2048px shadow map) - that's ~3x the
  pixels a phone GPU needs to push, which is why everything chugged.
  Pixel ratio is now capped at 1.5 on touch devices (2 on desktop) and
  the sun's shadow map drops to 1024 on touch. Same look, smoother
  play.

## For Everyone

- In-game chat panel no longer overflows narrow screens.
- Version label bumped across splash screens and installers.
