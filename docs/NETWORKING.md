# Networking

The prototype's polish priority is the **two-player authoritative network test**: two browsers, one server, no
rubber-banding, no divergent scores, no client-fabricated hits.

## Authority model

| Owned by the server | Owned by the client |
| --- | --- |
| Position (validated by replay), health, ammo, reload timing, fire rate, spread, damage, kills, score, respawn, match clock, bot decisions | Look direction (yaw/pitch), input intent (move/jump/crouch/sprint/ADS/fire), local camera, HUD, audio, viewmodel animation |

A modified client can aim well; it cannot fire faster than the weapon allows, reload faster than configured,
spend ammo it does not have, damage a teammate, or change the score.

## Rates

| Parameter | Value |
| --- | --- |
| Server simulation | 60 Hz fixed |
| Client prediction | 60 Hz fixed |
| Snapshots | 20 Hz |
| Remote interpolation delay | 100 ms |
| Lag-compensation rewind cap | 250 ms |
| Movement history kept | 1 s per player |
| Client timeout | 12 s |
| Max input `dt` accepted | 50 ms |
| Input flood guard | one input per tick per player |
| Fire-rate tolerance | 1.08× nominal interval |

## Protocol (v1, JSON over WebSocket)

Transport: a built-in RFC 6455 server (`server/websocket.js`) speaking text frames, with ping/pong heartbeat,
a 32 KB payload cap and masked-frame enforcement. No third-party WebSocket dependency is required to deploy.

Client → server: `join`, `input`, `fire`, `reload`, `switch`, `ping`, `team`, `loadout`, `ready`.
Server → client: `welcome`, `snap`, `shot`, `damage`, `kill`, `respawn`, `match`, `pong`, `pjoin`, `pleave`,
`error`, `chat`.

`join` carries `{ name, team, protocol }`. `welcome` returns identity, map, tick/snapshot rates, server time, the
match block, all players and the newcomer's own state.

### Input

```json
{ "t": "input", "seq": 412, "fwd": 1, "side": -0.25, "yaw": 1.31, "pitch": -0.04,
  "flags": 5, "dt": 0.0166 }
```

`flags` is a bitmask: `1` jump, `2` crouch, `4` sprint, `8` ADS, `16` fire. The server clamps `fwd`/`side` to
[-1, 1], pitch to ±89°, `dt` to [1 ms, 50 ms], and discards malformed messages (`parseMessage` + `sanitiseInput`).
`dt` is accepted only as a hint: the server always steps with `1/60`, so accelerating the clock gains nothing.

### Fire

```json
{ "t": "fire", "yaw": 1.29, "pitch": -0.02, "shotIndex": 7, "clientTime": 12345, "spreadSeed": 918273 }
```

The server ignores `spreadSeed` from the client and rolls spread from its own seed, then broadcasts the resolved
shot (`origin`, `end`, `hitType`, `surface`, `zone`, `lethal`) so every client draws the same tracer. The shooter
also receives `weaponevent` + `damage` events for hit confirms.

### Snapshot

```json
{ "t": "snap", "tick": 9012, "ack": 412, "match": { "state": "live", "countdown": 214.4, "scores": {...} },
  "players": [ { "id": 3, "pos": [x,y,z], "yaw": 1.3, "pitch": 0, "flags": 2, "hp": 87, "alive": true,
                 "weapon": "ar", "height": 1.8, "speed": 2.2, "sprinting": false, "crouched": false } ],
  "you": { "streak": 2, "respawnAt": 0, "reloadProgress": 0, "alive": true,
           "ammo": {...}, "loadout": [...], "weapon": "ar",
           "moveState": { "pos": [...], "vel": [...], "onGround": true, ... } } }
```

`you.moveState` is the reconciliation contract. `ack` is the last input sequence included in this authoritative
state.

## Client prediction and reconciliation

1. Sample input, assign `seq`, run `stepMovement` locally, apply immediately, store `{seq, input}` in `pending`.
2. Send the input (with the same seq) to the server.
3. On snapshot: drop every pending input with `seq <= ack`.
4. Compare the predicted position with `you.moveState.pos`. If the error exceeds 2.5 m, hard-snap (respawn,
   teleport). Otherwise keep the old predicted position, copy the authoritative state, replay all pending inputs
   through the same `stepMovement`, and set `visualOffset = oldPredicted - newPredicted`.
5. Decay `visualOffset` exponentially in `updateVisual` and add it to the rendered camera position. The player
   never sees the correction as a jolt; the simulation is already exact.

The test `test/client-player.test.js` asserts both halves of this contract: replaying N inputs reproduces the
server's position, and an injected correction produces a visual offset that decays without changing the logical
position.

## Remote players

Snapshots are buffered with server timestamps. Rendering samples the buffer at `now - 100 ms`, lerps position and
damps yaw/pitch, so 20 Hz updates look like 60 Hz at LAN latency and degrade gracefully (freeze, then snap) on
packet loss.

## Lag compensation

The server keeps ~1 s of per-player `{ t, pos, height, crouched }` history. When resolving a shot it rewinds
targets to the shooter's estimated view time (clamped to 250 ms) before the raycast. `test/game.test.js` and the
two-client e2e cover hit registration; `shared/ballistics.js` keeps the zone math identical on both sides.

## Bandwidth

Six players at 20 Hz of JSON snapshots is roughly 20–35 KB/s down per client, well inside budget for a prototype.
The message shapes are versioned (`PROTOCOL_VERSION`) so a bit-packed binary encoder can replace JSON without
touching gameplay code. The obvious next steps are:

1. Quantise position to 1 cm and angles to 16 bits, pack flags into one byte (already modelled: `packFlags`).
2. Delta-encode against the last acknowledged snapshot.
3. Switch to binary WebSocket frames and a compact schema.

## Manual two-player test

1. `npm start`.
2. Open `http://<host>:3000` in two windows (or one PC + one phone on the same network).
3. Deploy both players onto opposite teams.
4. Verify: both HUDs show the same clock and score; each player sees the other move smoothly; shots produce
   identical tracers on both screens; only one death is registered per kill; the killfeed matches on both.
5. Pull the network (devtools → offline) for 3 s: the client should keep predicting locally, then reconcile on
   reconnect without teleporting more than 2.5 m.

The automated equivalent is `test/server.e2e.test.js`, which boots the real server, connects two `ws` clients and
asserts identity, team assignment, bot fill, identical scores, replicated movement, shot broadcast, server-side
ammo decrement, fire-rate rejection and reload refill. `scripts/app-smoke.mjs` additionally drives the real client
through join → move → fire.
