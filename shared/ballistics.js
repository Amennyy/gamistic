/**
 * PROJECT FRONTLINE - shared hitscan resolution.
 *
 * Both sides use this: the server for authoritative damage, the client for
 * predicted effects and hit markers on the local player's own shots. Players are
 * approximated by a vertical cylinder split into hit zones:
 *
 *      head   : top 0.24 m
 *      torso  : upper body core
 *      limb   : arms/legs band and the very top of the legs
 *
 * The server re-checks everything, so a dishonest client cannot create damage
 * by lying about a hit - it can only lie about its aim, which the fire-rate and
 * ammo validation plus server-side spread limits bound (see docs/NETWORKING.md).
 */

import { rayCylinder } from './collision.js';
import { PLAYER } from './constants.js';

const HEAD_HEIGHT = 0.26;
const LIMB_TOP = 0.9;

/**
 * @param {object} world CollisionWorld
 * @param {Array<{id:number|string, base:{x,y,z}, height:number, alive:boolean}>} targets
 * @param {{x,y,z}} origin
 * @param {{x,y,z}} dir normalised
 * @param {number} maxDistance
 * @returns {{type:'player'|'world'|'none', target?:object, zone?:string, distance:number, point:{x,y,z}, normal:{x,y,z}, material:string}}
 */
export function castShot(world, targets, origin, dir, maxDistance = 300) {
  let best = null;

  const worldHit = world.raycast(origin, dir, maxDistance);
  if (worldHit) {
    best = {
      type: 'world',
      distance: worldHit.distance,
      point: worldHit.point,
      normal: worldHit.normal,
      material: worldHit.material,
      zone: null,
      target: null,
    };
  }

  let bestDist = best ? best.distance : maxDistance;

  for (const target of targets) {
    if (!target.alive) continue;
    const height = target.height || PLAYER.STAND_HEIGHT;
    const hit = rayCylinder(origin, dir, target.base, PLAYER.RADIUS + 0.02, height, bestDist);
    if (!hit) continue;
    const yLocal = origin.y + dir.y * hit.t - target.base.y;
    const zone = zoneFor(yLocal, height);
    bestDist = hit.t;
    best = {
      type: 'player',
      target,
      zone,
      distance: hit.t,
      point: {
        x: origin.x + dir.x * hit.t,
        y: origin.y + dir.y * hit.t,
        z: origin.z + dir.z * hit.t,
      },
      normal: { x: -dir.x, y: -dir.y, z: -dir.z },
      material: zone === 'head' ? 'flesh_head' : 'flesh',
    };
  }

  if (!best) {
    return {
      type: 'none',
      distance: maxDistance,
      point: {
        x: origin.x + dir.x * maxDistance,
        y: origin.y + dir.y * maxDistance,
        z: origin.z + dir.z * maxDistance,
      },
      normal: { x: 0, y: 1, z: 0 },
      material: 'none',
      zone: null,
      target: null,
    };
  }
  return best;
}

/** Map a height above the target's feet to a damage zone. */
export function zoneFor(yLocal, height) {
  if (yLocal >= height - HEAD_HEIGHT) return 'head';
  if (yLocal < LIMB_TOP) return 'limb';
  return 'torso';
}
