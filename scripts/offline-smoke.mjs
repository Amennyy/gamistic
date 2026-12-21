/**
 * Offline (static deployment) smoke test.
 *
 * Reproduces what the client sees on a static host such as Vercel: the page is
 * served as files, `/health` does not exist and there is no WebSocket server.
 * The client must notice, switch to LocalNet, and start a playable AI match.
 *
 * Usage: node scripts/offline-smoke.mjs
 */

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createMockBrowser } from './lib/mock-browser.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');

/* ------------------------- build + static host ------------------------- */
const build = spawnSync(process.execPath, ['scripts/build-static.mjs'], { cwd: ROOT, encoding: 'utf8' });
if (build.status !== 0) {
  console.error('static build failed:\n', build.stdout, build.stderr);
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let pathname = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  // Behave like GitHub Pages under a project subpath, to prove the build does
  // not assume it is mounted at the domain root.
  if (pathname.startsWith('/gamistic/')) pathname = pathname.slice('/gamistic'.length);
  if (pathname === '/' || pathname === '/index.html') pathname = '/index.html';
  if (pathname === '/health' || pathname === '/ws') {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    return;
  }
  try {
    const file = join(DIST, pathname);
    if (!file.startsWith(DIST)) throw new Error('traversal');
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' }).end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const ORIGIN = `http://127.0.0.1:${port}`;

/* --------------------- module graph, as a browser sees it ---------------- */
/**
 * JSDOM cannot execute ES modules, so the browser is faked for the DOM — but the
 * module graph can still be verified the way a browser resolves it: by URL, not
 * by filesystem path. A single wrong relative path or a broken import map shows
 * up here as a 404 instead of a blank page on the live site.
 */
const pageHtml = await readFile(join(DIST, 'index.html'), 'utf8');
const importMap = JSON.parse(pageHtml.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;

async function crawlModules(pagePath) {
  const pageUrl = new URL(pagePath, ORIGIN).href;
  const resolveSpecifier = (spec, fromUrl) => {
    if (spec.startsWith('.') || spec.startsWith('/')) return new URL(spec, fromUrl).href;
    if (importMap[spec]) return new URL(importMap[spec], pageUrl).href;
    const prefix = Object.keys(importMap).find((key) => key.endsWith('/') && spec.startsWith(key));
    if (prefix) return new URL(importMap[prefix] + spec.slice(prefix.length), pageUrl).href;
    throw new Error(`no import map entry for "${spec}" (imported by ${fromUrl})`);
  };

  const seen = new Set();
  const queue = [resolveSpecifier('./js/main.js', pageUrl)];
  while (queue.length) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    const res = await fetch(url);
    if (res.status !== 200) fail(`static host does not serve ${url} (HTTP ${res.status})`);
    const type = res.headers.get('content-type') || '';
    if (!type.includes('javascript')) fail(`${url} is served as "${type}"`);
    const source = await res.text();
    for (const match of source.matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)) {
      queue.push(resolveSpecifier(match[1], url));
    }
  }
  return seen.size;
}

const rootModules = await crawlModules('/');
const subpathModules = await crawlModules('/gamistic/');
console.log(`  built module graph: ${rootModules} modules at the root, ${subpathModules} under /gamistic/ — all served`);

/* ------------------------------ browser -------------------------------- */
const html = await readFile(join(DIST, 'index.html'), 'utf8');
const { window } = createMockBrowser(html, { url: `${ORIGIN}/`, fetchOrigin: ORIGIN });

const errors = [];
window.addEventListener('error', (event) => errors.push(event.message));
process.on('unhandledRejection', (err) => errors.push(String(err)));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (message) => {
  console.error('OFFLINE SMOKE FAILED:', message);
  if (errors.length) console.error('client errors:', errors);
  server.close();
  process.exit(1);
};

await import('../client/js/main.js');
await sleep(1000);

const $ = (selector) => window.document.querySelector(selector);
if (!$('#menu')) fail('menu did not render');
if (!$('#server-status').textContent.includes('NO SERVER')) {
  fail(`status should report no server, saw "${$('#server-status').textContent}"`);
}
console.log(`• static host detected: "${$('#server-status').textContent}"`);

$('#deploy').click();

for (let i = 0; i < 100; i++) {
  if (window.FRONTLINE?.net?.playerId != null) break;
  await sleep(50);
}
const api = window.FRONTLINE;
if (!api?.net?.offline) fail('client did not switch to the local transport');
if ($('#hud').classList.contains('hidden')) fail('HUD did not appear for the offline match');
console.log(`  offline match started as player #${api.net.playerId} on ${api.player.team}`);

const bots = api.net.game ? [...api.net.game.players.values()].filter((p) => p.isBot).length : 0;
if (bots < 1) fail('offline match has no bots to fight');
console.log(`  bots in the local match: ${bots}`);

const start = { ...api.player.move.pos };
window.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'KeyW' }));
await sleep(700);
window.dispatchEvent(new window.KeyboardEvent('keyup', { code: 'KeyW' }));
const moved = Math.hypot(api.player.move.pos.x - start.x, api.player.move.pos.z - start.z);
if (!(moved > 0.5)) fail(`player did not move locally (${moved.toFixed(2)} m)`);
console.log(`  moved ${moved.toFixed(2)} m on W`);

if (api.net.snapshots.length === 0) fail('no local snapshots were produced');
console.log(`  local snapshots buffered: ${api.net.snapshots.length}`);

const canvas = $('#scene');
const before = api.player.ammo[api.player.weapon].mag;
canvas.dispatchEvent(new window.MouseEvent('mousedown', { button: 0, bubbles: true }));

await sleep(300);

canvas.dispatchEvent(new window.MouseEvent('mouseup', { button: 0, bubbles: true }));
const after = api.player.ammo[api.player.weapon].mag;
const serverAmmo = api.net.game.players.get(api.net.playerId).ammo[api.player.weapon].mag;
console.log(`  fired offline: predicted ${before} -> ${after}, server ${serverAmmo}`);
if (serverAmmo !== after) fail(`server ammo ${serverAmmo} disagrees with prediction ${after}`);
if (!(after < before)) fail(`firing did not consume ammo (${before} -> ${after})`);

if (errors.length) fail(`client errors: ${errors.join(' | ')}`);

api.net.disconnect();
console.log('OFFLINE SMOKE OK');
server.close();
process.exit(0);
