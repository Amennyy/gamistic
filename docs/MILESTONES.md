# Milestones

The blueprint was cut into milestones so that a playable build exists at every step. This is the honest status of
each, with the evidence attached.

| # | Milestone | State | Evidence |
| --- | --- | --- | --- |
| M0 | Repo, tooling, shared simulation core | **Done** | `shared/*`, 33 unit tests |
| M1 | Authoritative server + protocol | **Done** | `server/*`, `test/game.test.js`, e2e |
| M2 | Playable client: movement, camera, shooting, HUD | **Done** | `client/*`, `scripts/app-smoke.mjs` |
| M3 | Two-player network test (the chosen polish target) | **Done** | `test/server.e2e.test.js`, prediction/reconciliation tests |
| M4 | Stylised-realism art pass | **Done (procedural)** | `client/js/world.js`, texture/lighting/fog system, render smoke |
| M5 | AI opponents | **Done** | `server/bots.js`, `test/bots.test.js` |
| M6 | Mobile touch controls | **Done** | `client/js/touch.js`, input merging, HUD scaling |
| M7 | UE5 C++ scaffold | **Done (code + data)** | `Unreal/**`, `Unreal/Data/*.csv` |
| M8 | Campaign mission "Operation Blackout" | **Designed, not built** | Mission component + design in `docs/EU5_PORTING.md` |
| M9 | Progression, accounts, matchmaking | **Not started** | Out of prototype scope |

## M0 — foundation

- ES modules, no bundler. Node ≥ 20.
- Shared movement/collision/ballistics so client prediction and server authority cannot drift.
- 80 tests green via `npm test`.

## Deployment hardening (post-review)

Found while triaging a "page not found" deployment: the process imported `ws`, so a host that started it without
`npm install` crashed before binding the port, and the proxy answered for it. The runtime is now dependency-free
(vendored three.js, built-in RFC 6455 server), routing tolerates proxy prefixes, and `test/routing.test.js` +
`scripts/doctor.mjs` cover the failure mode.

## M1 — authority

- 60 Hz fixed loop, 20 Hz snapshots, 12 s timeout, input flood guard, sanitised inputs.
- Server owns ammo, reload, fire rate, spread seed, damage, score, respawn and match state.
- Health/ammo/score verified by tests that fire faster than the weapon allows and expect rejection.

## M2 — playable client

- Menu → deploy → fight → die → respawn → result → restart loop is fully wired.
- Hitscan with tracers, impact decals/particles, muzzle flash, hitmarkers, damage arcs.
- Automated proof: `scripts/app-smoke.mjs` boots the real client, joins, moves 4.5 m on `W` and consumes rounds while holding fire.

## M3 — two-player network test

Acceptance from the blueprint:

| Requirement | Status |
| --- | --- |
| Both clients see identical scores and match clock | ✅ asserted in e2e |
| Movement replication within one capsule of the sender | ✅ asserted (< 0.6 m) |
| Shot broadcast carries shooter, origin, end | ✅ asserted |
| Server-side magazine accounting | ✅ asserted |
| Double fire in one tick rejected | ✅ asserted |
| Reload refills from reserve | ✅ asserted |
| No rubber-banding under correction | ✅ unit test: correction becomes a decaying visual offset |

Remaining risk: behaviour under real packet loss (WebSocket is TCP, so loss becomes stalls). A production build
needs UDP/WebTransport or a custom reliable-UDP layer; the protocol is versioned to allow that swap.

## M4 — visual pass

Procedural textures (concrete, corrugated metal, asphalt, canvas, grating, signage), sun + PCF shadows, fog,
emissive signs, container stacks, catwalks, jersey barriers, watch tower, perimeter fence; runtime-built
first-person weapons; three quality profiles. Stylised realism: bold shapes, art-directed palette, no PBR
photo-realism.

What is still missing versus a AAA-looking slice: authored high-poly meshes, hand-painted decals, animation rig,
and post-processing (bloom is faked via emissive + tone mapping). Those are content tasks for UE5.

## M5 — AI

Patrol → investigate → engage → cover → reload; FOV/LOS perception with short memory; three difficulty profiles;
bots fill the lobby to 3v3 so a single player still gets a firefight. Five tests cover perception, engagement,
wall occlusion, aim convergence and friendly fire.

## M6 — mobile

Touch stick + buttons + fire/aim/reload, HUD compaction, safe-area padding, coarse-pointer detection, and merged
keyboard/touch input so hybrid laptops are not locked into touch mode. Not yet profiled on a physical Android
device (no device in this environment).

## M7 — UE5 scaffold

Code-only scaffold that mirrors the prototype 1:1 by name and by tuning: character, controller, player state,
game state, TDM game mode, weapon component + data asset, health component, AI controller, mission component,
central developer settings, plus exported CSV tables. Compilation requires UE 5.4 and the content classes the
Blueprints reference; see `Unreal/README.md`.

## M8 — Operation Blackout (next)

Vertical-slice mission, ~15 minutes: insert → secure the relay station → defend against two waves → extract under
fire. Uses the mission objective component (reach / eliminate / interact / defend / survive / extract), a squad of
two friendly AI, and scripted bot waves. The multiplayer rules stay untouched; only the game mode and mission data
differ.

## Explicitly out of scope for the prototype

Ranked matchmaking, accounts, cosmetics, battle pass, anti-cheat beyond server authority, voice chat,
cross-platform progression, and console certification work.
