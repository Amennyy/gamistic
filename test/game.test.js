import test from 'node:test';
import assert from 'node:assert/strict';

import { Game } from '../server/game.js';
import { WEAPONS, shotInterval } from '../shared/weapons.js';
import { MATCH, PLAYER } from '../shared/constants.js';
import { packFlags } from '../shared/protocol.js';
import { eyePosition } from '../shared/movement.js';

function makeGame() {
  const sent = [];
  const game = new Game({
    send: (id, msg) => sent.push({ id, msg }),
    broadcast: (msg) => sent.push({ broadcast: msg }),
    log: () => {},
  });
  return { game, sent };
}

/** Two humans, no bots, match live: a clean sandbox for rule tests. */
function duel() {
  const { game, sent } = makeGame();
  const a = game.addHuman({ name: 'Tester-A', team: 'blue' });
  const b = game.addHuman({ name: 'Tester-B', team: 'red' });
  for (const id of [...game.players.keys()]) {
    const p = game.players.get(id);
    if (p.isBot) game.players.delete(id);
  }
  game.match.state = 'live';
  a.spawnProtectUntil = 0;
  b.spawnProtectUntil = 0;
  return { game, sent, a, b };
}

function place(game, player, pos, yaw = 0) {
  player.move.pos.x = pos.x;
  player.move.pos.y = pos.y ?? 0.02;
  player.move.pos.z = pos.z;
  player.move.vel.x = 0;
  player.move.vel.y = 0;
  player.move.vel.z = 0;
  player.move.onGround = true;
  player.aim.yaw = yaw;
  player.aim.pitch = 0;
  player.history.length = 0;
}

test('joining fills both teams with bots at TEAM_SIZE', () => {
  const { game } = makeGame();
  const human = game.addHuman({ name: 'Solo', team: 'blue' });
  assert.equal(game.players.size, MATCH.TEAM_SIZE * 2);
  const blues = [...game.players.values()].filter((p) => p.team === 'blue');
  const reds = [...game.players.values()].filter((p) => p.team === 'red');
  assert.equal(blues.length, MATCH.TEAM_SIZE);
  assert.equal(reds.length, MATCH.TEAM_SIZE);
  assert.ok(blues.some((p) => p.id === human.id && !p.isBot));
  assert.ok(blues.some((p) => p.isBot));
});

test('movement inputs are simulated and acknowledged', () => {
  const { game, a } = duel();
  const start = { ...a.move.pos };
  for (let i = 1; i <= 30; i++) {
    game.queueInput(a, { seq: i, moveFwd: 1, moveRight: 0, yaw: 0, pitch: 0, flags: 0 });
  }
  for (let i = 0; i < 30; i++) game.update(1 / 60);
  assert.ok(a.lastProcessedSeq >= 30, `ack ${a.lastProcessedSeq}`);
  const moved = Math.hypot(a.move.pos.x - start.x, a.move.pos.z - start.z);
  assert.ok(moved > 1.0, `player should have moved, got ${moved}`);
});

test('input budget prevents simulation speedhacks', () => {
  const { game, a } = duel();
  place(game, a, { x: 0, y: 0.02, z: 0 });
  a.lastProcessedSeq = 0;
  a.inputQueue.length = 0;
  // A modified client floods 400 inputs for a single server tick.
  for (let i = 1; i <= 400; i++) {
    game.queueInput(a, { seq: i, moveFwd: 1, moveRight: 0, yaw: 0, pitch: 0, flags: 0 });
  }
  game.update(1 / 60);
  const moved = Math.hypot(a.move.pos.x, a.move.pos.z);
  // At most ~4 simulated steps of walking (~0.3 m) can happen in one tick.
  assert.ok(moved < 0.8, `flooding inputs must not teleport the player, moved ${moved} m`);
  assert.ok(a.inputQueue.length <= 24, 'server keeps a bounded input queue');
  assert.ok(a.lastProcessedSeq > 0, 'acknowledgements still advance');
});

test('hitscan fire damages an enemy and broadcasts a shot event', () => {
  const { game, sent, a, b } = duel();
  place(game, a, { x: 0, y: 0.02, z: 0 });
  place(game, b, { x: 0, y: 0.02, z: -5 });
  a.ads = true;
  const pitch = Math.atan2(1.3 - eyePosition(a.move).y, 5);
  game.fire(a, { yaw: 0, pitch });
  const shot = sent.find((e) => e.broadcast && e.broadcast.t === 'shot');
  assert.ok(shot, 'shot event must be broadcast');
  assert.equal(shot.broadcast.hitType, 'player');
  assert.equal(shot.broadcast.victim, b.id);
  assert.ok(b.health < PLAYER.MAX_HEALTH, `enemy should take damage, health=${b.health}`);
  assert.equal(a.ammo.ar.mag, WEAPONS.ar.magSize - 1, 'one round consumed');
});

test('fire rate is enforced by the server', () => {
  const { game, a, b } = duel();
  place(game, a, { x: 0, y: 0.02, z: 0 });
  place(game, b, { x: 0, y: 0.02, z: -5 });
  game.fire(a, { yaw: 0, pitch: 0 });
  game.fire(a, { yaw: 0, pitch: 0 });
  game.fire(a, { yaw: 0, pitch: 0 });
  assert.equal(a.ammo.ar.mag, WEAPONS.ar.magSize - 1, 'only the first shot lands inside one tick');
  game.update(1 / 60);
  a.nextFireAt = 0;
  game.fire(a, { yaw: 0, pitch: 0 });
  assert.equal(a.ammo.ar.mag, WEAPONS.ar.magSize - 2, 'a later shot is accepted');
});

test('empty magazine triggers a reload that refills from reserve', () => {
  const { game, a, b } = duel();
  place(game, a, { x: 0, y: 0.02, z: 0 });
  place(game, b, { x: 40, y: 0.02, z: 40 });
  a.ammo.ar.mag = 1;
  a.ads = true;
  game.fire(a, { yaw: 0, pitch: 0 });
  assert.equal(a.ammo.ar.mag, 0);
  assert.equal(a.reloading, true, 'empty mag should start an auto reload');
  for (let i = 0; i < 60 * 3; i++) game.update(1 / 60);
  assert.equal(a.reloading, false);
  assert.equal(a.ammo.ar.mag, WEAPONS.ar.magSize);
  assert.ok(a.ammo.ar.reserve < WEAPONS.ar.reserveAmmo, 'reserve must be spent');
});

test('weapon switching is validated and briefs the client', () => {
  const { game, sent, a } = duel();
  game.requestSwitch(a, 1);
  assert.equal(a.weapon, 'sniper');
  assert.ok(sent.some((e) => e.msg?.t === 'switch' && e.msg.weapon === 'sniper'));
  game.requestSwitch(a, 99);
  assert.equal(a.weapon, 'sniper', 'invalid slot is ignored');
  game.requestSwitch(a, 0);
  assert.equal(a.weapon, 'ar');
});

test('kills award score, schedule a respawn, and reset on respawn', () => {
  const { game, a, b } = duel();
  place(game, a, { x: 0, y: 0.02, z: 0 });
  place(game, b, { x: 0, y: 0.02, z: -4 });
  b.health = 5;
  a.ads = true;
  const pitch = Math.atan2(1.3 - eyePosition(a.move).y, 4);
  game.fire(a, { yaw: 0, pitch });
  assert.equal(b.alive, false, 'victim should die');
  assert.equal(b.deaths, 1);
  assert.equal(a.kills, 1);
  assert.equal(game.match.scores[a.team], 1);
  assert.ok(b.respawnAt > game.time);
  for (let i = 0; i < 60 * (MATCH.RESPAWN_DELAY + 0.5); i++) game.update(1 / 60);
  assert.equal(b.alive, true);
  assert.equal(b.health, PLAYER.MAX_HEALTH);
});

test('reaching the score limit ends the match and later restarts it', () => {
  const { game, a, b } = duel();
  place(game, a, { x: 0, y: 0.02, z: 0 });
  place(game, b, { x: 0, y: 0.02, z: -4 });
  game.match.scores[a.team] = game.match.scoreLimit - 1;
  b.health = 5;
  a.ads = true;
  const pitch = Math.atan2(1.3 - eyePosition(a.move).y, 4);
  game.fire(a, { yaw: 0, pitch });
  assert.equal(game.match.state, 'ended');
  assert.equal(game.match.winner, a.team);
  for (let i = 0; i < 60 * (MATCH.ROUND_RESTART + 1); i++) game.update(1 / 60);
  assert.equal(game.match.state, 'warmup');
  assert.equal(game.match.scores.blue, 0);
  assert.equal(game.match.scores.red, 0);
});

test('lag compensation rewinds targets to the shooter’s view of the world', () => {
  const { game, a, b } = duel();
  place(game, a, { x: 0, y: 0.02, z: 0 });
  place(game, b, { x: 0, y: 0.02, z: -5 });
  a.ads = true;
  a.rtt = 150; // 150 ms RTT -> ~175 ms rewind including interpolation delay
  const pitch = Math.atan2(1.3 - eyePosition(a.move).y, 5);

  // Half a second of history with the victim standing 5 m away.
  for (let i = 0; i < 30; i++) game.update(1 / 60);

  // Victim breaks 20 m sideways. The aim line is unchanged (yaw 0, down -Z),
  // so the un-rewound shot must miss cleanly rather than graze a leg.
  b.move.pos.x = 20;
  game.update(1 / 60);

  const before = b.health;
  game.fire(a, { yaw: 0, pitch }, { lagCompensate: true });
  assert.ok(b.health < before, 'lag-compensated shot should hit the rewound position');

  // The same aim without rewind must miss the victim's new position.
  b.health = 100;
  a.nextFireAt = 0;
  game.fire(a, { yaw: 0, pitch }, { lagCompensate: false });
  assert.equal(b.health, 100, 'without rewind the shot misses');
});

test('spawn protection blocks damage', () => {
  const { game, a, b } = duel();
  place(game, a, { x: 0, y: 0.02, z: 0 });
  place(game, b, { x: 0, y: 0.02, z: -3 });
  b.spawnProtectUntil = game.time + 5;
  a.ads = true;
  const pitch = Math.atan2(1.3 - eyePosition(a.move).y, 3);
  game.fire(a, { yaw: 0, pitch });
  assert.equal(b.health, PLAYER.MAX_HEALTH);
});

test('snapshots reach the owning client with its private ammo state', () => {
  const { game, sent, a } = duel();
  for (let i = 0; i < 5; i++) game.update(1 / 60);
  const snaps = sent.filter((e) => e.id === a.id && e.msg.t === 'snap');
  assert.ok(snaps.length > 0, 'owner must receive snapshots');
  const last = snaps[snaps.length - 1].msg;
  assert.ok(last.you && last.you.ammo, 'snapshot carries private ammo');
  assert.ok(Array.isArray(last.players) && last.players.length === 2);
  assert.equal(typeof last.ack, 'number');
  assert.ok(last.players.every((p) => p.pos.length === 3));
});

test('shots cannot be fired through solid geometry', () => {
  const { game, a, b } = duel();
  // Signal House west wall between the two players.
  place(game, a, { x: -14, y: 0.02, z: 0 });
  place(game, b, { x: -7, y: 0.02, z: 0 });
  a.ads = true;
  const before = b.health;
  const pitch = Math.atan2(1.3 - eyePosition(a.move).y, 7);
  game.fire(a, { yaw: -Math.PI / 2, pitch });
  assert.equal(b.health, before, 'wall must stop the shot');
});

test('fire is rejected while dead, reloading, or switching', () => {
  const { game, a, b } = duel();
  place(game, a, { x: 0, y: 0.02, z: 0 });
  place(game, b, { x: 0, y: 0.02, z: -4 });
  a.ads = true;
  a.reloading = true;
  game.fire(a, { yaw: 0, pitch: 0 });
  assert.equal(a.ammo.ar.mag, WEAPONS.ar.magSize, 'no shot while reloading');
  a.reloading = false;
  a.alive = false;
  game.fire(a, { yaw: 0, pitch: 0 });
  assert.equal(a.ammo.ar.mag, WEAPONS.ar.magSize, 'no shot while dead');
  a.alive = true;
  a.switchEnd = game.time + 1;
  game.fire(a, { yaw: 0, pitch: 0 });
  assert.equal(a.ammo.ar.mag, WEAPONS.ar.magSize, 'no shot while switching');
});

test('bullet interval matches the weapon rpm', () => {
  assert.ok(Math.abs(shotInterval(WEAPONS.ar) - 60 / 640) < 1e-9);
});
