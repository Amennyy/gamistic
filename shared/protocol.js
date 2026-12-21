/**
 * PROJECT FRONTLINE - wire protocol (v1).
 *
 * JSON over WebSocket. Human readable on purpose: the prototype's bottleneck is
 * developer time, and 6 players x 20 Hz of JSON is well under 40 KB/s. The
 * message shapes are versioned so a binary/bit-packed encoder can be dropped in
 * later without touching gameplay code (see docs/NETWORKING.md "Bandwidth").
 */

export const PROTOCOL_VERSION = 1;

export const C2S = Object.freeze({
  JOIN: 'join',
  INPUT: 'input',
  FIRE: 'fire',
  RELOAD: 'reload',
  SWITCH: 'switch',
  PING: 'ping',
  SET_TEAM: 'team',
  SET_LOADOUT: 'loadout',
  READY: 'ready',
});

export const S2C = Object.freeze({
  WELCOME: 'welcome',
  SNAPSHOT: 'snap',
  SHOT: 'shot',
  DAMAGE: 'damage',
  KILL: 'kill',
  RESPAWN: 'respawn',
  MATCH: 'match',
  PONG: 'pong',
  PLAYER_JOIN: 'pjoin',
  PLAYER_LEAVE: 'pleave',
  ERROR: 'error',
  CHAT: 'chat',
});

/** Compact flag helpers shared by both ends. */
export function packFlags({ jump, crouch, sprint, ads, fire }) {
  return (jump ? 1 : 0) | (crouch ? 2 : 0) | (sprint ? 4 : 0) | (ads ? 8 : 0) | (fire ? 16 : 0);
}

export function unpackFlags(bits) {
  return {
    jump: (bits & 1) !== 0,
    crouch: (bits & 2) !== 0,
    sprint: (bits & 4) !== 0,
    ads: (bits & 8) !== 0,
    fire: (bits & 16) !== 0,
  };
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** Clamp/binarise an incoming movement input so a bad client cannot NaNsplode. */
export function sanitiseInput(msg) {
  if (!msg || typeof msg !== 'object') return null;
  const seq = Number.isInteger(msg.seq) ? msg.seq : null;
  if (seq === null || seq < 0) return null;
  const out = {
    seq,
    moveFwd: isNum(msg.fwd) ? Math.max(-1, Math.min(1, msg.fwd)) : 0,
    moveRight: isNum(msg.side) ? Math.max(-1, Math.min(1, msg.side)) : 0,
    yaw: isNum(msg.yaw) ? msg.yaw : 0,
    pitch: isNum(msg.pitch) ? Math.max(-1.5533, Math.min(1.5533, msg.pitch)) : 0,
    flags: Number.isInteger(msg.flags) ? msg.flags & 31 : 0,
    dt: isNum(msg.dt) ? Math.max(0.001, Math.min(0.05, msg.dt)) : 1 / 60,
  };
  return out;
}

/** Validate an incoming fire message. Returns null when malformed. */
export function sanitiseFire(msg) {
  if (!msg || typeof msg !== 'object') return null;
  if (!isNum(msg.yaw) || !isNum(msg.pitch)) return null;
  return {
    yaw: msg.yaw,
    pitch: Math.max(-1.5533, Math.min(1.5533, msg.pitch)),
    shotIndex: Number.isInteger(msg.shotIndex) ? msg.shotIndex : 0,
    clientTime: isNum(msg.clientTime) ? msg.clientTime : 0,
    spreadSeed: Number.isInteger(msg.spreadSeed) ? msg.spreadSeed >>> 0 : 0,
  };
}

export function parseMessage(raw) {
  if (typeof raw !== 'string' || raw.length > 8192) return null;
  try {
    const msg = JSON.parse(raw);
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return null;
    return msg;
  } catch {
    return null;
  }
}

/** Snapshot player record (server -> client). */
export function snapshotPlayer(p) {
  return {
    id: p.id,
    name: p.name,
    team: p.team,
    bot: p.isBot,
    pos: [round(p.move.pos.x), round(p.move.pos.y), round(p.move.pos.z)],
    yaw: round(p.aim.yaw, 3),
    pitch: round(p.aim.pitch, 3),
    height: round(p.move.height, 2),
    health: p.health,
    alive: p.alive,
    weapon: p.weapon,
    speed: round(p.move.speed, 2),
    onGround: p.move.onGround,
    kills: p.kills,
    deaths: p.deaths,
    reloading: p.reloading,
  };
}

function round(v, dp = 2) {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
}
