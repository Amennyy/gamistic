import test from 'node:test';
import assert from 'node:assert/strict';

import { Game } from '../server/game.js';
import { PLAYER } from '../shared/constants.js';
import { eyePosition } from '../shared/movement.js';

/**
 * AI acceptance tests: bots must patrol, perceive the player only through
 * FOV/LOS, engage, and actually land shots on a stationary target.
 */

function makeGame() {
  const sent = [];
  const game = new Game({
    send: (id, msg) => sent.push({ id, msg }),
    broadcast: (msg) => sent.push({ broadcast: msg }),
    log: () => {},
  });
  return { game, sent };
}

function place(player, x, z, yaw = 0) {
  player.move.pos.x = x;
  player.move.pos.y = 0.02;
  player.move.pos.z = z;
  player.move.vel.x = player.move.vel.y = player.move.vel.z = 0;
  player.move.onGround = true;
  player.aim.yaw = yaw;
  player.aim.pitch = 0;
  player.history.length = 0;
}

test('bots patrol the facility when nothing is visible', () => {
  const { game } = makeGame();
  game.addHuman({ name: 'OBSERVER', team: 'blue' });
  const bot = [...game.players.values()].find((p) => p.isBot && p.team === 'red');
  assert.ok(bot, 'a red bot should exist');
  // Park the human far away and out of sight behind the signal house.
  const human = [...game.players.values()].find((p) => !p.isBot);
  place(human, -34, -34);
  const start = { x: bot.move.pos.x, z: bot.move.pos.z };
  for (let i = 0; i < 240; i++) game.update(1 / 60);
  const travelled = Math.hypot(bot.move.pos.x - start.x, bot.move.pos.z - start.z);
  assert.ok(travelled > 1.5, `bot should patrol, travelled ${travelled.toFixed(2)} m`);
  assert.ok(bot.move.onGround || bot.move.pos.y > 0, 'bot stays on the navmesh-ish ground');
});

test('a bot detects, engages and damages a player in its field of view', () => {
  const { game, sent } = makeGame();
  game.match.state = 'live';
  const human = game.addHuman({ name: 'TARGET', team: 'blue' });
  // Remove every bot except one so the test measures a single AI.
  const allBots = [...game.players.values()].filter((p) => p.isBot);
  const bot = allBots[0];
  for (const b of allBots) if (b.id !== bot.id) game.players.delete(b.id);

  human.spawnProtectUntil = 0;
  human.health = PLAYER.MAX_HEALTH;
  // Open lane in the north of the map, bot looking south at the player.
  place(human, 0, -16);
  bot.team = 'red';
  place(bot, 0, -26, Math.PI); // yaw PI looks toward +Z (south)

  let sawEngage = false;
  for (let i = 0; i < 60 * 8; i++) {
    game.update(1 / 60);
    if (bot.brain.state === 'engage') sawEngage = true;
    if (!human.alive) break;
  }

  const botShots = sent.filter((e) => e.broadcast?.t === 'shot' && e.broadcast.shooter === bot.id);
  assert.ok(sawEngage, 'bot should transition into the engage state');
  assert.ok(botShots.length > 0, 'bot should fire its weapon');
  assert.ok(
    human.health < PLAYER.MAX_HEALTH || !human.alive,
    `bot fire should connect eventually (health ${human.health})`
  );
});

test('bots do not see through walls', () => {
  const { game, sent } = makeGame();
  game.match.state = 'live';
  const human = game.addHuman({ name: 'HIDDEN', team: 'blue' });
  const allBots = [...game.players.values()].filter((p) => p.isBot);
  const bot = allBots[0];
  for (const b of allBots) if (b.id !== bot.id) game.players.delete(b.id);

  human.spawnProtectUntil = 0;
  // Human inside the sealed signal house, bot outside staring at the wall.
  place(human, 0, 0);
  place(bot, 0, -14, Math.PI);
  for (let i = 0; i < 60 * 4; i++) game.update(1 / 60);
  const shots = sent.filter((e) => e.broadcast?.t === 'shot' && e.broadcast.shooter === bot.id);
  assert.equal(shots.length, 0, 'no shots through a solid wall');
  assert.equal(human.health, PLAYER.MAX_HEALTH);
  assert.notEqual(bot.brain.state, 'engage');
});

test('bot aim converges on the target rather than snapping', () => {
  const { game } = makeGame();
  game.match.state = 'live';
  const human = game.addHuman({ name: 'AIMTEST', team: 'blue' });
  const allBots = [...game.players.values()].filter((p) => p.isBot);
  const bot = allBots[0];
  for (const b of allBots) if (b.id !== bot.id) game.players.delete(b.id);

  human.spawnProtectUntil = 0;
  place(human, 0, -16);
  place(bot, 0, -24, 0); // facing north, away from the player
  const yawStart = bot.aim.yaw;
  for (let i = 0; i < 90; i++) game.update(1 / 60);
  const turndelta = Math.abs(bot.aim.yaw - yawStart);
  assert.ok(turndelta > 0.05, 'bot should rotate toward a perceived target');
  assert.ok(turndelta < Math.PI, 'turn is progressive, not an instant snap');
});

test('friendly fire never damages a teammate', () => {
  const { game } = makeGame();
  game.match.state = 'live';
  const human = game.addHuman({ name: 'BLUE-ONE', team: 'blue' });
  const bots = [...game.players.values()].filter((p) => p.isBot);
  const blueBot = bots.find((b) => b.team === 'blue');
  assert.ok(blueBot);
  human.spawnProtectUntil = 0;
  place(human, 0, -16);
  place(blueBot, 0, -20, 0);
  const before = human.health;
  for (let i = 0; i < 120; i++) game.update(1 / 60);
  assert.equal(human.health, before, 'a teammate must not damage the player');
});
