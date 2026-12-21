# Testing

```bash
npm test               # all 90 tests, ~22 s
npm run test:unit      # shared simulation + server rules
npm run test:ai        # bot perception, engagement, friendly fire
npm run test:client    # prediction, HUD DOM, render module contracts
npm run test:e2e       # boots a real server, two ws clients
node --test test/routing.test.js  # deployment routing + built-in WebSocket server
npm run doctor         # live deployment self-check
npm run smoke:render   # mocked-WebGL2 construction + 30 render frames
npm run smoke:app      # real client in JSDOM: menu -> join -> move -> fire
npm run smoke:offline  # static build with NO backend: menu, offline match, move, fire
npm run test:offline   # LocalNet transport + static build contents
npm run verify         # npm test + render smoke + offline smoke + Unreal checks
```

## What is covered

| File | Tests | Proves |
| --- | --- | --- |
| `test/movement.test.js` | 14 | Determinism, acceleration, friction, jumping, crouch, slide, stairs, spawn resolution, collision support. |
| `test/weapons.test.js` | 12 | Fire interval, falloff curves, zone multipliers, recoil determinism, spread cone bounds, ammo/reload helpers, loadouts. |
| `test/game.test.js` | 7 | Authority: fire-rate rejection, magazine accounting, reload, friendly fire, lag-comp, damage ladder, input flood. |
| `test/bots.test.js` | 5 | Patrol, FOV/LOS detection, engagement, wall occlusion, progressive aim, no friendly fire. |
| `test/client-player.test.js` | 10 | Prediction parity with `stepMovement`, seq/packing, reconciliation replay, correction smoothing, auto vs semi fire, empty-mag reload, ADS/scope FOV, death lockout, look input. |
| `test/client-ui.test.js` | 8 | HUD DOM (vitals, ammo, reload, killfeed cap, clock, scope, hitmarker, death, scoreboard, damage arcs) and `NetClient` (join, interpolation, match, ping, fire payload, disconnect). |
| `test/client-render.test.js` | 3 | Render module contracts: `World`, `ViewModel`, `surfaceMaterial` exports; every map material has a texture spec. |
| `test/server.e2e.test.js` | 1 | Real server + two `ws` clients: join, teams, bot fill, identical scores, replicated movement, shot broadcast, server ammo decrement, double-fire rejection, reload refill. |
| `test/assets.test.js` | 5 | Every bare import is in the import map and committed, every relative import resolves inside a served root with matching filename casing, page assets exist, every DOM id the code queries exists, CSS `url()` targets exist. |
| `test/websocket.test.js` | 8 | The built-in RFC 6455 server, driven by a raw TCP client: handshake accept key, wrong path, masked echo, fragmented reassembly, ping/pong, 16-bit lengths, unmasked-frame rejection, payload cap. |
| `test/localnet.test.js` | 5 | Offline transport: local match with bots, movement through the shared simulation, fire-rate-limited ammo with no double-spend, welcome/snapshots are deep copies (no aliasing of authority), disconnect stops the loop. |
| `test/build-static.test.js` | 5 | Static build: it runs, ships every asset the page imports (including the import map), contains the DOM-free `server/game.js` + `bots.js` for in-browser authority, imports no Node-only modules, and stays under 8 MB. |
| `test/routing.test.js` | 7 | Deployment: page at `/` and `/client/`, every imported module and its MIME type, vendored three, proxy path prefixes, traversal rejection, `/health`, and a WebSocket handshake + join through the built-in server. |

`scripts/app-smoke.mjs` is the closest automated substitute for a human opening the page: it boots the real
`main.js` in JSDOM with a mocked GPU, clicks **DEPLOY**, joins the real server, presses `W`, asserts the player
moved, fires and asserts ammo dropped, verifies snapshots and match state, and fails on any client error.

`scripts/offline-smoke.mjs` is the static-deployment equivalent of `app-smoke.mjs`: it builds `dist/`, serves it with
`/health` and `/ws` deliberately 404ing (exactly what Vercel/Pages do), boots the real client in JSDOM, asserts the
menu reports `NO SERVER · OFFLINE PRACTICE AVAILABLE`, crawls the built module graph by URL (at the domain root
and under a `/gamistic/` subpath) so a broken import map fails here instead of on the live site,, deploys, asserts a local match with 5 bots, moves on `W`,
and fires — checking that predicted ammo and the in-tab authority agree. It caught the aliasing bug where a
predicted shot decremented server ammo twice.

`scripts/render-smoke.mjs` constructs the real `World` and `ViewModel` against a mocked WebGL2 context, builds
all three weapons, spawns 30 frames of avatars/tracers/decals/impacts and switches quality profiles. It catches
API misuse and missing materials; it cannot judge how anything looks.

## Test conventions

- Tests import production modules directly; nothing is mocked except browser globals.
- jsdom globals are installed with `Object.defineProperty` (`defineGlobal`) because Node 22 exposes
  `navigator`, `WebSocket` and `location` as getter-only.
- Any test that creates a `NetClient` or `LocalNet` must disconnect it; their ping/interpolation/simulation timers
  otherwise keep the event loop alive and `node --test` hangs. `LocalNet` tests register `t.after(() => net.disconnect())`
  so a failed assertion cannot hang the run.
- Server tests inject `send`/`broadcast`/`log` callbacks, so no sockets are needed.
- e2e picks a random port in 3500–3900 and waits for `/health`, so it can run while `npm start` is already bound
  to 3000.

## Manual QA checklist (browser / device)

Not automatable here because no browser binary is available in this sandbox. Run through this before calling a
build playable:

**Desktop**

1. Page loads with no console errors; menu shows the map behind a dimmed overlay.
2. Deploy → pointer lock on click; `Esc` pauses and releases the cursor; resume re-locks.
3. WASD + sprint + crouch + slide (Ctrl while sprinting) feel responsive; stairs and catwalk are climbable.
4. Fire auto/semi correctly; reload arc fills; empty-mag reload is slower; switching weapons resets the bloom.
5. ADS tightens FOV; sniper shows the scope and hides the weapon model.
6. Hit an enemy: hitmarker, damage number, killfeed; get hit: red arc from the correct direction.
7. Death screen counts down; respawn returns full health and ammo.
8. `Tab` scoreboard sorts by kills; match end panel shows the winner and restarts.
9. Settings: sensitivity, FOV, invert Y, volume, quality and render scale all take effect and persist on reload.

**Mobile**

1. Touch controls appear only on touch-first devices; stick and buttons do not overlap the HUD.
2. Aim drag works without scrolling the page; fire/aim/reload reachable with thumbs.
3. Frame rate stays playable on the "Low" profile; render scale slider helps.
4. Rotating the device resizes the canvas without stretching the HUD.

**Two-player**

See the manual test in [NETWORKING.md](NETWORKING.md#manual-two-player-test).

## Deployment regression

The original deployment failed with the host's "page not found": the process imported `ws`, so a checkout without
`node_modules` crashed before listening. The runtime now has zero dependencies (vendored three, built-in WebSocket
server), and `test/routing.test.js` plus `scripts/doctor.mjs` cover exactly that path — including booting a copy of
the repo with `node_modules` deleted.

## Gaps / next tests

- A visual regression harness (screenshot diffing) once a browser binary is available in CI.
- Fuzzing `parseMessage` with hostile payloads (truncated JSON, huge arrays, NaN floods).
- Long-run soak: 30 minutes of bot-only matches to catch leaks in the snapshot buffer and particle pools.
- A dedicated `ws` load test with 6+ simulated clients to measure bandwidth headroom.
