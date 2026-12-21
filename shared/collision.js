/**
 * PROJECT FRONTLINE - collision world.
 *
 * The level is described as a list of axis-aligned boxes (the same boxes the
 * renderer draws). This module provides:
 *   - a uniform spatial hash for broad-phase queries,
 *   - circle-vs-AABB horizontal resolution,
 *   - ray-vs-AABB for hitscan and line-of-sight checks.
 *
 * Keeping collision in shared code is what makes client prediction authoritative
 * -compatible: both sides must agree on where walls are and what blocks a shot.
 */

import { PHYSICS } from './constants.js';

const EPS = PHYSICS.EPSILON;

/** Normalise a collider definition: centre + size -> min/max bounds. */
export function makeBox(def) {
  const hx = (def.w ?? def.size?.[0] ?? 1) * 0.5;
  const hy = (def.h ?? def.size?.[1] ?? 1) * 0.5;
  const hz = (def.d ?? def.size?.[2] ?? 1) * 0.5;
  return {
    id: def.id,
    cx: def.x,
    cy: (def.y ?? 0) + hy,
    cz: def.z,
    hx,
    hy,
    hz,
    minX: def.x - hx,
    maxX: def.x + hx,
    minY: (def.y ?? 0),
    maxY: (def.y ?? 0) + hy * 2,
    minZ: def.z - hz,
    maxZ: def.z + hz,
    material: def.material || def.mat || 'concrete',
    /** 'solid' blocks movement and shots; 'decor' is ignored by physics. */
    kind: def.kind || 'solid',
    /** Optional: blocks movement but not bullets (e.g. low sandbags). */
    blockShots: def.blockShots !== false,
  };
}

export class CollisionWorld {
  /**
   * @param {Array} defs raw collider definitions from the map
   * @param {number} cell spatial hash cell size
   */
  constructor(defs, cell = PHYSICS.CELL_SIZE) {
    this.cell = cell;
    this.boxes = [];
    this.grid = new Map();
    this.rayBoxes = [];
    for (const def of defs) {
      const box = makeBox(def);
      if (box.kind === 'decor') continue;
      box.index = this.boxes.length;
      this.boxes.push(box);
      if (box.blockShots) this.rayBoxes.push(box);
      this._insert(box);
    }
  }

  _key(ix, iz) {
    return ix * 73856093 ^ iz * 19349663;
  }

  _insert(box) {
    const c = this.cell;
    const x0 = Math.floor(box.minX / c);
    const x1 = Math.floor(box.maxX / c);
    const z0 = Math.floor(box.minZ / c);
    const z1 = Math.floor(box.maxZ / c);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const key = this._key(ix, iz);
        let bucket = this.grid.get(key);
        if (!bucket) {
          bucket = [];
          this.grid.set(key, bucket);
        }
        bucket.push(box);
      }
    }
  }

  /** Broad-phase: all boxes whose cells overlap the XZ rectangle. */
  query(minX, minZ, maxX, maxZ, out = []) {
    out.length = 0;
    const c = this.cell;
    const x0 = Math.floor(minX / c);
    const x1 = Math.floor(maxX / c);
    const z0 = Math.floor(minZ / c);
    const z1 = Math.floor(maxZ / c);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const bucket = this.grid.get(this._key(ix, iz));
        if (!bucket) continue;
        for (const box of bucket) {
          if (!out.includes(box)) out.push(box);
        }
      }
    }
    return out;
  }

  /** All boxes overlapping a vertical cylinder, used for spawn checks. */
  overlapsCylinder(pos, radius, height) {
    const scratch = [];
    const boxes = this.query(pos.x - radius, pos.z - radius, pos.x + radius, pos.z + radius, scratch);
    for (const box of boxes) {
      if (box.maxY <= pos.y + EPS || box.minY >= pos.y + height - EPS) continue;
      const nx = Math.max(box.minX, Math.min(pos.x, box.maxX));
      const nz = Math.max(box.minZ, Math.min(pos.z, box.maxZ));
      if ((nx - pos.x) ** 2 + (nz - pos.z) ** 2 < radius * radius) return box;
    }
    return null;
  }

  /**
   * Highest walkable surface under the player's footprint, no higher than
   * `maxY`. Used for ground snapping and spawn height resolution.
   */
  supportHeight(x, z, radius, maxY) {
    let best = 0; // world floor at y = 0
    const scratch = [];
    const boxes = this.query(x - radius, z - radius, x + radius, z + radius, scratch);
    for (const box of boxes) {
      if (box.maxY > maxY + EPS) continue;
      const nx = Math.max(box.minX, Math.min(x, box.maxX));
      const nz = Math.max(box.minZ, Math.min(z, box.maxZ));
      if ((nx - x) ** 2 + (nz - z) ** 2 < radius * radius) {
        if (box.maxY > best) best = box.maxY;
      }
    }
    return best;
  }

  /** Like supportHeight, but also reports the surface material (footsteps). */
  supportInfo(x, z, radius, maxY = 100) {
    let best = { height: 0, material: 'asphalt' };
    const scratch = [];
    const boxes = this.query(x - radius, z - radius, x + radius, z + radius, scratch);
    for (const box of boxes) {
      if (box.maxY > maxY + EPS) continue;
      const nx = Math.max(box.minX, Math.min(x, box.maxX));
      const nz = Math.max(box.minZ, Math.min(z, box.maxZ));
      if ((nx - x) ** 2 + (nz - z) ** 2 < radius * radius) {
        if (box.maxY >= best.height - EPS) best = { height: box.maxY, material: box.material };
      }
    }
    return best;
  }

  /**
   * Ray cast against level geometry.
   * @returns {{distance:number, point:{x,y,z}, normal:{x,y,z}, material:string}|null}
   */
  raycast(origin, dir, maxDistance = 500) {
    let bestT = maxDistance;
    let bestBox = null;
    let bestNormal = null;
    for (let i = 0; i < this.rayBoxes.length; i++) {
      const box = this.rayBoxes[i];
      const hit = rayBox(origin, dir, box, bestT);
      if (hit) {
        bestT = hit.t;
        bestBox = box;
        bestNormal = hit.normal;
      }
    }
    if (!bestBox) return null;
    return {
      distance: bestT,
      point: {
        x: origin.x + dir.x * bestT,
        y: origin.y + dir.y * bestT,
        z: origin.z + dir.z * bestT,
      },
      normal: bestNormal,
      material: bestBox.material,
      box: bestBox,
    };
  }

  /** True when nothing blocks the segment a->b. */
  isVisible(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-6) return true;
    const dir = { x: dx / dist, y: dy / dist, z: dz / dist };
    const hit = this.raycast(a, dir, dist - 0.02);
    return !hit;
  }
}

/** Slab test against one box. Returns {t, normal} for the nearest entry. */
export function rayBox(origin, dir, box, maxT = Infinity) {
  let tmin = 0;
  let tmax = maxT;
  let normalAxis = -1;
  let normalSign = 0;

  // X
  if (Math.abs(dir.x) < 1e-9) {
    if (origin.x < box.minX || origin.x > box.maxX) return null;
  } else {
    const inv = 1 / dir.x;
    let t1 = (box.minX - origin.x) * inv;
    let t2 = (box.maxX - origin.x) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      normalAxis = 0;
      normalSign = sign;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  // Y
  if (Math.abs(dir.y) < 1e-9) {
    if (origin.y < box.minY || origin.y > box.maxY) return null;
  } else {
    const inv = 1 / dir.y;
    let t1 = (box.minY - origin.y) * inv;
    let t2 = (box.maxY - origin.y) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      normalAxis = 1;
      normalSign = sign;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  // Z
  if (Math.abs(dir.z) < 1e-9) {
    if (origin.z < box.minZ || origin.z > box.maxZ) return null;
  } else {
    const inv = 1 / dir.z;
    let t1 = (box.minZ - origin.z) * inv;
    let t2 = (box.maxZ - origin.z) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      normalAxis = 2;
      normalSign = sign;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  if (normalAxis < 0) return null; // origin inside the box
  const normal = { x: 0, y: 0, z: 0 };
  if (normalAxis === 0) normal.x = normalSign;
  else if (normalAxis === 1) normal.y = normalSign;
  else normal.z = normalSign;
  return { t: tmin, normal };
}

/**
 * Ray against a vertical capsule approximated as a cylinder plus the top/bottom
 * caps as spheres. Used for player hit detection (and the head/limb zones).
 */
export function rayCylinder(origin, dir, base, radius, height, maxT = Infinity) {
  // Infinite cylinder in XZ, then clip against the Y span.
  const ox = origin.x - base.x;
  const oz = origin.z - base.z;
  const a = dir.x * dir.x + dir.z * dir.z;
  if (a < 1e-9) return null;
  const b = 2 * (ox * dir.x + oz * dir.z);
  const c = ox * ox + oz * oz - radius * radius;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  let t = (-b - sq) / (2 * a);
  if (t < 0) t = (-b + sq) / (2 * a);
  if (t < 0 || t > maxT) return null;
  const y = origin.y + dir.y * t;
  if (y < base.y || y > base.y + height) return null;
  return { t };
}
