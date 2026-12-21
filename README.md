# PROJECT FRONTLINE

An original modern military first-person shooter, built as a **playable WebGL vertical slice** backed by an
**authoritative Node server**, plus a **UE5 C++ scaffold** that maps the same systems onto the target engine.

No copyrighted content is used anywhere: all weapons, factions, maps, textures, audio and UI were created for
this project. Working title: *PROJECT FRONTLINE*. Campaign: *Operation Blackout*.

```
Faction HALDEN (#5fb2ff)  vs  Varkaan Legion (#ff6a5f)
Map      KARST TRAINING FACILITY (80 x 80 m)
Mode     Team Deathmatch, 3v3 (bots fill empty slots), first to 30 kills or 6:00
Weapons  VK-74 (full-auto rifle) · M-90 KESTREL (bolt-action sniper) · SD-9 VECTOR (semi-auto sidearm)
```

## Quick start

```bash
npm start            # http://localhost:3000  (set PORT / HOST to override)
```

That is the whole setup: **the runtime has zero npm dependencies**. three.js is vendored in `vendor/`, the
WebSocket server is implemented in `server/websocket.js`, and the same process serves the client, the shared
simulation code and the socket endpoint. No CDN, no bundler, no build step, no install.

Open the page, pick a callsign, team and loadout, then **DEPLOY TO KARST**. `npm install` is only needed for the
test suite (three, ws, jsdom) — never to play or to deploy.

For a second player, open the same URL in another tab or on another device on the LAN — both websockets join the
same match instance (`ws://<host>/ws`).

```bash
npm run dev          # server with --watch
npm test             # 90 tests (simulation, client, AI, e2e, routing, assets, WebSocket, offline)
npm run smoke:render # headless render smoke test (mocked WebGL2)
npm run smoke:app    # boots the real client in JSDOM, joins, moves and fires
npm run smoke:offline# serves the static build with NO backend, plays a match vs bots
npm run build:static # emit dist/ for Vercel, Netlify, GitHub Pages (no bundler, no install)
npm run doctor       # deployment self-check (HTTP, assets, traversal, WebSocket join)
npm run export:tuning# re-export shared tuning to Unreal/Data/*.csv
```

## Deploy

One Node process, no dependencies, no build step: start `node server/index.js` on any host that can run
Node ≥ 20 and it serves the game at `/`. `PORT`/`HOST` are honoured, `/health` is a ready health check, and
`node scripts/doctor.mjs https://your-host` tells you exactly what a deployment is getting wrong.

A `Dockerfile`, `render.yaml`, `Procfile` and `vercel.json` are included. Full instructions, proxy notes
(WebSocket upgrade headers) and a "page does not load" checklist: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

Vercel cannot run the multiplayer server (no long-lived process, no WebSocket upgrade), so `vercel.json` deploys the
static build instead: build command `node scripts/build-static.mjs`, output directory `dist`, install step skipped.
That gives a playable offline match against bots. For real multiplayer, deploy the Node server to Render/Railway/Fly
and point players at it.

**Static hosting (Vercel, Netlify, GitHub Pages):** run `npm run build:static` and publish `dist/`. The page then
detects that no backend exists, starts the *same* authoritative simulation inside the browser and plays a full
offline match against 5 bots — one player, same movement, weapons, recoil, scoring and respawns. Online
multiplayer still needs a Node host, because two devices must share one simulation.

> Nothing is faked: on a static host the menu says `NO SERVER · OFFLINE PRACTICE AVAILABLE` and the match banner
> says `OFFLINE PRACTICE`, so it is always clear which mode you are in.

## Controls

| Action | Keyboard / mouse | Touch |
| --- | --- | --- |
| Move | `W` `A` `S` `D` | left stick |
| Sprint | `Shift` | stick pushed to the edge |
| Crouch / slide | `Ctrl` or `C` (while sprinting: slide) | crouch button |
| Jump | `Space` | jump button |
| Fire | `LMB` (hold for automatic) | fire button (hold) |
| Aim / scope | `RMB` (sniper scopes in) | aim button |
| Reload | `R` | reload button |
| Switch weapon | `1` `2` `3` or wheel | weapon cycle |
| Scoreboard | `Tab` (hold) | scoreboard button |
| Pause / settings | `Esc` | menu button |

Pointer lock is optional: if the browser refuses it (sandboxed iframes, some embedded previews), the client
falls back to drag-look automatically.

## Feature status

**Implemented and tested**

- Authoritative 60 Hz server: damage, ammo, fire rate, spread, reloads, health, respawns, score, match clock.
- Client prediction of local movement + reconciliation against `you.moveState`, with a decaying visual offset
  instead of rubber-banding, and replayed unacknowledged inputs.
- Remote player interpolation at 20 Hz snapshots / 100 ms render delay, server-side lag compensation (≤250 ms).
- Hitscan ballistics with falloff, head/torso/limb zones, spawn protection, friendly-fire rejection.
- Three fictional weapons with recoil patterns, bloom, ADS/scope FOV, dual ammo pools, switch timers.
- Stylised-realism renderer: procedurally generated concrete/metal/canvas/road textures, sun + shadows, fog,
  emissive signage, containers, catwalks, tracers, impact decals and particles.
- First-person viewmodels built at runtime for all three weapons, with sway, bob, reload and recoil animation.
- Frostbite-style HUD: vitals, ammo, reload arc, weapon slots, killfeed, hitmarkers, damage arcs, scope overlay,
  scoreboard, death/respawn countdown, match result, netgraph, toasts.
- Menu with callsign, team, loadout, graphics/quality/render-scale/sensitivity/FOV/volume/invert-Y settings.
- Procedural audio (WebAudio): per-weapon shots, reloads, steps, hits, kill confirm, ambience.
- Mobile touch layout with scaling, and desktop keyboard/touch input merging for hybrid devices.
- Server-side AI: perception (FOV + line of sight), patrol, investigation, engagement, cover, reload, difficulty.
- Match flow: warmup → live → result → restart, bots auto-filling to 3v3.

**Scaffolded in UE5 (not yet built as content)**

`Unreal/Source/ProjectFrontline` contains the C++ architecture: character, controller, player state, game state,
TDM game mode, weapon component + data asset, health component, AI controller, mission objective component and
central tuning settings. See [Unreal/README.md](Unreal/README.md) and
[docs/EU5_PORTING.md](docs/EU5_PORTING.md). Meshes, animations, Niagara FX and the level are Content work that
needs the editor; this repository ships the code, data tables and import plan.

## Project layout

```
client/            browser client (ES modules, no bundler)
  js/world.js      renderer, map build, procedural textures, players, FX
  js/player.js     local prediction, reconciliation, firing, camera, recoil
  js/viewmodel.js  first-person weapon models + animation
  js/net.js        WebSocket transport, snapshot interpolation, ping
  js/hud.js        all DOM HUD elements
  js/main.js       bootstrap, menu, frame loop, event wiring
server/            authoritative simulation (Node + ws)
shared/            simulation code imported by BOTH sides (no DOM, no three)
  constants.js     tuning constants (movement, net, match, physics)
  weapons.js       weapon data + ballistics helpers
  movement.js      deterministic step function used by prediction and server
  collision.js     AABB/cylinder collision, raycasts, support height
  map.js           KARST TRAINING FACILITY definition (colliders, props, spawns, patrol)
  protocol.js      message schema, validation, flag packing
  ballistics.js    hit resolution and hit zones
Unreal/            UE5.4 C++ scaffold, config, and exported data tables
docs/              architecture, networking, gameplay, testing, milestones, porting, deployment
vendor/            pinned three.js build + the two addons the client imports
scripts/           headless smoke tests, static build, tuning exporter, deployment doctor
test/              90 node:test cases
```

## Design decisions

- **One simulation, three consumers.** `shared/` is plain ESM with no DOM or three.js imports, so the server and
  the client run the exact same `stepMovement`, collision and ballistics code. Prediction cannot drift from
  authority because it is literally the same function. `server/game.js` is DOM-free too, which is why the static
  build can ship it to the browser and run the authority in-tab (`client/js/localnet.js`).
- **The server is the only judge.** The client sends intent; the server decides ammo, timing, damage and score.
  Fire rate, magazine size, spread and reload timing are all validated server-side.
- **Smoothness over snapping.** A correction is turned into a temporary visual offset that decays, so a
  20 Hz snapshot stream still feels like 60 Hz.
- **Data over code.** Weapons, the map, bot profiles and match rules are data; adding a weapon touches one
  config object, not the shooting code.
- **Mobile is a first-class input**, not a port: touch state is merged with keyboard, and the HUD scales.

Read next: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/NETWORKING.md](docs/NETWORKING.md) ·
[docs/GAMEPLAY.md](docs/GAMEPLAY.md) · [docs/TESTING.md](docs/TESTING.md) · [docs/MILESTONES.md](docs/MILESTONES.md) ·
[docs/EU5_PORTING.md](docs/EU5_PORTING.md).

## Known limits

- The web build is a **vertical slice**: one map, one mode, no progression, no persistence, no accounts.
- The built-in WebSocket server is deliberately minimal (no permessage-deflate, no extensions); it is validated
  against the `ws` client in tests and is sufficient for the game's JSON protocol.
- The prototype server is a single match per process and trusts the TCP/WebSocket transport for ordering.
- UE5 assets (level, meshes, anims, Niagara) are not included; the C++ scaffold compiles against UE 5.4 once
  content classes referenced by Blueprints exist.
- No anti-cheat beyond server authority: a modified client can still aim perfectly (as in most PC shooters);
  it cannot fabricate damage, ammo or score.

## Licence

Original work, all rights reserved. Bundled third-party code: three.js (MIT, vendored in `vendor/`).
Development-only dependencies: jsdom and ws (both MIT), used by the test suite.
