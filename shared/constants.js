/**
 * PROJECT FRONTLINE - shared tuning constants.
 *
 * This module is imported by BOTH the authoritative server and the browser
 * client. Anything that affects simulation (movement, weapon timing, match
 * rules) lives here or in a sibling shared module, never in client-only code.
 *
 * Units: metres, seconds, degrees (converted at the edges). Y is up.
 */

export const NET = Object.freeze({
  /** Simulation frequency of the authoritative server. */
  TICK_HZ: 60,
  /** Fixed client prediction / input frequency. Must equal TICK_HZ. */
  INPUT_HZ: 60,
  /** Snapshot broadcast frequency. */
  SNAPSHOT_HZ: 20,
  /** Client render delay for remote entities (two snapshots + jitter). */
  INTERP_MS: 100,
  /** Hard cap on server rewind used for lag compensation. */
  MAX_LAG_COMP_MS: 250,
  /** How much movement history the server keeps for lag compensation. */
  HISTORY_MS: 1000,
  /** Maximum inputs replayed in a single client reconciliation pass. */
  MAX_REPLAY_INPUTS: 240,
  /** Inputs older than this are dropped from the client buffer. */
  INPUT_TIMEOUT_MS: 3000,
  /** Snapshot batches retained on the client for interpolation. */
  SNAPSHOT_BUFFER: 32,
  /** A client is considered timed out after this long without a message. */
  TIMEOUT_MS: 12000,
  /** Maximum accepted spread between client-reported and server aim sample. */
  MAX_FIRE_RATE_TOLERANCE: 1.08,
});

export const PLAYER = Object.freeze({
  RADIUS: 0.36,
  STAND_HEIGHT: 1.8,
  CROUCH_HEIGHT: 1.16,
  /** Eye position measured from the feet. */
  EYE_STAND: 1.62,
  EYE_CROUCH: 1.0,
  STEP_HEIGHT: 0.46,
  MAX_HEALTH: 100,
  MAX_ARMOUR: 0,
  /** Ground movement speeds (m/s). */
  WALK_SPEED: 4.4,
  SPRINT_SPEED: 6.7,
  CROUCH_SPEED: 2.3,
  ADS_SPEED: 2.9,
  SLIDE_SPEED: 7.6,
  SLIDE_DURATION: 0.55,
  SLIDE_COOLDOWN: 1.1,
  /** Acceleration model (Quake-style, predictable and snappy). */
  GROUND_ACCEL: 60,
  AIR_ACCEL: 14,
  FRICTION: 9.5,
  STOP_SPEED: 1.6,
  GRAVITY: 19.5,
  JUMP_VELOCITY: 5.5,
  JUMP_COOLDOWN: 0.18,
  /** Camera dynamics. */
  CROUCH_LERP: 9.0,
  /** Fall damage threshold / scaling (feet per second). */
  FALL_DAMAGE_SPEED: 11.5,
  FALL_DAMAGE_SCALE: 9.0,
  /** Networked animation thresholds. */
  SPRINT_ANIM_SPEED: 6.2,
  RESPAWN_INVULN: 0.0,
});

export const MATCH = Object.freeze({
  MODE: 'tdm',
  TEAM_SIZE: 3,
  SCORE_LIMIT: 30,
  DURATION: 360,
  RESPAWN_DELAY: 3.0,
  /** Bots keep the lobby populated so a single player can exercise TDM. */
  BOTS_ENABLED: true,
  BOT_DIFFICULTY: 'normal',
  /** Seconds before a finished match rolls into a fresh one. */
  ROUND_RESTART: 14,
  /** Grace period at match start with no damage. */
  WARMUP: 10,
  SPAWN_PROTECTION: 2.5,
});

export const PHYSICS = Object.freeze({
  /** Spatial hash cell size used by the collision world. */
  CELL_SIZE: 5,
  /** Skin width to avoid fighting coplanar surfaces. */
  EPSILON: 1e-4,
  MAX_SUBSTEP_DISTANCE: 0.25,
});

export const TEAMS = Object.freeze(['blue', 'red']);

export const TEAM_INFO = Object.freeze({
  blue: { name: 'TASK FORCE HALDEN', short: 'HALDEN', color: 0x5fb2ff, tint: '#5fb2ff' },
  red: { name: 'VARKAAN LEGION', short: 'VARKAAN', color: 0xff6a5f, tint: '#ff6a5f' },
});

/** Bit flags packed into the movement input word. */
export const INPUT_FLAGS = Object.freeze({
  JUMP: 1 << 0,
  CROUCH: 1 << 1,
  SPRINT: 1 << 2,
  ADS: 1 << 3,
  FIRE: 1 << 4,
});

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

/** Smooth exponential approach that is frame-rate independent. */
export const damp = (current, target, lambda, dt) =>
  lerp(current, target, 1 - Math.exp(-lambda * dt));
