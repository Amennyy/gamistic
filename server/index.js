/**
 * PROJECT FRONTLINE - game server entry point.
 *
 * One process, one port: static client hosting + authoritative WebSocket
 * simulation. Serving both from the same origin keeps the browser client free
 * of CORS weirdness and lets a second player join by simply opening the same URL
 * on another device (which is the Milestone 6 acceptance test).
 */

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from './websocket.js';

import { Game } from './game.js';
import { NET } from '../shared/constants.js';
import {
  C2S,
  S2C,
  PROTOCOL_VERSION,
  parseMessage,
  sanitiseInput,
  sanitiseFire,
} from '../shared/protocol.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

/**
 * Whitelisted roots: everything else is a 404, which kills path traversal.
 * Vendor assets are committed in ./vendor so the server needs no `npm install`.
 */
const STATIC_MOUNTS = [
  { prefix: '/js/', dir: path.join(ROOT, 'client/js') },
  { prefix: '/css/', dir: path.join(ROOT, 'client/css') },
  { prefix: '/shared/', dir: path.join(ROOT, 'shared') },
  { prefix: '/client/', dir: path.join(ROOT, 'client') },
  { prefix: '/assets/', dir: path.join(ROOT, 'client/assets') },
  { prefix: '/vendor/addons/', dir: path.join(ROOT, 'vendor/addons') },
  { prefix: '/vendor/', dir: path.join(ROOT, 'vendor') },
];

/**
 * Simulation modules that the browser also loads: `client/js/localnet.js` runs
 * the real `Game` in-tab on static hosts, so `main.js` imports it on every page.
 * Serving only these two keeps the rest of `server/` private (and they are
 * DOM-free, so they are safe to hand to the browser).
 */
const STATIC_MODULES = new Set(['/server/game.js', '/server/bots.js']);

/**
 * Hosting proxies sometimes forward a path prefix (`/preview/js/main.js`), and
 * static hosts expose the client under `/client/`. Both are handled by looking
 * for a known mount anywhere in the path, so a deployment never 404s purely
 * because of where it is mounted.
 */
function findMount(pathname) {
  for (const mount of STATIC_MOUNTS) {
    if (pathname.startsWith(mount.prefix)) return { mount, rel: pathname.slice(mount.prefix.length) };
  }
  for (const mount of STATIC_MOUNTS) {
    const index = pathname.indexOf(mount.prefix);
    if (index > 0) return { mount, rel: pathname.slice(index + mount.prefix.length) };
  }
  return null;
}

async function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  let pathname = decodeURIComponent(url.pathname);

  if (pathname === '/' || pathname === '/index.html' || pathname === '/client' || pathname === '/client/') {
    return sendFile(res, path.join(ROOT, 'client/index.html'));
  }
  if (pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, players: game.humanCount(), bots: game.players.size - game.humanCount() }));
    return;
  }

  // The favicon is an inline data URI in index.html; answer the browser's
  // speculative request without polluting logs or the 404 counter.
  if (pathname === '/favicon.ico') {
    res.writeHead(204).end();
    return;
  }

  const modulePath = pathname.slice(pathname.lastIndexOf('/server/'));
  if (STATIC_MODULES.has(modulePath)) {
    return sendFile(res, path.join(ROOT, modulePath));
  }

  const match = findMount(pathname);
  if (!match) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
    return;
  }

  const resolved = path.resolve(match.mount.dir, match.rel);
  if (!resolved.startsWith(match.mount.dir + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  return sendFile(res, resolved);
}

async function sendFile(res, filePath) {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
    const data = await readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-store',
      'content-length': data.length,
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  }
}

const clients = new Map(); // id -> { ws }

const server = http.createServer((req, res) => {
  serveStatic(req, res).catch((err) => {
    console.error('[http]', err);
    if (!res.headersSent) res.writeHead(500);
    res.end('Internal error');
  });
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32 * 1024 });

const game = new Game({
  send: (id, msg) => {
    const client = clients.get(id);
    if (client && client.ws.readyState === 1) client.ws.send(JSON.stringify(msg));
  },
  broadcast: (msg) => {
    const data = JSON.stringify(msg);
    for (const { ws } of clients.values()) {
      if (ws.readyState === 1) ws.send(data);
    }
  },
});

// ---------------------------------------------------------------------------
// Authoritative simulation loop
// ---------------------------------------------------------------------------
const STEP = 1 / NET.TICK_HZ;
let accumulator = 0;
let last = process.hrtime.bigint();

const loop = setInterval(() => {
  const now = process.hrtime.bigint();
  let dt = Number(now - last) / 1e9;
  last = now;
  if (dt > 0.25) dt = 0.25; // recover from stalls without teleporting everyone
  accumulator += dt;
  let steps = 0;
  while (accumulator >= STEP && steps < 8) {
    try {
      game.update(STEP);
    } catch (err) {
      console.error('[sim] update failed', err?.stack || err);
    }
    accumulator -= STEP;
    steps += 1;
  }
}, 1000 / NET.TICK_HZ);

// Server-initiated RTT probes power lag compensation.
const pingTimer = setInterval(() => {
  const ts = Date.now();
  for (const { ws, id } of clients.values()) {
    if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'sping', ts }));
    const p = game.players.get(id);
    if (p) p.pingSentAt = ts;
  }
}, 2000);

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.messageBudget = 240; // messages per second, refilled below
  let playerId = null;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    if (typeof raw !== 'string' && !(raw instanceof Buffer)) return;
    try {
      handleMessage(raw);
    } catch (err) {
      // A hostile or truncated message may still reach a code path that throws;
      // log it, drop the message, keep the match alive for everyone else.
      console.error('[ws] message handler error', err?.stack || err);
    }
  });

  function handleMessage(raw) {
    const msg = parseMessage(raw.toString());
    if (!msg) return;

    // Simple flood protection: 240 messages/second with a small burst.
    if (ws.messageBudget <= 0) return;
    ws.messageBudget -= 1;

    if (msg.t === C2S.JOIN && playerId === null) {
      const player = game.addHuman({
        name: msg.name,
        team: msg.team,
        send: (out) => {
          if (ws.readyState === 1) ws.send(JSON.stringify(out));
        },
      });
      playerId = player.id;
      ws.playerId = playerId;
      clients.set(playerId, { ws, id: playerId });
      if (typeof msg.loadout !== 'undefined') game.setLoadout(player, msg.loadout);
      return;
    }

    const player = playerId !== null ? game.players.get(playerId) : null;
    if (!player) {
      if (playerId !== null) {
        // Player vanished (kicked / round reset) - tell the client to resync.
        ws.send(JSON.stringify({ t: S2C.ERROR, code: 'no_player' }));
      }
      return;
    }

    switch (msg.t) {
      case C2S.INPUT: {
        const input = sanitiseInput(msg);
        if (input) game.queueInput(player, input);
        break;
      }
      case C2S.FIRE: {
        const fire = sanitiseFire(msg);
        if (fire) game.fire(player, fire);
        break;
      }
      case C2S.RELOAD:
        game.requestReload(player);
        break;
      case C2S.SWITCH:
        game.requestSwitch(player, msg.slot);
        break;
      case C2S.SET_LOADOUT:
        game.setLoadout(player, msg.loadout);
        break;
      case C2S.SET_TEAM:
        if (typeof msg.team === 'string' && ['blue', 'red'].includes(msg.team)) {
          player.team = msg.team;
          game.rebalanceBots();
          player.send({ t: S2C.MATCH, match: game.match, event: 'team', team: player.team });
          game.syncPlayer(player);
        }
        break;
      case 'pong': {
        if (typeof msg.ts === 'number') {
          const rtt = Math.max(0, Date.now() - msg.ts);
          player.rtt = player.rtt ? player.rtt * 0.7 + rtt * 0.3 : rtt;
        }
        break;
      }
      case C2S.PING: {
        player.send({ t: S2C.PONG, ts: msg.ts, serverTime: game.time, players: game.players.size });
        break;
      }
      default:
        break;
    }
  }

  ws.on('close', () => {
    if (ws.playerId !== undefined) {
      game.removePlayer(ws.playerId);
      clients.delete(ws.playerId);
    }
  });

  ws.on('error', (err) => {
    console.error('[ws] socket error', err.message);
  });
});

// Heartbeat + message budget refill.
const heartbeat = setInterval(() => {
  for (const client of wss.clients) {
    client.messageBudget = Math.min(480, (client.messageBudget || 0) + 240);
    if (client.isAlive === false) {
      client.terminate();
      continue;
    }
    if (client.readyState !== 1) continue;
    client.isAlive = false;
    client.ping();
  }
}, 1000);

wss.on('close', () => clearInterval(heartbeat));

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[server] port ${PORT} is already in use - set PORT to a free port`);
  } else {
    console.error('[server] failed to listen:', err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`PROJECT FRONTLINE server listening on http://${HOST}:${PORT}`);
  console.log(`  tick ${NET.TICK_HZ} Hz | snapshots ${NET.SNAPSHOT_HZ} Hz | protocol v${PROTOCOL_VERSION}`);
  console.log('  one match instance, 3v3 slots, bots fill empty slots');
});

const shutdown = () => {
  console.log('\n[server] shutting down');
  clearInterval(loop);
  clearInterval(pingTimer);
  clearInterval(heartbeat);
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
};

process.on('unhandledRejection', (err) => {
  console.error('[server] unhandled rejection', err);
});

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
