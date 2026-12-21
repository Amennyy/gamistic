import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

/**
 * End-to-end multiplayer test (Milestone 6 acceptance).
 *
 * Boots the real server process and connects two independent WebSocket clients,
 * exactly like two browser tabs or a PC plus a phone. Verifies join, match
 * sharing, movement replication, shot broadcasting and server-owned ammo.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3500 + Math.floor(Math.random() * 400);
const URL = `http://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startServer() {
  const proc = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout.on('data', (d) => {
    log += d.toString();
  });
  proc.stderr.on('data', (d) => {
    log += d.toString();
  });
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${URL}/health`);
      if (res.ok) return { proc, log: () => log };
    } catch {
      /* not up yet */
    }
    await sleep(60);
  }
  proc.kill();
  throw new Error(`server did not start:\n${log}`);
}

function connect(name, team) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    const state = { ws, name, msgs: [], playerId: null, welcome: null, seq: 0 };
    const timer = setTimeout(() => reject(new Error(`${name} never received a welcome`)), 5000);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, team })));
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      state.msgs.push(msg);
      if (msg.t === 'welcome') {
        state.playerId = msg.id;
        state.welcome = msg;
        clearTimeout(timer);
        resolve(state);
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function latestSnapshot(client) {
  for (let i = client.msgs.length - 1; i >= 0; i--) {
    if (client.msgs[i].t === 'snap') return client.msgs[i];
  }
  return null;
}

function playerIn(snapshot, id) {
  return snapshot?.players.find((p) => p.id === id) ?? null;
}

test('two clients share one authoritative Team Deathmatch', async (t) => {
  const server = await startServer();
  const clients = [];
  t.after(() => {
    for (const c of clients) c.ws.close();
    server.proc.kill('SIGTERM');
  });

  const alpha = await connect('ALPHA', 'blue');
  clients.push(alpha);
  const bravo = await connect('BRAVO', 'red');
  clients.push(bravo);

  assert.notEqual(alpha.playerId, bravo.playerId, 'each client gets its own player id');
  assert.equal(alpha.welcome.mapId, 'karst_training_facility');
  assert.equal(alpha.welcome.tickRate, 60);
  assert.equal(alpha.welcome.snapshotRate, 20);
  assert.ok(alpha.welcome.players.length >= 2);
  assert.ok(alpha.welcome.players.some((p) => p.bot), 'bots fill the remaining slots');
  assert.equal(alpha.welcome.team, 'blue');
  assert.equal(bravo.welcome.team, 'red');

  await sleep(300);
  const snapA = latestSnapshot(alpha);
  const snapB = latestSnapshot(bravo);
  assert.ok(snapA && snapB, 'both clients receive snapshots');
  assert.equal(snapA.match.mode, 'tdm');
  assert.deepEqual(snapA.match.scores, snapB.match.scores, 'score is server-owned and identical');
  assert.ok(playerIn(snapB, alpha.playerId), 'each client sees the other player');
  assert.ok(playerIn(snapA, bravo.playerId));

  // ---- movement replication ------------------------------------------------
  const startPos = playerIn(latestSnapshot(bravo), alpha.playerId).pos;
  const move = setInterval(() => {
    alpha.seq += 1;
    alpha.ws.send(
      JSON.stringify({
        t: 'input',
        seq: alpha.seq,
        fwd: 1,
        side: 0,
        yaw: 0,
        pitch: 0,
        flags: 0,
      })
    );
  }, 16);
  await sleep(800);
  clearInterval(move);
  await sleep(250);

  const endPosA = playerIn(latestSnapshot(alpha), alpha.playerId).pos;
  const endPosB = playerIn(latestSnapshot(bravo), alpha.playerId).pos;
  const travelled = Math.hypot(endPosA[0] - startPos[0], endPosA[2] - startPos[2]);
  assert.ok(travelled > 1.2, `the server should have moved the player, moved ${travelled}`);
  assert.ok(
    Math.hypot(endPosB[0] - endPosA[0], endPosB[2] - endPosA[2]) < 0.6,
    'both clients agree on the replicated position'
  );

  // ---- fire + ammo authority ----------------------------------------------
  const shotsBefore = bravo.msgs.filter((m) => m.t === 'shot').length;
  const magBefore = latestSnapshot(alpha).you.ammo.ar.mag;
  alpha.ws.send(JSON.stringify({ t: 'fire', yaw: 0, pitch: 0, shotIndex: 1 }));
  await sleep(250);

  const shotEvents = bravo.msgs.filter((m) => m.t === 'shot');
  assert.ok(shotEvents.length > shotsBefore, 'shot event is broadcast to other clients');
  const lastShot = shotEvents[shotEvents.length - 1];
  assert.equal(lastShot.shooter, alpha.playerId);
  assert.ok(Array.isArray(lastShot.origin) && Array.isArray(lastShot.end));
  const magAfter = latestSnapshot(alpha).you.ammo.ar.mag;
  assert.equal(magAfter, magBefore - 1, 'the server decrements the magazine');

  // ---- fire-rate rejection -------------------------------------------------
  // Two fire messages inside a single server tick must only spend one round.
  await sleep(300);
  const magPreBurst = latestSnapshot(alpha).you.ammo.ar.mag;
  alpha.ws.send(JSON.stringify({ t: 'fire', yaw: 0, pitch: 0, shotIndex: 2 }));
  alpha.ws.send(JSON.stringify({ t: 'fire', yaw: 0, pitch: 0, shotIndex: 3 }));
  await sleep(220);
  const magSpm = latestSnapshot(alpha).you.ammo.ar.mag;
  assert.equal(magSpm, magPreBurst - 1, 'the server rejects a second shot inside the fire interval');

  // ---- reload authority ----------------------------------------------------
  alpha.ws.send(JSON.stringify({ t: 'reload' }));
  await sleep(2400);
  const snapReloaded = latestSnapshot(alpha);
  assert.equal(snapReloaded.you.reloading, false);
  assert.ok(snapReloaded.you.ammo.ar.mag > magSpm, 'reload refills from reserve');

  // ---- server health -------------------------------------------------------
  const health = await (await fetch(`${URL}/health`)).json();
  assert.equal(health.ok, true);
  assert.ok(health.players >= 2);
});
