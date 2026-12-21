# Architecture

PROJECT FRONTLINE is built as a **deterministic shared simulation** with two front-ends: a browser client and a
UE5 C++ scaffold. Everything that decides the outcome of a match lives in `shared/` and in the `Game` class —
which normally runs in `server/`, and, on a static host with no backend, runs inside the browser tab instead
(`client/js/localnet.js`). The rules do not change between the two: same file, same 60 Hz loop, same protocol.

## Layers

```
                       ┌──────────────────────────────┐
                       │        client/ (browser)     │
                       │  main → net → player → hud    │
                       │  world (three.js) + viewmodel │
                       └──────────────┬───────────────┘
                                      │  JSON over WebSocket
                       ┌──────────────▼───────────────┐
                       │      server/ (Node + ws)     │
                       │  index → game → bots          │
                       └──────────────┬───────────────┘
                                      │
        ┌─────────────────────────────▼─────────────────────────────┐
        │ shared/  constants · math · movement · collision · weapons │
        │          map · ballistics · protocol                      │
        │  no DOM, no three.js, no Node APIs — imported by both ends │
        └───────────────────────────────────────────────────────────┘
```

### `shared/` — the contract

| File | Responsibility |
| --- | --- |
| `constants.js` | Movement, net, match and physics tuning. Single source of truth. |
| `math.js` | Object-vector helpers, angle wrap/damp, deterministic `mulberry32` PRNG, angle↔direction. |
| `movement.js` | `stepMovement(state, input, dt, world)` — the one movement integrator used by client prediction and server authority. Also eye position and spawn resolution. |
| `collision.js` | AABB/cylinder broadphase + narrowphase, `supportInfo` (surface height + material), ray casts. |
| `weapons.js` | Weapon configs, spread, recoil, damage falloff, reload/ammo helpers. |
| `ballistics.js` | `castShot(world, targets, origin, dir)` — nearest of world/player hits, hit zone from height. |
| `map.js` | KARST TRAINING FACILITY: 80×80 m, 114 colliders, props, 12 spawns, 13-point bot patrol, cover points, sky/fog/lighting. |
| `protocol.js` | Message names, `sanitiseInput`/`sanitiseFire`, snapshot shaping, flag packing. |

Because the prediction and the authority call the exact same functions, they cannot disagree about step height,
gravity, air control or collision. That is the core anti-drift decision of the project.

### `server/`

- `index.js` — HTTP static server with a **whitelist** (`/`, `/css`, `/js`, `/shared`, `/client`, `/vendor`),
  `/health`, `/ws` upgrade, 60 Hz fixed loop, per-socket client state, 20 Hz snapshot broadcast. Routing tolerates
  a proxy path prefix and serves the page at both `/` and `/client/`.
- `websocket.js` — a small RFC 6455 server (handshake, masking, fragmentation, ping/pong, close codes, payload
  cap) so the runtime has **no npm dependencies**. The protocol layer above it still validates every message.
- `game.js` — match simulation: join/team/loadout, input ingestion (rate-limited to one per tick), fire
  validation (rate, magazine, reload, switch timers, spawn protection), spread rolled from a server seed,
  damage + kills + score, respawn timers, match clock and states, per-player movement history for lag comp.
- `scripts/build-static.mjs` copies the client plus `shared/`, `vendor/` and the DOM-free `game.js`/`bots.js`
  into `dist/`; that build is what Vercel publishes, and it plays offline against bots.
- `bots.js` — `perceive`, `updateBot`, `BOT_PROFILES` (reaction, aim error, burst discipline), patrol→investigate
  →engage→cover→reload state machine. Bots are just players with `isBot: true`, so they obey the same weapon,
  collision and damage rules as humans.

### `client/`

| Module | Responsibility |
| --- | --- |
| `main.js` | Boot, menu, loadout, settings application, frame loop (fixed 60 Hz sim + render), event wiring. |
| `net.js` | WebSocket lifecycle, snapshot buffer + interpolation, ping/RTT, reconnect handling. |
| `localnet.js` | `LocalNet`, a transport with the same surface as `NetClient` that runs the real `Game` in-tab: static hosting has no server, so the authority (and the bots) move into the page. Messages are deep-copied on delivery so predicted state can never alias authoritative state. |
| `player.js` | `LocalPlayer`: input sampling, predicted movement, reconciliation + visual offset, firing, ammo prediction, ADS/scope, recoil, death lockout, respawn. |
| `world.js` | `three` renderer, procedural textures, map geometry, avatars, tracers, decals, particles, lighting/fog, quality scaling. |
| `viewmodel.js` | Runtime-built first-person models for all three weapons, sway/bob/reload/recoil animation, muzzle flash. |
| `hud.js` | All DOM HUD: vitals, ammo, killfeed, hitmarker, damage arcs, scope, scoreboard, death, match end, netgraph. |
| `input.js` | Keyboard/mouse + pointer lock with a drag-look fallback, merged touch state, sensitivity, ADS multiplier. |
| `touch.js` | On-screen stick, buttons, fire/aim, scaling. |
| `audio.js` | Procedural WebAudio synthesis: per-weapon shots, reloads, footsteps, hits, ambience. |
| `settings.js` | Persisted settings (`frontline.settings.v1`), quality profiles, touch detection. |

## Frame model

- **Server**: fixed 60 Hz simulation. Inputs are consumed at most once per tick; snapshots go out at 20 Hz.
- **Client simulation**: fixed 60 Hz accumulator (`FIXED_DT`), independent of display refresh.
- **Client rendering**: every animation frame, with remote players interpolated 100 ms in the past.
- **Reconciliation**: each snapshot carries `ack` (last processed input seq) and the authoritative move state.
  The client drops acknowledged inputs, resets to the server state, replays the remaining inputs, and converts
  the difference between the old and new predicted position into a decaying `visualOffset`. Hard snaps only
  happen above 2.5 m (teleport/respawn).

## Rendering budget

Stylised realism was chosen over PBR realism: flat-shaded geometry, procedural 256–512 px textures, one sun with
PCF shadows, 150 m fog, emissive signage, and a small particle pool. Quality profiles scale pixel ratio, shadow
map size, extra point lights, particle counts and map detail:

| Profile | Pixel ratio | Shadows | Extra lights | Particles |
| --- | --- | --- | --- | --- |
| Low | ≤1.0 | off | off | minimal |
| Medium (default) | ≤1.35 | 1024 PCF | off | standard |
| High | ≤1.8 | 2048 PCF | on | full |

The client never loads a CDN asset: three.js is committed in `vendor/` and served as `/vendor/*`, and every
texture is generated at runtime. That is what makes the build deployable with zero installs.

## Extension recipes

**New weapon** — add an entry to `WEAPONS` in `shared/weapons.js` (damage, rpm, mag, spread, recoil, range,
viewmodel kind). Server validation, HUD, viewmodel geometry, audio and loadout UI read from it. Then add a
`UPFWeaponDataAsset` in Unreal and re-run `npm run export:tuning` for the CSV twin.

**New map** — add a `MAP` object with `colliders`, `props`, `spawns`, `patrol`, `cover`, `sky`, `lighting`.
Nothing else changes; bots and spawn logic are map-agnostic.

**New mode** — the match state machine lives in `server/game.js` (`warmup → live → ended`) and scoring in
`_onKill`. A new mode implements those three hooks; the client already renders any `match` payload it receives.

**New HUD element** — add markup to `client/index.html`, style in `style.css`, and a method on `HUD`. Keep DOM
reads out of the frame loop.
