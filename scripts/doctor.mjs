/**
 * Deployment doctor.
 *
 * Runs the checks that a hosting platform cannot tell you about, against a
 * running server: page, assets, MIME types, path-prefix tolerance, path
 * traversal, health and a real WebSocket handshake + join.
 *
 * Use it after a deploy when the page does not load:
 *
 *   node scripts/doctor.mjs                  # checks http://127.0.0.1:3000
 *   node scripts/doctor.mjs https://my-host  # checks a deployed origin
 *
 * Exit code 0 means the server is serving a playable build.
 */

const origin = (process.argv[2] || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/$/, '');
const WebSocketImpl = globalThis.WebSocket ?? (await import('ws')).default;

let failures = 0;
const pass = (label, detail = '') => console.log(`  ok   ${label}${detail ? ` — ${detail}` : ''}`);
const fail = (label, detail = '') => {
  failures += 1;
  console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`);
};

async function checkPage(path, mustContain = 'PROJECT FRONTLINE') {
  try {
    const res = await fetch(origin + path, { redirect: 'manual' });
    const body = res.ok ? await res.text() : '';
    if (!res.ok) return fail(`GET ${path}`, `HTTP ${res.status}`);
    if (mustContain && !body.includes(mustContain)) return fail(`GET ${path}`, 'unexpected body');
    pass(`GET ${path}`, `HTTP ${res.status}, ${res.headers.get('content-type')}`);
  } catch (err) {
    fail(`GET ${path}`, err.message);
  }
}

async function checkAsset(path, expectedType) {
  try {
    const res = await fetch(origin + path);
    const type = res.headers.get('content-type') || '';
    if (!res.ok) return fail(`GET ${path}`, `HTTP ${res.status}`);
    if (expectedType && !type.includes(expectedType)) return fail(`GET ${path}`, `content-type ${type}`);
    const length = Number(res.headers.get('content-length') || 0);
    pass(`GET ${path}`, `${(length / 1024).toFixed(1)} KB ${type.split(';')[0]}`);
  } catch (err) {
    fail(`GET ${path}`, err.message);
  }
}

console.log(`FRONTLINE doctor → ${origin}\n\nHTTP`);
await checkPage('/');
await checkPage('/client/index.html');
await checkPage('/health', '"ok":true');
await checkAsset('/css/style.css', 'text/css');
await checkAsset('/js/main.js', 'javascript');
await checkAsset('/shared/map.js', 'javascript');
// Static deploys run the simulation in the browser, so these two must be reachable.
await checkAsset('/server/game.js', 'javascript');
await checkAsset('/server/bots.js', 'javascript');
await checkAsset('/vendor/three.module.js', 'javascript');
await checkAsset('/vendor/three.core.js', 'javascript');
await checkAsset('/vendor/addons/utils/BufferGeometryUtils.js', 'javascript');
await checkAsset('/vendor/addons/environments/RoomEnvironment.js', 'javascript');

// A proxy that keeps a path prefix must still reach the real files.
await checkAsset('/preview/js/main.js', 'javascript');

// Traversal and unknown paths must not leak files.
try {
  // Encoded dots survive URL normalisation and reach the server as a real
  // traversal attempt, which its mount check must reject.
  const res = await fetch(`${origin}/js/%2e%2e/%2e%2e/package.json`);
  if (res.status === 200) fail('path traversal blocked', 'served a file outside the mount');
  else pass('path traversal blocked', `HTTP ${res.status}`);
} catch (err) {
  fail('path traversal blocked', err.message);
}
try {
  const res = await fetch(`${origin}/definitely-not-a-route`);
  if (res.status === 404) pass('unknown route 404', 'HTTP 404');
  else fail('unknown route 404', `HTTP ${res.status}`);
} catch (err) {
  fail('unknown route 404', err.message);
}

console.log('\nWebSocket');
try {
  const wsUrl = origin.replace(/^http/, 'ws') + '/ws';
  const socket = new WebSocketImpl(wsUrl);
  const welcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no welcome within 5 s')), 5000);
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ t: 'join', name: 'DOCTOR', team: 'auto', protocol: 1 }));
    });
    socket.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.t === 'welcome') {
        clearTimeout(timer);
        resolve(msg);
      }
    });
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('socket error'));
    });
  });
  pass('handshake + join', `player #${welcome.id} on ${welcome.team}, ${welcome.players.length} players`);
  socket.close();
  await new Promise((r) => setTimeout(r, 100));
} catch (err) {
  fail('handshake + join', err.message);
}

if (failures) {
  console.error(`\n${failures} check(s) failed — the deployment is NOT serving a playable build.`);
  process.exit(1);
}
console.log('\nAll checks passed — the server is serving a playable build.');
