import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Static build (what Vercel/Netlify/Pages deploy).
 *
 * The build has to be self-contained: no node_modules, no server, no bundler.
 * It also has to include the authoritative simulation, because a static host
 * cannot run the WebSocket server and offline practice is the only playable
 * mode there.
 */

const ROOT = new URL('..', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');

const build = spawnSync(process.execPath, ['scripts/build-static.mjs'], { cwd: ROOT, encoding: 'utf8' });

test('the static build succeeds', () => {
  assert.equal(build.status, 0, `build failed:\n${build.stdout}\n${build.stderr}`);
  assert.match(build.stdout, /static build → dist\//);
});

test('the output contains everything a static host needs', () => {
  const required = [
    'index.html',
    'css/style.css',
    'js/main.js',
    'js/world.js',
    'js/viewmodel.js',
    'js/net.js',
    'js/localnet.js',
    'shared/map.js',
    'shared/weapons.js',
    'shared/protocol.js',
    'server/game.js',
    'server/bots.js',
    'vendor/three.module.js',
    'vendor/three.core.js',
    'vendor/addons/utils/BufferGeometryUtils.js',
    'vendor/addons/environments/RoomEnvironment.js',
  ];
  for (const file of required) {
    assert.ok(existsSync(join(DIST, file)), `dist/${file} is missing`);
  }
});

test('the built page only references files that exist in the output', () => {
  const html = readFileSync(join(DIST, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length >= 2, 'expected stylesheet and entry script references');
  for (const ref of refs) {
    const target = join(DIST, ref.replace('./', ''));
    assert.ok(existsSync(target), `index.html references missing ${ref}`);
  }

  // Import map entries must resolve inside the output, document-relatively, so
  // the same build works at a domain root and under a subpath.
  const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  for (const [specifier, mapped] of Object.entries(map)) {
    assert.ok(mapped.startsWith('./'), `${specifier} → ${mapped} must be document-relative in the build`);
    const target = join(DIST, mapped.slice(2));
    assert.ok(existsSync(target), `${specifier} → ${mapped} is missing from the build`);
  }
});

test('the offline simulation is included so a static deploy is playable', () => {
  const localnet = readFileSync(join(DIST, 'js/localnet.js'), 'utf8');
  assert.match(localnet, /\.\.\/\.\.\/server\/game\.js/, 'localnet must import the server simulation');
  assert.ok(existsSync(join(DIST, 'server/game.js')), 'server/game.js must be shipped to the browser');
  assert.ok(existsSync(join(DIST, 'server/bots.js')), 'bots must be shipped to the browser');

  // Those modules must not depend on Node built-ins, or the browser would break.
  for (const file of ['server/game.js', 'server/bots.js']) {
    const source = readFileSync(join(DIST, file), 'utf8');
    const nodeImports = [...source.matchAll(/from\s+['"](node:[^'"]+|fs|path|http|crypto|ws)['"]/g)];
    assert.equal(nodeImports.length, 0, `${file} imports a Node-only module`);
  }
});

test('the output stays small enough for a free static host', () => {
  const walk = (dir) => {
    let bytes = 0;
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      const info = statSync(path);
      bytes += info.isDirectory() ? walk(path) : info.size;
    }
    return bytes;
  };
  const total = walk(DIST);
  assert.ok(total > 1_000_000, `build looks too small (${total} bytes)`);
  assert.ok(total < 8_000_000, `build is ${(total / 1024 / 1024).toFixed(1)} MB, expected under 8 MB`);
  assert.ok(existsSync(join(DIST, '.nojekyll')), 'GitHub Pages needs .nojekyll');
});
