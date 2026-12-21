import test from 'node:test';
import assert from 'node:assert/strict';

import { LocalNet } from '../client/js/localnet.js';
import { shotInterval } from '../shared/weapons.js';
import { WEAPONS } from '../shared/weapons.js';

/**
 * Offline transport: the authoritative simulation running inside the page.
 *
 * This is what makes a static deployment (Vercel/Netlify/Pages) playable, so it
 * has to behave exactly like the server plus a WebSocket, not "roughly like it".
 */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const openMatch = async (t, overrides = {}) => {
  const events = { snapshots: 0, shots: 0, welcomes: [] };
  const net = new LocalNet({
    onWelcome: (msg) => events.welcomes.push(msg),
    onSnapshot: () => (events.snapshots += 1),
    onShot: () => (events.shots += 1),
  });
  const welcome = await net.connect({ name: 'LOCAL-1', team: 'blue', loadout: ['ar', 'sniper'], ...overrides });
  // Always stop the simulation loop, even when an assertion throws, or the
  // process stays alive and the test runner waits forever.
  t.after(() => net.disconnect());
  return { net, welcome, events };
};

test('starts a full local match with bots and a welcome', async (t) => {
  const { net, welcome, events } = await openMatch(t);

  assert.equal(events.welcomes.length, 1, 'exactly one welcome');
  assert.equal(welcome.id, net.playerId);
  assert.equal(welcome.team, 'blue');
  assert.equal(welcome.tickRate, 60);
  assert.ok(net.game.players.size >= 6, 'bots fill the lobby');
  assert.ok([...net.game.players.values()].filter((p) => p.isBot).length >= 1);
  assert.equal(net.player.team, 'blue');
  assert.equal(net.connected, true);
  assert.equal(net.offline, true);

  net.disconnect();
});

test('movement inputs run through the shared simulation', async (t) => {
  const { net } = await openMatch(t);
  const start = { x: net.player.move.pos.x, z: net.player.move.pos.z };
  let seq = 0;

  const timer = setInterval(() => {
    net.sendInput({ seq: ++seq, fwd: 1, side: 0, yaw: 0, pitch: 0, flags: 0, dt: 1 / 60 });
  }, 1000 / 60);
  await sleep(500);
  clearInterval(timer);

  const moved = Math.hypot(net.player.move.pos.x - start.x, net.player.move.pos.z - start.z);
  assert.ok(moved > 0.5, `player should move locally, moved ${moved.toFixed(2)} m`);
  assert.ok(net.snapshots.length > 0, 'snapshots are produced locally');
  assert.equal(typeof net.serverNow(), 'number');

  net.disconnect();
});

test('fire rate is enforced by the local authority and ammo never double-spends', async (t) => {
  const { net, events } = await openMatch(t);
  const player = net.player;
  const startAmmo = player.ammo[player.weapon].mag;
  const interval = shotInterval(WEAPONS[player.weapon]);

  // Spam fire every tick for ~0.5 s: the local authority must accept only the
  // number of rounds the weapon's RPM allows.
  const start = performance.now();
  const timer = setInterval(() => net.sendFire(0, 0, 1), 1000 / 60);
  await sleep(500);
  clearInterval(timer);
  const elapsed = (performance.now() - start) / 1000;

  const allowed = Math.floor(elapsed / interval) + 1;
  const spent = startAmmo - player.ammo[player.weapon].mag;
  assert.ok(events.shots > 0, 'shots were resolved');
  assert.ok(
    spent <= allowed,
    `ammo spent (${spent}) must respect the fire rate (max ${allowed} in ${elapsed.toFixed(2)} s)`
  );
  assert.equal(
    player.ammo[player.weapon].mag,
    startAmmo - events.shots,
    'authoritative ammo must equal one round per resolved shot'
  );

  net.disconnect();
});

test('the client never aliases authoritative state', async (t) => {
  const { net, welcome } = await openMatch(t);
  const authoritative = net.game.players.get(net.playerId);
  const weapon = authoritative.weapon;
  const serverAmmo = authoritative.ammo[weapon].mag;

  // The welcome payload is a copy: mutating it must not touch the simulation.
  welcome.you.ammo[weapon].mag = 1;
  assert.equal(
    net.game.players.get(net.playerId).ammo[weapon].mag,
    serverAmmo,
    'welcome payload must be a copy of server state'
  );

  // Snapshots are copies too, including nested player arrays.
  await sleep(120); // snapshots are produced at 20 Hz by the local loop
  const latest = net.snapshots.at(-1);
  assert.ok(latest, 'expected at least one snapshot');
  net.you.ammo[weapon].mag = 2;
  latest.players[0].pos[0] = 999;
  assert.equal(net.game.players.get(net.playerId).ammo[weapon].mag, serverAmmo);
  assert.notEqual([...net.game.players.values()][0].move.pos.x, 999, 'positions must be copies');
});

test('disconnect stops the loop and reports it', async (t) => {
  let disconnected = 0;
  const net = new LocalNet({ onWelcome: () => {}, onDisconnect: () => (disconnected += 1) });
  await net.connect({ name: 'LEAVER', team: 'red', loadout: ['ar', 'sniper'] });
  t.after(() => net.disconnect());
  assert.ok(net.loop, 'simulation loop is running');

  net.disconnect();
  assert.equal(net.connected, false);
  assert.equal(net.loop, null);
  assert.equal(net.game, null);
  assert.equal(disconnected, 1);

  const snapshotsAfter = net.snapshots.length;
  await sleep(80);
  assert.equal(net.snapshots.length, snapshotsAfter, 'no snapshots after disconnect');
});
