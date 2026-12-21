/**
 * Shared JSDOM + mocked-GPU harness for the headless client smoke tests.
 *
 * A real browser cannot be installed in this environment (no Chromium download),
 * so the smoke tests boot the *real* client modules against a WebGL2 context
 * that records calls and a 2D canvas that draws nothing. That is enough to
 * execute every constructor, shader path and draw call the game performs.
 */

import { JSDOM } from 'jsdom';

const defineGlobal = (key, value) =>
  Object.defineProperty(global, key, { value, configurable: true, writable: true });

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
        const p = args[1];
        if (
          p === this._cache.get('COMPILE_STATUS') ||
          p === this._cache.get('LINK_STATUS') ||
          p === this._cache.get('VALIDATE_STATUS')
        ) {
          return true;
        }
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
    getImageData: (x, y, w, h) => ({
      data: new Uint8ClampedArray(Math.max(4, w * h * 4)),
      width: w,
      height: h,
    }),
    putImageData() {},
    measureText: (text) => ({ width: text.length * 6 }),
  };
  return new Proxy(ctx, {
    get: (target, prop) => (prop in target ? target[prop] : () => {}),
    set: (target, prop, value) => ((target[prop] = value), true),
  });
}

/**
 * Installs a DOM whose canvas elements hand out mock GPU contexts.
 *
 * @param {string} html
 * @param {{ url: string, fetchOrigin?: string, webSocket?: any, pretendToBeVisual?: boolean }} options
 */
export function createMockBrowser(html, { url, fetchOrigin, webSocket, pretendToBeVisual = true }) {
  const dom = new JSDOM(html, { url, pretendToBeVisual });
  const { window } = dom;

  defineGlobal('window', window);
  defineGlobal('document', window.document);
  defineGlobal('navigator', window.navigator);
  defineGlobal('localStorage', window.localStorage);
  defineGlobal('HTMLElement', window.HTMLElement);
  defineGlobal('HTMLCanvasElement', window.HTMLCanvasElement);
  defineGlobal('Image', window.Image);
  defineGlobal('requestAnimationFrame', window.requestAnimationFrame.bind(window));
  defineGlobal('cancelAnimationFrame', window.cancelAnimationFrame.bind(window));
  defineGlobal('devicePixelRatio', 1);
  defineGlobal('WebGL2RenderingContext', FakeGL2);
  defineGlobal('WebGLRenderingContext', FakeGL2);
  if (webSocket) defineGlobal('WebSocket', webSocket);

  if (fetchOrigin) {
    const nativeFetch = globalThis.fetch;
    defineGlobal('fetch', async (input, init) => {
      const absolute = String(input).startsWith('http') ? String(input) : `${fetchOrigin}${input}`;
      return nativeFetch(absolute, init);
    });
  }

  window.HTMLCanvasElement.prototype.getContext = function getContext(type) {
    if (type === 'webgl2') return (this.__gl ||= new FakeGL2(this));
    if (type === '2d') return (this.__ctx2d ||= fake2d(this));
    return null;
  };

  return { dom, window };
}
