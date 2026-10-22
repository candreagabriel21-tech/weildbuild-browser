# What's New in WeildBuild 1.0.2

A fix round based on your reports, plus the first shareable installers. Same install steps as always for development: extract the zip into a normal folder (not OneDrive), run `npm install`, then `npm run desktop:dev`. To just PLAY or share: use `WeildBuild-Setup-1.0.2.exe` (Windows) or `WeildBuild-1.0.2-android.apk` (Android) - see `BUILD-AND-SHARE.md`.

## The loading circle spins again
The spinning circle (buying items, loading screens, anywhere a button shows a spinner) was frozen solid for anyone with **Animations turned OFF** in Settings. The "disable all animations" switch was ending every animation on the page in 0.01ms - and back in 1.0.1 we only exempted the loading screen's spinning cube from that switch, not the spinners. A spinner is a progress indicator, not decoration, so every spinner is now exempt from the switch too. Turn Animations OFF and buttons still show their spinning circle; nothing else animates.

## The "Playing" pill is gone
The studio's Create tab top bar no longer shows the "Playing - Physics active, unanchored parts respond to gravity" pill while a test run is going. The Run/Stop state is still visible where it matters (the Home tab buttons and the output console messages); the pill was just noise.

## The bottom zoom bar is mobile-only again
The zoom slider at the bottom of the screen only appears together with the on-screen mobile controls now. Desktop players zoom with the mouse wheel / trackpad scroll, exactly like 1.0.0 - the slider was never meant for them.

## Find Players removed from Home
The "Find Players" search bar at the bottom of the Home tab is gone. Finding people lives in the Friends tab, where it belongs.

## Console and toast wording
Every studio console message and toast got a punctuation pass: the old "Something happened - more info" pattern ("Simulation started - unanchored parts will respond to gravity") now reads like a person wrote it ("Simulation started. Unanchored parts will respond to gravity."). Same words, normal sentences.

## Everything else
- The exe's file details now say **WeildBuild Team** (publisher + copyright), and the installer describes the game properly. See `BUILD-AND-SHARE.md` for how to build the exe and apk.
- Version stamped to 1.0.2 everywhere (the splash screen's label was still saying "1.0 PreRelease" - fixed that too).
- No server changes in this round - server v1.4.4 stays as it is.
