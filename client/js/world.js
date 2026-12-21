/**
 * PROJECT FRONTLINE - world renderer.
 *
 * Built entirely from code: procedural textures, merged static geometry from the
 * shared map definition, procedural soldier avatars and pooled effects. No
 * external art assets are required, which keeps the prototype self-contained and
 * licensing-clean.
 *
 * Draw-call budget:
 *   ~14 merged static meshes (one per material) + a handful of props,
 *   1 instanced particle system per effect family, pooled tracers/decals.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MAP } from '../../shared/map.js';
import { TEAM_INFO } from '../../shared/constants.js';
import { qualityProfile } from './settings.js';

const MATERIAL_SPECS = {
  asphalt: { base: '#33363a', grain: 26, rough: 0.97, metal: 0.02, aggregate: true, tile: 1 },
  concrete: { base: '#8b8a82', grain: 16, rough: 0.92, metal: 0.02, stains: 3 },
  concrete_weathered: { base: '#7c7b73', grain: 18, rough: 0.95, metal: 0.02, stains: 6, streaks: true },
  concrete_barrier: { base: '#9a978b', grain: 14, rough: 0.9, metal: 0.02, stains: 2, stripe: true },
  plaster: { base: '#b6b2a4', grain: 9, rough: 0.88, metal: 0.0, stains: 2 },
  metal_roof: { base: '#565d62', grain: 10, rough: 0.55, metal: 0.65, corrugate: true },
  metal_dark: { base: '#3a4045', grain: 8, rough: 0.45, metal: 0.75 },
  metal_grating: { base: '#6b7276', grain: 10, rough: 0.5, metal: 0.6, grate: true },
  container_rust: { base: '#8a4a2e', grain: 20, rough: 0.78, metal: 0.35, corrugate: true, rust: true },
  container_blue: { base: '#2f6079', grain: 14, rough: 0.7, metal: 0.3, corrugate: true, rust: true },
  container_green: { base: '#3e5a46', grain: 14, rough: 0.72, metal: 0.3, corrugate: true, rust: true },
  wood: { base: '#8a6a45', grain: 22, rough: 0.85, metal: 0.02, planks: true },
  sandbag: { base: '#897f5d', grain: 24, rough: 0.95, metal: 0.0, weave: true },
  barrel: { base: '#4a5a52', grain: 12, rough: 0.6, metal: 0.5 },
  dirt: { base: '#6b5c47', grain: 28, rough: 1.0, metal: 0.0 },
  target: { base: '#d9d4c4', grain: 6, rough: 0.7, metal: 0.0, bullseye: true },
  fence: { base: '#9aa0a2', grain: 6, rough: 0.6, metal: 0.8, chainlink: true },
};

/** Exposed for asset-coverage tests: every map material must have a spec. */
export const RENDER_MATERIAL_KEYS = Object.freeze(Object.keys(MATERIAL_SPECS));

const textureCache = new Map();
const materialCache = new Map();

function makeCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return { canvas, ctx: canvas.getContext('2d') };
}

function hexToRgb(hex) {
  const c = new THREE.Color(hex);
  return { r: c.r * 255, g: c.g * 255, b: c.b * 255 };
}

function paintSurface(size, spec) {
  const { canvas, ctx } = makeCanvas(size);
  const base = hexToRgb(spec.base);
  ctx.fillStyle = spec.base;
  ctx.fillRect(0, 0, size, size);

  // Grain: per-pixel noise for a matte, tactile surface.
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  const grain = spec.grain ?? 14;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * grain * 2;
    d[i] = Math.max(0, Math.min(255, base.r + n));
    d[i + 1] = Math.max(0, Math.min(255, base.g + n));
    d[i + 2] = Math.max(0, Math.min(255, base.b + n));
  }
  ctx.putImageData(img, 0, 0);

  // Large soft blotches (weathering).
  const stains = spec.stains ?? 2;
  for (let i = 0; i < stains; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = size * (0.08 + Math.random() * 0.22);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const dark = Math.random() < 0.55;
    g.addColorStop(0, dark ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.08)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  if (spec.streaks) {
    for (let i = 0; i < 26; i++) {
      const x = Math.random() * size;
      const w = 1 + Math.random() * 3;
      const h = size * (0.1 + Math.random() * 0.4);
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, 'rgba(30,26,20,0.20)');
      g.addColorStop(1, 'rgba(30,26,20,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x, Math.random() * size * 0.5, w, h);
    }
  }

  if (spec.corrugate) {
    // Vertical container ribs, with highlight/shadow pairs.
    const step = size / 16;
    for (let x = 0; x < size; x += step) {
      const g = ctx.createLinearGradient(x, 0, x + step, 0);
      g.addColorStop(0, 'rgba(0,0,0,0.26)');
      g.addColorStop(0.35, 'rgba(255,255,255,0.10)');
      g.addColorStop(0.7, 'rgba(0,0,0,0.12)');
      g.addColorStop(1, 'rgba(0,0,0,0.3)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, step, size);
    }
  }

  if (spec.rust) {
    for (let i = 0; i < 60; i++) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const r = 1 + Math.random() * 9;
      ctx.fillStyle = `rgba(${90 + Math.random() * 60},${38 + Math.random() * 28},18,${0.12 + Math.random() * 0.3})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (spec.planks) {
    const rows = 8;
    const h = size / rows;
    for (let i = 0; i < rows; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.03)';
      ctx.fillRect(0, i * h, size, h);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(0, i * h, size, 2);
      for (let k = 0; k < 26; k++) {
        ctx.strokeStyle = `rgba(0,0,0,${0.03 + Math.random() * 0.06})`;
        ctx.beginPath();
        const y = i * h + Math.random() * h;
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(size * 0.3, y + 3, size * 0.6, y - 3, size, y);
        ctx.stroke();
      }
    }
  }

  if (spec.weave) {
    const cell = size / 24;
    ctx.strokeStyle = 'rgba(0,0,0,0.16)';
    ctx.lineWidth = 1.4;
    for (let y = 0; y < size; y += cell) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= size; x += cell) ctx.lineTo(x, y + Math.sin((x / size) * Math.PI * 4) * 1.5);
      ctx.stroke();
    }
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = 'rgba(0,0,0,0.06)';
      ctx.fillRect(0, i * (size / 5), size, 2);
    }
  }

  if (spec.grate) {
    for (let y = 0; y < size; y += size / 12) {
      for (let x = 0; x < size; x += size / 12) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(x + 3, y + 3, size / 12 - 6, size / 12 - 6);
      }
    }
  }

  if (spec.stripe) {
    ctx.fillStyle = 'rgba(196,120,40,0.55)';
    ctx.fillRect(0, size * 0.62, size, size * 0.06);
    ctx.fillStyle = 'rgba(20,20,18,0.35)';
    for (let x = 0; x < size; x += 12) ctx.fillRect(x, size * 0.62, 6, size * 0.06);
  }

  if (spec.aggregate) {
    for (let i = 0; i < size * 2; i++) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const r = Math.random() * 1.8;
      ctx.fillStyle = Math.random() < 0.5 ? 'rgba(200,200,190,0.10)' : 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (spec.bullseye) {
    const cx = size / 2;
    const cy = size / 2;
    for (let i = 6; i >= 0; i--) {
      ctx.fillStyle = i % 2 ? '#c0392b' : '#e8e3d4';
      ctx.beginPath();
      ctx.arc(cx, cy, (size / 2.3) * (i / 6), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(2, 2, size - 4, size - 4);
  }

  if (spec.chainlink) {
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(180,188,190,0.85)';
    ctx.lineWidth = 2;
    const step = size / 10;
    for (let i = -10; i < 20; i++) {
      ctx.beginPath();
      ctx.moveTo(i * step, 0);
      ctx.lineTo(i * step + size, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(i * step, size);
      ctx.lineTo(i * step + size, 0);
      ctx.stroke();
    }
  }

  return canvas;
}

export function surfaceTexture(name, size = 512) {
  const key = `${name}:${size}`;
  if (textureCache.has(key)) return textureCache.get(key);
  const spec = MATERIAL_SPECS[name] || MATERIAL_SPECS.concrete;
  const canvas = paintSurface(size, spec);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  textureCache.set(key, tex);
  return tex;
}

export function surfaceMaterial(name, size = 512) {
  const key = `${name}:${size}`;
  if (materialCache.has(key)) return materialCache.get(key);
  const spec = MATERIAL_SPECS[name] || MATERIAL_SPECS.concrete;
  const common = {
    map: surfaceTexture(name, size),
    roughness: spec.rough ?? 0.9,
    metalness: spec.metal ?? 0.05,
  };
  let mat;
  if (spec.chainlink) {
    mat = new THREE.MeshStandardMaterial({
      ...common,
      transparent: true,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      color: 0xb9c0c2,
    });
  } else {
    mat = new THREE.MeshStandardMaterial(common);
  }
  materialCache.set(key, mat);
  return mat;
}

/* ------------------------------------------------------------------ */
/* UV helpers                                                          */
/* ------------------------------------------------------------------ */

/** Scale box UVs so textures tile at a consistent world size. */
function scaleBoxUVs(geometry, w, h, d, repeats, offset = 0) {
  const uv = geometry.attributes.uv;
  const faces = [
    [d, h], // +X
    [d, h], // -X
    [w, d], // +Y
    [w, d], // -Y
    [w, h], // +Z
    [w, h], // -Z
  ];
  for (let f = 0; f < 6; f++) {
    const [fu, fv] = faces[f];
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      const u = uv.getX(i) * fu * repeats + offset;
      const vv = uv.getY(i) * fv * repeats + offset * 0.7;
      uv.setXY(i, u, vv);
    }
  }
  uv.needsUpdate = true;
  return geometry;
}

/* ------------------------------------------------------------------ */
/* Effects                                                            */
/* ------------------------------------------------------------------ */

class ParticlePool {
  constructor(scene, { count, color, additive, size, gravity = 9 }) {
    this.count = count;
    this.gravity = gravity;
    const geo = new THREE.PlaneGeometry(size, size);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
    this.particles = Array.from({ length: count }, () => ({
      active: false,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      life: 0,
      maxLife: 1,
      size: 1,
    }));
    this.dummy = new THREE.Object3D();
  }

  spawn(pos, vel, life, size = 1) {
    const p = this.particles.find((q) => !q.active);
    if (!p) return;
    p.active = true;
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.life = life;
    p.maxLife = life;
    p.size = size;
  }

  update(dt) {
    let index = 0;
    const cam = this.camera;
    for (const p of this.particles) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.vel.y -= this.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      const t = p.life / p.maxLife;
      this.dummy.position.copy(p.pos);
      if (cam) this.dummy.quaternion.copy(cam.quaternion);
      this.dummy.scale.setScalar(Math.max(0.0001, t) * p.size);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(index++, this.dummy.matrix);
    }
    this.mesh.count = index;
    if (index > 0) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class World {
  constructor(canvas, settings) {
    this.settings = settings;
    this.quality = qualityProfile(settings.graphics);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(settings.fov, 1, 0.06, 420);
    this.camera.rotation.order = 'YXZ';

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.quality.label !== 'LOW',
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Two-pass rendering (world + viewmodel) needs manual clear control.
    this.renderer.autoClear = false;

    this.avatars = new Map();
    this.effects = [];
    this.decals = [];
    this.decalIndex = 0;
    this.maxDecals = this.quality.maxDecals;

    this._buildSky();
    this._buildLights();
    this._buildMap();
    this._buildProps();
    this._buildPools();
    this._buildAvatarAssets();
    this.setQuality(settings.graphics);
    this.resize();
  }

  /* ------------------------------- sky ------------------------------- */
  _buildSky() {
    const size = 512;
    const { canvas, ctx } = makeCanvas(size);
    const g = ctx.createLinearGradient(0, 0, 0, size);
    const sky = MAP.sky;
    g.addColorStop(0, `#${new THREE.Color(sky.top).getHexString()}`);
    g.addColorStop(0.55, `#${new THREE.Color(sky.horizon).getHexString()}`);
    g.addColorStop(1, `#${new THREE.Color(sky.ground).getHexString()}`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);

    // Soft cloud bands.
    for (let i = 0; i < 22; i++) {
      const y = Math.random() * size * 0.5;
      const w = size * (0.2 + Math.random() * 0.5);
      const h = 8 + Math.random() * 26;
      const rg = ctx.createRadialGradient(size * 0.5, y, 0, size * 0.5, y, w);
      rg.addColorStop(0, `rgba(255,255,255,${0.03 + Math.random() * 0.05})`);
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, y - h, size, h * 2);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    this.skyTexture = tex;

    const skyGeo = new THREE.SphereGeometry(320, 32, 20);
    const skyMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, depthWrite: false, fog: false });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.renderOrder = -10;
    this.scene.add(this.skyMesh);

    this.scene.fog = new THREE.Fog(MAP.lighting.fog.color, MAP.lighting.fog.near, this.quality.fogFar);

    // Sun glow billboard.
    const sun = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this._glowTexture(),
        color: 0xfff0cf,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      })
    );
    const sp = MAP.lighting.sunPosition;
    const dir = new THREE.Vector3(sp.x, sp.y, sp.z).normalize();
    sun.position.copy(dir.multiplyScalar(280));
    sun.scale.setScalar(90);
    this.scene.add(sun);
  }

  _glowTexture() {
    if (this._glowTex) return this._glowTex;
    const size = 128;
    const { canvas, ctx } = makeCanvas(size);
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,240,200,0.7)');
    g.addColorStop(0.6, 'rgba(255,200,110,0.18)');
    g.addColorStop(1, 'rgba(255,180,60,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this._glowTex = tex;
    return tex;
  }

  _buildLights() {
    const L = MAP.lighting;
    this.hemi = new THREE.HemisphereLight(L.hemisphereSky, L.hemisphereGround, L.hemisphereIntensity);
    this.scene.add(this.hemi);

    this.ambient = new THREE.AmbientLight(L.ambient, L.ambientIntensity);
    this.scene.add(this.ambient);

    const sun = new THREE.DirectionalLight(0xfff2dc, L.sunIntensity);
    sun.position.set(L.sunPosition.x, L.sunPosition.y, L.sunPosition.z);
    sun.castShadow = this.quality.shadows;
    const s = 52;
    sun.shadow.camera.left = -s;
    sun.shadow.camera.right = s;
    sun.shadow.camera.top = s;
    sun.shadow.camera.bottom = -s;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 220;
    sun.shadow.mapSize.set(this.quality.shadowMapSize, this.quality.shadowMapSize);
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.035;
    sun.target.position.set(0, 0, 0);
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sun = sun;
  }

  /* ------------------------------- map ------------------------------- */
  _buildMap() {
    const byMaterial = new Map();
    const tileSize = this.quality.textures;

    for (const c of MAP.colliders) {
      const geo = new THREE.BoxGeometry(c.w, c.h, c.d);
      const repeats = c.uv ?? 0.5;
      const offset = (Math.abs(c.x * 7.13 + c.z * 3.71) % 1) + (Math.abs(c.y) % 1);
      scaleBoxUVs(geo, c.w, c.h, c.d, repeats, offset);
      geo.translate(c.x, c.y + c.h / 2, c.z);
      if (!byMaterial.has(c.material)) byMaterial.set(c.material, []);
      byMaterial.get(c.material).push(geo);
    }

    this.staticMeshes = [];
    for (const [material, geometries] of byMaterial) {
      const merged = mergeGeometries(geometries, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, surfaceMaterial(material, tileSize));
      mesh.castShadow = material !== 'fence';
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
      this.staticMeshes.push(mesh);
      for (const g of geometries) g.dispose();
    }
  }

  _buildProps() {
    const group = new THREE.Group();
    group.name = 'props';
    this.scene.add(group);

    const emissive = new THREE.MeshBasicMaterial({ color: 0xfff0c4 });
    const metal = surfaceMaterial('metal_dark', this.quality.textures);
    let pointLights = 0;
    const maxPointLights = this.quality.pointLights;

    for (const prop of MAP.props) {
      if (prop.type === 'decal' || prop.type === 'line') {
        const geo = new THREE.PlaneGeometry(prop.w, prop.d);
        const mat = new THREE.MeshBasicMaterial({
          color: prop.color ?? 0x2a2c2e,
          transparent: true,
          opacity: prop.type === 'line' ? 0.55 : 0.5,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(prop.x, 0.012, prop.z);
        group.add(mesh);
      } else if (prop.type === 'ceilingLight') {
        const panel = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 0.4), emissive);
        panel.position.set(prop.x, prop.y, prop.z);
        group.add(panel);
        if (pointLights < maxPointLights) {
          const light = new THREE.PointLight(0xffe7bd, 16, 12, 2);
          light.position.set(prop.x, prop.y - 0.2, prop.z);
          group.add(light);
          pointLights++;
        }
      } else if (prop.type === 'lamp') {
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.24), emissive);
        head.position.set(prop.x, prop.y, prop.z);
        group.add(head);
        if (pointLights < maxPointLights) {
          const light = new THREE.PointLight(0xffe0a8, 12, 14, 2);
          light.position.set(prop.x, prop.y - 0.3, prop.z);
          group.add(light);
          pointLights++;
        }
      } else if (prop.type === 'sign' || prop.type === 'billboard') {
        const tex = makeTextTexture(prop.text || 'KARST', prop.type === 'billboard' ? 512 : 384);
        const mat = new THREE.MeshStandardMaterial({
          map: tex,
          transparent: true,
          roughness: 0.8,
          metalness: 0.05,
          emissive: 0x111111,
        });
        const w = prop.w ?? (prop.type === 'billboard' ? 6 : 3);
        const h = prop.h ?? (prop.type === 'billboard' ? 2 : 0.7);
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
        mesh.position.set(prop.x, prop.y, prop.z);
        if (prop.type === 'billboard') mesh.rotation.y = Math.PI;
        group.add(mesh);
      } else if (prop.type === 'antenna') {
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, prop.h ?? 5, 8), metal);
        mast.position.set(prop.x, prop.y + (prop.h ?? 5) / 2, prop.z);
        mast.castShadow = true;
        group.add(mast);
        for (let i = 0; i < 3; i++) {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(1.4 - i * 0.3, 0.05, 0.05), metal);
          bar.position.set(prop.x, prop.y + 1.4 + i * 1.1, prop.z);
          bar.rotation.y = i * 0.5;
          group.add(bar);
        }
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff5544 }));
        beacon.position.set(prop.x, prop.y + (prop.h ?? 5), prop.z);
        group.add(beacon);
      }
    }

    this.propGroup = group;
  }

  /* ----------------------------- pools ------------------------------ */
  _buildPools() {
    const q = this.quality;
    this.sparks = new ParticlePool(this.scene, {
      count: Math.round(q.particles * 0.55),
      color: 0xffc27a,
      additive: true,
      size: 0.06,
      gravity: 14,
    });
    this.blood = new ParticlePool(this.scene, {
      count: Math.round(q.particles * 0.3),
      color: 0x6e1410,
      additive: false,
      size: 0.08,
      gravity: 12,
    });
    this.dust = new ParticlePool(this.scene, {
      count: Math.round(q.particles * 0.35),
      color: 0xa8a294,
      additive: false,
      size: 0.11,
      gravity: 2.5,
    });
    for (const pool of [this.sparks, this.blood, this.dust]) pool.camera = this.camera;

    // Tracers: a pool of stretched additive boxes.
    const tracerGeo = new THREE.BoxGeometry(0.022, 0.022, 1);
    this.tracers = [];
    for (let i = 0; i < 24; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffd6a0,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const mesh = new THREE.Mesh(tracerGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.tracers.push({ mesh, life: 0, maxLife: 0.07 });
    }

    // World-space muzzle flashes for remote shooters.
    this.flashes = [];
    const flashTex = this._glowTexture();
    for (let i = 0; i < 8; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: flashTex,
          color: 0xffcf8a,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      sprite.visible = false;
      this.scene.add(sprite);
      this.flashes.push({ sprite, life: 0 });
    }

    // Bullet decals.
    const decalTex = bulletHoleTexture();
    this.decalMaterial = new THREE.MeshBasicMaterial({
      map: decalTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      color: 0x2a2a28,
    });
    const decalGeo = new THREE.PlaneGeometry(0.13, 0.13);
    for (let i = 0; i < this.maxDecals; i++) {
      const mesh = new THREE.Mesh(decalGeo, this.decalMaterial);
      mesh.visible = false;
      this.scene.add(mesh);
      this.decals.push(mesh);
    }
  }

  _buildAvatarAssets() {
    this.avatarGeo = new THREE.BoxGeometry(1, 1, 1);
    this.avatarMats = {};
    for (const team of ['blue', 'red']) {
      const tint = new THREE.Color(TEAM_INFO[team]?.color ?? 0x9aa0a4);
      this.avatarMats[team] = {
        cloth: new THREE.MeshStandardMaterial({ color: team === 'blue' ? 0x38444d : 0x453d33, roughness: 0.88, metalness: 0.04 }),
        vest: new THREE.MeshStandardMaterial({ color: 0x2a2f33, roughness: 0.78, metalness: 0.1 }),
        accent: new THREE.MeshStandardMaterial({
          color: tint.clone().multiplyScalar(0.72),
          emissive: tint.clone().multiplyScalar(0.16),
          roughness: 0.55,
          metalness: 0.25,
        }),
        helmet: new THREE.MeshStandardMaterial({ color: 0x2f3539, roughness: 0.45, metalness: 0.35 }),
        skin: new THREE.MeshStandardMaterial({ color: 0xa07a58, roughness: 0.85 }),
        dark: new THREE.MeshStandardMaterial({ color: 0x191d20, roughness: 0.55, metalness: 0.5 }),
      };
    }
  }

  _createAvatar(entity) {
    const mats = this.avatarMats[entity.team] || this.avatarMats.blue;
    const group = new THREE.Group();
    const part = (mat, w, h, d, x, y, z, parent = group) => {
      const mesh = new THREE.Mesh(this.avatarGeo, mat);
      mesh.scale.set(w, h, d);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // Legs pivot at the hip so they can swing.
    const legL = new THREE.Group();
    legL.position.set(-0.13, 0.92, 0);
    group.add(legL);
    part(mats.cloth, 0.17, 0.88, 0.21, 0, -0.44, 0, legL);
    part(mats.dark, 0.19, 0.16, 0.28, 0, -0.86, -0.03, legL);

    const legR = new THREE.Group();
    legR.position.set(0.13, 0.92, 0);
    group.add(legR);
    part(mats.cloth, 0.17, 0.88, 0.21, 0, -0.44, 0, legR);
    part(mats.dark, 0.19, 0.16, 0.28, 0, -0.86, -0.03, legR);

    part(mats.cloth, 0.48, 0.6, 0.3, 0, 1.2, 0);
    part(mats.vest, 0.54, 0.44, 0.36, 0, 1.2, 0);
    part(mats.accent, 0.56, 0.08, 0.37, 0, 1.42, 0);
    part(mats.dark, 0.34, 0.42, 0.16, 0, 1.18, 0.22);

    // Head + helmet with a team band.
    part(mats.skin, 0.2, 0.22, 0.21, 0, 1.64, 0);
    part(mats.helmet, 0.25, 0.14, 0.27, 0, 1.76, 0);
    part(mats.accent, 0.26, 0.05, 0.28, 0, 1.7, 0);

    // Arms hold the weapon forward.
    const armR = new THREE.Group();
    armR.position.set(0.3, 1.4, 0);
    group.add(armR);
    part(mats.cloth, 0.14, 0.44, 0.15, 0, -0.2, -0.08, armR);
    part(mats.dark, 0.13, 0.13, 0.18, 0, -0.4, -0.2, armR);

    const armL = new THREE.Group();
    armL.position.set(-0.3, 1.4, 0);
    group.add(armL);
    part(mats.cloth, 0.14, 0.4, 0.15, 0.12, -0.18, -0.16, armL);
    part(mats.dark, 0.13, 0.13, 0.18, 0.22, -0.34, -0.32, armL);

    // Weapon silhouette: receiver + barrel + magazine.
    const weapon = new THREE.Group();
    weapon.position.set(0.16, 1.3, -0.22);
    group.add(weapon);
    part(mats.dark, 0.09, 0.1, 0.46, 0, 0, -0.12, weapon);
    part(mats.dark, 0.035, 0.035, 0.34, 0, 0.01, -0.48, weapon);
    part(mats.dark, 0.06, 0.16, 0.09, 0, -0.12, -0.02, weapon);
    part(mats.dark, 0.07, 0.12, 0.12, 0, -0.06, 0.16, weapon);

    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.01, -0.68);
    weapon.add(muzzle);

    group.userData = {
      legL,
      legR,
      armL,
      armR,
      weapon,
      muzzle,
      phase: Math.random() * Math.PI * 2,
      deadT: 0,
      team: entity.team,
    };
    this.scene.add(group);
    return group;
  }

  setLocalId(id) {
    this.localId = id;
    if (this.avatars.has(id)) {
      this.scene.remove(this.avatars.get(id));
      this.avatars.delete(id);
    }
  }

  /** Position/animate remote soldiers from interpolated snapshot entities. */
  syncPlayers(entities, dt) {
    const seen = new Set();
    for (const e of entities) {
      if (e.id === this.localId) continue;
      seen.add(e.id);
      let avatar = this.avatars.get(e.id);
      if (!avatar) {
        avatar = this._createAvatar(e);
        this.avatars.set(e.id, avatar);
      }
      const u = avatar.userData;
      avatar.position.set(e.pos.x, e.pos.y, e.pos.z);
      avatar.rotation.y = e.yaw;

      if (!e.alive) {
        u.deadT = Math.min(1, u.deadT + dt * 4);
        avatar.rotation.x = -1.45 * u.deadT;
        avatar.position.y = e.pos.y + 0.18 * u.deadT;
        avatar.rotation.z = 0.2 * u.deadT;
        continue;
      }
      u.deadT = Math.max(0, u.deadT - dt * 4);
      avatar.rotation.x = -1.45 * u.deadT;
      avatar.rotation.z = 0.2 * u.deadT;

      const speed = e.speed || 0;
      u.phase += dt * (2.2 + speed * 1.7);
      const swing = Math.min(0.62, speed * 0.1);
      u.legL.rotation.x = Math.sin(u.phase) * swing;
      u.legR.rotation.x = -Math.sin(u.phase) * swing;
      u.armL.rotation.x = -0.15 + Math.sin(u.phase) * swing * 0.25;
      u.armR.rotation.x = -0.05 - Math.sin(u.phase) * swing * 0.2;
      u.weapon.rotation.x = -e.pitch * 0.55;
      // Crouch: sink the whole model rather than re-rigging the skeleton.
      const crouch = e.height ? Math.max(0, Math.min(0.62, 1.8 - e.height)) : 0;
      avatar.position.y = e.pos.y - crouch;
      u.legL.rotation.z = crouch * 0.9;
      u.legR.rotation.z = -crouch * 0.9;
      u.legL.rotation.x = Math.sin(u.phase) * swing - crouch * 1.1;
      u.legR.rotation.x = -Math.sin(u.phase) * swing - crouch * 1.1;
    }

    for (const [id, avatar] of this.avatars) {
      if (seen.has(id)) continue;
      this.scene.remove(avatar);
      this.avatars.delete(id);
    }
  }

  /* ----------------------------- effects ---------------------------- */
  spawnTracer(from, to, color = 0xffd9a0) {
    const t = this.tracers.find((x) => x.life <= 0) || this.tracers[0];
    const mesh = t.mesh;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.2) return;
    mesh.visible = true;
    mesh.position.set(from.x + dx / 2, from.y + dy / 2, from.z + dz / 2);
    mesh.lookAt(to.x, to.y, to.z);
    mesh.scale.set(1, 1, len);
    mesh.material.color.setHex(color);
    mesh.material.opacity = 0.85;
    t.life = t.maxLife;
  }

  spawnImpact(point, normal, material = 'concrete') {
    const p = new THREE.Vector3(point.x, point.y, point.z);
    const n = new THREE.Vector3(normal?.x || 0, normal?.y || 1, normal?.z || 0).normalize();
    const isFlesh = material.startsWith('flesh');
    const isMetal = material.includes('metal') || material.includes('container') || material === 'barrel';

    if (isFlesh) {
      for (let i = 0; i < 7; i++) {
        const vel = new THREE.Vector3(
          (Math.random() - 0.5) * 2.6,
          Math.random() * 2.4,
          (Math.random() - 0.5) * 2.6
        ).add(n.clone().multiplyScalar(1.6));
        this.blood.spawn(p, vel, 0.35 + Math.random() * 0.35, 0.7 + Math.random() * 0.8);
      }
      return;
    }

    for (let i = 0; i < 6; i++) {
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 3.2,
        Math.random() * 3,
        (Math.random() - 0.5) * 3.2
      ).add(n.clone().multiplyScalar(2));
      this.sparks.spawn(p, vel, 0.18 + Math.random() * 0.25, isMetal ? 1.1 : 0.65);
    }
    for (let i = 0; i < 3; i++) {
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 1.2,
        Math.random() * 0.8,
        (Math.random() - 0.5) * 1.2
      ).add(n.clone().multiplyScalar(0.7));
      this.dust.spawn(p, vel, 0.5 + Math.random() * 0.5, 1.2 + Math.random());
    }

    // Decal against the surface.
    const decal = this.decals[this.decalIndex % this.decals.length];
    this.decalIndex++;
    decal.visible = true;
    decal.position.copy(p).addScaledVector(n, 0.012);
    decal.lookAt(p.clone().add(n));
    const s = 0.7 + Math.random() * 0.7;
    decal.scale.set(s, s, s);
    decal.rotation.z = Math.random() * Math.PI * 2;
  }

  spawnMuzzleFlash(pos, scale = 0.55) {
    const f = this.flashes.find((x) => x.life <= 0) || this.flashes[0];
    f.sprite.visible = true;
    f.sprite.position.set(pos.x, pos.y, pos.z);
    f.sprite.scale.setScalar(scale * (0.85 + Math.random() * 0.4));
    f.sprite.material.opacity = 0.95;
    f.sprite.material.rotation = Math.random() * Math.PI;
    f.life = 0.055;
  }

  updateEffects(dt) {
    for (const pool of [this.sparks, this.blood, this.dust]) pool.update(dt);

    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      const k = Math.max(0, t.life / t.maxLife);
      t.mesh.material.opacity = k * 0.85;
      if (t.life <= 0) t.mesh.visible = false;
    }

    for (const f of this.flashes) {
      if (f.life <= 0) continue;
      f.life -= dt;
      f.sprite.material.opacity = Math.max(0, f.life / 0.055) * 0.95;
      if (f.life <= 0) f.sprite.visible = false;
    }
  }

  /** Avatar muzzle position, for remote shot flashes. */
  muzzlePosition(id) {
    const avatar = this.avatars.get(id);
    if (!avatar) return null;
    const u = avatar.userData;
    const v = new THREE.Vector3();
    u.muzzle.getWorldPosition(v);
    return v;
  }

  /* ----------------------------- settings --------------------------- */
  setQuality(name) {
    this.settings.graphics = name;
    this.quality = qualityProfile(name);
    this.maxDecals = this.quality.maxDecals;
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.sun.castShadow = this.quality.shadows;
    this.sun.shadow.mapSize.set(this.quality.shadowMapSize, this.quality.shadowMapSize);
    if (this.scene.fog) this.scene.fog.far = this.quality.fogFar;
    for (const mesh of this.staticMeshes || []) mesh.receiveShadow = this.quality.shadows;
    // Retune point lights for the new budget.
    let budget = this.quality.pointLights;
    for (const child of this.propGroup?.children || []) {
      if (child.isPointLight) {
        child.visible = budget > 0;
        budget--;
      }
    }
    this.resize();
  }

  setFov(fov) {
    if (Math.abs(this.camera.fov - fov) < 0.01) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const ratio = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatioCap) * (this.settings.renderScale || 1);
    this.renderer.setPixelRatio(Math.max(0.5, ratio));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render() {
    this.renderer.clear(true, true, true);
    this.renderer.render(this.scene, this.camera);
  }

  renderOverlay(scene, camera) {
    this.renderer.clearDepth();
    this.renderer.render(scene, camera);
  }

  setSkyRotation(t) {
    this.skyMesh.rotation.y = t * 0.004;
  }

  dispose() {
    this.renderer.dispose();
  }
}

function bulletHoleTexture() {
  const size = 64;
  const { canvas, ctx } = makeCanvas(size);
  ctx.clearRect(0, 0, size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2.4);
  g.addColorStop(0, 'rgba(8,8,8,1)');
  g.addColorStop(0.35, 'rgba(20,20,18,0.9)');
  g.addColorStop(0.7, 'rgba(60,56,50,0.35)');
  g.addColorStop(1, 'rgba(80,76,70,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();
  // Cracks.
  ctx.strokeStyle = 'rgba(30,28,24,0.6)';
  for (let i = 0; i < 6; i++) {
    const a = Math.random() * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(size / 2, size / 2);
    ctx.lineTo(size / 2 + Math.cos(a) * (10 + Math.random() * 16), size / 2 + Math.sin(a) * (10 + Math.random() * 16));
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeTextTexture(text, size = 512) {
  const { canvas, ctx } = makeCanvas(size);
  ctx.fillStyle = 'rgba(12,14,16,0.9)';
  ctx.fillRect(0, 0, size, size * 0.28);
  ctx.strokeStyle = 'rgba(255,182,72,0.8)';
  ctx.lineWidth = 4;
  ctx.strokeRect(6, 6, size - 12, size * 0.28 - 12);
  ctx.fillStyle = '#ffb648';
  ctx.font = `bold ${Math.round(size * 0.075)}px ui-monospace, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, size / 2, size * 0.14, size - 40);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
