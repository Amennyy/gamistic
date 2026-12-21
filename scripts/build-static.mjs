/**
 * Static build for hosts that cannot run a persistent Node server
 * (Vercel, Netlify, GitHub Pages, Cloudflare Pages, S3).
 *
 * There is no bundling and no transpiling: the output is the same ES modules
 * the Node server serves, plus `server/game.js` and `server/bots.js` so the
 * client can run the authoritative simulation locally (LocalNet). Those two
 * files import only `shared/*` and each other, so they run unchanged in a
 * browser tab.
 *
 * Usage: node scripts/build-static.mjs   → writes ./dist
 */

import { cp, mkdir, readdir, rm, stat, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');

const copy = async (from, to) => {
  await cp(join(ROOT, from), join(DIST, to), { recursive: true });
};

await rm(DIST, { recursive: true, force: true });
await mkdir(DIST, { recursive: true });

// Client shell and assets.
await copy('client/index.html', 'index.html');

// In the repo the page lives in client/, so the import map climbs to ../vendor/.
// In dist/ the page sits *next to* vendor/, which also makes the map work when a
// static host serves the site from a subpath (user.github.io/gamistic/).
const html = await readFile(join(DIST, 'index.html'), 'utf8');
await writeFile(join(DIST, 'index.html'), html.replaceAll('"../vendor/', '"./vendor/'));
await copy('client/css', 'css');
await copy('client/js', 'js');

// Simulation shared by server and client.
await copy('shared', 'shared');

// Vendored three.js (no CDN, no node_modules at runtime).
await copy('vendor', 'vendor');

// The authoritative simulation, running in the tab for offline practice.
await mkdir(join(DIST, 'server'), { recursive: true });
await copy('server/game.js', 'server/game.js');
await copy('server/bots.js', 'server/bots.js');

// Hosts that honour GitHub Pages' Jekyll rules would otherwise drop folders.
await cp(join(ROOT, 'dist/.nojekyll'), join(DIST, '.nojekyll')).catch(async () => {
  await writeFile(join(DIST, '.nojekyll'), '');
});

const walk = async (dir) => {
  const out = [];
  for (const entry of await readdir(dir)) {
    const path = join(dir, entry);
    const info = await stat(path);
    if (info.isDirectory()) out.push(...(await walk(path)));
    else out.push({ path, size: info.size });
  }
  return out;
};

const files = await walk(DIST);
const bytes = files.reduce((sum, file) => sum + file.size, 0);

// Sanity checks: the static build must be self-contained.
const required = [
  'index.html',
  'js/main.js',
  'js/localnet.js',
  'js/world.js',
  'shared/map.js',
  'shared/weapons.js',
  'server/game.js',
  'server/bots.js',
  'vendor/three.module.js',
  'vendor/three.core.js',
  'vendor/addons/utils/BufferGeometryUtils.js',
  'vendor/addons/environments/RoomEnvironment.js',
  'css/style.css',
];
const present = new Set(files.map((file) => relative(DIST, file.path)));
const missing = required.filter((file) => !present.has(file));
if (missing.length) {
  console.error(`static build is incomplete, missing: ${missing.join(', ')}`);
  process.exit(1);
}

// The offline simulation imports ../../server/game.js from /js/localnet.js;
// make sure that resolves inside the output directory.
const localnet = await readFile(join(DIST, 'js/localnet.js'), 'utf8');
if (!localnet.includes("../../server/game.js")) {
  console.error('localnet.js no longer imports the server simulation; update build-static.mjs');
  process.exit(1);
}

console.log(`static build → dist/ (${files.length} files, ${(bytes / 1024 / 1024).toFixed(2)} MB)`);
console.log('  serve it from any static host: multiplayer needs the Node server, offline practice does not.');
