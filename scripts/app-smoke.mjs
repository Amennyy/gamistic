/**
 * Full client boot smoke test.
 *
 * Boots the REAL client (client/js/main.js) inside JSDOM with a mocked GPU,
 * spawns the real server, clicks DEPLOY, then drives keyboard/mouse events and
 * asserts that the resulting frame loop predicts movement, receives snapshots,
 * fires rounds and updates the HUD.
 *
 * This is the closest we can get to "open the page and play" without a browser.
 *
 * Usage: node scripts/app-smoke.mjs
 */

import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 3900 + Math.floor(Math.random() * 90);
const ORIGIN = `http://127.0.0.1:${PORT}`;

/* ---------------------------- server ---------------------------- */
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (let i = 0; i < 120; i++) {
  try {
    const res = await fetch(`${ORIGIN}/health`);
    if (res.ok) break;
  } catch {
    /* retry */
  }
  await sleep(50);
  if (i === 119) {
    console.error('server failed to start\n', serverLog);
    process.exit(1);
  }
}

/* ---------------------------- browser --------------------------- */
const html = readFileSync(new URL('../client/index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: `${ORIGIN}/`, pretendToBeVisual: true });
const { window } = dom;

const defineGlobal = (key, value) =>
  Object.defineProperty(global, key, { value, configurable: true, writable: true });

defineGlobal('window', window);
defineGlobal('document', window.document);
defineGlobal('navigator', window.navigator);
defineGlobal('localStorage', window.localStorage);
defineGlobal('HTMLElement', window.HTMLElement);
defineGlobal('HTMLCanvasElement', window.HTMLCanvasElement);
defineGlobal('requestAnimationFrame', window.requestAnimationFrame.bind(window));
defineGlobal('cancelAnimationFrame', window.cancelAnimationFrame.bind(window));
defineGlobal('WebSocket', WebSocket);
defineGlobal('devicePixelRatio', 1);
const nativeFetch = globalThis.fetch;
defineGlobal('fetch', async (url, opts) => {
  const absolute = String(url).startsWith('http') ? url : `${ORIGIN}${url}`;
  return nativeFetch(absolute, opts);
});

const errors = [];
window.addEventListener('error', (e) => errors.push(e.message));
process.on('unhandledRejection', (e) => errors.push(String(e)));

/* --------------------------- fake GPU --------------------------- */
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
          if (!self._cache.has(prop)) self._cache.set(prop, self._cache.size + 0x1000);
          return self._cache.get(prop);
        }
        if (!self._cache.has(prop)) self._cache.set(prop, (...args) => self._call(prop, args));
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
        if (p === this._cache.get('MAX_SAMPLES')) return 4;
        return 16384;
      }
      case 'getShaderPrecisionFormat':
        return { precision: 23, rangeMin: 127, rangeMax: 127 };
      case 'getContextAttributes':
        return {
          alpha: true, depth: true, stencil: false, antialias: true,
          premultipliedAlpha: true, preserveDrawingBuffer: false,
          powerPreference: 'default', failIfMajorPerformanceCaveat: false,
        };
      case 'getExtension':
        return null;
      case 'getSupportedExtensions':
        return [];
      case 'getShaderParameter':
      case 'getProgramParameter': {
        const p = args[1];
        if (p === this._cache.get('COMPILE_STATUS') || p === this._cache.get('LINK_STATUS') || p === this._cache.get('VALIDATE_STATUS')) return true;
        return 0;
      }
      case 'getShaderInfoLog':
      case 'getProgramInfoLog':
        return '';
      case 'getError':
        return 0;
      case 'checkFramebufferStatus':
        return 36053;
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

function fake2d(canvas) {
  const gradient = { addColorStop() {} };
  const ctx = {
    canvas, fillStyle: '#000', strokeStyle: '#000', lineWidth: 1,
    font: '10px monospace', textAlign: 'left', textBaseline: 'alphabetic',
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(4, w * h * 4)), width: w, height: h }),
    putImageData() {},
    measureText: (t) => ({ width: t.length * 6 }),
  };
  return new Proxy(ctx, {
    get: (t, p) => (p in t ? t[p] : () => {}),
    set: (t, p, v) => ((t[p] = v), true),
  });
}

window.HTMLCanvasElement.prototype.getContext = function (type) {
  if (type === 'webgl2') return (this.__gl ||= new FakeGL2(this));
  if (type === '2d') return (this.__ctx2d ||= fake2d(this));
  return null;
};

/* ---------------------------- boot app -------------------------- */
const fail = async (msg) => {
  console.error('APP SMOKE FAILED:', msg);
  if (errors.length) console.error('client errors:', errors);
  console.error('server log:\n', serverLog.slice(-2000));
  server.kill('SIGTERM');
  process.exit(1);
};

await import('../client/js/main.js');
await sleep(900);
const $ = (sel) => window.document.querySelector(sel);
if (!$('#menu') || $('#menu').classList.contains('hidden')) await fail('menu did not render');
if ($('#server-status').textContent.includes('OFFLINE')) console.log('  note: health probe reported offline (non-fatal in mock env)');

console.log('• menu booted, clicking DEPLOY');
$('#deploy').click();

for (let i = 0; i < 100; i++) {
  if (window.FRONTLINE?.net?.playerId) break;
  await sleep(60);
}
const api = window.FRONTLINE;
if (!api?.net?.playerId) await fail('never joined the server');
if ($('#menu').classList.contains('hidden') === false) await fail('menu stayed visible after joining');
if ($('#hud').classList.contains('hidden')) await fail('HUD did not appear');
console.log(`  joined as player #${api.net.playerId} on team ${api.player.team}`);

const startPos = { ...api.player.move.pos };
window.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'KeyW' }));
await sleep(900);
window.dispatchEvent(new window.KeyboardEvent('keyup', { code: 'KeyW' }));
const moved = Math.hypot(api.player.move.pos.x - startPos.x, api.player.move.pos.z - startPos.z);
if (!(moved > 0.5)) {
  console.error('diagnostics:', {
    enabled: api.input.enabled,
    keys: [...api.input.keys],
    state: api.input.state,
    alive: api.player.alive,
    pendingInputs: api.player.pending.length,
    seq: api.player.seq,
    snapshots: api.net.snapshots.length,
    pos: api.player.move.pos,
    vel: api.player.move.vel,
    hudHidden: $('#hud').classList.contains('hidden'),
    pauseHidden: $('#pause').classList.contains('hidden'),
  });
  await fail(`player did not move on W (moved ${moved.toFixed(2)} m)`);
}
console.log(`  moved ${moved.toFixed(2)} m on W`);

if (api.net.snapshots.length === 0) await fail('no snapshots received');
console.log(`  snapshots buffered: ${api.net.snapshots.length}, ping ${Math.round(api.net.rtt)} ms`);

// Fallback look engages when pointer lock is unavailable; fire must still work.
const canvas = $('#scene');
const ammoBefore = api.player.ammo[api.player.weapon].mag;
canvas.dispatchEvent(new window.MouseEvent('mousedown', { button: 0, bubbles: true }));
await sleep(400);
canvas.dispatchEvent(new window.MouseEvent('mouseup', { button: 0, bubbles: true }));
const ammoAfter = api.player.ammo[api.player.weapon].mag;
if (!(ammoAfter < ammoBefore)) await fail(`firing did not consume ammo (${ammoBefore} -> ${ammoAfter})`);
console.log(`  fired: magazine ${ammoBefore} -> ${ammoAfter}`);

await sleep(300);
if (!api.net.match) await fail('no match state received');
const scores = api.net.match.scores;
console.log(`  match state: ${api.net.match.state} · ${scores.blue}-${scores.red} · ${api.net.match.timeLeft.toFixed(1)}s left`);

if (errors.length) await fail(`client errors: ${errors.join(' | ')}`);
console.log('APP SMOKE OK');
window.FRONTLINE.net.disconnect();
server.kill('SIGTERM');
await sleep(200);
process.exit(0);
