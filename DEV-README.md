# WeildBuild 1.2.3 developer readme

WeildBuild is a browser game platform (a 3D studio plus multiplayer games).
This repository is the client: a Next.js app. It talks to the platform
servers in the `weildbuild-server` repository (Main Server, Realtime and
Game Host). There is no desktop or mobile build.

The version lives in ONE place: `"version"` in `package.json`.

## Requirements

- Node.js 20 or newer (LTS)
- npm

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
```

By default the app talks to the live servers. For a fully local stack,
start the servers with `npm run local` in the server repository, then:

```bash
NEXT_PUBLIC_API_URL=http://localhost:8765 \
NEXT_PUBLIC_REALTIME_URL=http://localhost:8766 \
npm run dev
```

## Test it

```bash
npm run test:all     # engine, studio, physics and WeLua unit suites
npm run ci           # everything GitHub Actions runs: install, tsc, build, tests
```

`bash scripts/ci.sh` is the same script the CI workflow runs, so a green
run here means a green push.

## Layout

- `src/app` - pages (lobby shell in `page.tsx`, `/studio`, `/create`,
  `/game/[id]`, `/play/[id]`, `/[key]`, `/welu2`)
- `src/components/app` - platform UI (lobby, friends, notifications,
  settings, the in-game player)
- `src/components/studio` - the 3D studio editor
- `src/lib` - the game engine (physics, world format, WeLua, WeLua 2) and
  the platform stores. The server repository keeps a copy of the engine
  files it needs in its `engine/` folder.
- `scripts` - the test suites and the WeLua 2 generator

## Docs

- `VERCEL-DEPLOY.md` - hosting and environment variables
- `SHORTCUTS.md` - keyboard shortcuts
- `WELU2.md` - the WeLua 2 scripting language
