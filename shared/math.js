/**
 * Small, allocation-light math helpers shared by client and server.
 * Vectors are plain {x, y, z} objects so they serialise directly to JSON.
 */

export const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z });

export function vcopy(a) {
  return { x: a.x, y: a.y, z: a.z };
}

export function vset(out, x, y, z) {
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function vadd(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vsub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vscale(a, s) {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function vdot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vcross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function vlen(a) {
  return Math.hypot(a.x, a.y, a.z);
}

export function vdist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function vnorm(a) {
  const l = vlen(a);
  return l > 1e-9 ? { x: a.x / l, y: a.y / l, z: a.z / l } : { x: 0, y: 0, z: 0 };
}

export function vlerp(a, b, t) {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

/** Wrap an angle in radians to (-PI, PI]. */
export function wrapAngle(a) {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r <= -Math.PI) r += Math.PI * 2;
  return r;
}

/** Shortest signed difference from `a` to `b`. */
export function angleDelta(a, b) {
  return wrapAngle(b - a);
}

/** Damped approach towards a target angle, taking the shortest path. */
export function angleDamp(current, target, lambda, dt) {
  const d = angleDelta(current, target);
  return wrapAngle(current + d * (1 - Math.exp(-lambda * dt)));
}

/**
 * Deterministic, seeded PRNG (mulberry32). Used for spread patterns so that
 * server and client can reason about the same shot sequence without sharing
 * live RNG state.
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hash two integers into a 32-bit seed. */
export function hash2(a, b) {
  let h = (a | 0) * 374761393 + (b | 0) * 668265263;
  h = (h ^ (h >>> 13)) * 1274126177;
  return (h ^ (h >>> 16)) >>> 0;
}

/** Convert yaw/pitch (radians) to a unit forward vector. Yaw 0 looks down -Z. */
export function anglesToForward(yaw, pitch) {
  const cp = Math.cos(pitch);
  return {
    x: -Math.sin(yaw) * cp,
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * cp,
  };
}

/** Convert an angle pair to an orthonormal basis: forward, right, up. */
export function anglesToBasis(yaw, pitch) {
  const forward = anglesToForward(yaw, pitch);
  const right = { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
  const up = vcross(right, forward);
  return { forward, right, up };
}

/** Yaw/pitch that point from `origin` towards `target`. */
export function lookAngles(origin, target) {
  const d = vsub(target, origin);
  const yaw = Math.atan2(-d.x, -d.z);
  const pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
  return { yaw, pitch };
}
