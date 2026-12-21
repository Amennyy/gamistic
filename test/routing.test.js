import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import WebSocket from 'ws';

/**
 * Deployment routing tests.
 *
 * The bug these guard against: a freshly deployed checkout that never ran
 * `npm install` used to crash at boot (missing `ws`), so hosting proxies showed
 * their own "page not found". The server now has zero runtime dependencies and
 * serves vendored three.js, and this test asserts exactly the URLs a browser
 * (or a path-prefixing proxy) asks for.
 */

const PORT = 3900 + Math.floor(Math.random() * 90);
const ORIGIN = `http://127.0.0.1:${PORT}`;

const server = spawn(process.execPath, ['server/index.js'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
server.stdout.on('data', (d) => (log += d));
server.stderr.on('data', (d) => (log += d));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (let i = 0; i < 100; i++) {
  try {
    const res = await fetch(`${ORIGIN}/health`);
    if (res.ok) break;
  } catch {
    /* retry */
  }
  await sleep(50);
  if (i === 99) throw new Error(`server did not start:\n${log}`);
}

test.after(async () => {
  server.kill('SIGTERM');
  await once(server, 'exit').catch(() => {});
});

test('serves the game page at the root and under /client', async () => {
  for (const path of ['/', '/index.html', '/client/', '/client/index.html']) {
    const res = await fetch(ORIGIN + path);
    assert.equal(res.status, 200, `${path} should be 200`);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const body = await res.text();
    assert.match(body, /PROJECT FRONTLINE/);
    // Relative URLs keep the page working behind a path-prefixing proxy.
    assert.match(body, /\.\/js\/main\.js/, 'entry script must be relative');
    assert.match(body, /\.\/css\/style\.css/, 'stylesheet must be relative');
    assert.match(body, /\.\.\/vendor\/three\.module\.js/, 'three must resolve to the vendored copy');
  }
});

test('serves every module the client imports with the right MIME type', async () => {
  const urls = [
    ['/css/style.css', 'text/css'],
    ['/js/main.js', 'javascript'],
    ['/js/world.js', 'javascript'],
    ['/js/viewmodel.js', 'javascript'],
    ['/shared/map.js', 'javascript'],
    ['/shared/weapons.js', 'javascript'],
    // Served to the browser because the offline transport runs the real Game in-tab.
    ['/server/game.js', 'javascript'],
    ['/server/bots.js', 'javascript'],
    ['/vendor/three.module.js', 'javascript'],
    ['/vendor/three.core.js', 'javascript'],
    ['/vendor/addons/utils/BufferGeometryUtils.js', 'javascript'],
    ['/vendor/addons/environments/RoomEnvironment.js', 'javascript'],
  ];
  for (const [url, type] of urls) {
    const res = await fetch(ORIGIN + url);
    assert.equal(res.status, 200, `${url} should be 200`);
    assert.match(res.headers.get('content-type'), new RegExp(type), `${url} content type`);
  }
});

test('vendored three is a real build and needs no node_modules', async () => {
  const res = await fetch(`${ORIGIN}/vendor/three.module.js`);
  const body = await res.text();
  assert.match(body, /from '\.\/three\.core\.js'/);
  assert.ok(body.length > 100_000, 'vendored three looks truncated');
});

test('tolerates a proxy path prefix instead of 404ing', async () => {
  for (const path of ['/preview/js/main.js', '/some/mount/css/style.css', '/x/vendor/three.module.js']) {
    const res = await fetch(ORIGIN + path);
    assert.equal(res.status, 200, `${path} should fall back to the mount`);
  }
});

test('unknown routes are 404 and traversal cannot escape a mount', async () => {
  const missing = await fetch(`${ORIGIN}/definitely-not-a-route`);
  assert.equal(missing.status, 404);

  const traversal = await fetch(`${ORIGIN}/js/%2e%2e/%2e%2e/package.json`);
  assert.notEqual(traversal.status, 200, 'traversal must not serve package.json');

  const encoded = await fetch(`${ORIGIN}/js/..%2f..%2fserver%2findex.js`);
  assert.notEqual(encoded.status, 200, 'encoded traversal must be rejected');

  // Only the two DOM-free simulation modules are exported from server/.
  for (const path of ['/server/index.js', '/server/websocket.js']) {
    const res = await fetch(ORIGIN + path);
    assert.equal(res.status, 404, `${path} must stay private`);
  }
});

test('health reports a live match instance', async () => {
  const res = await fetch(`${ORIGIN}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(typeof body.players, 'number');
  assert.equal(typeof body.bots, 'number');
});

test('the built-in WebSocket server completes a handshake and a join', async () => {
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  await once(socket, 'open');

  const welcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no welcome')), 4000);
    socket.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.t === 'welcome') {
        clearTimeout(timer);
        resolve(msg);
      }
    });
    socket.send(JSON.stringify({ t: 'join', name: 'ROUTING', team: 'blue', protocol: 1 }));
  });

  assert.equal(typeof welcome.id, 'number');
  assert.equal(welcome.team, 'blue');
  assert.equal(typeof welcome.tickRate, 'number');
  assert.ok(Array.isArray(welcome.players));

  // The server's heartbeat pings and the client's pong must keep it alive.
  const closed = once(socket, 'close');
  socket.close();
  await closed;
});
