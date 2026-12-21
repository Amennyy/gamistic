/**
 * PROJECT FRONTLINE - server-side AI soldiers.
 *
 * Bots are full participants in the same simulation: they use the shared
 * movement step, the same collision world and the same authoritative fire
 * pipeline as humans. Their perception is deliberately fallible - field of view,
 * line of sight, distance and hearing - so they never "know" where the player is
 * without earning it.
 *
 * State machine: patrol -> investigate -> engage -> cover -> reload -> dead.
 */

import { MAP } from '../shared/map.js';
import { DEG2RAD, clamp } from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';
import { eyePosition } from '../shared/movement.js';
import {
  anglesToForward,
  angleDamp,
  lookAngles,
  vdist,
  vnorm,
  wrapAngle,
} from '../shared/math.js';

export const BOT_PROFILES = Object.freeze({
  easy: {
    reaction: 0.75,
    aimSpeed: 2.8,
    aimError: 5.0,
    viewRange: 42,
    hearing: 26,
    fov: 100,
    fireConeDeg: 3.4,
    burst: [2, 4],
    burstPause: [0.7, 1.3],
    preferredRange: 20,
    coverHealth: 55,
    aggression: 0.55,
  },
  normal: {
    reaction: 0.42,
    aimSpeed: 6.5,
    aimError: 2.4,
    viewRange: 60,
    hearing: 38,
    fov: 110,
    fireConeDeg: 2.2,
    burst: [3, 6],
    burstPause: [0.35, 0.8],
    preferredRange: 16,
    coverHealth: 42,
    aggression: 0.75,
  },
  hard: {
    reaction: 0.24,
    aimSpeed: 11.0,
    aimError: 1.1,
    viewRange: 72,
    hearing: 52,
    fov: 122,
    fireConeDeg: 1.4,
    burst: [4, 9],
    burstPause: [0.18, 0.4],
    preferredRange: 13,
    coverHealth: 32,
    aggression: 0.95,
  },
});

const rand = (a, b) => a + Math.random() * (b - a);
const randi = (a, b) => Math.floor(rand(a, b + 1));

export function createBotBrain(difficulty = 'normal') {
  const profile = BOT_PROFILES[difficulty] || BOT_PROFILES.normal;
  return {
    profile,
    state: 'patrol',
    targetId: null,
    lastSeenPos: null,
    lastSeenAt: -999,
    alertPos: null,
    patrolIndex: randi(0, MAP.patrol.length - 1),
    pauseUntil: 0,
    strafeDir: Math.random() < 0.5 ? -1 : 1,
    nextStrafeAt: 0,
    coverPoint: null,
    reactionUntil: 0,
    burstLeft: 0,
    nextBurstAt: 0,
    nextShotAt: 0,
    aimNoisePhase: Math.random() * Math.PI * 2,
    stuckTime: 0,
    jumpUntil: 0,
    holdUntil: 0,
    reloadUntil: 0,
  };
}

export function updateBot(game, bot, dt) {
  const brain = bot.brain;
  const profile = brain.profile;
  const now = game.time;

  if (!bot.alive) {
    brain.state = 'dead';
    brain.targetId = null;
    game._applyInput(bot, idleInput(bot), dt);
    return;
  }

  const eye = eyePosition(bot.move);
  const perception = perceive(game, bot, eye, profile);

  // ---- target selection -------------------------------------------------
  let target = null;
  if (perception.targetId !== null) {
    target = game.players.get(perception.targetId);
  }
  if (!target || !target.alive) {
    target = null;
    brain.targetId = null;
  }

  if (target) {
    if (brain.targetId !== target.id) {
      brain.targetId = target.id;
      brain.reactionUntil = now + profile.reaction;
      brain.burstLeft = 0;
      brain.nextBurstAt = now + rand(0.05, 0.25);
    }
    brain.lastSeenPos = { x: target.move.pos.x, y: target.move.pos.y + 1.3, z: target.move.pos.z };
    brain.lastSeenAt = now;
    if (brain.state !== 'engage' && brain.state !== 'cover') brain.state = 'engage';
  }

  // ---- hearing: react to nearby gunfire even without vision -------------
  if (!target && brain.state !== 'investigate' && now - brain.lastSeenAt > 2.0) {
    for (let i = game.recentShots.length - 1; i >= 0; i--) {
      const shot = game.recentShots[i];
      if (now - shot.t > 1.6) break;
      if (shot.by === bot.id || shot.team === bot.team) continue;
      const d = vdist(eye, shot.pos);
      if (d < profile.hearing) {
        brain.alertPos = { x: shot.pos.x, y: shot.pos.y, z: shot.pos.z };
        brain.state = 'investigate';
        brain.holdUntil = 0;
        break;
      }
    }
  }

  // ---- state transitions ------------------------------------------------
  if (!target) {
    if (brain.state === 'engage' || brain.state === 'cover') {
      if (now - brain.lastSeenAt > 1.2) brain.state = brain.lastSeenPos ? 'investigate' : 'patrol';
    }
    if (brain.state === 'investigate' && !brain.alertPos && brain.lastSeenPos) {
      brain.alertPos = { ...brain.lastSeenPos };
    }
    if (brain.state === 'investigate' && now - brain.lastSeenAt > 12) {
      brain.state = 'patrol';
      brain.alertPos = null;
    }
    if (brain.state === 'investigate' && brain.alertPos && now > brain.holdUntil) {
      const d = vdist(bot.move.pos, brain.alertPos);
      if (d < 2.0) {
        brain.holdUntil = now + rand(1.2, 2.2);
        brain.alertPos = null;
        brain.state = 'patrol';
      }
    }
  } else if (bot.health < profile.coverHealth && brain.state === 'engage') {
    const cover = findCover(game, bot, target, eye);
    if (cover) {
      brain.coverPoint = cover;
      brain.state = 'cover';
    }
  } else if (brain.state === 'cover' && bot.health > profile.coverHealth + 15) {
    brain.state = 'engage';
    brain.coverPoint = null;
  }

  // ---- desired movement + aim -------------------------------------------
  let moveTarget = null;
  let sprint = false;
  let crouch = false;
  let jump = false;

  if (brain.state === 'patrol') {
    const wp = MAP.patrol[brain.patrolIndex % MAP.patrol.length];
    if (vdist(bot.move.pos, wp) < 2.0 || now < brain.pauseUntil) {
      if (now < brain.pauseUntil) {
        moveTarget = null;
      } else {
        brain.patrolIndex = (brain.patrolIndex + 1) % MAP.patrol.length;
        brain.pauseUntil = now + rand(0.2, 1.4);
      }
    } else {
      moveTarget = wp;
    }
    sprint = true;
    if (!moveTarget) aimAround(bot, brain, dt, profile);
  } else if (brain.state === 'investigate') {
    moveTarget = brain.alertPos || brain.lastSeenPos;
    sprint = true;
    if (!moveTarget || vdist(bot.move.pos, moveTarget) < 1.5) {
      aimAround(bot, brain, dt, profile);
      moveTarget = null;
    }
  } else if (brain.state === 'engage' && target) {
    moveTarget = engagementMove(game, bot, target, profile, brain, now);
    sprint = false;
    crouch = false;
    if (brain.coverPoint) {
      moveTarget = brain.coverPoint;
      if (vdist(bot.move.pos, brain.coverPoint) < 1.1) {
        moveTarget = null;
        crouch = true;
      }
    }
  } else if (brain.state === 'cover' && target) {
    if (brain.coverPoint && vdist(bot.move.pos, brain.coverPoint) > 1.1) {
      moveTarget = brain.coverPoint;
    } else {
      moveTarget = null;
      crouch = true; // tucked in cover, still engaging when the target shows
    }
  }

  // ---- aim --------------------------------------------------------------
  let desiredYaw = bot.aim.yaw;
  let desiredPitch = bot.aim.pitch;
  if (target && (brain.state === 'engage' || brain.state === 'cover')) {
    const aimPoint = {
      x: target.move.pos.x,
      y: target.move.pos.y + target.move.height * 0.72,
      z: target.move.pos.z,
    };
    const angles = lookAngles(eye, aimPoint);
    const noise =
      Math.sin(now * 1.9 + brain.aimNoisePhase) * profile.aimError * DEG2RAD * 0.5 +
      Math.sin(now * 0.7 + brain.aimNoisePhase * 2.3) * profile.aimError * DEG2RAD * 0.5;
    const settle = clamp(1.35 - (now - brain.lastSeenAt) * 0.12, 0.55, 1.35);
    desiredYaw = angles.yaw + noise * settle;
    desiredPitch = angles.pitch + noise * 0.45 * settle;
    bot.aim.yaw = angleDamp(bot.aim.yaw, desiredYaw, profile.aimSpeed, dt);
    bot.aim.pitch = angleDamp(bot.aim.pitch, desiredPitch, profile.aimSpeed, dt);
  } else if (moveTarget) {
    const a = lookAngles({ x: bot.move.pos.x, y: bot.move.pos.y + 1.6, z: bot.move.pos.z }, {
      x: moveTarget.x,
      y: bot.move.pos.y + 1.6,
      z: moveTarget.z,
    });
    bot.aim.yaw = angleDamp(bot.aim.yaw, a.yaw, 7, dt);
    bot.aim.pitch = angleDamp(bot.aim.pitch, 0, 4, dt);
  }

  // ---- weapon handling --------------------------------------------------
  const w = WEAPONS[bot.weapon];
  const ammo = bot.ammo[bot.weapon];
  if (!bot.reloading && (ammo.mag === 0 || (ammo.mag < w.magSize * 0.25 && !target && now > brain.reloadUntil))) {
    game.requestReload(bot);
    brain.reloadUntil = now + 2.5;
  }

  const canSee = !!target && perception.canSeeTarget;
  const aimErrorDeg = target
    ? Math.hypot(
        wrapAngle(bot.aim.yaw - lookAngles(eye, {
          x: target.move.pos.x,
          y: target.move.pos.y + target.move.height * 0.72,
          z: target.move.pos.z,
        }).yaw),
        bot.aim.pitch - lookAngles(eye, {
          x: target.move.pos.x,
          y: target.move.pos.y + target.move.height * 0.72,
          z: target.move.pos.z,
        }).pitch
      ) / DEG2RAD
    : 999;

  if (
    canSee &&
    target &&
    now > brain.reactionUntil &&
    !bot.reloading &&
    now > bot.switchEnd &&
    ammo.mag > 0
  ) {
    if (brain.burstLeft <= 0 && now > brain.nextBurstAt) {
      brain.burstLeft = w.auto ? randi(profile.burst[0], profile.burst[1]) : 1;
      brain.nextShotAt = now;
    }
    const inCone = aimErrorDeg < profile.fireConeDeg;
    // Only shoot if a teammate is not in the line of fire.
    const clear = !teammateInLine(game, bot, target);
    if (inCone && clear && now >= brain.nextShotAt) {
      game.fire(bot, { yaw: bot.aim.yaw, pitch: bot.aim.pitch });
      brain.nextShotAt = now + (w.auto ? 60 / w.rpm : Math.max(0.25, 60 / w.rpm));
      brain.burstLeft -= 1;
      if (brain.burstLeft <= 0) {
        brain.nextBurstAt = now + rand(profile.burstPause[0], profile.burstPause[1]);
      }
    }
  }

  // ---- stuck recovery ---------------------------------------------------
  const wantsMove = !!moveTarget;
  if (wantsMove && bot.move.speed < 0.35) {
    brain.stuckTime += dt;
    if (brain.stuckTime > 0.6) {
      jump = true;
      if (brain.stuckTime > 1.6) {
        brain.stuckTime = 0;
        if (brain.state === 'patrol') brain.patrolIndex = (brain.patrolIndex + 1) % MAP.patrol.length;
        brain.strafeDir *= -1;
      }
    }
  } else {
    brain.stuckTime = 0;
  }

  // ---- build the input --------------------------------------------------
  const input = {
    seq: 0,
    moveFwd: 0,
    moveRight: 0,
    yaw: bot.aim.yaw,
    pitch: bot.aim.pitch,
    jump,
    crouch,
    sprint: sprint && wantsMove,
    ads: !!target && brain.state !== 'patrol' && !w.auto ? true : !!target && vdist(bot.move.pos, target.move.pos) > 18,
    fire: !!target && canSee,
  };
  if (moveTarget) {
    const dir = vnorm({
      x: moveTarget.x - bot.move.pos.x,
      y: 0,
      z: moveTarget.z - bot.move.pos.z,
    });
    const fx = -Math.sin(bot.aim.yaw);
    const fz = -Math.cos(bot.aim.yaw);
    const rx = Math.cos(bot.aim.yaw);
    const rz = -Math.sin(bot.aim.yaw);
    input.moveFwd = clamp(dir.x * fx + dir.z * fz, -1, 1);
    input.moveRight = clamp(dir.x * rx + dir.z * rz, -1, 1);
    // When strafing to a target behind the aim, favour forward motion so the
    // bot does not moonwalk into geometry.
    if (Math.abs(input.moveFwd) < 0.15) input.moveFwd = 0.15 * Math.sign(input.moveFwd || 1);
  }

  game._applyInput(bot, input, dt);
}

function idleInput(bot) {
  return {
    seq: 0,
    moveFwd: 0,
    moveRight: 0,
    yaw: bot.aim.yaw,
    pitch: bot.aim.pitch,
    jump: false,
    crouch: false,
    sprint: false,
    ads: false,
    fire: false,
  };
}

function aimAround(bot, brain, dt, profile) {
  const t = performance.now() / 1000;
  const noise = Math.sin(t * 0.6 + brain.aimNoisePhase) * 0.5;
  bot.aim.yaw = wrapAngle(bot.aim.yaw + noise * dt * 2);
  bot.aim.pitch += (0 - bot.aim.pitch) * Math.min(1, dt * 3);
}

/** FOV + LOS + distance perception. Returns the best visible enemy. */
function perceive(game, bot, eye, profile) {
  const facing = anglesToForward(bot.aim.yaw, bot.aim.pitch);
  const cosHalfFov = Math.cos((profile.fov * 0.5) * DEG2RAD);
  let bestId = null;
  let bestDist = Infinity;
  let canSeeTarget = false;

  for (const other of game.players.values()) {
    if (other.id === bot.id || !other.alive || other.team === bot.team) continue;
    const targetEye = eyePosition(other.move);
    const chest = { x: other.move.pos.x, y: other.move.pos.y + other.move.height * 0.7, z: other.move.pos.z };
    const dist = vdist(eye, chest);
    if (dist > profile.viewRange) continue;
    const to = vnorm({ x: chest.x - eye.x, y: chest.y - eye.y, z: chest.z - eye.z });
    const dot = to.x * facing.x + to.y * facing.y + to.z * facing.z;
    if (dot < cosHalfFov) continue;
    const visible = game.world.isVisible(eye, chest) || game.world.isVisible(eye, targetEye);
    if (!visible) continue;
    if (dist < bestDist) {
      bestDist = dist;
      bestId = other.id;
    }
  }

  if (bestId !== null) {
    canSeeTarget = true;
  } else if (bot.brain.targetId !== null) {
    // Keep tracking shortly after losing sight - this is what lets bots fire a
    // last burst as the player breaks the corner, instead of snapping to idle.
    const prev = game.players.get(bot.brain.targetId);
    if (prev && prev.alive && performance.now() / 1000) canSeeTarget = false;
  }

  return { targetId: bestId, canSeeTarget };
}

function engagementMove(game, bot, target, profile, brain, now) {
  const dist = vdist(bot.move.pos, target.move.pos);
  if (now > brain.nextStrafeAt) {
    brain.strafeDir = Math.random() < 0.5 ? -1 : 1;
    brain.nextStrafeAt = now + rand(0.8, 2.2);
  }
  const toTarget = vnorm({
    x: target.move.pos.x - bot.move.pos.x,
    y: 0,
    z: target.move.pos.z - bot.move.pos.z,
  });
  const strafe = { x: -toTarget.z * brain.strafeDir, z: toTarget.x * brain.strafeDir };

  let advance = 0;
  if (dist > profile.preferredRange + 5) advance = 1;
  else if (dist < profile.preferredRange - 6) advance = -1;

  const step = 2.6;
  return {
    x: bot.move.pos.x + toTarget.x * advance * step + strafe.x * step,
    y: bot.move.pos.y,
    z: bot.move.pos.z + toTarget.z * advance * step + strafe.z * step,
  };
}

/** Nearest cover point that breaks line of sight to the threat. */
function findCover(game, bot, target, eye) {
  const targetEye = eyePosition(target.move);
  let best = null;
  let bestDist = 22;
  for (const c of MAP.cover) {
    const d = vdist(bot.move.pos, { x: c.x, y: bot.move.pos.y, z: c.z });
    if (d > bestDist || d < 1.0) continue;
    const coverEye = { x: c.x, y: bot.move.pos.y + 1.65, z: c.z };
    if (!game.world.isVisible(targetEye, coverEye)) {
      best = { x: c.x, y: bot.move.pos.y, z: c.z };
      bestDist = d;
    }
  }
  return best;
}

function teammateInLine(game, bot, target) {
  const eye = eyePosition(bot.move);
  const aim = { x: target.move.pos.x, y: target.move.pos.y + target.move.height * 0.7, z: target.move.pos.z };
  for (const other of game.players.values()) {
    if (other.id === bot.id || other.team !== bot.team || !other.alive) continue;
    const chest = { x: other.move.pos.x, y: other.move.pos.y + other.move.height * 0.7, z: other.move.pos.z };
    const toM = { x: chest.x - eye.x, y: chest.y - eye.y, z: chest.z - eye.z };
    const toT = { x: aim.x - eye.x, y: aim.y - eye.y, z: aim.z - eye.z };
    const lenT = Math.hypot(toT.x, toT.y, toT.z);
    const t = (toM.x * toT.x + toM.y * toT.y + toM.z * toT.z) / (lenT * lenT);
    if (t <= 0.05 || t >= 0.95) continue;
    const px = eye.x + toT.x * t;
    const py = eye.y + toT.y * t;
    const pz = eye.z + toT.z * t;
    const miss = Math.hypot(px - chest.x, py - chest.y, pz - chest.z);
    if (miss < 0.7) return true;
  }
  return false;
}
