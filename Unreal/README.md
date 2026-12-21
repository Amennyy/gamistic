# PROJECT FRONTLINE — Unreal Engine 5 scaffold

C++ architecture for the shipping build, mapped one-to-one onto the playable web prototype. This is **code and
data**, not a cooked project: meshes, animations, Niagara effects, audio and the level are content tasks that need
the editor.

- Engine: **UE 5.4**
- Targets: **Windows 64-bit** + **Android** (landscape)
- Module: `ProjectFrontline` (Runtime)

## Classes

| Path | Class | Mirrors |
| --- | --- | --- |
| `Core/PFTypes.h` | teams, match states, hit zones, stances, bot states, shot result, recoil step | `shared/constants.js`, `shared/ballistics.js` |
| `Core/PFGameSettings` | all tuning as Project Settings → Game → Frontline Tuning | `shared/constants.js` |
| `Player/PFCharacter` | first-person camera, arms, sprint/ADS/crouch/slide, fall damage, death ragdoll | `shared/movement.js` + `LocalPlayer` |
| `Player/PFPlayerController` | Enhanced Input, death/respawn/result HUD bridge, virtual joystick hooks | `client/js/input.js`, `client/js/touch.js` |
| `Player/PFPlayerState` | team, kills, deaths, callsign | scoreboard in `client/js/hud.js` |
| `GameModes/PFGameState` | match state, scores, clock, score limit | `snap.match` |
| `GameModes/PFTDMGameMode` | warmup → live → ended, scoring, respawn, team balance, bot fill, spawn choice | `server/game.js` |
| `Weapons/PFWeaponDataAsset` | one firearm definition per asset | one entry in `shared/weapons.js` |
| `Weapons/PFWeaponComponent` | authoritative fire, ammo, reload, spread, damage, multicast FX | `server/game.js` fire path |
| `Combat/PFHealthComponent` | replicated health, spawn protection, death delegate | `Game._applyDamage` |
| `AI/PFBotController` | AI perception + patrol/engage state machine (Behavior Tree optional) | `server/bots.js` |
| `Missions/PFMissionComponent` | campaign objectives and progress | planned "Operation Blackout" |
| `Data/*.csv` | weapon, movement and recoil tables generated from the web tuning | `shared/*` |

## Getting it to run

1. Open `ProjectFrontline.uproject` with UE 5.4 installed (or generate project files and build the editor target).
2. The map `/Game/Maps/KarstTrainingFacility` does not exist yet — create it (see the content checklist in
   `docs/EU5_PORTING.md`) and rebuild the blockout from `shared/map.js`.
3. Create `BP_PFCharacter` (child of `APFCharacter`), assign meshes/montages, and set it as the default pawn.
4. Create `BP_PFPlayerController` (child of `APFPlayerController`), assign the Enhanced Input assets:
   `IA_Move`, `IA_Look`, `IA_Jump`, `IA_Crouch`, `IA_Sprint`, `IA_Fire`, `IA_Aim`, `IA_Reload`, `IA_Slot1..3`,
   `IA_Scoreboard` and `IMC_Frontline`.
5. Create `BP_PFTDMGameMode` (child of `APFTDMGameMode`) and set `BotCharacterClass` = `BP_PFCharacter`,
   `BotControllerClass` = `APFBotController`.
6. Tag team `PlayerStart`s with `Halden` or `Varkaan`; untagged starts act as fallbacks.
7. Import `Data/Weapons.csv` as a DataTable and create the three weapon data assets.

## Tuning contract

`shared/*.js` in the web prototype is the source of truth. Regenerate the Unreal tables with:

```bash
npm run export:tuning
```

That writes `Data/Weapons.csv`, `Data/Movement.csv` and `Data/Recoil.csv` in Unreal units (centimetres). If you
change a weapon in Unreal, change it in `shared/weapons.js` too, or the two builds drift.

## Status

Compilation was not verified in this environment (UE5 cannot run here). The code targets the UE 5.4 API surface:
`TObjectPtr`, `GENERATED_BODY`, `DOREPLIFETIME`, Enhanced Input, `UAIPerceptionComponent`, `UDeveloperSettings`,
`UGameplayStatics`, `TimerManager`, Niagara types. Expect to fix small include or API-version details on the first
compile — that is normal for scaffold code — but the ownership boundaries, replication model and tuning are ready.
