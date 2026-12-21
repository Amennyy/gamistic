import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../client/index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: 'http://localhost:3000/' });
const defineGlobal = (key, value) =>
  Object.defineProperty(global, key, { value, configurable: true, writable: true });
defineGlobal('window', dom.window);
defineGlobal('document', dom.window.document);
defineGlobal('navigator', dom.window.navigator);
defineGlobal('localStorage', dom.window.localStorage);
defineGlobal('HTMLElement', dom.window.HTMLElement);

const { HUD } = await import('../client/js/hud.js');
const { NetClient } = await import('../client/js/net.js');
const { WEAPONS } = await import('../shared/weapons.js');

test('HUD reflects health, ammo and reload state', () => {
  const hud = new HUD();
  hud.updateVitals(37);
  assert.equal(document.querySelector('#health-value').textContent, '37');
  assert.equal(document.querySelector('#health-fill').style.width, '37%');
  assert.ok(document.querySelector('#health-fill').classList.contains('low'));

  hud.updateWeapon({
    weapon: 'ar',
    ammo: { mag: 7, reserve: 120 },
    reloading: true,
    reloadProgress: 0.5,
    loadout: ['ar', 'sniper', 'pistol'],
    slot: 0,
  });
  assert.equal(document.querySelector('#ammo-mag').textContent, '7');
  assert.equal(document.querySelector('#ammo-reserve').textContent, '120');
  assert.ok(document.querySelector('#ammo-mag').classList.contains('low'));
  assert.ok(document.querySelector('.reload-bar').classList.contains('active'));
  assert.equal(document.querySelector('#reload-fill').style.width, '50%');
  assert.equal(document.querySelectorAll('.wslot').length, 3);
  assert.ok(document.querySelectorAll('.wslot')[0].classList.contains('active'));
});

test('HUD renders team scores and the match clock', () => {
  const hud = new HUD();
  hud.setMatch({
    state: 'live',
    scores: { blue: 12, red: 9 },
    timeLeft: 154,
    scoreLimit: 30,
    countdown: 0,
  });
  assert.equal(document.querySelector('[data-score-blue]').textContent, '12');
  assert.equal(document.querySelector('[data-score-red]').textContent, '9');
  assert.equal(document.querySelector('#clock-value').textContent, '2:34');
  assert.equal(document.querySelector('#match-state').textContent, 'LIVE');
});

test('killfeed stays bounded and highlights the local player', () => {
  const hud = new HUD();
  for (let i = 0; i < 8; i++) {
    hud.killfeed(
      {
        killer: i === 0 ? 1 : 10 + i,
        killerName: i === 0 ? 'ME' : `ENEMY-${i}`,
        killerTeam: i === 0 ? 'blue' : 'red',
        victim: 20,
        victimName: 'VICTIM',
        victimTeam: 'blue',
        weapon: 'ar',
        headshot: i === 0,
      },
      1
    );
  }
  const rows = document.querySelectorAll('.kf-row');
  assert.equal(rows.length, 5, 'killfeed caps at five rows');
  assert.ok(rows[rows.length - 1].textContent.includes('ENEMY-3'), 'oldest entries drop off');
  assert.ok(!document.querySelector('#killfeed').textContent.includes('ME'), 'oldest entry (the local kill) has expired');
});

test('HUD toggles scope, hitmarkers, death and scoreboard', () => {
  const hud = new HUD();
  hud.setScope(true);
  assert.equal(document.querySelector('#scope').classList.contains('hidden'), false);
  hud.setScope(false);
  assert.equal(document.querySelector('#scope').classList.contains('hidden'), true);

  hud.hitmarker(true, true);
  assert.ok(document.querySelector('#hitmarker').classList.contains('show'));
  assert.ok(document.querySelector('#hitmarker').classList.contains('kill'));

  hud.showDeath('RAIDER-4');
  assert.ok(document.querySelector('#death-screen').classList.contains('hidden') === false);
  assert.ok(document.querySelector('#death-by').textContent.includes('RAIDER-4'));
  hud.updateRespawn(2.2, false);
  assert.equal(document.querySelector('#respawn-count').textContent, '3');
  hud.hideDeath();
  assert.ok(document.querySelector('#death-screen').classList.contains('hidden'));

  hud.toggleScoreboard(
    true,
    [
      { id: 1, name: 'ME', team: 'blue', kills: 4, deaths: 1, bot: false, alive: true, ping: 42 },
      { id: 2, name: 'HALDEN-2', team: 'blue', kills: 1, deaths: 3, bot: true, alive: true },
      { id: 3, name: 'RIVAL', team: 'red', kills: 6, deaths: 2, bot: false, alive: false },
    ],
    1,
    { scores: { blue: 5, red: 6 } }
  );
  assert.equal(document.querySelectorAll('#sb-blue .sb-row').length, 3, 'header + two blue rows');
  assert.ok(document.querySelector('#sb-blue .sb-row.me'));
  assert.ok(document.querySelector('#sb-blue').textContent.includes('ME'));
});

test('HUD damage indicator creates a directional arc and flash', () => {
  const hud = new HUD();
  hud.damage([1, 0, 0], [5, 1.5, 0], { x: 0, y: 0, z: 0 }, 0);
  assert.ok(document.querySelector('#damage-layer').classList.contains('flash'));
  assert.equal(document.querySelectorAll('.dmg-arc').length, 1);
  const transform = document.querySelector('.dmg-arc').style.transform;
  assert.match(transform, /rotate\(-?[\d.]+deg\)/);
});

/* ------------------------------ net client ------------------------------ */

class FakeSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 1;
    this.sent = [];
    this.listeners = new Map();
    FakeSocket.last = this;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  emit(type, event) {
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
  send(data) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
    this.emit('close', {});
  }
}
FakeSocket.OPEN = 1;

test('net client joins, buffers snapshots and interpolates remote players', async () => {
  defineGlobal('WebSocket', FakeSocket);
  const events = [];
  const net = new NetClient({
    onWelcome: (m) => events.push(['welcome', m]),
    onSnapshot: (m) => events.push(['snap', m]),
  });

  const connecting = net.connect({ name: 'TESTER', team: 'blue', loadout: ['ar', 'sniper'] });
  const socket = FakeSocket.last;
  socket.emit('open', {});
  assert.equal(socket.sent[0].t, 'join');
  assert.equal(socket.sent[0].name, 'TESTER');

  socket.emit('message', {
    data: JSON.stringify({
      t: 'welcome',
      id: 7,
      name: 'TESTER',
      team: 'blue',
      serverTime: 10,
      match: { state: 'live', scores: { blue: 0, red: 0 }, timeLeft: 300 },
      players: [],
      you: { id: 7, ammo: {}, health: 100, alive: true },
    }),
  });
  const welcome = await connecting;
  assert.equal(welcome.id, 7);
  assert.equal(net.playerId, 7);

  const snap = (time, z) =>
    JSON.stringify({
      t: 'snap',
      time,
      tick: Math.round(time * 60),
      match: { state: 'live', scores: { blue: 1, red: 0 }, timeLeft: 299 },
      players: [{ id: 9, name: 'ENEMY', team: 'red', pos: [0, 0, z], yaw: 0, pitch: 0, height: 1.8, health: 100, alive: true, speed: 0, weapon: 'ar', kills: 0, deaths: 0 }],
      you: { id: 7, ammo: {}, health: 100, alive: true },
    });

  socket.emit('message', { data: snap(10.0, 0) });
  socket.emit('message', { data: snap(10.1, -4) });

  const entities = net.entitiesAt(10.05);
  assert.equal(entities.length, 1);
  assert.ok(Math.abs(entities[0].pos.z - -2) < 1e-6, `interpolated z ${entities[0].pos.z}`);
  assert.equal(net.tick, 606);
  assert.equal(net.match.scores.blue, 1);
  assert.equal(events.filter((e) => e[0] === 'snap').length, 2);
  net.disconnect();
});

test('net client measures ping and reports weapon events', async () => {
  defineGlobal('WebSocket', FakeSocket);
  const seen = [];
  const net = new NetClient({ onWeaponEvent: (m) => seen.push(m) });
  const connecting = net.connect({ name: 'PINGER', team: 'red', loadout: ['ar', 'sniper'] });
  const socket = FakeSocket.last;
  socket.emit('open', {});
  socket.emit('message', {
    data: JSON.stringify({
      t: 'welcome',
      id: 3,
      serverTime: 0,
      match: { state: 'warmup', scores: { blue: 0, red: 0 }, timeLeft: 300 },
      players: [],
      you: { id: 3, ammo: {}, health: 100, alive: true },
    }),
  });
  await connecting;

  const sentPing = socket.sent.find((m) => m.t === 'ping');
  assert.ok(sentPing, 'client pings the server');
  socket.emit('message', { data: JSON.stringify({ t: 'pong', ts: sentPing.ts }) });
  assert.ok(net.rtt >= 0);

  socket.emit('message', { data: JSON.stringify({ t: 'sping', ts: 1234 }) });
  const pong = socket.sent.find((m) => m.t === 'pong');
  assert.equal(pong.ts, 1234);

  socket.emit('message', { data: JSON.stringify({ t: 'switch', weapon: 'sniper' }) });
  assert.equal(seen[0].t, 'switch');

  net.sendFire(0.1, 0.2, 5);
  const fire = socket.sent.find((m) => m.t === 'fire');
  assert.equal(fire.shotIndex, 5);
  assert.equal(fire.yaw, 0.1);

  net.disconnect();
  assert.equal(net.connected, false);
});

test('weapon catalogue is available to the UI with stable names', () => {
  assert.equal(WEAPONS.ar.name, 'VK-74');
  assert.equal(WEAPONS.sniper.scoped, true);
  assert.equal(WEAPONS.pistol.auto, false);
});
