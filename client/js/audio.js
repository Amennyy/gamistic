/**
 * Procedural audio.
 *
 * Everything is synthesised at runtime with the Web Audio API - no sampled or
 * licensed assets are shipped. Each weapon has a distinct signature built from a
 * noise transient, a filtered body and a low-frequency thump, with distance and
 * pan applied per source.
 */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class AudioEngine {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.master = null;
    this.ready = false;
    this.ambienceOn = false;
    this.lastStep = 0;
    this.distantTimer = null;
  }

  /** Must be called from a user gesture (browser autoplay policy). */
  async ensure() {
    if (this.ready) {
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.gain.value = this.settings.volume;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 18;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.22;
    this.master.connect(comp).connect(this.ctx.destination);
    this.noise = this._makeNoise(2.0, 'white');
    this.brown = this._makeNoise(3.0, 'brown');
    this.ready = true;
    if (!this.ambienceOn) this.startAmbience();
  }

  setVolume(v) {
    this.settings.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  _makeNoise(seconds, kind) {
    const rate = this.ctx.sampleRate;
    const buffer = this.ctx.createBuffer(1, rate * seconds, rate);
    const data = buffer.getChannelData(0);
    if (kind === 'brown') {
      let last = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.2;
      }
    } else {
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  _noiseSource(offset = 0) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.loopStart = Math.random() * 1.5;
    src.start(this.ctx.currentTime + offset, Math.random() * 1.5);
    return src;
  }

  _panner(pan = 0) {
    if (this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      return p;
    }
    return this.ctx.createGain();
  }

  /** Relative pan/gain for a world position vs the listener. */
  spatial(pos, listener, yaw, maxDist = 60) {
    if (!pos || !listener) return { pan: 0, gain: 1, dist: 0 };
    const dx = pos.x - listener.x;
    const dz = pos.z - listener.z;
    const dist = Math.hypot(dx, dz);
    // Listener forward is (-sin yaw, -cos yaw); right is (cos yaw, -sin yaw).
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const pan = clamp((dx * rightX + dz * rightZ) / Math.max(6, dist), -1, 1) * 0.9;
    const gain = clamp(1 - dist / maxDist, 0.02, 1) ** 1.35;
    return { pan, gain, dist };
  }

  /**
   * Fire report. `profile` comes from WEAPONS[id].audio.
   * `distance` in metres, `pan` -1..1, `remote` adds a tail/reverb.
   */
  shot(profile = { pitch: 1, loudness: 1, tail: 0.05 }, { pan = 0, gain = 1, remote = false } = {}) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = Math.min(1.4, gain * (profile.loudness ?? 1));
    const panner = this._panner(pan);
    out.connect(panner).connect(this.master);

    // 1. Transient crack.
    const crack = this._noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 700 * (profile.pitch ?? 1);
    const crackGain = ctx.createGain();
    crackGain.gain.setValueAtTime(0.9, t);
    crackGain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    crack.connect(hp).connect(crackGain).connect(out);
    setTimeout(() => crack.stop(), 200);

    // 2. Body: band-limited noise burst.
    const body = this._noiseSource();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3200 * (profile.pitch ?? 1), t);
    lp.frequency.exponentialRampToValueAtTime(500, t + 0.18);
    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.65, t);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    body.connect(lp).connect(bodyGain).connect(out);
    setTimeout(() => body.stop(), 400);

    // 3. Low thump.
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120 * (profile.pitch ?? 1), t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.75, t);
    oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(oscGain).connect(out);
    osc.start(t);
    osc.stop(t + 0.2);

    // 4. Tail for distant / suppressed reverb feel.
    const tail = profile.tail ?? 0.05;
    if (remote || tail > 0.08) {
      const tailSrc = this._noiseSource();
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 700;
      bp.Q.value = 0.6;
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.0001, t);
      tg.gain.exponentialRampToValueAtTime(0.16 * gain, t + 0.04);
      tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.5 + tail * 4);
      tailSrc.connect(bp).connect(tg).connect(panner);
      setTimeout(() => tailSrc.stop(), 1200);
    }
  }

  /** Impact against a surface. */
  impact(material = 'concrete', { pan = 0, gain = 0.6 } = {}) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const isFlesh = material.startsWith('flesh');
    const src = this._noiseSource();
    const filter = ctx.createBiquadFilter();
    filter.type = isFlesh ? 'lowpass' : 'bandpass';
    filter.frequency.value = isFlesh ? 700 : material === 'metal' ? 2600 : 1500;
    filter.Q.value = isFlesh ? 0.9 : 1.6;
    const g = ctx.createGain();
    const dur = isFlesh ? 0.12 : 0.09;
    g.gain.setValueAtTime(0.5 * gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filter).connect(g).connect(this._panner(pan)).connect(this.master);
    setTimeout(() => src.stop(), 300);
  }

  /** Mechanical click for reload stages. */
  click({ pan = 0, gain = 0.35, freq = 1800, delay = 0 } = {}) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.loopStart = Math.random();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = 4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    src.connect(bp).connect(g).connect(this._panner(pan)).connect(this.master);
    src.start(t);
    src.stop(t + 0.1);
  }

  reload(weaponId, { empty = false } = {}) {
    if (!this.ready) return;
    const heavy = weaponId === 'sniper';
    this.click({ freq: 900, gain: 0.3 });
    this.click({ freq: 1400, gain: 0.25, delay: heavy ? 0.35 : 0.22 });
    this.click({ freq: 2200, gain: 0.3, delay: heavy ? 0.95 : 0.6 });
    if (empty) this.click({ freq: 700, gain: 0.4, delay: 0.08 });
  }

  hitmarker(headshot = false) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(headshot ? 1500 : 1050, t);
    osc.frequency.exponentialRampToValueAtTime(headshot ? 2100 : 1250, t + 0.05);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.12);
  }

  hurt() {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = this._noiseSource();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(600, t);
    lp.frequency.exponentialRampToValueAtTime(120, t + 0.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    src.connect(lp).connect(g).connect(this.master);
    setTimeout(() => src.stop(), 500);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 58;
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.3, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    osc.connect(og).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.3);
  }

  footstep(surface = 'asphalt', gain = 0.18) {
    if (!this.ready) return;
    const now = performance.now();
    if (now - this.lastStep < 190) return;
    this.lastStep = now;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = this._noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = surface === 'metal' ? 1400 : surface === 'wood' ? 800 : 520;
    bp.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    src.connect(bp).connect(g).connect(this.master);
    setTimeout(() => src.stop(), 200);
  }

  /** Wind bed + distant combat so the facility never feels like a vacuum. */
  startAmbience() {
    if (!this.ready || this.ambienceOn) return;
    this.ambienceOn = true;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.brown;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    const g = ctx.createGain();
    g.gain.value = 0.055;
    src.connect(lp).connect(g).connect(this.master);
    src.start();
    this.ambience = { src, g };

    const scheduleDistant = () => {
      const delay = 4000 + Math.random() * 9000;
      this.distantTimer = setTimeout(() => {
        if (this.ready) {
          const pan = Math.random() * 2 - 1;
          this.shot({ pitch: 0.7, loudness: 0.5, tail: 0.35 }, { pan, gain: 0.11, remote: true });
          if (Math.random() < 0.4) {
            setTimeout(() => {
              this.shot({ pitch: 0.6, loudness: 0.5, tail: 0.4 }, { pan: -pan, gain: 0.07, remote: true });
            }, 180 + Math.random() * 400);
          }
        }
        scheduleDistant();
      }, delay);
    };
    scheduleDistant();
  }

  suspend() {
    if (this.ctx?.state === 'running') this.ctx.suspend();
  }

  resume() {
    if (this.ctx?.state === 'suspended') this.ctx.resume();
  }
}
