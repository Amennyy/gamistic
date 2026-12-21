import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative, extname } from 'node:path';

/**
 * Static asset integrity.
 *
 * These checks catch the class of bug that only shows up in a deployed browser
 * (a stale import path, a renamed DOM id, a CSS image that was never committed)
 * before anyone has to open devtools.
 */

const ROOT = new URL('..', import.meta.url).pathname;
const CLIENT = join(ROOT, 'client');
const SHARED = join(ROOT, 'shared');
const VENDOR = join(ROOT, 'vendor');

const walk = (dir, filter = () => true) => {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path, filter));
    else if (filter(path)) out.push(path);
  }
  return out;
};

const moduleFiles = [...walk(CLIENT, (p) => p.endsWith('.js')), ...walk(SHARED, (p) => p.endsWith('.js'))];
const indexHtml = readFileSync(join(CLIENT, 'index.html'), 'utf8');

/** Bare specifiers must be satisfied by the import map, and resolve to a file we ship. */
const IMPORT_MAP = (() => {
  const match = indexHtml.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  assert.ok(match, 'index.html must contain an import map');
  return JSON.parse(match[1]).imports;
})();

const SERVED_ROOTS = [CLIENT, SHARED, VENDOR].map((p) => p + '/');
// The two DOM-free simulation modules are also served, because the offline
// transport (client/js/localnet.js) runs the real Game inside the browser.
const SERVED_MODULES = [join(ROOT, 'server/game.js'), join(ROOT, 'server/bots.js')];
const servable = (file) => SERVED_ROOTS.some((root) => file.startsWith(root)) || SERVED_MODULES.includes(file);

test('every bare import is mapped and the mapped file is committed', () => {
  const specifiers = new Map();

  for (const file of moduleFiles) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)) {
      const spec = match[1];
      if (spec.startsWith('.') || spec.startsWith('/')) continue;
      specifiers.set(spec, file);
    }
  }

  assert.ok(specifiers.size > 0, 'expected bare imports to exist');
  for (const [spec, file] of specifiers) {
    const mapped = spec.startsWith('three/addons/')
      ? IMPORT_MAP['three/addons/'] + spec.slice('three/addons/'.length)
      : IMPORT_MAP[spec];
    assert.ok(mapped, `${spec} (imported by ${relative(ROOT, file)}) is not in the import map`);

    // Import map paths are relative to index.html's URL (client/../vendor = vendor).
    const target = resolve(CLIENT, mapped);
    assert.ok(existsSync(target), `import map target for ${spec} does not exist: ${relative(ROOT, target)}`);
  }
});

test('every relative import resolves to a file the server actually serves', () => {
  for (const file of moduleFiles) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = resolve(dirname(file), match[1]);
      assert.ok(existsSync(target), `${relative(ROOT, file)} imports missing file ${match[1]}`);
      assert.ok(
        servable(target),
        `${relative(ROOT, file)} imports ${match[1]}, which lives outside the served roots`
      );
      assert.equal(extname(target), '.js', `${relative(ROOT, file)} imports a non-JS module: ${match[1]}`);
      // Case mismatches break on Linux hosts even though macOS/Windows hide them.
      const actual = readdirSync(dirname(target)).includes(target.split('/').pop());
      assert.ok(actual, `${relative(ROOT, file)} imports ${match[1]} with different filename casing`);
    }
  }
});

test('the page loads only assets that exist and are served', () => {
  for (const match of indexHtml.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)) {
    const target = resolve(CLIENT, match[1]);
    assert.ok(existsSync(target), `index.html references missing file ${match[1]}`);
    assert.ok(servable(target), `index.html references ${match[1]} outside the served roots`);
  }
});

test('every DOM id the code queries exists in the page', () => {
  const pageIds = new Set([...indexHtml.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  assert.ok(pageIds.size > 20, 'expected the page to contain the HUD markup');

  const missing = new Map();
  for (const file of walk(join(CLIENT, 'js'), (p) => p.endsWith('.js'))) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/[$(]\s*['"]#([A-Za-z0-9_-]+)['"]/g)) {
      const id = match[1];
      if (!pageIds.has(id)) missing.set(id, relative(ROOT, file));
    }
  }

  assert.equal(
    missing.size,
    0,
    `selectors with no matching element: ${[...missing].map(([id, file]) => `#${id} (${file})`).join(', ')}`
  );
});

test('every CSS url() points at a committed file', () => {
  const css = readFileSync(join(CLIENT, 'css/style.css'), 'utf8');
  for (const match of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
    const ref = match[1].trim();
    if (ref.startsWith('data:') || ref.startsWith('http') || ref.startsWith('#')) continue;
    const target = resolve(join(CLIENT, 'css'), ref);
    assert.ok(existsSync(target), `style.css references missing asset ${ref}`);
  }
});
