import test from 'node:test';
import assert from 'node:assert/strict';

import { MAP } from '../shared/map.js';
import { CollisionWorld, rayBox, rayCylinder } from '../shared/collision.js';
import {
  WEAPONS,
  computeDamage,
  falloffDamage,
  spreadOffsets,
  currentSpread,
  createAmmoState,
} from '../shared/weapons.js';
import { castShot, zoneFor } from '../shared/ballistics.js';
import { anglesToForward } from '../shared/math.js';

test('map geometry is well formed', () => {
  assert.ok(MAP.colliders.length > 80, 'map should have meaningful geometry');
  for (const c of MAP.colliders) {
    assert.ok(c.w > 0 && c.h > 0 && c.d > 0, `${c.material} box has non-positive size`);
    assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.z));
    assert.ok(Math.abs(c.x) < 45 && Math.abs(c.z) < 45, 'geometry inside the playable footprint');
  }
  assert.ok(MAP.spawns.blue.length >= 5 && MAP.spawns.red.length >= 5);
  assert.ok(MAP.cover.length > 20, 'AI needs a populated cover graph');
  assert.ok(MAP.patrol.length >= 8);
});

test('three weapons exist with sane, distinct configurations', () => {
  assert.deepEqual(Object.keys(WEAPONS).sort(), ['ar', 'pistol', 'sniper']);
  const ar = WEAPONS.ar;
  const sniper = WEAPONS.sniper;
  const pistol = WEAPONS.pistol;

  assert.ok(ar.auto && !sniper.auto && !pistol.auto);
  // Design intent: the sniper hits hardest per shot, the AR wins sustained DPS,
  // the pistol wins handling - three genuinely different roles, not rescales.
  const dps = (w) => (w.damage * w.rpm) / 60;
  assert.ok(sniper.damage > pistol.damage && pistol.damage > ar.damage, 'per-shot damage ladder');
  assert.ok(dps(ar) > dps(pistol) && dps(pistol) > dps(sniper), 'sustained DPS ladder');
  assert.ok(ar.magSize > pistol.magSize && pistol.magSize > sniper.magSize, 'magazine ladder');
  assert.ok(sniper.adsTime > ar.adsTime && ar.adsTime > pistol.adsTime, 'ADS speed ladder');
  assert.ok(sniper.recoil.pattern[0][0] > ar.recoil.pattern[0][0], 'sniper kicks hardest');

  for (const w of Object.values(WEAPONS)) {
    assert.ok(w.rpm > 0 && w.magSize > 0 && w.reloadTime > 0);
    assert.ok(w.spread.ads < w.spread.hip, 'ADS must be tighter than hip fire');
    assert.ok(w.recoil.pattern.length >= 4, 'recoil patterns need shape');
    const ammo = createAmmoState([w.id]);
    assert.equal(ammo[w.id].mag, w.magSize);
    assert.equal(ammo[w.id].reserve, w.reserveAmmo);
  }
});

test('range falloff is monotonic and bounded', () => {
  for (const w of Object.values(WEAPONS)) {
    const near = falloffDamage(w, 0);
    const mid = falloffDamage(w, (w.range.start + w.range.end) / 2);
    const far = falloffDamage(w, w.range.end * 2);
    assert.equal(near, w.damage);
    assert.ok(mid < near && mid > far, 'damage falls off smoothly');
    assert.ok(Math.abs(far - w.damage * w.range.minDamageScale) < 1e-6);
  }
});

test('hit zones produce headshot > torso > limb damage', () => {
  const w = WEAPONS.ar;
  const head = computeDamage({ weapon: w, distance: 5, zone: 'head', health: 100 });
  const torso = computeDamage({ weapon: w, distance: 5, zone: 'torso', health: 100 });
  const limb = computeDamage({ weapon: w, distance: 5, zone: 'limb', health: 100 });
  assert.ok(head > torso && torso > limb);
  assert.equal(zoneFor(1.7, 1.8), 'head');
  assert.equal(zoneFor(1.2, 1.8), 'torso');
  assert.equal(zoneFor(0.4, 1.8), 'limb');
});

test('spread is deterministic per seed and stays inside the cone', () => {
  const a = spreadOffsets(WEAPONS.ar, 2, 1234, 99);
  const b = spreadOffsets(WEAPONS.ar, 2, 1234, 99);
  assert.deepEqual(a, b);
  const c = spreadOffsets(WEAPONS.ar, 2, 1234, 100);
  assert.notDeepEqual(a, c);
  const radiusDeg = (Math.hypot(a.yaw, a.pitch) * 180) / Math.PI;
  assert.ok(radiusDeg <= 2.0001, `spread ${radiusDeg} within cone`);
});

test('spread widens when moving or airborne', () => {
  const w = WEAPONS.ar;
  const still = currentSpread(w, { ads: false, onGround: true, speed: 0, bloomShots: 0 });
  const moving = currentSpread(w, { ads: false, onGround: true, speed: 4, bloomShots: 0 });
  const air = currentSpread(w, { ads: false, onGround: false, speed: 4, bloomShots: 0 });
  const ads = currentSpread(w, { ads: true, onGround: true, speed: 0, bloomShots: 0 });
  assert.ok(still < moving, 'movement should cost accuracy');
  assert.ok(moving < air, 'jumping should be the worst case');
  assert.ok(ads < still, 'ADS should be the tightest');
});

test('ray-vs-box reports distance and surface normal', () => {
  const box = { minX: -1, maxX: 1, minY: 0, maxY: 2, minZ: -6, maxZ: -5 };
  const hit = rayBox({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: -1 }, box, 20);
  assert.ok(hit);
  assert.ok(Math.abs(hit.t - 5) < 1e-6);
  assert.deepEqual(hit.normal, { x: 0, y: 0, z: 1 });
  const miss = rayBox({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, box, 20);
  assert.equal(miss, null);
});

test('ray-vs-cylinder only hits the vertical span', () => {
  const base = { x: 0, y: 0, z: 0 };
  assert.ok(rayCylinder({ x: 0, y: 1, z: 5 }, { x: 0, y: 0, z: -1 }, base, 0.4, 1.8));
  assert.equal(rayCylinder({ x: 0, y: 3, z: 5 }, { x: 0, y: 0, z: -1 }, base, 0.4, 1.8), null);
  assert.equal(rayCylinder({ x: 2, y: 1, z: 5 }, { x: 0, y: 0, z: -1 }, base, 0.4, 1.8), null);
});

test('castShot prefers the nearest of world and player hits', () => {
  const world = new CollisionWorld([
    { x: 0, y: -1, z: 0, w: 40, h: 1, d: 40 },
    { x: 0, y: 0, z: -10, w: 8, h: 3, d: 0.5 }, // wall behind the target
  ]);
  const target = { id: 7, base: { x: 0, y: 0, z: -5 }, height: 1.8, alive: true };
  const origin = { x: 0, y: 1.62, z: 0 };
  const hit = castShot(world, [target], origin, anglesToForward(0, 0), 100);
  assert.equal(hit.type, 'player');
  assert.equal(hit.target.id, 7);
  assert.ok(Math.abs(hit.distance - 5) < 0.5);

  const blocked = new CollisionWorld([{ x: 0, y: 0, z: -2, w: 8, h: 3, d: 0.5 }]);
  const hit2 = castShot(blocked, [target], origin, anglesToForward(0, 0), 100);
  assert.equal(hit2.type, 'world');
  assert.ok(hit2.distance < 2.5);
});
