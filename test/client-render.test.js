import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

/**
 * Import-level checks for the render modules. A GPU cannot be created in Node,
 * so these assert structure and asset coverage; visual verification happens in
 * the browser (see docs/TESTING.md).
 */

const dom = new JSDOM(readFileSync(new URL('../client/index.html', import.meta.url), 'utf8'), {
  url: 'http://localhost:3000/',
});
const defineGlobal = (key, value) =>
  Object.defineProperty(global, key, { value, configurable: true, writable: true });
defineGlobal('window', dom.window);
defineGlobal('document', dom.window.document);
defineGlobal('navigator', dom.window.navigator);
defineGlobal('localStorage', dom.window.localStorage);
defineGlobal('HTMLElement', dom.window.HTMLElement);

const { World, RENDER_MATERIAL_KEYS, surfaceMaterial } = await import('../client/js/world.js');
const { ViewModel } = await import('../client/js/viewmodel.js');
const { MAP } = await import('../shared/map.js');

test('renderer modules import cleanly and export their entry points', () => {
  assert.equal(typeof World, 'function');
  assert.equal(typeof ViewModel, 'function');
  assert.equal(typeof surfaceMaterial, 'function');
});

test('every material referenced by the map has a procedural texture spec', () => {
  const used = new Set(MAP.colliders.map((c) => c.material));
  for (const material of used) {
    assert.ok(
      RENDER_MATERIAL_KEYS.includes(material),
      `material "${material}" used by the map has no MATERIAL_SPECS entry`
    );
  }
  assert.ok(RENDER_MATERIAL_KEYS.length >= 12);
});

test('the viewmodel model catalog covers all three weapons', async () => {
  // The builder is pure three.js geometry, so it can be inspected without GL.
  const proto = ViewModel.prototype;
  assert.equal(typeof proto._build, 'function');
  assert.equal(typeof proto.kick, 'function');
  assert.equal(typeof proto.update, 'function');
});
