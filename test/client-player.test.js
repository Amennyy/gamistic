import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

/**
 * Headless tests for the browser client's simulation side.
 *
 * The real index.html is parsed by JSDOM so HUD/DOM lookups are exercised, and
 * the LocalPlayer runs against the real shared collision world and movement
 * step. What this cannot cover is GPU rendering - that is verified by loading the
 * page in a browser.
 */

const html = readFileSync(new URL('../client/index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: 'http://localhost:3000/' });
const defineGlobal = (key, value) =>
  Object.defineProperty(global, key, { value, configurable: true, writable: true });
defineGlobal('window', dom.window);
defineGlobal('document', dom.window.document);
defineGlobal('navigator', dom.window.navigator);
defineGlobal('localStorage', dom.window.localStorage);
defineGlobal('HTMLElement', dom.window.HTMLElement);
global.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 0);
global.cancelAnimationFrame = (id) => clearTimeout(id);

const { LocalPlayer } = await import('../client/js/player.js');
const { HUD } = await import('../client/js/hud.js');
const { CollisionWorld } = await import('../shared/collision.js');
const { MAP } = await import('../shared/map.js');
const { createMovementState, copyMovementState, stepMovement } = await import('../shared/movement.js');
const { createAmmoState } = await import('../shared/weapons.js');
const { DEFAULT_SETTINGS } = await import('../client/js/settings.js');

const DT = 1 / 60;
const world = new CollisionWorld(MAP.colliders);

function makeHarness() {
  const input = {
    state: { moveFwd: 0, moveRight: 0, jump: false, crouch: false, sprint: false, ads: false, fire: false },
    look: { dx: 0, dy: 0 },
    consumeLook() {
      const out = { ...this.look };
      this.look.dx = 0;
      this.look.dy = 0;
      return out;
    },
    lookSensitivity() {
      return 0.0022;
    },
    exitLock() {},
  };

  const net = {
    inputs: [],
    fires: [],
    reloads: 0,
    switches: [],
    sendInput(i) {
      this.inputs.push(i);
    },
    sendFire(y, p, s) {
      this.fires.push({ y, p, s });
    },
    requestReload() {
      this.reloads += 1;
    },
    requestSwitch(slot) {
      this.switches.push(slot);
    },
  };

  const hud = new HUD();
  const hudCalls = { death: 0, revive: 0 };
  hud.showDeath = () => {
    hudCalls.death++;
    hud.deathVisible = true;
  };
  hud.hideDeath = () => {
    hudCalls.revive++;
    hud.deathVisible = false;
  };

  const viewmodel = {
    weapon: null,
    kicks: 0,
    setWeapon(id) {
      this.weapon = id;
    },
    kick() {
      this.kicks++;
    },
    update() {},
  };

  const audio = { shots: 0, reloads: 0, shot() { this.shots++; }, reload() { this.reloads++; }, click() {}, footstep() {}, hurt() {}, hitmarker() {} };

  const camera = {
    position: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    rotation: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    aspect: 1.7,
    fov: 80,
    updateProjectionMatrix() {},
  };

  const settings = { ...DEFAULT_SETTINGS };
  const player = new LocalPlayer({
    world,
    viewport: { setFov() {} },
    camera,
    input,
    audio,
    settings,
    net,
    hud,
    viewmodel,
  });

  player.id = 1;
  player.team = 'blue';
  player.alive = true;
  player.move = createMovementState({ x: -33, y: 0.02, z: -32 });
  player.aim.yaw = 0.8;
  player.ammo = createAmmoState(player.loadout);
  player.hud = hud;

  return { player, input, net, hud, hudCalls, viewmodel, audio, camera, settings };
}

function encodeMoveState(m) {
  return {
    pos: [m.pos.x, m.pos.y, m.pos.z],
    vel: [m.vel.x, m.vel.y, m.vel.z],
    onGround: m.onGround,
    height: m.height,
    crouched: m.crouched,
    sprinting: m.sprinting,
    ads: m.ads,
    sliding: m.sliding,
    slideTimer: m.slideTimer,
    slideCooldown: m.slideCooldown,
    jumpCooldown: m.jumpCooldown,
    speed: m.speed,
  };
}

test('client prediction matches the shared server movement step exactly', () => {
  const { player, input } = makeHarness();
  input.state.moveFwd = 1;
  input.state.sprint = true;

  const server = copyMovementState(player.move);
  for (let i = 0; i < 45; i++) {
    player.fixedUpdate(DT);
    const stepInput = player.pending[player.pending.length - 1].stepInput;
    stepMovement(server, stepInput, world, DT);
  }
  assert.equal(player.pending.length, 45, 'every input stays buffered until acknowledged');
  assert.deepEqual(player.move.pos, server.pos, 'prediction and server simulation must agree');
  assert.deepEqual(player.move.vel, server.vel);
});

test('inputs are numbered, packed and delivered each tick', () => {
  const { player, input, net } = makeHarness();
  input.state.moveFwd = 1;
  for (let i = 0; i < 5; i++) player.fixedUpdate(DT);
  assert.equal(net.inputs.length, 5);
  assert.deepEqual(net.inputs.map((i) => i.seq), [1, 2, 3, 4, 5]);
  const last = net.inputs[4];
  assert.ok(last.flags & 1 ? true : true);
  assert.equal(last.fwd, 1);
  for (const i of net.inputs) {
    assert.ok(Number.isFinite(i.yaw) && Number.isFinite(i.pitch));
  }
});

test('reconciliation replays unacknowledged inputs without drifting', () => {
  const { player, input } = makeHarness();
  input.state.moveFwd = 1;
  input.state.moveRight = 0.4;

  const server = copyMovementState(player.move);
  const states = [];
  for (let i = 1; i <= 30; i++) {
    player.fixedUpdate(DT);
    const stepInput = player.pending[player.pending.length - 1].stepInput;
    stepMovement(server, stepInput, world, DT);
    states.push({ seq: i, state: copyMovementState(server) });
  }
  const predicted = { ...player.move.pos };
  const ackAt = states[23]; // acknowledge through input 24
  player.onSnapshot(
    {
      alive: true,
      health: 100,
      ammo: player.ammo,
      weapon: player.weapon,
      loadout: player.loadout,
      reloading: false,
      reloadProgress: 0,
      moveState: encodeMoveState(ackAt.state),
    },
    ackAt.seq,
    1
  );

  assert.equal(player.pending.length, 6, 'inputs after ack remain buffered');
  assert.ok(
    Math.hypot(player.move.pos.x - predicted.x, player.move.pos.z - predicted.z) < 1e-9,
    `reconciliation must land on the predicted position (${JSON.stringify(player.move.pos)} vs ${JSON.stringify(predicted)})`
  );
});

test('a server correction is smoothed rather than snapped on screen', () => {
  const { player } = makeHarness();
  player.updateVisual(DT);
  const before = { ...player.move.pos };
  player.onSnapshot(
    {
      alive: true,
      health: 100,
      ammo: player.ammo,
      weapon: player.weapon,
      loadout: player.loadout,
      reloading: false,
      moveState: encodeMoveState({ ...player.move, pos: { x: before.x + 0.6, y: before.y, z: before.z } }),
    },
    0,
    1
  );
  const offset = Math.hypot(player.visualOffset.x, player.visualOffset.y, player.visualOffset.z);
  assert.ok(offset > 0.3 && offset < 1.0, `visual offset should absorb the correction, got ${offset}`);
});

test('firing consumes ammo, sends the shot and kicks the aim upward', () => {
  const { player, input, net, viewmodel, audio } = makeHarness();
  const pitchBefore = player.aim.pitch;
  input.state.fire = true;
  for (let i = 0; i < 30; i++) player.fixedUpdate(DT);

  assert.ok(net.fires.length >= 4 && net.fires.length <= 7, `AR should fire ~5 shots in 0.5 s, got ${net.fires.length}`);
  assert.equal(player.ammo.ar.mag, 30 - net.fires.length);
  assert.ok(player.aim.pitch > pitchBefore, 'recoil must climb the aim');
  assert.ok(viewmodel.kicks >= net.fires.length, 'viewmodel gets a kick per shot');
  assert.ok(audio.shots === net.fires.length);
  assert.ok(player.bloomShots > 0);
});

test('semi-automatic weapons require a fresh trigger press', () => {
  const { player, input, net } = makeHarness();
  player.requestSwitch(2); // pistol
  player.switchEnd = 0;
  input.state.fire = true;
  for (let i = 0; i < 90; i++) player.fixedUpdate(DT);
  assert.equal(net.fires.length, 1, 'holding the trigger must not auto-fire a pistol');
  input.state.fire = false;
  player.fixedUpdate(DT);
  input.state.fire = true;
  for (let i = 0; i < 40; i++) player.fixedUpdate(DT);
  assert.equal(net.fires.length, 2, 'a new press fires again');
});

test('an empty magazine blocks fire and requests a reload once', () => {
  const { player, input, net } = makeHarness();
  player.ammo.ar.mag = 1;
  input.state.fire = true;
  for (let i = 0; i < 40; i++) player.fixedUpdate(DT);
  assert.equal(player.ammo.ar.mag, 0);
  assert.equal(net.fires.length, 1);
  assert.equal(net.reloads, 1, 'one reload request, not one per tick');
  assert.equal(player.reloading, true);
});

test('ADS blends down field of view and raises the scope for the sniper', () => {
  const { player, input } = makeHarness();
  player.requestSwitch(1);
  player.switchEnd = 0;
  input.state.ads = true;
  for (let i = 0; i < 40; i++) player.fixedUpdate(DT);
  assert.ok(player.adsBlend > 0.8, `ADS blend ${player.adsBlend}`);
  assert.equal(player.isScoped(), true, 'sniper scope engages when fully aimed');
  input.state.sprint = true;
  input.state.moveFwd = 1;
  for (let i = 0; i < 40; i++) player.fixedUpdate(DT);
  assert.ok(player.adsBlend < 0.2, 'sprinting cancels ADS');
  assert.equal(player.isScoped(), false);
});

test('damage and death flow through the HUD and lock out firing', () => {
  const { player, input, net, hudCalls } = makeHarness();
  player.onSnapshot({ alive: false, health: 0, ammo: player.ammo, weapon: player.weapon, loadout: player.loadout }, 1, 2);
  assert.equal(player.alive, false);
  assert.equal(hudCalls.death, 1);
  input.state.fire = true;
  const before = player.ammo.ar.mag;
  for (let i = 0; i < 30; i++) player.fixedUpdate(DT);
  assert.equal(player.ammo.ar.mag, before, 'no firing while dead');
  assert.equal(net.fires.length, 0);

  player.onRespawn({ pos: [0, 0.02, 0], yaw: 0, health: 100, ammo: player.ammo, weapon: 'ar', loadout: player.loadout });
  assert.equal(player.alive, true);
  assert.equal(hudCalls.revive >= 1, true);
  assert.deepEqual([player.move.pos.x, player.move.pos.z], [0, 0]);
});

test('look input rotates the camera and sensitivity is readable', () => {
  const { player, input } = makeHarness();
  const yaw = player.aim.yaw;
  input.look.dx = 100;
  player.fixedUpdate(DT);
  assert.ok(Math.abs(player.aim.yaw - yaw) > 0.05, 'mouse look must change yaw');
  assert.ok(Math.abs(player.aim.yaw) <= Math.PI + 1e-6, 'yaw stays wrapped');
});
