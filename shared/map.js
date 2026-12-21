/**
 * PROJECT FRONTLINE - "KARST TRAINING FACILITY" (first prototype map).
 *
 * Everything is described as axis-aligned boxes so that one data set drives
 *   - the renderer (merged static geometry),
 *   - the shared collision world (movement + hitscan),
 *   - the server's spawn and cover logic,
 *   - the AI's patrol and cover points.
 *
 * This is an original layout authored for PROJECT FRONTLINE. It is not based on
 * any existing commercial map.
 *
 * Coordinate system: metres, +X east, +Z south, +Y up. Map spans 80 x 80 m.
 */

const colliders = [];
const props = [];

function addBox(def) {
  const entry = {
    x: def.x,
    y: def.y ?? 0,
    z: def.z,
    w: def.w,
    h: def.h,
    d: def.d,
    material: def.material || 'concrete',
    kind: def.kind || 'solid',
    blockShots: def.blockShots !== false,
    uv: def.uv ?? 0.5,
    tint: def.tint ?? null,
    tag: def.tag ?? null,
  };
  colliders.push(entry);
  return entry;
}

function prop(def) {
  props.push(def);
  return def;
}

/** Horizontal wall segment between two points (axis aligned). */
function wall(x1, z1, x2, z2, { h = 4, thickness = 0.5, material = 'concrete', y = 0, blockShots = true } = {}) {
  const w = Math.abs(x2 - x1) || thickness;
  const d = Math.abs(z2 - z1) || thickness;
  return addBox({
    x: (x1 + x2) / 2,
    y,
    z: (z1 + z2) / 2,
    w,
    h,
    d,
    material,
    blockShots,
  });
}

// ---------------------------------------------------------------------------
// Ground + perimeter
// ---------------------------------------------------------------------------
addBox({ x: 0, y: -1, z: 0, w: 84, h: 1, d: 84, material: 'asphalt', uv: 0.12 });

wall(-40, -40, 40, -40, { h: 4.5, thickness: 0.8, material: 'concrete_weathered' }); // north
wall(-40, 40, 40, 40, { h: 4.5, thickness: 0.8, material: 'concrete_weathered' }); // south
wall(-40, -40, -40, 40, { h: 4.5, thickness: 0.8, material: 'concrete_weathered' }); // west
wall(40, -40, 40, 40, { h: 4.5, thickness: 0.8, material: 'concrete_weathered' }); // east

// Concourse / painted markings (visual only).
prop({ type: 'decal', x: 0, z: 18, w: 30, d: 9, color: 0x2a2c2e, kind: 'asphalt_patch' });
prop({ type: 'decal', x: 0, z: -18, w: 26, d: 8, color: 0x2a2c2e, kind: 'asphalt_patch' });
prop({ type: 'line', x: -14, z: 14, w: 28, d: 0.18, color: 0xd8d3b8 });
prop({ type: 'line', x: 0, z: 14.8, w: 28, d: 0.18, color: 0xd8d3b8 });

// ---------------------------------------------------------------------------
// SIGNAL HOUSE - the central two-room comms building
// ---------------------------------------------------------------------------
const B = { minX: -10, maxX: 10, minZ: -8, maxZ: 8, h: 4.4, t: 0.55 };

// West wall (solid)
wall(B.minX, B.minZ, B.minX, B.maxZ, { h: B.h, thickness: B.t });
// East wall with a doorway at z = 2.0 .. 4.2
wall(B.maxX, B.minZ, B.maxX, 2.0, { h: B.h, thickness: B.t });
wall(B.maxX, 4.2, B.maxX, B.maxZ, { h: B.h, thickness: B.t });
// North wall with a doorway at x = -2.2 .. 0.4
wall(B.minX, B.minZ, -2.2, B.minZ, { h: B.h, thickness: B.t });
wall(0.4, B.minZ, B.maxX, B.minZ, { h: B.h, thickness: B.t });
// South wall with a doorway at x = 1.8 .. 4.2
wall(B.minX, B.maxZ, 1.8, B.maxZ, { h: B.h, thickness: B.t });
wall(4.2, B.maxZ, B.maxX, B.maxZ, { h: B.h, thickness: B.t });

// Interior partition: secure comms room in the south-east quadrant.
wall(2.0, 0, 10, 0, { h: 3.5, thickness: 0.35, material: 'plaster' });
// Doorway into the secure room from the main hall.
addBox({ x: 2.0, y: 0, z: 0, w: 0.35, h: 3.5, d: 0.35, material: 'plaster' });

// Roof + parapet. Roof blocks shots from above, which makes the watchtower
// sightline a real tactical decision rather than a free killbox.
addBox({ x: 0, y: B.h, z: 0, w: 20.4, h: 0.4, d: 16.4, material: 'metal_roof', uv: 0.08 });
addBox({ x: 0, y: B.h + 0.4, z: -8, w: 20.4, h: 0.5, d: 0.35, material: 'concrete_weathered' });
addBox({ x: 0, y: B.h + 0.4, z: 8, w: 20.4, h: 0.5, d: 0.35, material: 'concrete_weathered' });

// Interior furniture / server racks (cover inside the building).
addBox({ x: 7.4, y: 0, z: -6.2, w: 1.0, h: 2.1, d: 3.4, material: 'metal_dark', tag: 'rack' });
addBox({ x: 7.4, y: 0, z: -2.6, w: 1.0, h: 2.1, d: 2.0, material: 'metal_dark', tag: 'rack' });
addBox({ x: 4.2, y: 0, z: 3.4, w: 2.6, h: 0.85, d: 1.1, material: 'wood', tag: 'desk' });
addBox({ x: -6.4, y: 0, z: 5.2, w: 3.2, h: 0.9, d: 1.0, material: 'wood', tag: 'desk' });
addBox({ x: -8.4, y: 0, z: -5.8, w: 1.2, h: 1.5, d: 1.2, material: 'wood', tag: 'crate' });
addBox({ x: -8.4, y: 1.5, z: -5.8, w: 1.1, h: 0.55, d: 1.0, material: 'wood', tag: 'crate' });

prop({ type: 'ceilingLight', x: -5, y: B.h - 0.25, z: 0 });
prop({ type: 'ceilingLight', x: 6, y: 3.25, z: 4.5 });
prop({ type: 'ceilingLight', x: -3, y: B.h - 0.25, z: -5 });
prop({ type: 'antenna', x: 6, y: B.h + 0.4, z: -5, h: 5.2 });
prop({ type: 'sign', x: 0, y: 3.1, z: 8.32, text: 'SIGNAL HOUSE 04', w: 3.2, h: 0.65 });

// ---------------------------------------------------------------------------
// Watchtower (south-west) - stairs are made of 0.3 m steps, climbed by the
// shared step-up rule, so no special-case ramp collision is needed.
// ---------------------------------------------------------------------------
const TOWER = { x: -25, z: 22, platformY: 4.2, size: 5.0 };
addBox({
  x: TOWER.x,
  y: TOWER.platformY - 0.2,
  z: TOWER.z,
  w: TOWER.size,
  h: 0.35,
  d: TOWER.size,
  material: 'metal_grating',
  uv: 0.4,
});
for (const [dx, dz] of [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
]) {
  addBox({
    x: TOWER.x + dx * (TOWER.size / 2 - 0.25),
    y: 0,
    z: TOWER.z + dz * (TOWER.size / 2 - 0.25),
    w: 0.3,
    h: TOWER.platformY,
    d: 0.3,
    material: 'metal_dark',
  });
}
// Railings (leave the south edge open for the stair entrance).
addBox({ x: TOWER.x, y: TOWER.platformY + 0.15, z: TOWER.z - 2.4, w: TOWER.size, h: 1.0, d: 0.12, material: 'metal_dark', blockShots: false });
addBox({ x: TOWER.x - 2.4, y: TOWER.platformY + 0.15, z: TOWER.z, w: 0.12, h: 1.0, d: TOWER.size, material: 'metal_dark', blockShots: false });
addBox({ x: TOWER.x + 2.4, y: TOWER.platformY + 0.15, z: TOWER.z, w: 0.12, h: 1.0, d: TOWER.size, material: 'metal_dark', blockShots: false });

const STEPS = 14;
const RISE = 0.3;
const TREAD = 0.42;
for (let i = 0; i < STEPS; i++) {
  addBox({
    x: TOWER.x,
    y: 0,
    z: 30.0 - i * TREAD,
    w: 1.7,
    h: (i + 1) * RISE,
    d: TREAD + 0.02,
    material: 'metal_grating',
    blockShots: false,
  });
}

// ---------------------------------------------------------------------------
// Container yards - lanes, hard cover and verticality
// ---------------------------------------------------------------------------
const CONTAINER = { long: 6.05, short: 2.45, h: 2.6 };

function container(x, z, { axis = 'x', y = 0, material = 'container_rust', stackedOn = null } = {}) {
  const w = axis === 'x' ? CONTAINER.long : CONTAINER.short;
  const d = axis === 'x' ? CONTAINER.short : CONTAINER.long;
  addBox({ x, y, z, w, h: CONTAINER.h, d, material, uv: 0.35, tag: 'container' });
  if (stackedOn !== null) {
    // Stacked container inherits the base footprint.
    addBox({ x, y: stackedOn, z, w, h: CONTAINER.h, d, material, uv: 0.35, tag: 'container' });
  }
}

// North-east yard.
container(22, -24, { axis: 'x', material: 'container_rust' });
container(22, -20.4, { axis: 'x', material: 'container_blue' });
container(23.5, -27.5, { axis: 'z', material: 'container_green' });
container(29.5, -23, { axis: 'z', material: 'container_rust' });
container(33.5, -33, { axis: 'x', material: 'container_blue' });
// A single high stack creates a landmark and a risky overwatch spot.
container(35, -16, { axis: 'x', material: 'container_green', stackedOn: CONTAINER.h });

// West yard.
container(-30, -12, { axis: 'z', material: 'container_rust' });
container(-25.5, -6, { axis: 'x', material: 'container_blue' });
container(-33, -18.5, { axis: 'x', material: 'container_green' });
container(-21, -15.5, { axis: 'z', material: 'container_rust' });

// ---------------------------------------------------------------------------
// Concrete cover network
// ---------------------------------------------------------------------------
const jersey = (x, z, rot = 0) =>
  addBox({
    x,
    y: 0,
    z,
    w: rot ? 0.65 : 3.2,
    h: 1.15,
    d: rot ? 3.2 : 0.65,
    material: 'concrete_barrier',
    tag: 'cover',
  });

jersey(-6, 13.2);
jersey(3.5, 13.6, 1);
jersey(9, 12.4);
jersey(-14, 6, 1);
jersey(15.5, 5.5, 1);
jersey(-7, -12.5);
jersey(2.5, -13.5, 1);
jersey(13, -12);
jersey(-17, 16, 1);
jersey(18.5, 15.5);
jersey(-20, 2.5);
jersey(24, 2.8, 1);
jersey(-12, -24);
jersey(-6.5, -26.5, 1);
jersey(6, -27.5);
jersey(12.5, -24.5, 1);

// HESCO / sandbag walls (lower, jumpable from a crouch-slide).
const sandbags = (x, z, len, rot = 0) =>
  addBox({
    x,
    y: 0,
    z,
    w: rot ? 1.0 : len,
    h: 1.05,
    d: rot ? len : 1.0,
    material: 'sandbag',
    tag: 'cover',
  });

sandbags(-10.5, 27.2, 4.4);
sandbags(-1.5, 27.2, 4.4);
sandbags(8.0, 27.2, 4.4);
sandbags(15.5, 10, 5, 1);
sandbags(15.5, 20, 5, 1);
sandbags(-22, 10.5, 4.6, 1);

// Crates and barrels (visual variety + jump puzzles).
const crate = (x, z, size = 1.2, y = 0, material = 'wood') =>
  addBox({ x, y, z, w: size, h: size * 0.75, d: size, material, tag: 'crate' });

crate(-15.5, -2.5, 1.4);
crate(-15.5, -3.9, 1.2);
crate(-14.3, -3.2, 1.0);
crate(13.5, 20.5, 1.3);
crate(14.7, 21.2, 1.1);
crate(13.9, 20.8, 1.0, 0.975);
crate(-19, 20.5, 1.2);
crate(24, -8, 1.4);
crate(24, -9.4, 1.2);
crate(25.2, -8.6, 1.0, 0, 'metal_dark');

for (const [x, z] of [
  [-12.5, 1.5],
  [-11.9, 2.6],
  [17.5, -2],
  [18.1, -3.2],
  [30, 8],
  [-27, 30],
  [6.5, 22.5],
  [-4.5, 22],
]) {
  addBox({ x, y: 0, z, w: 0.62, h: 0.92, d: 0.62, material: 'barrel', tag: 'barrel', blockShots: true });
}

// Perimeter / lane fences (chain link blocks movement, not bullets).
wall(11.2, -34, 11.2, -18, { h: 2.4, thickness: 0.12, material: 'fence', blockShots: false });
wall(-11.2, -34, -11.2, -22, { h: 2.4, thickness: 0.12, material: 'fence', blockShots: false });
wall(-37, -8, -37, 6, { h: 2.6, thickness: 0.14, material: 'fence', blockShots: false });
wall(36.5, 12, 36.5, 26, { h: 2.6, thickness: 0.14, material: 'fence', blockShots: false });

// ---------------------------------------------------------------------------
// Firing range (south) - target stands and impact berm
// ---------------------------------------------------------------------------
addBox({ x: 0, y: 0, z: 35.6, w: 30, h: 2.6, d: 2.4, material: 'dirt', tag: 'berm' });
for (let i = 0; i < 4; i++) {
  const x = -9 + i * 6;
  addBox({ x, y: 0, z: 32.5, w: 0.16, h: 1.5, d: 0.16, material: 'wood', blockShots: false });
  addBox({ x, y: 1.25, z: 32.5, w: 0.7, h: 0.9, d: 0.06, material: 'target', tag: 'target' });
}
prop({ type: 'sign', x: 0, y: 2.4, z: 34.2, text: 'RANGE 7  //  LIVE FIRE', w: 5.2, h: 0.8 });

// Range lane markers.
for (const z of [22, 26, 30]) prop({ type: 'line', x: 0, z, w: 26, d: 0.12, color: 0xc9c2a4 });

// ---------------------------------------------------------------------------
// Lampposts and clutter (visual anchors, small colliders)
// ---------------------------------------------------------------------------
for (const [x, z] of [
  [-16, 18],
  [16, -18],
  [-16, -20],
  [20, 18],
  [0, 30],
]) {
  addBox({ x, y: 0, z, w: 0.22, h: 5.2, d: 0.22, material: 'metal_dark', blockShots: false });
  prop({ type: 'lamp', x, y: 5.15, z });
}

prop({ type: 'billboard', x: -35, y: 3.4, z: 35, text: 'KARST // 04' });
prop({ type: 'crateStack', x: 33, y: 0, z: 33 });

// ---------------------------------------------------------------------------
// Spawns, cover and patrol data
// ---------------------------------------------------------------------------
const spawns = {
  blue: [
    { x: -33, z: -32, yaw: 0.8 },
    { x: -27, z: -35, yaw: 0.4 },
    { x: -36, z: -25, yaw: 1.2 },
    { x: -22, z: -31, yaw: 0.2 },
    { x: -30, z: -22, yaw: 1.6 },
  ],
  red: [
    { x: 31, z: 31, yaw: -2.4 },
    { x: 25, z: 34, yaw: -2.8 },
    { x: 35, z: 24, yaw: -2.0 },
    { x: 19, z: 31, yaw: -2.6 },
    { x: 28, z: 20, yaw: -3.0 },
  ],
};

/** Hand-authored patrol loop, roughly a figure-eight through the map. */
const patrol = [
  { x: -6, z: -16 },
  { x: 6, z: -18 },
  { x: 16, z: -26 },
  { x: 24, z: -14 },
  { x: 16, z: -4 },
  { x: 13, z: 6 },
  { x: 14, z: 18 },
  { x: 6, z: 24 },
  { x: -6, z: 22 },
  { x: -14, z: 14 },
  { x: -22, z: 6 },
  { x: -18, z: -6 },
  { x: -12, z: -14 },
];

/** Cover positions: points just outside low-to-mid obstacles. */
const cover = [];
for (const box of colliders) {
  if (!box.tag || !['cover', 'container', 'crate', 'barrel', 'berm', 'rack'].includes(box.tag)) continue;
  if (box.h < 0.8 || box.h > 3.0) continue;
  const inset = 0.75;
  const candidates = [
    { x: box.x, z: box.z - box.d / 2 - inset },
    { x: box.x, z: box.z + box.d / 2 + inset },
    { x: box.x - box.w / 2 - inset, z: box.z },
    { x: box.x + box.w / 2 + inset, z: box.z },
  ];
  for (const c of candidates) {
    if (Math.abs(c.x) > 37 || Math.abs(c.z) > 37) continue;
    cover.push({ x: c.x, z: c.z, height: box.h });
  }
}

export const MAP = Object.freeze({
  id: 'karst_training_facility',
  name: 'KARST TRAINING FACILITY',
  subtitle: 'SECTOR 04 // LIVE FIRE COMPLEX',
  bounds: { minX: -39.4, maxX: 39.4, minZ: -39.4, maxZ: 39.4 },
  colliders,
  props,
  spawns,
  patrol,
  cover,
  sky: { top: 0x3d4a52, horizon: 0x9aa3a1, ground: 0x3a3a36, sun: 0xfff0d0 },
  lighting: {
    sunPosition: { x: -60, y: 70, z: -40 },
    sunIntensity: 2.6,
    ambient: 0x7f8a93,
    ambientIntensity: 0.55,
    hemisphereSky: 0x9fb2c0,
    hemisphereGround: 0x3b3a33,
    hemisphereIntensity: 0.65,
    fog: { color: 0x8b979b, near: 45, far: 165 },
  },
});

export default MAP;
