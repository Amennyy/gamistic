# Porting to Unreal Engine 5

The web build is the reference implementation: it proves the feel, the tuning and the network model in a form
that can be run anywhere. The UE5 scaffold in `Unreal/` is the bridge to the shipping product.

Target: **UE 5.4**, Windows PC + Android, first-person, stylised realism.

## System mapping

| Web prototype | Unreal scaffold | Notes |
| --- | --- | --- |
| `shared/constants.js` | `UPFGameSettings` (DeveloperSettings) | Values are editable in Project Settings; metres are converted to centimetres. |
| `shared/movement.js` | `APFCharacter` + `UCharacterMovementComponent` | Same speeds, gravity scale 1.99, jump 550, slide via `LaunchCharacter`. |
| `shared/collision.js` | UE collision + `LineTraceSingleByChannel` | The spatial hash and cylinder tests are replaced by Chaos queries. |
| `shared/weapons.js` | `UPFWeaponDataAsset` + `Data/Weapons.csv` | One asset per weapon; the CSV imports as a DataTable. |
| `server/game.js` fire validation | `UPFWeaponComponent` (Server RPCs) | Server fires on a repeating timer while the trigger is held; ammo, rate, reload all server-side. |
| `shared/ballistics.js` zone math | `UPFWeaponComponent::ZoneFromHit` + bone names | Height fallback retained for placeholder meshes. |
| health/damage | `UPFHealthComponent` | Replicated health, spawn protection, death delegate. |
| `server/game.js` match rules | `APFTDMGameMode` + `APFGameState` | Warmup, clock, score limit, respawn timers, team balance, bot fill. |
| `server/bots.js` | `APFBotController` (+ optional Behavior Tree) | Real AI perception; state machine fallback mirrors the JS brain. |
| mission objectives | `UPFMissionComponent` | Reach / eliminate / interact / defend / survive / extract. |
| `client/js/net.js` | UE replication (property + RPC) | No custom protocol needed for the prototype. |
| `client/js/hud.js` | UMG widgets | The DOM HUD is the visual spec: same layout, same data. |
| `client/js/touch.js` | UMG virtual joystick + buttons | Enhanced Input touch triggers. |
| `client/js/audio.js` | MetaSounds | Procedural synthesis becomes MetaSound graphs. |

## Replication model

Unreal already gives the two properties the prototype implements by hand:

1. **Client prediction** — `UCharacterMovementComponent` predicts and reconciles automatically. Do not write a
   parallel predictor; instead keep the tuning identical and use `FSavedMove_Character` only if a custom move
   (slide) needs better prediction.
2. **Lag compensation** — Unreal has no built-in server rewind for hitscan. Add a `UPFLagCompensationComponent`
   that stores `{ServerTime, Location, CapsuleHalfHeight}` per pawn for 1 s and rewinds before the trace, exactly
   as `server/game.js` does. The web prototype's 250 ms cap and history window are the tuned starting point.

Aim stays client-authoritative (`bUseControllerRotationYaw`, `RemoteViewPitch`) as in every UE shooter; the server
validates fire rate, ammo, reload, spread roll and damage.

## Content work required (needs the editor)

- `Content/Maps/KarstTrainingFacility` — rebuild the blockout from `shared/map.js` (114 colliders, containers,
  signal house, catwalk, warehouse, perimeter). Tag `PlayerStart`s `Halden` / `Varkaan`.
- `Content/Characters/` — soldier skeletal mesh + first-person arms, `head`/`neck_01`/`hand_*`/`calf_*` bones used
  by the zone check, fire/reload/equip montages.
- `Content/Weapons/` — VK-74, M-90 KESTREL, SD-9 VECTOR meshes and `UPFWeaponDataAsset` instances matching
  `Unreal/Data/Weapons.csv`.
- `Content/AI/BT_FrontlineBot` + `BB_FrontlineBot` (keys `TargetActor`, `LastSeenLocation`, `BotState`).
- `Content/UI/` — UMG widgets for HUD, scoreboard, death screen, match result, settings.
- `Content/Audio/` — MetaSounds for the three weapons, footsteps, impacts, ambience.
- `BP_PFCharacter`, `BP_PFPlayerController` (assign Enhanced Input assets), `BP_PFTDMGameMode` (assign
  `BotCharacterClass`/`BotControllerClass`).

## Build steps

1. Install UE 5.4 with the Android toolchain if mobile is in scope.
2. Copy `Unreal/` into a new project folder (or open it directly as a code project).
3. Right-click `ProjectFrontline.uproject` → *Generate Visual Studio project files* → build `Development Editor`.
4. Open the project; create the content listed above. The C++ classes appear in the Content Browser.
5. Import `Unreal/Data/Weapons.csv` as a DataTable, then create one `UPFWeaponDataAsset` per row (or add a
   DataTable→DataAsset importer; the CSV is the tuning contract either way).
6. Set the GameMode and default map in Project Settings → Maps & Modes.
7. Package for Win64, then Android (ASTC, Vulkan/ES3.1, landscape lock).

## Performance targets

| Platform | Target | Approach |
| --- | --- | --- |
| Windows PC | 1080p 60 fps on a GTX 1660-class GPU | Forward shading, 1 dynamic sun + CSM, Lumen off for multiplayer, Nanite off for the blockout |
| Android | 30–45 fps on a Snapdragon 8-series | Mobile forward, static lighting allowed, 1 CSM, reduced particle counts, 720p render scale |

The web prototype's quality profiles are the reference for what to cut first: shadows, extra point lights,
particle density, render scale.

## What to keep from the web build, no matter what

- **The tuning.** It was playtested into shape; the CSVs prevent silent drift.
- **The authority split.** Client aims, server judges. Do not add client-side damage.
- **The reconciliation feel.** If UE's stock prediction feels different, adjust the camera smoothing rather than
  loosening authority.
- **The HUD information hierarchy.** Vitals bottom-left, ammo bottom-right, killfeed top-right, compass top-centre,
  match clock top-centre. Players read it without being told.
