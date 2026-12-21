/**
 * Keyboard / mouse / touch input.
 *
 * Desktop uses pointer lock for infinite mouse look. Touch uses a left thumb
 * stick plus a drag-look zone on the right (see touch.js), writing into the same
 * `state` object so gameplay code never branches on input device.
 */

import { clamp } from '../../shared/constants.js';
import { isTouchDevice } from './settings.js';

export class InputManager {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.settings = settings;
    this.touch = isTouchDevice();
    this.enabled = false;
    this.locked = false;
    /** Pointer lock can be blocked (sandboxed iframes). Drag-look fallback. */
    this.fallbackLook = false;

    this.state = {
      moveFwd: 0,
      moveRight: 0,
      jump: false,
      crouch: false,
      sprint: false,
      ads: false,
      fire: false,
    };

    this.keys = new Set();
    this.look = { dx: 0, dy: 0 };
    this.touchLook = { dx: 0, dy: 0 };

    this.handlers = {
      onReload: () => {},
      onSwitch: () => {},
      onScoreboard: () => {},
      onPause: () => {},
      onRespawnSkip: () => {},
      onPointerLockLost: () => {},
      onEngage: () => {},
    };

    this._bind();
  }

  on(name, fn) {
    this.handlers[name] = fn;
    return this;
  }

  _bind() {
    const c = this.canvas;

    window.addEventListener('keydown', (e) => {
      if (e.repeat) {
        if (e.code === 'KeyR' || e.code === 'Tab') e.preventDefault();
        return;
      }
      this.keys.add(e.code);
      if (['Tab', 'Space', 'ControlLeft', 'KeyR'].includes(e.code)) e.preventDefault();

      if (e.code === 'KeyR' && this.enabled) this.handlers.onReload();
      if (['Digit1', 'Digit2', 'Digit3'].includes(e.code) && this.enabled) {
        this.handlers.onSwitch(Number(e.code.slice(-1)) - 1);
      }
      if (e.code === 'Tab') this.handlers.onScoreboard(true);
      if (e.code === 'Escape') this.handlers.onPause();
      if (e.code === 'Space' && this.enabled) this.handlers.onRespawnSkip();
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Tab') this.handlers.onScoreboard(false);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.state.fire = false;
      this.state.ads = false;
      this.state.sprint = false;
    });

    // Mouse look (pointer lock only).
    document.addEventListener('mousemove', (e) => {
      if (!this.enabled) return;
      if (this.locked) {
        this.look.dx += e.movementX || 0;
        this.look.dy += e.movementY || 0;
      } else if (this.fallbackLook) {
        // Fallback: free look while the pointer is over the game surface.
        if (e.target !== this.canvas && e.target !== document.body) return;
        this.look.dx += e.movementX || 0;
        this.look.dy += e.movementY || 0;
      }
    });

    c.addEventListener('mousedown', (e) => {
      if (this.touch) return;
      if (!this.enabled) return;
      if (!this.locked && !this.fallbackLook) {
        this.requestLock();
        return;
      }
      if (e.button === 0) this.state.fire = true;
      if (e.button === 2) this.state.ads = true;
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.state.fire = false;
      if (e.button === 2) this.state.ads = false;
    });

    window.addEventListener('contextmenu', (e) => e.preventDefault());

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === c;
      if (!this.locked) {
        this.state.fire = false;
        this.state.ads = false;
        this.handlers.onPointerLockLost();
      }
    });

    c.addEventListener('click', () => {
      this.handlers.onEngage?.();
      if (this.enabled && !this.locked && !this.touch && !this.fallbackLook) this.requestLock();
    });
  }

  requestLock() {
    if (this.touch || this.fallbackLook) return;
    try {
      const p = this.canvas.requestPointerLock?.();
      if (p?.catch) p.catch(() => this.enableFallbackLook());
    } catch {
      this.enableFallbackLook();
      return;
    }
    // Browsers silently refuse pointer lock in some embedding contexts.
    setTimeout(() => {
      if (!document.pointerLockElement) this.enableFallbackLook();
    }, 500);
  }

  enableFallbackLook() {
    if (this.fallbackLook) return;
    this.fallbackLook = true;
    document.body.style.cursor = 'crosshair';
    this.handlers.onFallbackLook?.();
  }

  exitLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  setEnabled(on) {
    this.enabled = on;
    if (!on) {
      this.keys.clear();
      this.state.fire = false;
      this.state.ads = false;
      this.state.moveFwd = 0;
      this.state.moveRight = 0;
      this.state.jump = false;
      this.state.crouch = false;
      this.state.sprint = false;
    }
  }

  /** Keyboard axes, resolved once per tick. */
  _keyboardAxes() {
    const k = this.keys;
    const fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const right = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    return { fwd, right };
  }

  /** Merge touch state (written by touch.js) with keyboard state. */
  mergeTouch(touchState) {
    this.touchState = touchState;
  }

  update() {
    const { fwd, right } = this._keyboardAxes();
    const k = this.keys;
    const next = {
      moveFwd: fwd,
      moveRight: right,
      jump: k.has('Space'),
      crouch: k.has('ControlLeft') || k.has('ControlRight') || k.has('KeyC'),
      sprint: k.has('ShiftLeft') || k.has('ShiftRight'),
      ads: this.state.ads || false,
      fire: this.state.fire || false,
    };

    // Touch and keyboard are merged (not exclusive) so hybrid devices - and
    // accessibility setups that mix a stick with a keyboard - both work.
    const t = this.touchState;
    if (t) {
      if (Math.abs(t.moveFwd) > Math.abs(next.moveFwd)) next.moveFwd = t.moveFwd;
      if (Math.abs(t.moveRight) > Math.abs(next.moveRight)) next.moveRight = t.moveRight;
      next.jump = next.jump || !!t.jump;
      next.crouch = next.crouch || !!t.crouch;
      next.sprint = next.sprint || !!t.sprint;
      next.ads = next.ads || !!t.ads;
      next.fire = next.fire || !!t.fire;
    }

    this.state.moveFwd = clamp(next.moveFwd, -1, 1);
    this.state.moveRight = clamp(next.moveRight, -1, 1);
    this.state.jump = next.jump;
    this.state.crouch = next.crouch;
    this.state.sprint = next.sprint;
    this.state.ads = next.ads;
    this.state.fire = next.fire;
  }

  /** Consume accumulated look deltas (radians applied by the player). */
  consumeLook() {
    const dx = this.look.dx + this.touchLook.dx;
    const dy = this.look.dy + this.touchLook.dy;
    this.look.dx = 0;
    this.look.dy = 0;
    this.touchLook.dx = 0;
    this.touchLook.dy = 0;
    return { dx, dy };
  }

  addTouchLook(dx, dy) {
    this.touchLook.dx += dx;
    this.touchLook.dy += dy;
  }

  lookSensitivity(adsBlend) {
    const s = this.settings.sensitivity * 0.0022;
    return adsBlend > 0 ? s * (1 - adsBlend * (1 - this.settings.adsMultiplier)) : s;
  }
}
