import test from 'node:test';
import assert from 'node:assert/strict';

import { CollisionWorld } from '../shared/collision.js';
import {
  createMovementState,
  stepMovement,
  resolveSpawn,
  copyMovementState,
} from '../shared/movement.js';
import { MAP } from '../shared/map.js';
import { PLAYER } from '../shared/constants.js';

const DT = 1 / 60;

function walk(world, state, seconds, input) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    stepMovement(state, { moveFwd: 0, moveRight: 0, yaw: 0, ...input }, world, DT);
  }
  return state;
}

test('player falls onto the world floor and reports a landing', () => {
  const world = new CollisionWorld([{ x: 0, y: -1, z: 0, w: 20, h: 1, d: 20 }]);
  const state = createMovementState({ x: 0, y: 5, z: 0 });
  let landed = false;
  for (let i = 0; i < 180; i++) {
    const r = stepMovement(state, { moveFwd: 0, moveRight: 0, yaw: 0 }, world, DT);
    if (r.landed) landed = true;
  }
  assert.ok(landed, 'landing event should fire');
  assert.equal(state.onGround, true);
  assert.ok(Math.abs(state.pos.y) < 0.02, `expected floor contact, got y=${state.pos.y}`);
});

test('walls block horizontal movement and do not get climbed', () => {
  const world = new CollisionWorld([
    { x: 0, y: -1, z: 0, w: 20, h: 1, d: 20 },
    { x: 0, y: 0, z: -5, w: 6, h: 3, d: 1 },
  ]);
  const state = createMovementState({ x: 0, y: 0, z: 0 });
  walk(world, state, 2, { moveFwd: 1 });
  assert.ok(state.pos.z > -4.2, `should stop at the wall, got z=${state.pos.z}`);
  assert.ok(state.pos.z < -3.0, 'should have closed the distance');
  assert.ok(state.pos.y < 0.05, 'should not climb a 3 m wall');
});

test('jumping leaves the ground and returns to it', () => {
  const world = new CollisionWorld([{ x: 0, y: -1, z: 0, w: 20, h: 1, d: 20 }]);
  const state = createMovementState({ x: 0, y: 0, z: 0 });
  stepMovement(state, { moveFwd: 0, moveRight: 0, yaw: 0 }, world, DT);
  assert.equal(state.onGround, true);
  let maxY = 0;
  let airborne = false;
  for (let i = 0; i < 90; i++) {
    stepMovement(state, { moveFwd: 0, moveRight: 0, yaw: 0, jump: i === 0 }, world, DT);
    maxY = Math.max(maxY, state.pos.y);
    if (!state.onGround) airborne = true;
  }
  assert.ok(airborne, 'player should be airborne after jumping');
  assert.ok(maxY > 0.5 && maxY < 1.2, `jump height ${maxY} should be readable and floaty-free`);
  assert.equal(state.onGround, true);
});

test('stairs are climbable via the shared step-up rule', () => {
  const world = new CollisionWorld(MAP.colliders);
  // Start at the bottom of the watchtower stair run and walk north.
  const state = createMovementState({ x: -25, y: 0.02, z: 31.2 });
  walk(world, state, 3.2, { moveFwd: 1, sprint: false });
  assert.ok(state.pos.y > 3.4, `expected to climb the tower stairs, got y=${state.pos.y}`);
});

test('low cover cannot be stepped over, but is jumpable target practice', () => {
  const world = new CollisionWorld(MAP.colliders);
  const state = createMovementState({ x: -6, y: 0.02, z: 16.5 });
  walk(world, state, 2, { moveFwd: 1 });
  assert.ok(state.pos.y < 0.2, '1.15 m jersey barrier must block the player');
  assert.ok(state.pos.z > 13.5, `player should be held at the barrier, got z=${state.pos.z}`);
});

test('sprint is faster than walk and crouch is slower than both', () => {
  const world = new CollisionWorld([{ x: 0, y: -1, z: 0, w: 200, h: 1, d: 200 }]);
  const measure = (input) => {
    const s = createMovementState({ x: 0, y: 0, z: 0 });
    stepMovement(s, { moveFwd: 0, yaw: 0 }, world, DT);
    walk(world, s, 1.0, input);
    return Math.hypot(s.vel.x, s.vel.z);
  };
  const walkSpeed = measure({ moveFwd: 1 });
  const sprintSpeed = measure({ moveFwd: 1, sprint: true });
  const crouchSpeed = measure({ moveFwd: 1, crouch: true });
  assert.ok(sprintSpeed > walkSpeed + 1, `sprint ${sprintSpeed} vs walk ${walkSpeed}`);
  assert.ok(crouchSpeed < walkSpeed - 1, `crouch ${crouchSpeed} vs walk ${walkSpeed}`);
  assert.ok(Math.abs(walkSpeed - PLAYER.WALK_SPEED) < 0.35, 'walk speed should converge on config');
});

test('simulation is deterministic for identical inputs', () => {
  const world = new CollisionWorld(MAP.colliders);
  const a = createMovementState({ x: -20, y: 0.5, z: 8 });
  const b = copyMovementState(a);
  const inputs = [];
  for (let i = 0; i < 300; i++) {
    inputs.push({
      moveFwd: Math.sin(i * 0.05),
      moveRight: Math.cos(i * 0.031),
      yaw: i * 0.01,
      jump: i % 47 === 0,
      crouch: i > 100 && i < 140,
      sprint: i > 60 && i < 200,
    });
  }
  for (const input of inputs) {
    stepMovement(a, input, world, DT);
    stepMovement(b, input, world, DT);
  }
  assert.deepEqual(a.pos, b.pos);
  assert.deepEqual(a.vel, b.vel);
  assert.equal(a.onGround, b.onGround);
});

test('every spawn point resolves to clear, walkable ground', () => {
  const world = new CollisionWorld(MAP.colliders);
  for (const [team, list] of Object.entries(MAP.spawns)) {
    for (const spawn of list) {
      const pos = resolveSpawn(world, spawn);
      assert.ok(pos.y > -0.1 && pos.y < 1.0, `${team} spawn ${spawn.x},${spawn.z} y=${pos.y}`);
      assert.equal(
        world.overlapsCylinder(pos, PLAYER.RADIUS * 0.95, PLAYER.STAND_HEIGHT),
        null,
        `${team} spawn ${spawn.x},${spawn.z} must not start inside geometry`
      );
    }
  }
});

test('player cannot leave the map bounds', () => {
  const world = new CollisionWorld(MAP.colliders);
  const state = createMovementState({ x: -30, y: 0.02, z: 0 });
  walk(world, state, 6, { moveFwd: 1, yaw: Math.PI / 2 }); // head west
  assert.ok(state.pos.x > -40, `expected perimeter wall to hold the player, got x=${state.pos.x}`);
  assert.ok(Number.isFinite(state.pos.x) && Number.isFinite(state.pos.z));
});
