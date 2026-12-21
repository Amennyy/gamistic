/**
 * Headless render smoke test.
 *
 * A real GPU is unavailable in CI/sandboxes, so this boots the actual
 * World + ViewModel construction paths against a mocked WebGL2 context and a
 * mocked 2D canvas. It cannot judge how anything looks, but it does catch the
 * expensive class of bugs: bad three.js API usage, missing materials, broken
 * geometry merges, undefined properties during construction and render.
 *
 * Usage: node scripts/render-smoke.mjs
 */

import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../client/index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: 'http://localhost:3000/', pretendToBeVisual: true });
const { window } = dom;

const defineGlobal = (key, value) =>
  Object.defineProperty(global, key, { value, configurable: true, writable: true });

defineGlobal('window', window);
defineGlobal('document', window.document);
defineGlobal('navigator', window.navigator);
defineGlobal('localStorage', window.localStorage);
defineGlobal('HTMLElement', window.HTMLElement);
defineGlobal('HTMLCanvasElement', window.HTMLCanvasElement);
defineGlobal('Image', window.Image);
defineGlobal('devicePixelRatio', 1);

/* ------------------------------------------------------------------ */
/* Fake WebGL2                                                         */
/* ------------------------------------------------------------------ */
class FakeGL2 {
  constructor(canvas) {
    this.canvas = canvas;
    this.drawingBufferWidth = 1280;
    this.drawingBufferHeight = 720;
    const self = this;
    this._cache = new Map();
    return new Proxy(this, {
      get(target, prop) {
        if (prop in target) return target[prop];
        if (typeof prop !== 'string') return undefined;
        if (/^[A-Z0-9_]+$/.test(prop)) {
          // Stable pseudo-constants: equality comparisons still work.
          if (!self._cache.has(prop)) self._cache.set(prop, self._cache.size + 0x1000);
          return self._cache.get(prop);
        }
        if (!self._cache.has(prop)) {
          self._cache.set(prop, (...args) => self._call(prop, args));
        }
        return self._cache.get(prop);
      },
    });
  }

  _call(name, args) {
    switch (name) {
      case 'getParameter': {
        const p = args[0];
        if (p === this._cache.get('VERSION')) return 'WebGL 2.0 (mock)';
        if (p === this._cache.get('SHADING_LANGUAGE_VERSION')) return 'WebGL GLSL ES 3.00 (mock)';
        if (p === this._cache.get('VENDOR')) return 'Arena Sandbox';
        if (p === this._cache.get('RENDERER')) return 'MockGL';
        if (p === this._cache.get('MAX_VIEWPORT_DIMS')) return [16384, 16384];
        if (p === this._cache.get('ALIASED_LINE_WIDTH_RANGE')) return [1, 1];
        if (p === this._cache.get('ALIASED_POINT_SIZE_RANGE')) return [1, 1];
        if (p === this._cache.get('MAX_SAMPLES')) return 4;
        return 16384;
      }
      case 'getShaderPrecisionFormat':
        return { precision: 23, rangeMin: 127, rangeMax: 127 };
      case 'getContextAttributes':
        return {
          alpha: true,
          depth: true,
          stencil: false,
          antialias: true,
          premultipliedAlpha: true,
          preserveDrawingBuffer: false,
          powerPreference: 'default',
          failIfMajorPerformanceCaveat: false,
        };
      case 'getExtension':
        return null;
      case 'getSupportedExtensions':
        return [];
      case 'getShaderParameter':
      case 'getProgramParameter': {
        const param = args[1];
        if (param === this._cache.get('COMPILE_STATUS')) return true;
        if (param === this._cache.get('LINK_STATUS')) return true;
        if (param === this._cache.get('VALIDATE_STATUS')) return true;
        if (param === this._cache.get('ACTIVE_UNIFORMS')) return 0;
        if (param === this._cache.get('ACTIVE_ATTRIBUTES')) return 0;
        return 0;
      }
      case 'getShaderInfoLog':
      case 'getProgramInfoLog':
        return '';
      case 'getError':
        return 0;
      case 'checkFramebufferStatus':
        return 36053; // FRAMEBUFFER_COMPLETE
      case 'getUniformLocation':
      case 'getAttribLocation':
        return null;
      case 'createShader':
      case 'createProgram':
      case 'createBuffer':
      case 'createTexture':
      case 'createFramebuffer':
      case 'createRenderbuffer':
      case 'createVertexArray':
      case 'createQuery':
        return {};
      case 'isContextLost':
        return false;
      default:
        return undefined;
    }
  }
}
defineGlobal('WebGL2RenderingContext', FakeGL2);
defineGlobal('WebGLRenderingContext', FakeGL2);

/* ------------------------------------------------------------------ */
/* Fake 2D canvas                                                      */
/* ------------------------------------------------------------------ */
function fake2d(canvas) {
  const gradient = { addColorStop() {} };
  const ctx = {
    canvas,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '10px monospace',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => ({}),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(4, w * h * 4)), width: w, height: h }),
    putImageData() {},
    measureText: (t) => ({ width: t.length * 6 }),
    getContextAttributes: () => ({ alpha: true }),
  };
  return new Proxy(ctx, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  });
}

const originalGetContext = window.HTMLCanvasElement.prototype.getContext;
window.HTMLCanvasElement.prototype.getContext = function getContext(type, ...rest) {
  if (type === 'webgl2') {
    if (!this.__gl) this.__gl = new FakeGL2(this);
    return this.__gl;
  }
  if (type === '2d') {
    if (!this.__ctx2d) this.__ctx2d = fake2d(this);
    return this.__ctx2d;
  }
  return originalGetContext.call(this, type, ...rest);
};

/* ------------------------------------------------------------------ */
/* Boot the real modules                                               */
/* ------------------------------------------------------------------ */
const { World } = await import('../client/js/world.js');
const { ViewModel } = await import('../client/js/viewmodel.js');
const { DEFAULT_SETTINGS } = await import('../client/js/settings.js');
const { MAP } = await import('../shared/map.js');
const { CollisionWorld } = await import('../shared/collision.js');
const { createMovementState } = await import('../shared/movement.js');

const canvas = window.document.querySelector('#scene');
const settings = { ...DEFAULT_SETTINGS, graphics: 'medium' };

console.log('• building world…');
const world = new World(canvas, settings);
console.log(`  colliders: ${MAP.colliders.length}, static meshes: ${world.staticMeshes.length}`);

console.log('• building viewmodel…');
const viewmodel = new ViewModel(world.renderer, settings);
for (const id of ['ar', 'sniper', 'pistol']) {
  viewmodel.setWeapon(id);
  viewmodel.update(1 / 60, {
    adsBlend: 0.5,
    speed: 3,
    sprinting: false,
    onGround: true,
    reloading: true,
    reloadProgress: 0.4,
    scoped: false,
    alive: true,
    aspect: 1.7,
  });
  viewmodel.kick(1);
  viewmodel.render(world.renderer);
}
console.log('  all three weapons built and rendered');

console.log('• simulating frames…');
world.setLocalId(1);
const state = createMovementState({ x: -25, y: 0.02, z: 26 });
state.pos.y = 2;
const collision = new CollisionWorld(MAP.colliders);
for (let i = 0; i < 30; i++) {
  world.syncPlayers(
    [
      { id: 2, team: 'red', pos: { x: state.pos.x, y: state.pos.y, z: state.pos.z }, yaw: 1.2, pitch: 0.1, height: 1.8, speed: 3, alive: true },
      { id: 3, team: 'blue', pos: { x: -26, y: 0.1, z: 24 }, yaw: 0, pitch: 0, height: 1.2, speed: 0, alive: false },
    ],
    1 / 60
  );
  world.spawnTracer({ x: 0, y: 2, z: 0 }, { x: 0, y: 1, z: -10 });
  world.spawnImpact({ x: 3, y: 1, z: -4 }, { x: 0, y: 0, z: 1 }, 'concrete');
  world.spawnImpact({ x: 2, y: 1.2, z: -6 }, { x: 0, y: 0, z: 1 }, 'flesh_head');
  world.spawnMuzzleFlash({ x: 0, y: 1.5, z: 0 });
  world.updateEffects(1 / 60);
  world.render();
  world.renderOverlay(viewmodel.scene, viewmodel.camera);
}
console.log('  avatars:', world.avatars.size, '· tracers:', world.tracers.length, '· decals:', world.decals.length);

for (const q of ['low', 'high']) {
  world.setQuality(q);
  world.render();
  console.log(`  quality "${q}" applied`);
}

world.resize();
console.log('• collision probe:', collision.supportInfo(-25, 26, 0.36, 5));
console.log('RENDER SMOKE OK');
