/**
 * Mobile controls: floating thumb stick, drag-to-look, and action buttons.
 * Written against Pointer Events so it also works with a stylus or mouse on
 * tablets. All state lands in `input.touchState`, consumed by InputManager.
 */

export class TouchControls {
  constructor(input, settings, handlers = {}) {
    this.input = input;
    this.settings = settings;
    this.handlers = handlers;
    this.enabled = false;

    this.state = {
      moveFwd: 0,
      moveRight: 0,
      jump: false,
      crouch: false,
      sprint: false,
      ads: false,
      fire: false,
    };

    this.root = document.getElementById('touch-controls');
    this.stickZone = document.getElementById('stick-zone');
    this.stickBase = document.getElementById('stick-base');
    this.stickKnob = document.getElementById('stick-knob');
    this.lookZone = document.getElementById('look-zone');
    this.buttons = [...document.querySelectorAll('.tbtn')];

    this.stickPointer = null;
    this.lookPointer = null;
    this.stickOrigin = { x: 0, y: 0 };
    this.lastLook = { x: 0, y: 0 };
    this.crouchLatched = false;
    this.sprintLatched = false;

    this._bind();
  }

  setVisible(visible) {
    this.root.classList.toggle('hidden', !visible);
    this.enabled = visible;
    if (!visible) this.reset();
    this.applyScale(this.settings.touchScale || 1);
  }

  applyScale(scale) {
    const k = Math.max(0.7, Math.min(1.4, scale || 1));
    const buttons = this.root.querySelector('.touch-buttons');
    const stick = this.root.querySelector('#stick-zone');
    if (buttons) {
      buttons.style.transform = `scale(${k})`;
      buttons.style.transformOrigin = '100% 100%';
    }
    if (stick) {
      stick.style.transform = `scale(${k})`;
      stick.style.transformOrigin = '0% 100%';
    }
  }

  reset() {
    this.stickPointer = null;
    this.lookPointer = null;
    this.state.moveFwd = 0;
    this.state.moveRight = 0;
    this.state.fire = false;
    this.state.ads = false;
    this.state.jump = false;
    this.crouchLatched = false;
    this.state.crouch = false;
    this.sprintLatched = false;
    this.state.sprint = false;
    this.stickKnob.style.transform = 'translate(0px, 0px)';
    for (const b of this.buttons) b.classList.remove('active');
    this.input.touchState = this.state;
  }

  _bind() {
    const stick = this.stickZone;
    const look = this.lookZone;

    stick.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      stick.setPointerCapture?.(e.pointerId);
      this.stickPointer = e.pointerId;
      const rect = stick.getBoundingClientRect();
      this.stickOrigin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, r: rect.width * 0.42 };
      this._updateStick(e.clientX, e.clientY);
    });

    stick.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickPointer) return;
      e.preventDefault();
      this._updateStick(e.clientX, e.clientY);
    });

    const endStick = (e) => {
      if (e.pointerId !== this.stickPointer) return;
      this.stickPointer = null;
      this.state.moveFwd = 0;
      this.state.moveRight = 0;
      this.stickKnob.style.transform = 'translate(0px, 0px)';
    };
    stick.addEventListener('pointerup', endStick);
    stick.addEventListener('pointercancel', endStick);
    stick.addEventListener('pointerleave', endStick);

    look.addEventListener('pointerdown', (e) => {
      if (!this.enabled || this.lookPointer !== null) return;
      e.preventDefault();
      look.setPointerCapture?.(e.pointerId);
      this.lookPointer = e.pointerId;
      this.lastLook = { x: e.clientX, y: e.clientY };
    });

    look.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookPointer) return;
      e.preventDefault();
      const dx = e.clientX - this.lastLook.x;
      const dy = e.clientY - this.lastLook.y;
      this.lastLook = { x: e.clientX, y: e.clientY };
      // Touch needs a slightly larger gain than a mouse to feel natural.
      this.input.addTouchLook(dx * 2.1, dy * 2.1);
    });

    const endLook = (e) => {
      if (e.pointerId === this.lookPointer) {
        this.lookPointer = null;
      }
    };
    look.addEventListener('pointerup', endLook);
    look.addEventListener('pointercancel', endLook);

    for (const btn of this.buttons) {
      const action = btn.dataset.touch;
      btn.addEventListener('pointerdown', (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        btn.setPointerCapture?.(e.pointerId);
        btn.classList.add('active');
        this._press(action, true);
      });
      const release = (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        btn.classList.remove('active');
        this._press(action, false);
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('pointerleave', (e) => {
        if (btn.classList.contains('active')) release(e);
      });
    }
  }

  _updateStick(x, y) {
    const o = this.stickOrigin;
    let dx = x - o.x;
    let dy = y - o.y;
    const len = Math.hypot(dx, dy);
    const max = o.r;
    if (len > max) {
      dx = (dx / len) * max;
      dy = (dy / len) * max;
    }
    this.stickKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    this.state.moveRight = dx / max;
    this.state.moveFwd = -dy / max;
    // Auto-sprint when the stick is pushed fully forward.
    if (this.state.moveFwd > 0.86 && Math.abs(this.state.moveRight) < 0.5) this.sprintLatched = true;
    else if (this.state.moveFwd < 0.4) this.sprintLatched = false;
    this.state.sprint = this.sprintLatched || this.state.sprint;
    this.input.touchState = this.state;
  }

  _press(action, down) {
    switch (action) {
      case 'fire':
        this.state.fire = down;
        break;
      case 'ads':
        if (this.settings.aimToggle) {
          if (down) this.state.ads = !this.state.ads;
        } else {
          this.state.ads = down;
        }
        break;
      case 'jump':
        this.state.jump = down;
        break;
      case 'crouch':
        if (down) {
          this.crouchLatched = !this.crouchLatched;
          this.state.crouch = this.crouchLatched;
        }
        break;
      case 'sprint':
        if (down) this.sprintLatched = !this.sprintLatched;
        this.state.sprint = this.sprintLatched;
        break;
      case 'reload':
        if (down) this.handlers.onReload?.();
        break;
      case 'switch':
        if (down) this.handlers.onSwitch?.();
        break;
      default:
        break;
    }
    this.input.touchState = this.state;
  }
}
