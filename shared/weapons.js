/**
 * PROJECT FRONTLINE - weapon definitions and shared ballistics helpers.
 *
 * Adding a weapon is data-driven: append a config here, and the server, client
 * viewmodel, HUD and audio layer all pick it up. No new shooting code required.
 *
 * All three weapons are fictional designs ("VK-74", "M-90", "SD-9") created for
 * this project - they are not replicas of any real or copyrighted firearm.
 */

import { clamp } from './constants.js';
import { mulberry32, hash2 } from './math.js';

/**
 * A weapon config. `recoil.pattern` is a list of [pitch, yaw] impulses in
 * degrees applied per shot; after the pattern ends it rolls back towards the
 * average. `recoil.recovery` is the exponential recovery rate (per second).
 */
export const WEAPONS = Object.freeze({
  ar: {
    id: 'ar',
    slot: 0,
    name: 'VK-74',
    role: 'Assault Rifle',
    auto: true,
    damage: 25,
    headMult: 2.0,
    limbMult: 0.82,
    pellets: 1,
    rpm: 640,
    magSize: 30,
    reserveAmmo: 180,
    reloadTime: 2.05,
    reloadEmptyTime: 2.6,
    switchTime: 0.42,
    adsTime: 0.2,
    /** Cone half-angles in degrees. */
    spread: { hip: 1.9, ads: 0.10, moving: 2.2, jump: 4.5, perShot: 0.22, max: 4.2 },
    recoil: {
      pattern: [
        [1.05, 0.18],
        [1.0, -0.22],
        [0.92, 0.3],
        [0.86, -0.32],
        [0.8, 0.36],
        [0.78, -0.4],
        [0.72, 0.42],
        [0.7, -0.44],
        [0.66, 0.4],
        [0.62, -0.36],
      ],
      recovery: 7.2,
      horizontalRandom: 0.12,
      viewKick: 0.9,
    },
    range: { start: 45, end: 140, minDamageScale: 0.62 },
    movementScale: 1.0,
    adsFov: 58,
    scoped: false,
    audio: { pitch: 1.0, loudness: 0.85, tail: 0.05 },
    viewmodel: { kind: 'rifle' },
  },

  sniper: {
    id: 'sniper',
    slot: 1,
    name: 'M-90 KESTREL',
    role: 'Sniper Rifle',
    auto: false,
    damage: 92,
    headMult: 2.5,
    limbMult: 0.9,
    pellets: 1,
    rpm: 46,
    magSize: 5,
    reserveAmmo: 25,
    reloadTime: 2.9,
    reloadEmptyTime: 3.4,
    switchTime: 0.62,
    adsTime: 0.44,
    spread: { hip: 4.4, ads: 0.02, moving: 5.2, jump: 7.0, perShot: 0.6, max: 6.0 },
    recoil: {
      pattern: [
        [4.6, 0.35],
        [4.4, -0.4],
        [4.2, 0.3],
        [4.0, 0.0],
      ],
      recovery: 3.1,
      horizontalRandom: 0.1,
      viewKick: 2.4,
    },
    range: { start: 160, end: 260, minDamageScale: 0.85 },
    movementScale: 0.94,
    adsFov: 16,
    scoped: true,
    audio: { pitch: 0.62, loudness: 1.0, tail: 0.22 },
    viewmodel: { kind: 'sniper' },
  },

  pistol: {
    id: 'pistol',
    slot: 2,
    name: 'SD-9 VECTOR',
    role: 'Sidearm',
    auto: false,
    damage: 29,
    headMult: 2.0,
    limbMult: 0.85,
    pellets: 1,
    rpm: 380,
    magSize: 12,
    reserveAmmo: 60,
    reloadTime: 1.35,
    reloadEmptyTime: 1.75,
    switchTime: 0.28,
    adsTime: 0.15,
    spread: { hip: 2.5, ads: 0.22, moving: 2.8, jump: 5.0, perShot: 0.35, max: 3.6 },
    recoil: {
      pattern: [
        [1.5, 0.2],
        [1.3, -0.25],
        [1.1, 0.3],
        [1.0, -0.2],
      ],
      recovery: 10.5,
      horizontalRandom: 0.16,
      viewKick: 1.2,
    },
    range: { start: 26, end: 70, minDamageScale: 0.5 },
    movementScale: 1.03,
    adsFov: 62,
    scoped: false,
    audio: { pitch: 1.45, loudness: 0.62, tail: 0.03 },
    viewmodel: { kind: 'pistol' },
  },
});

export const WEAPON_ORDER = Object.freeze(['ar', 'sniper', 'pistol']);

/** Seconds between shots for a weapon. */
export function shotInterval(weapon) {
  return 60 / weapon.rpm;
}

/** Damage after distance falloff, before hit-zone multipliers. */
export function falloffDamage(weapon, distance) {
  const { start, end, minDamageScale } = weapon.range;
  if (distance <= start) return weapon.damage;
  if (distance >= end) return weapon.damage * minDamageScale;
  const t = (distance - start) / (end - start);
  return weapon.damage * (1 - t * (1 - minDamageScale));
}

/** Hit-zone multiplier, server authoritative. */
export function zoneMultiplier(weapon, zone) {
  switch (zone) {
    case 'head':
      return weapon.headMult;
    case 'limb':
      return weapon.limbMult;
    default:
      return 1;
  }
}

/** Damage applied to `health` for a hit. Returns the exact integer applied. */
export function computeDamage({ weapon, distance, zone, health }) {
  const raw = falloffDamage(weapon, distance) * zoneMultiplier(weapon, zone);
  return clamp(raw, 0.5, Math.max(health, 0.5));
}

/**
 * Recoil impulse for shot `index` (0-based within a burst). Random horizontal
 * component is deterministic per player+shot so replays stay stable.
 */
export function recoilForShot(weapon, index, seedA = 0, seedB = 0) {
  const pattern = weapon.recoil.pattern;
  const base = pattern[index % pattern.length];
  const rng = mulberry32(hash2(seedA, seedB + index * 7919));
  const jitter = weapon.recoil.horizontalRandom;
  return {
    pitch: base[0] * (0.92 + rng() * 0.16),
    yaw: base[1] + (rng() - 0.5) * 2 * jitter,
  };
}

/**
 * Deterministic spread direction for a shot, in camera space. Returns yaw/pitch
 * offsets in radians. Server calls this with the same seeds the client is told
 * about through the shot event, so tracers and impacts agree.
 */
export function spreadOffsets(weapon, spreadDeg, seedA, seedB) {
  const rng = mulberry32(hash2(seedA, seedB));
  const angle = rng() * Math.PI * 2;
  const radius = Math.sqrt(rng()) * (spreadDeg * Math.PI) / 180;
  return { yaw: Math.cos(angle) * radius, pitch: Math.sin(angle) * radius };
}

/**
 * Effective cone half-angle in degrees for the current movement state.
 * `shotIndex` adds bloom that decays once the player stops firing.
 */
export function currentSpread(weapon, state) {
  const s = weapon.spread;
  const aiming = state.ads;
  let deg = aiming ? s.ads : s.hip;
  if (!state.onGround) deg = Math.max(deg, s.jump);
  else if (state.speed > 1.5) deg = Math.max(deg, aiming ? s.ads + 0.35 : s.moving);
  const bloom = Math.min(s.max - deg, (state.bloomShots || 0) * s.perShot);
  return Math.max(0.02, deg + Math.max(0, bloom));
}

/** Default loadout: primary, secondary, sidearm. */
export const DEFAULT_LOADOUT = Object.freeze(['ar', 'sniper', 'pistol']);

export function isWeaponId(id) {
  return Object.prototype.hasOwnProperty.call(WEAPONS, id);
}

/** Create a fresh ammo bag for a loadout. */
export function createAmmoState(loadout = DEFAULT_LOADOUT) {
  const ammo = {};
  for (const id of loadout) {
    const w = WEAPONS[id];
    ammo[id] = { mag: w.magSize, reserve: w.reserveAmmo };
  }
  return ammo;
}
