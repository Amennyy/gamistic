/**
 * PROJECT FRONTLINE - shared player movement simulation.
 *
 * The exact same function runs on the authoritative server and inside the
 * client's prediction loop. It must stay deterministic: no Math.random, no
 * DOM, no time source other than the fixed `dt` passed in.
 *
 * Model notes
 *  - Quake-style acceleration keeps direction changes instant but still gives
 *    the player a sense of weight.
 *  - Horizontal motion is resolved with iterative circle-vs-AABB pushes, which
 *    is stable at our top speed (7.6 m/s -> 0.13 m per 60 Hz step).
 *  - Low obstacles are climbed automatically via STEP_HEIGHT, which is also how
 *    stairs and sandbag ramps work without bespoke collision types.
 */

import { PLAYER, clamp, damp } from './constants.js';
import { v3 } from './math.js';

const R = PLAYER.RADIUS;
const R2 = R * R;

export function createMovementState(spawn) {
  return {
    pos: v3(spawn?.x ?? 0, spawn?.y ?? 0, spawn?.z ?? 0),
    vel: v3(0, 0, 0),
    onGround: false,
    height: PLAYER.STAND_HEIGHT,
    crouched: false,
    sprinting: false,
    ads: false,
    sliding: false,
    slideTimer: 0,
    slideCooldown: 0,
    jumpCooldown: 0,
    speed: 0,
    airTime: 0,
  };
}

export function copyMovementState(src, dst = createMovementState()) {
  dst.pos.x = src.pos.x;
  dst.pos.y = src.pos.y;
  dst.pos.z = src.pos.z;
  dst.vel.x = src.vel.x;
  dst.vel.y = src.vel.y;
  dst.vel.z = src.vel.z;
  dst.onGround = src.onGround;
  dst.height = src.height;
  dst.crouched = src.crouched;
  dst.sprinting = src.sprinting;
  dst.ads = src.ads;
  dst.sliding = src.sliding;
  dst.slideTimer = src.slideTimer;
  dst.slideCooldown = src.slideCooldown;
  dst.jumpCooldown = src.jumpCooldown;
  dst.speed = src.speed;
  dst.airTime = src.airTime;
  return dst;
}

/** Eye height from the feet for a given stance height. */
export function eyeHeight(state) {
  return state.height - 0.18;
}

/** World-space eye position (client camera / server ray origin). */
export function eyePosition(state, out = { x: 0, y: 0, z: 0 }) {
  out.x = state.pos.x;
  out.y = state.pos.y + eyeHeight(state);
  out.z = state.pos.z;
  return out;
}

const scratchBoxes = [];

/**
 * Advance one fixed simulation step.
 *
 * @param {object} state movement state (mutated)
 * @param {object} input { moveFwd, moveRight, yaw, jump, crouch, sprint, ads }
 * @param {import('./collision.js').CollisionWorld} world
 * @param {number} dt fixed step (1/60)
 * @returns {{landed:boolean, impactSpeed:number, steppedUp:boolean}}
 */
export function stepMovement(state, input, world, dt) {
  const result = { landed: false, impactSpeed: 0, steppedUp: false };
  const { pos, vel } = state;

  state.jumpCooldown = Math.max(0, state.jumpCooldown - dt);
  state.slideCooldown = Math.max(0, state.slideCooldown - dt);
  if (state.slideTimer > 0) {
    state.slideTimer = Math.max(0, state.slideTimer - dt);
    if (state.slideTimer === 0) state.sliding = false;
  }
  if (!input.crouch && state.sliding) {
    state.sliding = false;
    state.slideTimer = 0;
  }

  // ---- stance -----------------------------------------------------------
  state.crouched = !!input.crouch || state.sliding;
  state.ads = !!input.ads && !state.crouched && !input.sprint;
  const targetHeight = state.crouched ? PLAYER.CROUCH_HEIGHT : PLAYER.STAND_HEIGHT;
  state.height = damp(state.height, targetHeight, PLAYER.CROUCH_LERP, dt);

  const moveFwd = clamp(input.moveFwd || 0, -1, 1);
  const moveRight = clamp(input.moveRight || 0, -1, 1);
  const yaw = input.yaw || 0;

  // ---- desired direction ------------------------------------------------
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  let wishX = fx * moveFwd + rx * moveRight;
  let wishZ = fz * moveFwd + rz * moveRight;
  const wishLen = Math.hypot(wishX, wishZ);
  if (wishLen > 1e-4) {
    wishX /= wishLen;
    wishZ /= wishLen;
  }

  // ---- speed selection --------------------------------------------------
  state.sprinting =
    !!input.sprint &&
    !state.crouched &&
    !state.ads &&
    moveFwd > 0.25 &&
    Math.abs(moveRight) < 0.7;

  let wishSpeed = PLAYER.WALK_SPEED;
  if (state.sliding) wishSpeed = PLAYER.SLIDE_SPEED;
  else if (state.crouched) wishSpeed = PLAYER.CROUCH_SPEED;
  else if (state.sprinting) wishSpeed = PLAYER.SPRINT_SPEED;
  else if (state.ads) wishSpeed = PLAYER.ADS_SPEED;

  // ---- slide initiation -------------------------------------------------
  const flatSpeed = Math.hypot(vel.x, vel.z);
  if (
    input.crouch &&
    input.sprint &&
    state.onGround &&
    !state.sliding &&
    state.slideCooldown <= 0 &&
    flatSpeed > 4.2 &&
    wishLen > 0.1
  ) {
    state.sliding = true;
    state.slideTimer = PLAYER.SLIDE_DURATION;
    state.slideCooldown = PLAYER.SLIDE_COOLDOWN;
    const dirX = wishX || fx;
    const dirZ = wishZ || fz;
    const boost = Math.max(flatSpeed, PLAYER.SLIDE_SPEED);
    vel.x = dirX * boost;
    vel.z = dirZ * boost;
  }

  // ---- acceleration -----------------------------------------------------
  if (state.onGround) {
    if (!state.sliding) applyFriction(vel, dt);
    accelerate(vel, wishX, wishZ, wishSpeed, PLAYER.GROUND_ACCEL, dt);
  } else {
    accelerate(vel, wishX, wishZ, wishSpeed, PLAYER.AIR_ACCEL, dt);
  }

  // Hard cap so external impulses (slide boost) decay predictably.
  const capSpeed = Math.max(wishSpeed, PLAYER.SLIDE_SPEED) * 1.02;
  const afterAccel = Math.hypot(vel.x, vel.z);
  if (afterAccel > capSpeed) {
    const s = capSpeed / afterAccel;
    vel.x *= s;
    vel.z *= s;
  }

  // ---- jump -------------------------------------------------------------
  if (input.jump && state.onGround && !state.sliding && state.jumpCooldown <= 0) {
    vel.y = PLAYER.JUMP_VELOCITY;
    state.onGround = false;
    state.jumpCooldown = PLAYER.JUMP_COOLDOWN;
    state.airTime = 0;
  }

  // ---- gravity ----------------------------------------------------------
  if (!state.onGround) {
    vel.y -= PLAYER.GRAVITY * dt;
    state.airTime += dt;
    if (vel.y < -55) vel.y = -55;
  }

  // ---- integrate + collide ---------------------------------------------
  const prevY = pos.y;
  const wasGrounded = state.onGround;

  pos.x += vel.x * dt;
  pos.z += vel.z * dt;
  resolveHorizontal(state, world, result);

  pos.y += vel.y * dt;
  resolveVertical(state, world, prevY, result);

  if (result.landed && !wasGrounded) {
    result.impactSpeed = Math.abs(vel.y);
  }

  state.speed = Math.hypot(vel.x, vel.z);
  return result;
}

function applyFriction(vel, dt) {
  const speed = Math.hypot(vel.x, vel.z);
  if (speed < 0.02) {
    vel.x = 0;
    vel.z = 0;
    return;
  }
  const drop = Math.max(speed, PLAYER.STOP_SPEED) * PLAYER.FRICTION * dt;
  const newSpeed = Math.max(0, speed - drop);
  const s = newSpeed / speed;
  vel.x *= s;
  vel.z *= s;
}

function accelerate(vel, wishX, wishZ, wishSpeed, accel, dt) {
  const current = vel.x * wishX + vel.z * wishZ;
  const add = wishSpeed - current;
  if (add <= 0) return;
  const accelAmount = Math.min(accel * dt * wishSpeed, add);
  vel.x += wishX * accelAmount;
  vel.z += wishZ * accelAmount;
}

/** Iterative circle-vs-AABB push-out, with automatic step-up. */
function resolveHorizontal(state, world, result) {
  const { pos } = state;
  for (let iter = 0; iter < 4; iter++) {
    const boxes = world.query(pos.x - R, pos.z - R, pos.x + R, pos.z + R, scratchBoxes);
    let pushed = false;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.maxY <= pos.y + 0.02) continue;
      if (box.minY >= pos.y + state.height - 0.02) continue;

      const nx = clamp(pos.x, box.minX, box.maxX);
      const nz = clamp(pos.z, box.minZ, box.maxZ);
      let dx = pos.x - nx;
      let dz = pos.z - nz;
      let dist = Math.hypot(dx, dz);
      if (dist >= R - 1e-5) continue;

      // Step up onto low geometry (stairs, kerbs, sandbags) while grounded.
      const rise = box.maxY - pos.y;
      if (state.onGround && rise > 0.04 && rise <= PLAYER.STEP_HEIGHT) {
        const probe = { x: pos.x, y: box.maxY + 0.01, z: pos.z };
        if (!world.overlapsCylinder(probe, R * 0.96, state.height - 0.05)) {
          pos.y = box.maxY + 0.001;
          if (state.vel.y < 0) state.vel.y = 0;
          result.steppedUp = true;
          pushed = true;
          continue;
        }
      }

      if (dist < 1e-6) {
        // Centre is inside the footprint: escape along the shallowest axis.
        const toMinX = pos.x - box.minX;
        const toMaxX = box.maxX - pos.x;
        const toMinZ = pos.z - box.minZ;
        const toMaxZ = box.maxZ - pos.z;
        const minPen = Math.min(toMinX, toMaxX, toMinZ, toMaxZ);
        if (minPen === toMinX) pos.x = box.minX - R;
        else if (minPen === toMaxX) pos.x = box.maxX + R;
        else if (minPen === toMinZ) pos.z = box.minZ - R;
        else pos.z = box.maxZ + R;
        pushed = true;
        continue;
      }

      const push = R - dist + 1e-4;
      const normX = dx / dist;
      const normZ = dz / dist;
      pos.x += normX * push;
      pos.z += normZ * push;
      const into = state.vel.x * normX + state.vel.z * normZ;
      if (into < 0) {
        state.vel.x -= into * normX;
        state.vel.z -= into * normZ;
      }
      pushed = true;
    }
    if (!pushed) break;
  }
}

function resolveVertical(state, world, prevY, result) {
  const { pos } = state;
  const boxes = world.query(pos.x - R, pos.z - R, pos.x + R, pos.z + R, scratchBoxes);

  if (state.vel.y <= 0) {
    let landY = 0; // world floor
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.maxY > prevY + 0.3) continue;
      const nx = clamp(pos.x, box.minX, box.maxX);
      const nz = clamp(pos.z, box.minZ, box.maxZ);
      if ((nx - pos.x) ** 2 + (nz - pos.z) ** 2 >= R2) continue;
      if (pos.y <= box.maxY + 0.03 && box.maxY > landY) landY = box.maxY;
    }
    if (pos.y <= landY + 0.03) {
      if (!state.onGround) result.landed = true;
      pos.y = landY;
      state.vel.y = 0;
      state.onGround = true;
      state.airTime = 0;
    } else {
      state.onGround = false;
    }
    return;
  }

  // Rising: stop at ceilings.
  state.onGround = false;
  const head = pos.y + state.height;
  const prevHead = prevY + state.height;
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    if (box.minY < prevHead - 0.02) continue;
    if (box.minY > head) continue;
    const nx = clamp(pos.x, box.minX, box.maxX);
    const nz = clamp(pos.z, box.minZ, box.maxZ);
    if ((nx - pos.x) ** 2 + (nz - pos.z) ** 2 >= R2) continue;
    pos.y = box.minY - state.height;
    state.vel.y = 0;
    return;
  }
}

/**
 * Find a safe standing position near `spawn` (used by the server for spawning
 * and respawns so nobody starts inside a crate).
 */
export function resolveSpawn(world, spawn, radius = R) {
  const y = world.supportHeight(spawn.x, spawn.z, radius, 100);
  const pos = { x: spawn.x, y: y + 0.02, z: spawn.z };
  if (!world.overlapsCylinder(pos, radius, PLAYER.STAND_HEIGHT)) return pos;
  // Spiral outward looking for clear ground.
  for (let ring = 1; ring <= 8; ring++) {
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2;
      const tx = spawn.x + Math.cos(ang) * ring * 0.9;
      const tz = spawn.z + Math.sin(ang) * ring * 0.9;
      const ty = world.supportHeight(tx, tz, radius, 100);
      const test = { x: tx, y: ty + 0.02, z: tz };
      if (!world.overlapsCylinder(test, radius, PLAYER.STAND_HEIGHT)) return test;
    }
  }
  return pos;
}
