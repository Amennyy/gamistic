/**
 * Exports the shared web tuning into Unreal-ready CSV tables.
 *
 * shared/*.js is the single source of truth for the prototype. Rather than
 * hand-copying numbers into the UE5 scaffold (and letting them drift), run:
 *
 *   npm run export:tuning
 *
 * and import the CSV files into Unreal as DataTables (Tools > Import).
 * Units are converted from the web prototype's metres to Unreal centimetres.
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { WEAPONS, WEAPON_ORDER } from '../shared/weapons.js';
import { PLAYER, MATCH, PHYSICS, NET } from '../shared/constants.js';

const OUT_DIR = new URL('../Unreal/Data/', import.meta.url);
mkdirSync(OUT_DIR, { recursive: true });

const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

const round = (value) => (typeof value === 'number' ? Math.round(value * 100) / 100 : value);
const toCsv = (rows) => rows.map((row) => row.map((cell) => csvCell(round(cell))).join(',')).join('\n') + '\n';

/* ------------------------------ weapons.csv ------------------------------ */
const weaponRows = [
  [
    'Name', 'Role', 'Slot', 'FireMode', 'Damage', 'HeadshotMultiplier', 'LimbMultiplier',
    'RoundsPerMinute', 'MagazineSize', 'ReserveAmmo', 'ReloadTime', 'ReloadEmptyTime',
    'EquipTime', 'AdsTime', 'HipSpreadDegrees', 'AdsSpreadDegrees', 'MovingSpreadPenalty',
    'AirborneSpreadDegrees', 'BloomPerShot', 'MaxBloom', 'RangeStart', 'RangeEnd',
    'MinDamageScale', 'AdsFieldOfView', 'Scoped', 'PelletCount', 'RecoilRecovery',
    'RecoilHorizontalRandom', 'ViewKick', 'RecoilPattern',
  ],
];

for (const id of WEAPON_ORDER) {
  const w = WEAPONS[id];
  weaponRows.push([
    w.name,
    w.role,
    w.slot,
    w.auto ? 'Automatic' : 'Single',
    w.damage,
    w.headMult,
    w.limbMult,
    w.rpm,
    w.magSize,
    w.reserveAmmo,
    w.reloadTime,
    w.reloadEmptyTime,
    w.switchTime,
    w.adsTime,
    w.spread.hip,
    w.spread.ads,
    w.spread.moving,
    w.spread.jump,
    w.spread.perShot,
    w.spread.max,
    Math.round(w.range.start * 100),
    Math.round(w.range.end * 100),
    w.range.minDamageScale,
    w.adsFov,
    w.scoped ? 'True' : 'False',
    w.pellets,
    w.recoil.recovery,
    w.recoil.horizontalRandom,
    w.recoil.viewKick,
    w.recoil.pattern.map(([pitch, yaw]) => `${pitch}/${yaw}`).join(' '),
  ]);
}

writeFileSync(new URL('Weapons.csv', OUT_DIR), toCsv(weaponRows));

/* ----------------------------- movement.csv ------------------------------ */
const movementRows = [
  ['Setting', 'Value', 'UnrealValue', 'Unit', 'Notes'],
  ['WalkSpeed', PLAYER.WALK_SPEED, PLAYER.WALK_SPEED * 100, 'cm/s', 'CharacterMovement.MaxWalkSpeed'],
  ['SprintSpeed', PLAYER.SPRINT_SPEED, PLAYER.SPRINT_SPEED * 100, 'cm/s', 'Applied while sprinting'],
  ['CrouchSpeed', PLAYER.CROUCH_SPEED, PLAYER.CROUCH_SPEED * 100, 'cm/s', 'MaxWalkSpeedCrouched'],
  ['AdsSpeed', PLAYER.ADS_SPEED, PLAYER.ADS_SPEED * 100, 'cm/s', 'Applied while aiming'],
  ['SlideSpeed', PLAYER.SLIDE_SPEED, PLAYER.SLIDE_SPEED * 100, 'cm/s', 'LaunchCharacter impulse'],
  ['GroundAccel', PLAYER.GROUND_ACCEL, PLAYER.GROUND_ACCEL * 100, 'cm/s^2', 'GroundAcceleration'],
  ['AirAccel', PLAYER.AIR_ACCEL, PLAYER.AIR_ACCEL * 100, 'cm/s^2', 'AirControl ratio: 0.22'],
  ['Gravity', PLAYER.GRAVITY, PLAYER.GRAVITY * 100, 'cm/s^2', 'GravityScale = 1.99'],
  ['JumpVelocity', PLAYER.JUMP_VELOCITY, PLAYER.JUMP_VELOCITY * 100, 'cm/s', 'JumpZVelocity'],
  ['EyeStand', PLAYER.EYE_STAND, PLAYER.EYE_STAND * 100, 'cm', 'BaseEyeHeight from capsule centre'],
  ['EyeCrouch', PLAYER.EYE_CROUCH, PLAYER.EYE_CROUCH * 100, 'cm', 'Camera lerp target'],
  ['StandHeight', PLAYER.STAND_HEIGHT, PLAYER.STAND_HEIGHT * 100, 'cm', 'Capsule half height 90'],
  ['CrouchHeight', PLAYER.CROUCH_HEIGHT, PLAYER.CROUCH_HEIGHT * 100, 'cm', 'CrouchedHalfHeight'],
  ['Radius', PLAYER.RADIUS, PLAYER.RADIUS * 100, 'cm', 'Capsule radius'],
  ['StepHeight', PLAYER.STEP_HEIGHT, PLAYER.STEP_HEIGHT * 100, 'cm', 'MaxStepHeight'],
  ['MaxHealth', PLAYER.MAX_HEALTH, PLAYER.MAX_HEALTH, 'hp', 'HealthComponent.MaxHealth'],
  ['SlideDuration', PLAYER.SLIDE_DURATION, PLAYER.SLIDE_DURATION, 's', 'Slide timer'],
  ['SlideCooldown', PLAYER.SLIDE_COOLDOWN, PLAYER.SLIDE_COOLDOWN, 's', 'Slide timer gate'],
  ['RespawnDelay', MATCH.RESPAWN_DELAY, MATCH.RESPAWN_DELAY, 's', 'GameMode respawn'],
  ['MatchDuration', MATCH.DURATION, MATCH.DURATION, 's', 'Match clock'],
  ['ScoreLimit', MATCH.SCORE_LIMIT, MATCH.SCORE_LIMIT, 'kills', 'TDM target'],
  ['TeamSize', MATCH.TEAM_SIZE, MATCH.TEAM_SIZE, 'players', 'Bot fill target'],
  ['ServerTickRate', NET.TICK_HZ, NET.TICK_HZ, 'Hz', 'NetServerMaxTickRate'],
  ['MaxLagCompensation', NET.MAX_LAG_COMP_MS, NET.MAX_LAG_COMP_MS, 'ms', 'Rewind cap'],
  ['PhysicsSubstep', PHYSICS.FIXED_DT, PHYSICS.FIXED_DT, 's', 'MaxSubstepDeltaTime'],
];

writeFileSync(new URL('Movement.csv', OUT_DIR), toCsv(movementRows));

/* ------------------------------ recoil.csv ------------------------------- */
const recoilRows = [['Weapon', 'ShotIndex', 'PitchDegrees', 'YawDegrees']];
for (const id of WEAPON_ORDER) {
  const w = WEAPONS[id];
  w.recoil.pattern.forEach(([pitch, yaw], index) => {
    recoilRows.push([w.name, index, pitch, yaw]);
  });
}
writeFileSync(new URL('Recoil.csv', OUT_DIR), toCsv(recoilRows));

console.log(`exported tuning for ${WEAPON_ORDER.length} weapons -> Unreal/Data/*.csv`);
