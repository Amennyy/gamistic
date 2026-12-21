/**
 * First-person viewmodel.
 *
 * Rendered in a separate scene with a near-tiny camera so the weapon can never
 * clip into walls. Weapons are built procedurally from primitives; each has a
 * hip pose, an ADS pose, a sprint pose and reload/recoil animation driven by
 * authoritative state from the server.
 */

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { WEAPONS } from '../../shared/weapons.js';
import { clamp, damp, lerp } from '../../shared/constants.js';

const METAL = new THREE.MeshStandardMaterial({ color: 0x22272b, metalness: 0.86, roughness: 0.34 });
const METAL_LIGHT = new THREE.MeshStandardMaterial({ color: 0x2f363b, metalness: 0.8, roughness: 0.3 });
const POLYMER = new THREE.MeshStandardMaterial({ color: 0x272c30, metalness: 0.15, roughness: 0.72 });
const ACCENT = new THREE.MeshStandardMaterial({ color: 0x4a5157, metalness: 0.6, roughness: 0.4 });
const GLOVE = new THREE.MeshStandardMaterial({ color: 0x24272a, metalness: 0.05, roughness: 0.9 });
const SLEEVE = new THREE.MeshStandardMaterial({ color: 0x3a444b, metalness: 0.05, roughness: 0.9 });
const LENS = new THREE.MeshStandardMaterial({
  color: 0x0d1a24,
  metalness: 1,
  roughness: 0.05,
  emissive: 0x081a26,
  emissiveIntensity: 1.4,
});
const BRASS = new THREE.MeshStandardMaterial({ color: 0xc9a227, metalness: 0.9, roughness: 0.3 });

const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 12);

function box(mat, w, h, d, x, y, z, parent) {
  const m = new THREE.Mesh(BOX, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function cyl(mat, r, len, x, y, z, parent, axis = 'z') {
  const m = new THREE.Mesh(CYL, mat);
  m.scale.set(r, len, r);
  m.position.set(x, y, z);
  if (axis === 'z') m.rotation.x = Math.PI / 2;
  if (axis === 'x') m.rotation.z = Math.PI / 2;
  parent.add(m);
  return m;
}

function glowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,235,1)');
  g.addColorStop(0.2, 'rgba(255,220,150,0.95)');
  g.addColorStop(0.5, 'rgba(255,160,60,0.35)');
  g.addColorStop(1, 'rgba(255,120,20,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class ViewModel {
  constructor(renderer, settings) {
    this.settings = settings;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(settings.fov, 1, 0.01, 12);

    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;

    const key = new THREE.DirectionalLight(0xfff2dd, 2.4);
    key.position.set(-1.2, 2.2, 1.6);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x9dbfd8, 1.0);
    rim.position.set(1.8, 0.6, -1.4);
    this.scene.add(rim);
    this.scene.add(new THREE.AmbientLight(0x6d7b86, 0.7));

    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.flash = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0xffd08a,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.flash.visible = false;
    this.scene.add(this.flash);

    this.models = {};
    this.weaponId = null;
    this.weapon = WEAPONS.ar;
    this.adsBlend = 0;
    this.sprintBlend = 0;
    this.recoil = 0;
    this.swayPhase = 0;
    this.bobPhase = 0;
    this.reloadAnim = 0;
    this.switchAnim = 0;
    this.flashLife = 0;
    this.muzzle = new THREE.Object3D();
    this.root.add(this.muzzle);
    this.time = 0;
    this.visible = true;
  }

  setWeapon(id) {
    if (id === this.weaponId) return;
    const w = WEAPONS[id];
    if (!w) return;
    this.weaponId = id;
    this.weapon = w;
    for (const [, model] of Object.entries(this.models)) model.group.visible = false;
    let model = this.models[id];
    if (!model) {
      model = this._build(id);
      this.models[id] = model;
      this.root.add(model.group);
    }
    model.group.visible = true;
    // Re-parent the flash anchor so it follows the active weapon's muzzle.
    if (this.muzzle.parent) this.muzzle.parent.remove(this.muzzle);
    model.group.add(this.muzzle);
    this.muzzle.position.copy(model.muzzle.position);
    this.switchAnim = 1;
  }

  _build(id) {
    const group = new THREE.Group();
    const model = { group, muzzle: new THREE.Object3D(), magazine: null };

    if (id === 'ar') {
      box(METAL, 0.072, 0.1, 0.34, 0, 0, 0, group);
      box(POLYMER, 0.05, 0.035, 0.3, 0, 0.067, -0.02, group);
      box(METAL_LIGHT, 0.062, 0.072, 0.26, 0, 0.004, -0.28, group);
      for (let i = 0; i < 5; i++) box(ACCENT, 0.066, 0.012, 0.02, 0, -0.03, -0.18 - i * 0.045, group);
      cyl(METAL, 0.013, 0.3, 0, 0.012, -0.52, group);
      box(METAL, 0.032, 0.032, 0.07, 0, 0.012, -0.69, group);
      box(METAL, 0.012, 0.055, 0.016, 0, 0.075, -0.57, group);
      // Rear sight: a small aperture frame the camera can align with.
      box(METAL, 0.012, 0.05, 0.018, -0.028, 0.088, -0.06, group);
      box(METAL, 0.012, 0.05, 0.018, 0.028, 0.088, -0.06, group);
      box(METAL, 0.07, 0.012, 0.018, 0, 0.11, -0.06, group);
      model.magazine = box(POLYMER, 0.046, 0.17, 0.085, 0, -0.12, -0.02, group);
      model.magazine.rotation.x = -0.16;
      box(POLYMER, 0.048, 0.14, 0.062, 0, -0.1, 0.13, group).rotation.x = 0.28;
      box(POLYMER, 0.058, 0.09, 0.2, 0, -0.005, 0.25, group);
      box(METAL_LIGHT, 0.02, 0.02, 0.02, 0, 0.07, 0.16, group);
      // hands
      box(GLOVE, 0.075, 0.1, 0.09, 0.022, -0.085, 0.11, group);
      box(GLOVE, 0.08, 0.075, 0.11, -0.01, -0.005, -0.3, group);
      box(SLEEVE, 0.095, 0.095, 0.3, 0.05, -0.19, 0.26, group).rotation.x = 0.4;
      box(SLEEVE, 0.09, 0.09, 0.26, -0.13, -0.14, -0.36, group).rotation.x = 0.9;
      model.muzzle.position.set(0, 0.012, -0.73);
      group.add(model.muzzle);
    } else if (id === 'sniper') {
      box(METAL, 0.07, 0.1, 0.46, 0, 0, -0.02, group);
      box(POLYMER, 0.06, 0.06, 0.3, 0, 0.01, -0.34, group);
      cyl(METAL, 0.014, 0.55, 0, 0.012, -0.78, group);
      box(METAL, 0.034, 0.034, 0.09, 0, 0.012, -1.04, group);
      // Scope body + lenses.
      cyl(METAL, 0.036, 0.3, 0, 0.115, -0.12, group);
      cyl(METAL_LIGHT, 0.045, 0.05, 0, 0.115, -0.28, group);
      cyl(LENS, 0.038, 0.008, 0, 0.115, -0.305, group);
      cyl(LENS, 0.03, 0.008, 0, 0.115, 0.03, group);
      for (const dx of [-0.045, 0.045]) {
        box(METAL, 0.014, 0.05, 0.03, dx, 0.075, -0.12, group);
      }
      // Bolt handle + trigger guard.
      cyl(METAL_LIGHT, 0.008, 0.09, 0.05, 0.03, 0.02, group, 'x');
      box(METAL, 0.012, 0.012, 0.05, 0.05, 0.03, 0.06, group);
      model.magazine = box(POLYMER, 0.05, 0.13, 0.1, 0, -0.1, -0.04, group);
      box(POLYMER, 0.05, 0.15, 0.07, 0, -0.11, 0.15, group).rotation.x = 0.24;
      box(POLYMER, 0.06, 0.1, 0.26, 0, -0.005, 0.34, group);
      box(POLYMER, 0.07, 0.14, 0.05, 0, -0.02, 0.44, group);
      // Bipod stowed under barrel.
      box(METAL, 0.01, 0.01, 0.2, -0.02, -0.05, -0.55, group).rotation.x = 0.3;
      box(METAL, 0.01, 0.01, 0.2, 0.02, -0.05, -0.55, group).rotation.x = 0.3;
      box(GLOVE, 0.075, 0.1, 0.09, 0.022, -0.085, 0.13, group);
      box(GLOVE, 0.085, 0.08, 0.12, -0.005, -0.02, -0.34, group);
      box(SLEEVE, 0.095, 0.095, 0.3, 0.05, -0.19, 0.28, group).rotation.x = 0.4;
      box(SLEEVE, 0.09, 0.09, 0.3, -0.13, -0.15, -0.42, group).rotation.x = 0.9;
      model.muzzle.position.set(0, 0.012, -1.09);
      group.add(model.muzzle);
    } else {
      // Pistol.
      box(METAL, 0.05, 0.085, 0.22, 0, 0, -0.02, group);
      box(METAL_LIGHT, 0.042, 0.06, 0.2, 0, -0.005, -0.03, group);
      cyl(METAL, 0.011, 0.06, 0, 0.012, -0.15, group);
      box(METAL, 0.008, 0.03, 0.01, 0, 0.052, -0.11, group);
      box(METAL, 0.03, 0.012, 0.012, 0, 0.05, 0.05, group);
      box(POLYMER, 0.046, 0.15, 0.075, 0, -0.095, 0.05, group).rotation.x = 0.22;
      model.magazine = box(METAL, 0.03, 0.02, 0.05, 0, -0.17, 0.05, group);
      box(METAL, 0.02, 0.012, 0.03, 0, -0.05, -0.02, group);
      box(GLOVE, 0.075, 0.11, 0.09, 0.012, -0.1, 0.055, group);
      box(GLOVE, 0.07, 0.09, 0.1, -0.03, -0.1, 0.02, group);
      box(SLEEVE, 0.095, 0.095, 0.28, 0.03, -0.2, 0.26, group).rotation.x = 0.35;
      box(SLEEVE, 0.09, 0.09, 0.24, -0.08, -0.18, 0.22, group).rotation.x = 0.4;
      model.muzzle.position.set(0, 0.012, -0.2);
      group.add(model.muzzle);
    }

    group.visible = false;
    return model;
  }

  /** Trigger the muzzle flash + mechanical kick. */
  kick(strength = 1) {
    this.recoil = Math.min(1.4, this.recoil + strength);
    this.flashLife = 0.055;
    this.flash.visible = true;
    this.flash.material.opacity = 0.95;
    this.flash.material.rotation = Math.random() * Math.PI * 2;
  }

  /**
   * @param {object} s {adsBlend, speed, sprinting, onGround, reloading,
   *                    reloadProgress, switching, scoped, alive}
   */
  update(dt, s) {
    this.time += dt;
    this.adsBlend = damp(this.adsBlend, s.adsBlend ?? 0, 16, dt);
    this.sprintBlend = damp(this.sprintBlend, s.sprinting ? 1 : 0, 8, dt);
    this.recoil = damp(this.recoil, 0, 13, dt);
    this.reloadAnim = damp(this.reloadAnim, s.reloading ? 1 : 0, 10, dt);
    this.switchAnim = Math.max(0, this.switchAnim - dt * 2.6);
    this.flashLife = Math.max(0, this.flashLife - dt);
    this.flash.visible = this.flashLife > 0;
    if (this.flash.visible) {
      const k = this.flashLife / 0.055;
      this.flash.material.opacity = k;
      this.flash.scale.setScalar(0.22 + Math.random() * 0.14 + k * 0.1);
      this.muzzle.getWorldPosition(this.flash.position);
      this.flash.position.z -= 0.02;
    }

    const model = this.models[this.weaponId];
    if (!model) return;
    const g = model.group;
    const scoped = !!s.scoped;
    g.visible = this.visible && !scoped && !!s.alive;

    // Pose interpolation: hip -> ADS.
    const ads = this.adsBlend;
    const sprint = this.sprintBlend;
    const hipPos = new THREE.Vector3(0.155, -0.155, -0.42);
    const adsPos = new THREE.Vector3(0, this.weaponId === 'pistol' ? -0.055 : -0.112, this.weaponId === 'pistol' ? -0.36 : -0.33);
    const sprintPos = new THREE.Vector3(0.2, -0.24, -0.36);

    this.bobPhase += dt * (4 + (s.speed || 0) * 1.4);
    const moveFactor = clamp((s.speed || 0) / 5, 0, 1.2) * (s.onGround ? 1 : 0.25);
    const bobX = Math.cos(this.bobPhase) * 0.012 * moveFactor * (1 - ads * 0.75);
    const bobY = Math.abs(Math.sin(this.bobPhase)) * 0.014 * moveFactor * (1 - ads * 0.8);
    const breath = Math.sin(this.time * 1.6) * 0.003 * (1 - ads * 0.5);

    const pos = hipPos.clone().lerp(adsPos, ads).lerp(sprintPos, sprint * 0.85);
    pos.x += bobX;
    pos.y += bobY + breath;
    pos.z += this.recoil * 0.055;
    pos.y -= this.reloadAnim * 0.1;
    pos.y -= this.switchAnim * 0.22;

    g.position.copy(pos);

    // Rotation: hip yaw, ADS straight, sprint canted, recoil pitch.
    const targetYaw = lerp(-0.045, 0, ads) * (1 - sprint);
    const targetRoll = lerp(0, 0.0, ads) + sprint * 0.42;
    const targetPitch = this.recoil * 0.16 + this.reloadAnim * 0.45 + this.switchAnim * 0.5 - sprint * 0.12;

    g.rotation.set(targetPitch, targetYaw, targetRoll);

    // Reload flourish: magazine out/in, weapon rolled toward the camera.
    if (model.magazine) {
      const rp = clamp(s.reloadProgress || 0, 0, 1);
      const curve = Math.sin(rp * Math.PI);
      model.magazine.position.y = this._magBaseY(model) - curve * 0.18;
      model.magazine.rotation.z = curve * 0.5;
    }
    g.rotation.z += Math.sin(this.time * 1.2) * 0.004 * (1 - ads);

    this.camera.fov = lerp(this.settings.fov, this.weapon.adsFov, ads);
    this.camera.aspect = s.aspect || this.camera.aspect;
    this.camera.updateProjectionMatrix();
  }

  _magBaseY(model) {
    if (!model._magY) model._magY = model.magazine.position.y;
    return model._magY;
  }

  render(renderer) {
    renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.scene.traverse((o) => {
      if (o.isMesh) {
        o.geometry?.dispose?.();
      }
    });
  }
}
