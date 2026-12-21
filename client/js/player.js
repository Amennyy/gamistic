/**
 * Local player: prediction, camera, weapon handling and feedback.
 *
 * The movement step is the SAME shared function the server runs. Inputs are kept
 * until the server acknowledges them; when a snapshot arrives the client rewinds
 * to the authoritative state and replays the unacknowledged inputs. Any
 * resulting visual pop is applied as a decaying camera offset rather than a hard
 * snap.
 */

import * as THREE from 'three';
import {
  WEAPONS,
  currentSpread,
  shotInterval,
  recoilForShot,
  createAmmoState,
} from '../../shared/weapons.js';
import { createMovementState, stepMovement, eyeHeight } from '../../shared/movement.js';
import { PLAYER, NET, DEG2RAD, clamp, damp, lerp } from '../../shared/constants.js';
import { wrapAngle, anglesToForward } from '../../shared/math.js';
import { packFlags } from '../../shared/protocol.js';

const DT = 1 / NET.INPUT_HZ;

export class LocalPlayer {
  constructor({ world, viewport, camera, input, audio, settings, net, hud, viewmodel }) {
    this.world = world; // shared collision world (movement + feet surfaces)
    this.viewport = viewport; // render-side world (FOV)
    this.camera = camera;
    this.input = input;
    this.audio = audio;
    this.settings = settings;
    this.net = net;
    this.hud = hud;
    this.viewmodel = viewmodel;

    this.id = null;
    this.team = 'blue';
    this.name = 'OPERATOR';

    this.move = createMovementState({ x: 0, y: 0, z: 0 });
    this.aim = { yaw: 0, pitch: 0 };
    this.pending = [];
    this.seq = 0;
    this.time = 0;

    this.alive = false;
    this.health = PLAYER.MAX_HEALTH;
    this.weapon = 'ar';
    this.slot = 0;
    this.loadout = ['ar', 'sniper', 'pistol'];
    this.ammo = createAmmoState(this.loadout);
    this.reloading = false;
    this.reloadStart = 0;
    this.reloadEnd = 0;
    this.switchEnd = 0;
    this.nextFireAt = 0;
    this.triggerHeld = false;
    this.shotIndex = 0;
    this.burstShot = 0;
    this.lastFireAt = -99;
    this.bloomShots = 0;

    this.adsBlend = 0;
    this.viewKick = { pitch: 0, yaw: 0 };
    this.visualOffset = { x: 0, y: 0, z: 0 };
    this.lastRenderPos = { x: 0, y: 0, z: 0 };
    this.prevPredicted = { x: 0, y: 0, z: 0 };
    this.bobPhase = 0;
    this.stepDistance = 0;
    this.landDip = 0;
    this.deathT = 0;
    this.respawnAt = 0;
    this.lastDamageFrom = null;
    this.killerName = '';

    this._tmpForward = new THREE.Vector3();
  }

  /* ---------------------------- lifecycle ---------------------------- */
  onWelcome(msg) {
    this.id = msg.id;
    this.team = msg.team;
    this.name = msg.name;
    const self = msg.players?.find((p) => p.id === msg.id);
    if (self) {
      this.move.pos.x = self.pos[0];
      this.move.pos.y = self.pos[1];
      this.move.pos.z = self.pos[2];
      this.aim.yaw = self.yaw;
    }
    this.health = msg.you?.health ?? PLAYER.MAX_HEALTH;
    this.alive = msg.you?.alive ?? true;
    this.ammo = msg.you?.ammo ?? createAmmoState(this.loadout);
    this.loadout = msg.you?.loadout ?? this.loadout;
    this.weapon = msg.you?.weapon ?? this.weapon;
    this.slot = this.loadout.indexOf(this.weapon);
    this.viewmodel.setWeapon(this.weapon);
    this.pending.length = 0;
  }

  onRespawn(msg) {
    this.move.pos.x = msg.pos[0];
    this.move.pos.y = msg.pos[1];
    this.move.pos.z = msg.pos[2];
    this.move.vel.x = this.move.vel.y = this.move.vel.z = 0;
    this.move.onGround = false;
    this.aim.yaw = msg.yaw ?? this.aim.yaw;
    this.aim.pitch = 0;
    this.health = msg.health ?? PLAYER.MAX_HEALTH;
    this.alive = true;
    this.ammo = msg.ammo ?? createAmmoState(this.loadout);
    this.loadout = msg.loadout ?? this.loadout;
    this.weapon = msg.weapon ?? this.weapon;
    this.slot = Math.max(0, this.loadout.indexOf(this.weapon));
    this.reloading = false;
    this.pending.length = 0;
    this.deathT = 0;
    this.visualOffset.x = this.visualOffset.y = this.visualOffset.z = 0;
    this.prevPredicted.x = this.move.pos.x;
    this.prevPredicted.y = this.move.pos.y;
    this.prevPredicted.z = this.move.pos.z;
    this.viewmodel.setWeapon(this.weapon);
    this.hud.hideDeath();
    this.hud.hideMatchEnd();
  }

  die(killerName = '') {
    if (!this.alive) return;
    this.alive = false;
    this.deathT = 0;
    this.killerName = killerName || 'UNKNOWN';
    this.hud.showDeath(killerName);
    this.input.exitLock();
  }

  revive() {
    this.alive = true;
    this.deathT = 0;
    this.hud.hideDeath();
  }

  /* -------------------------- authoritative -------------------------- */
  onSnapshot(you, ack, snapTime) {
    if (!you) return;
    this.health = you.health;
    this.respawnAt = you.respawnAt || 0;
    this.ammo = you.ammo ?? this.ammo;
    this.loadout = you.loadout ?? this.loadout;
    if (you.weapon && you.weapon !== this.weapon) {
      this.weapon = you.weapon;
      this.slot = Math.max(0, this.loadout.indexOf(this.weapon));
      this.viewmodel.setWeapon(this.weapon);
    }
    this.reloading = !!you.reloading;
    this.serverReloadProgress = you.reloadProgress || 0;

    if (!you.alive && this.alive) this.die(this.killerName);
    if (you.alive && !this.alive && !this.hud.deathVisible) this.revive();
    if (!you.alive) return;

    if (!you.moveState) return;
    this.pending = this.pending.filter((p) => p.seq > ack);
    applyMoveState(this.move, you.moveState);
    for (const p of this.pending) {
      stepMovement(this.move, p.stepInput, this.world, DT);
    }
    // Keep the rendered camera continuous through the correction. Measured
    // against the pre-correction predicted position so it works even before the
    // first rendered frame.
    const ref = this.prevPredicted ?? this.lastRenderPos;
    const dx = ref.x - this.move.pos.x;
    const dy = ref.y - this.move.pos.y;
    const dz = ref.z - this.move.pos.z;
    const err = Math.hypot(dx, dy, dz);
    if (err > 2.5) {
      this.visualOffset.x = this.visualOffset.y = this.visualOffset.z = 0;
    } else {
      this.visualOffset.x = dx;
      this.visualOffset.y = dy;
      this.visualOffset.z = dz;
    }
  }

  /* ----------------------------- input ------------------------------- */
  fixedUpdate(dt) {
    this.time += dt;
    if (!this.alive) {
      this.adsBlend = damp(this.adsBlend, 0, 8, dt);
      return;
    }

    const look = this.input.consumeLook();
    const sens = this.input.lookSensitivity(this.adsBlend);
    const invert = this.settings.invertY ? -1 : 1;
    this.aim.yaw = wrapAngle(this.aim.yaw - look.dx * sens);
    this.aim.pitch = clamp(this.aim.pitch - look.dy * sens * invert, -1.45, 1.45);

    const st = this.input.state;
    const wantAds = !!st.ads && !this.move.sprinting && this.time >= this.switchEnd;
    this.adsBlend = damp(this.adsBlend, wantAds ? 1 : 0, 15, dt);

    const stepInput = {
      moveFwd: st.moveFwd,
      moveRight: st.moveRight,
      yaw: this.aim.yaw,
      jump: st.jump,
      crouch: st.crouch,
      sprint: st.sprint,
      ads: wantAds,
    };

    const result = stepMovement(this.move, stepInput, this.world, dt);
    if (result.landed) {
      this.landDip = clamp(result.impactSpeed * 0.012, 0, 0.09);
      if (result.impactSpeed > 3) {
        const info = this.world.supportInfo(this.move.pos.x, this.move.pos.z, PLAYER.RADIUS, this.move.pos.y + 0.2);
        this.audio.footstep(info.material, 0.28);
      }
    }

    const seq = ++this.seq;
    this.pending.push({ seq, stepInput });
    if (this.pending.length > NET.MAX_REPLAY_INPUTS) this.pending.shift();

    this.net.sendInput({
      seq,
      fwd: round3(st.moveFwd),
      side: round3(st.moveRight),
      yaw: round3(this.aim.yaw),
      pitch: round3(this.aim.pitch),
      flags: packFlags({ ...st, ads: wantAds }),
    });

    this._weaponTick(dt, st);

    this.viewKick.pitch = damp(this.viewKick.pitch, 0, 8, dt);
    this.viewKick.yaw = damp(this.viewKick.yaw, 0, 8, dt);
    this.landDip = damp(this.landDip, 0, 7, dt);
    this.prevPredicted.x = this.move.pos.x;
    this.prevPredicted.y = this.move.pos.y;
    this.prevPredicted.z = this.move.pos.z;
  }

  _weaponTick(dt, st) {
    const w = WEAPONS[this.weapon];
    const ammo = this.ammo[this.weapon];
    if (!w || !ammo) return;

    if (!st.fire) {
      this.triggerHeld = false;
      this.burstShot = 0;
      this.bloomShots = Math.max(0, this.bloomShots - dt * 9);
    }
    const pressed = st.fire && !this.triggerHeld;
    if (st.fire) this.triggerHeld = true;

    const ready =
      this.time >= this.nextFireAt &&
      this.time >= this.switchEnd &&
      !this.reloading &&
      ammo.mag > 0;
    const wantShot = w.auto ? st.fire && this.time >= this.nextFireAt : pressed;

    if (wantShot && ready) this._shoot(w, ammo);
  }

  _shoot(w, ammo) {
    ammo.mag = Math.max(0, ammo.mag - 1);
    this.nextFireAt = this.time + shotInterval(w);
    if (this.time - this.lastFireAt > 0.4) this.burstShot = 0;
    this.lastFireAt = this.time;

    const r = recoilForShot(w, this.burstShot, this.id ?? 1, this.shotIndex);
    const scale = 0.82;
    this.aim.pitch = clamp(this.aim.pitch + r.pitch * DEG2RAD * scale, -1.5, 1.5);
    this.aim.yaw = wrapAngle(this.aim.yaw + r.yaw * DEG2RAD * scale);
    this.viewKick.pitch += r.pitch * DEG2RAD * 0.55;
    this.viewKick.yaw += r.yaw * DEG2RAD * 0.55;

    this.shotIndex++;
    this.burstShot++;
    this.bloomShots = Math.min(12, this.bloomShots + 1);

    this.net.sendFire(this.aim.yaw, this.aim.pitch, this.shotIndex);
    this.viewmodel.kick(w.recoil.viewKick * 0.55);
    this.audio.shot(w.audio, { pan: 0, gain: 0.95, remote: false });

    if (ammo.mag === 0) this.requestReload();
  }

  requestReload() {
    const w = WEAPONS[this.weapon];
    const ammo = this.ammo[this.weapon];
    if (!w || !ammo || this.reloading) return;
    if (ammo.mag >= w.magSize || ammo.reserve <= 0) return;
    this.net.requestReload();
    this.reloading = true;
    this.reloadStart = this.time;
    this.reloadEnd = this.time + (ammo.mag === 0 ? w.reloadEmptyTime : w.reloadTime);
    this.audio.reload(this.weapon, { empty: ammo.mag === 0 });
  }

  requestSwitch(slot) {
    if (slot === this.slot) return;
    const id = this.loadout[slot];
    if (!id || id === this.weapon) return;
    this.net.requestSwitch(slot);
    this.weapon = id;
    this.slot = slot;
    this.switchEnd = this.time + (WEAPONS[id].switchTime ?? 0.4);
    this.reloading = false;
    this.burstShot = 0;
    this.viewmodel.setWeapon(id);
    this.audio.click({ freq: 1200, gain: 0.22 });
  }

  /* ---------------------------- visuals ------------------------------ */
  updateVisual(dt) {
    const decay = Math.exp(-14 * dt);
    this.visualOffset.x *= decay;
    this.visualOffset.y *= decay;
    this.visualOffset.z *= decay;

    const speed = this.move.speed;
    this.bobPhase += dt * (3.2 + speed * 1.5);
    const moveFactor = clamp(speed / 5, 0, 1.3) * (this.move.onGround ? 1 : 0.15);
    const adsDamp = 1 - this.adsBlend * 0.8;
    const bobX = Math.cos(this.bobPhase) * 0.012 * moveFactor * adsDamp;
    const bobY = Math.abs(Math.sin(this.bobPhase)) * 0.016 * moveFactor * adsDamp;

    const eye = this.move.pos.y + eyeHeight(this.move);
    const baseX = this.move.pos.x;
    const baseZ = this.move.pos.z;
    this.lastRenderPos.x = baseX;
    this.lastRenderPos.y = this.move.pos.y;
    this.lastRenderPos.z = baseZ;
    this.prevPredicted.x = this.move.pos.x;
    this.prevPredicted.y = this.move.pos.y;
    this.prevPredicted.z = this.move.pos.z;

    let camY = eye + bobY - this.landDip + this.visualOffset.y;
    let camX = baseX + bobX + this.visualOffset.x;
    let camZ = baseZ + this.visualOffset.z;

    if (!this.alive) {
      this.deathT = Math.min(1, this.deathT + dt * 2.2);
      camY = lerp(camY, this.move.pos.y + 0.32, this.deathT);
    }

    this.camera.position.set(camX, camY, camZ);

    const strafeRoll = -clamp(this.input.state.moveRight, -1, 1) * 0.018 * moveFactor;
    const bobPitch = Math.sin(this.bobPhase * 2) * 0.0025 * moveFactor;
    const deathRoll = this.alive ? 0 : this.deathT * 1.15;
    this.camera.rotation.set(
      this.aim.pitch + this.viewKick.pitch + bobPitch + (this.alive ? 0 : this.deathT * 0.35),
      this.aim.yaw + this.viewKick.yaw,
      strafeRoll + deathRoll + this.viewKick.yaw * 0.55
    );

    // Sprint field-of-view boost, ADS zoom.
    const w = WEAPONS[this.weapon];
    let fov = this.settings.fov;
    if (this.move.sprinting) fov += 5;
    fov = lerp(fov, w.adsFov, this.adsBlend);
    this.viewport.setFov(fov);

    // Viewmodel state.
    const reloadProgress = this.reloading
      ? clamp((this.time - this.reloadStart) / Math.max(0.01, this.reloadEnd - this.reloadStart), 0, 1)
      : 0;
    this.viewmodel.update(dt, {
      adsBlend: this.adsBlend,
      speed,
      sprinting: this.move.sprinting,
      onGround: this.move.onGround,
      reloading: this.reloading,
      reloadProgress: Math.max(reloadProgress, this.serverReloadProgress || 0),
      scoped: this.isScoped(),
      alive: this.alive,
      aspect: this.camera.aspect,
    });

    // Scope overlay only once the optic is actually up.
    const scoped = this.isScoped();
    this.hud.setScope(scoped);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();

    // Footsteps.
    if (this.alive && this.move.onGround && speed > 1.2) {
      this.stepDistance += speed * dt;
      const stride = this.move.sprinting ? 2.6 : this.move.crouched ? 2.0 : 2.2;
      if (this.stepDistance > stride) {
        this.stepDistance = 0;
        const info = this.world.supportInfo(this.move.pos.x, this.move.pos.z, PLAYER.RADIUS, this.move.pos.y + 0.2);
        this.audio.footstep(info.material, this.move.crouched ? 0.09 : 0.17);
      }
    }

    this.hud.updateVitals(this.health);
    this.hud.updateWeapon({
      weapon: this.weapon,
      ammo: this.ammo[this.weapon],
      reloading: this.reloading,
      reloadProgress: Math.max(reloadProgress, this.serverReloadProgress || 0),
      loadout: this.loadout,
      slot: this.slot,
    });
    this.hud.updateCrosshair(this.spreadDegrees(), this.adsBlend, this.alive);
  }

  isScoped() {
    const w = WEAPONS[this.weapon];
    return !!w?.scoped && this.adsBlend > 0.8 && this.alive;
  }

  spreadDegrees() {
    const w = WEAPONS[this.weapon];
    if (!w) return 0;
    return currentSpread(w, {
      ads: this.adsBlend > 0.5,
      onGround: this.move.onGround,
      speed: this.move.speed,
      bloomShots: this.bloomShots,
    });
  }

  /** Camera-space muzzle position, for first-person flash placement. */
  muzzleWorldPosition() {
    const f = anglesToForward(this.aim.yaw, this.aim.pitch);
    return {
      x: this.camera.position.x + f.x * 0.7,
      y: this.camera.position.y + f.y * 0.7 - 0.08,
      z: this.camera.position.z + f.z * 0.7,
    };
  }
}

function applyMoveState(move, ms) {
  move.pos.x = ms.pos[0];
  move.pos.y = ms.pos[1];
  move.pos.z = ms.pos[2];
  move.vel.x = ms.vel[0];
  move.vel.y = ms.vel[1];
  move.vel.z = ms.vel[2];
  move.onGround = ms.onGround;
  move.height = ms.height;
  move.crouched = ms.crouched;
  move.sprinting = ms.sprinting;
  move.ads = ms.ads;
  move.sliding = ms.sliding;
  move.slideTimer = ms.slideTimer;
  move.slideCooldown = ms.slideCooldown;
  move.jumpCooldown = ms.jumpCooldown;
  move.speed = ms.speed;
}

const round3 = (v) => Math.round(v * 1000) / 1000;
