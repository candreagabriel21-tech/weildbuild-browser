# WeildBuild browser 1.2.4 - version match

The server fix release is 1.2.4, so the browser app matches it. This
keeps the version gate honest: with the browser at 1.2.3 and the
server reporting 1.2.4, every player would see an "Update available:
v1.2.4 is out (you have 1.2.3)" banner that a reload cannot satisfy.

## How to apply

1. Copy `package.json` and `package-lock.json` over the
   `weildbuild-browser` repository folder (replace when asked).
2. Commit (suggested message: `1.2.4`) and push to `main`.
3. Vercel redeploys by itself. The app's Settings page then shows
   version 1.2.4.
