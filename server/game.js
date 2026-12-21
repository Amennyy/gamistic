/**
 * PROJECT FRONTLINE - authoritative match simulation.
 *
 * Server rules that the client cannot override:
 *   - movement (fixed 60 Hz input budget, no client-supplied dt),
 *   - ammunition, reload and fire-rate timing,
 *   - spread (rolled server-side from a secret seed),
 *   - hit detection and damage,
 *   - score, respawn and match state.
 *
 * The client sends only inputs and intents (fire / reload / switch).
 */

import { CollisionWorld } from '../shared/collision.js';
import { MAP } from '../shared/map.js';
import {
  NET,
  PLAYER,
  MATCH,
  TEAMS,
  clamp,
} from '../shared/constants.js';
import {
  WEAPONS,
  DEFAULT_LOADOUT,
  createAmmoState,
  currentSpread,
  shotInterval,
  computeDamage,
  spreadOffsets,
} from '../shared/weapons.js';
import {
  createMovementState,
  stepMovement,
  eyePosition,
  resolveSpawn,
} from '../shared/movement.js';
import { castShot } from '../shared/ballistics.js';
import { anglesToForward, angleDamp, wrapAngle, vdist } from '../shared/math.js';
import { snapshotPlayer, unpackFlags, S2C } from '../shared/protocol.js';
import { updateBot, createBotBrain } from './bots.js';

const BOT_NAMES = [
  'HALDEN-2',
  'HALDEN-5',
  'HALDEN-7',
  'VARKAAN-3',
  'VARKAAN-4',
  'VARKAAN-6',
];

export class Game {
  constructor({ send, broadcast, log = console.log } = {}) {
    this.world = new CollisionWorld(MAP.colliders);
    this.send = send || (() => {});
    this.broadcast = broadcast || (() => {});
    this.log = log;

    /** @type {Map<number, object>} */
    this.players = new Map();
    this.nextId = 1;
    this.botCounter = 0;

    this.time = 0;
    this.tick = 0;
    this.match = {
      mode: MATCH.MODE,
      state: 'warmup',
      scores: { blue: 0, red: 0 },
      scoreLimit: MATCH.SCORE_LIMIT,
      timeLeft: MATCH.DURATION,
      round: 1,
      winner: null,
    };
    this.stateTimer = MATCH.WARMUP;
    this.snapshotAccum = 0;
    this.recentShots = [];
  }

  // -------------------------------------------------------------------------
  // Player lifecycle
  // -------------------------------------------------------------------------
  addHuman({ name, team, send }) {
    const id = this.nextId++;
    const player = this._createPlayer({
      id,
      name: sanitiseName(name),
      team: team && TEAMS.includes(team) ? team : this._pickTeam(),
      isBot: false,
      send,
    });
    this.players.set(id, player);
    this.rebalanceBots();

    const reply = player.send;
    reply({
      t: S2C.WELCOME,
      protocol: 1,
      id,
      name: player.name,
      team: player.team,
      mapId: MAP.id,
      tickRate: NET.TICK_HZ,
      snapshotRate: NET.SNAPSHOT_HZ,
      interpMs: NET.INTERP_MS,
      serverTime: this.time,
      match: this.match,
      players: this._playerList(),
      you: this._youState(player),
    });
    this.broadcast({
      t: S2C.PLAYER_JOIN,
      player: { id, name: player.name, team: player.team, bot: false },
    });
    this.log(`[game] ${player.name} joined ${player.team} (${this.humanCount()} online)`);
    return player;
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    if (!p.isBot) {
      this.broadcast({ t: S2C.PLAYER_LEAVE, id, name: p.name });
      this.log(`[game] ${p.name} disconnected (${this.humanCount()} online)`);
    }
    this.rebalanceBots();
  }

  humanCount() {
    let n = 0;
    for (const p of this.players.values()) if (!p.isBot) n++;
    return n;
  }

  _pickTeam() {
    const counts = { blue: 0, red: 0 };
    for (const p of this.players.values()) counts[p.team]++;
    return counts.blue <= counts.red ? 'blue' : 'red';
  }

  _createPlayer({ id, name, team, isBot, send }) {
    const p = {
      id,
      name,
      team,
      isBot,
      send: send || null,
      move: createMovementState({ x: 0, y: 0, z: 0 }),
      aim: { yaw: 0, pitch: 0 },
      health: PLAYER.MAX_HEALTH,
      alive: true,
      kills: 0,
      deaths: 0,
      streak: 0,
      weapon: DEFAULT_LOADOUT[0],
      loadout: [...DEFAULT_LOADOUT],
      ammo: createAmmoState(DEFAULT_LOADOUT),
      reloading: false,
      reloadStart: 0,
      reloadEnd: 0,
      switchEnd: 0,
      nextFireAt: 0,
      bloomShots: 0,
      lastFireAt: -99,
      lastInput: null,
      inputQueue: [],
      inputBudget: 12,
      lastProcessedSeq: 0,
      lastInputAt: -1,
      ads: false,
      spawnProtectUntil: 0,
      respawnAt: 0,
      lastDamageAt: -99,
      lastAttackerId: null,
      history: [],
      rtt: 0,
      pingSentAt: 0,
      brain: null,
      joinedAt: this.time,
    };
    if (!p.send) p.send = (msg) => this.send(p.id, msg);
    if (isBot) {
      p.brain = createBotBrain(MATCH.BOT_DIFFICULTY);
      p.weapon = Math.random() < 0.78 ? 'ar' : 'sniper';
      this._respawn(p, true);
    } else {
      this._respawn(p, true);
    }
    return p;
  }

  /** Keep each team at TEAM_SIZE by adding/removing filler bots. */
  rebalanceBots() {
    if (!MATCH.BOTS_ENABLED) return;
    for (const team of TEAMS) {
      const members = [...this.players.values()].filter((p) => p.team === team);
      const humans = members.filter((p) => !p.isBot);
      const bots = members.filter((p) => p.isBot);
      let need = Math.max(0, MATCH.TEAM_SIZE - humans.length);
      need = Math.min(need, MATCH.TEAM_SIZE - bots.length);
      while (bots.length > MATCH.TEAM_SIZE - humans.length) {
        const bot = bots.pop();
        this.players.delete(bot.id);
      }
      while (bots.length < need) {
        const id = this.nextId++;
        const name = BOT_NAMES[this.botCounter % BOT_NAMES.length];
        this.botCounter++;
        const bot = this._createPlayer({ id, name, team, isBot: true });
        this.players.set(id, bot);
        bots.push(bot);
      }
    }
  }

  _spawnPointFor(player) {
    const list = MAP.spawns[player.team] || MAP.spawns.blue;
    const enemies = [...this.players.values()].filter(
      (p) => p.alive && p.team !== player.team && !p.isBot
    );
    let best = list[0];
    let bestScore = -Infinity;
    for (const sp of list) {
      let minDist = Infinity;
      for (const e of enemies) {
        minDist = Math.min(minDist, vdist({ x: sp.x, y: 0, z: sp.z }, { x: e.move.pos.x, y: 0, z: e.move.pos.z }));
      }
      // Prefer far from humans, and vary the pick so respawns are not camped.
      const score = (Number.isFinite(minDist) ? minDist : 40) + Math.random() * 6;
      if (score > bestScore) {
        bestScore = score;
        best = sp;
      }
    }
    return best;
  }

  _respawn(player, initial = false) {
    const sp = this._spawnPointFor(player);
    const pos = resolveSpawn(this.world, { x: sp.x, z: sp.z });
    player.move = createMovementState(pos);
    player.aim.yaw = sp.yaw;
    player.aim.pitch = 0;
    player.health = PLAYER.MAX_HEALTH;
    player.alive = true;
    player.reloading = false;
    player.bloomShots = 0;
    player.ammo = createAmmoState(player.loadout);
    player.nextFireAt = 0;
    player.switchEnd = 0;
    player.inputQueue.length = 0;
    player.spawnProtectUntil = this.time + (initial ? 1.0 : MATCH.SPAWN_PROTECTION);
    player.history.length = 0;
    player.send( {
      t: S2C.RESPAWN,
      pos: [pos.x, pos.y, pos.z],
      yaw: player.aim.yaw,
      health: player.health,
      ammo: player.ammo,
      weapon: player.weapon,
      protectUntil: player.spawnProtectUntil,
    });
  }

  // -------------------------------------------------------------------------
  // Client intents
  // -------------------------------------------------------------------------
  queueInput(player, input) {
    if (input.seq <= player.lastProcessedSeq) return; // already handled
    const queue = player.inputQueue;
    if (queue.length > 24) queue.shift();
    queue.push(input);
    player.lastInputAt = this.time;
  }

  requestReload(player) {
    const w = WEAPONS[player.weapon];
    const ammo = player.ammo[player.weapon];
    if (!player.alive || player.reloading || ammo.mag >= w.magSize || ammo.reserve <= 0) return;
    player.reloading = true;
    const empty = ammo.mag === 0;
    player.reloadStart = this.time;
    player.reloadEnd = this.time + (empty ? w.reloadEmptyTime : w.reloadTime);
    player.send( { t: 'reload', weapon: player.weapon, end: player.reloadEnd, empty });
  }

  requestSwitch(player, slot) {
    if (!player.alive || player.reloading) return;
    if (!Number.isInteger(slot) || slot < 0 || slot >= player.loadout.length) return;
    const id = player.loadout[slot];
    if (!id || id === player.weapon) return;
    player.weapon = id;
    const w = WEAPONS[id];
    player.switchEnd = this.time + (w?.switchTime ?? 0.4);
    player.bloomShots = 0;
    player.send( { t: 'switch', weapon: id, end: player.switchEnd });
  }

  setLoadout(player, slots) {
    if (!Array.isArray(slots) || slots.length !== 2) return;
    const valid = slots.every((s) => WEAPONS[s] && s !== 'pistol');
    if (!valid) return;
    player.loadout = [...slots, 'pistol'];
    player.ammo = createAmmoState(player.loadout);
    player.weapon = player.loadout[0];
    player.send( { t: 'loadout', loadout: player.loadout, ammo: player.ammo });
  }

  /**
   * Authoritative shot. `originHint` is accepted only from bots (server-side);
   * human shots always originate from the server's own eye position.
   */
  fire(player, fireMsg, { lagCompensate = true } = {}) {
    if (!player.alive || this.match.state === 'ended') return;
    if (this.time < player.switchEnd) return;
    if (player.reloading) return;
    const w = WEAPONS[player.weapon];
    if (!w) return;
    // Small clock tolerance absorbs integer tick boundaries; anything larger is
    // a fire-rate violation and is rejected.
    if (this.time + 0.006 < player.nextFireAt) return;

    const ammo = player.ammo[player.weapon];
    if (ammo.mag <= 0) {
      player.send( { t: 'dry', weapon: player.weapon });
      return;
    }

    const interval = shotInterval(w);
    player.nextFireAt = this.time + interval;
    player.lastFireAt = this.time;
    ammo.mag -= 1;

    const spreadDeg = currentSpread(w, {
      ads: player.ads,
      onGround: player.move.onGround,
      speed: player.move.speed,
      bloomShots: player.bloomShots,
    });
    player.bloomShots = Math.min(player.bloomShots + 1, 12);

    // Server-rolled spread: the client learns the exact tracer from the shot
    // event, so visuals match while aim assist / spread abuse stays impossible.
    const seed = Math.floor(Math.random() * 2 ** 31);
    const offsets = spreadOffsets(w, spreadDeg, player.id, seed);

    const yaw = fireMsg.yaw + offsets.yaw;
    const pitch = clamp(fireMsg.pitch + offsets.pitch, -1.5533, 1.5533);
    const dir = anglesToForward(yaw, pitch);
    const origin = eyePosition(player.move);

    const targets = [];
    const rewindTime = lagCompensate
      ? this.time - Math.min(NET.MAX_LAG_COMP_MS / 1000, player.rtt / 2000 + NET.INTERP_MS / 1000)
      : this.time;
    for (const other of this.players.values()) {
      if (other.id === player.id || !other.alive) continue;
      const sample = this._sampleHistory(other, rewindTime);
      targets.push({
        id: other.id,
        base: sample,
        height: sample.height,
        alive: other.alive,
        team: other.team,
        ref: other,
      });
    }

    const hit = castShot(this.world, targets, origin, dir, 320);

    const shotEvent = {
      t: S2C.SHOT,
      shooter: player.id,
      weapon: player.weapon,
      origin: [r2(origin.x), r2(origin.y), r2(origin.z)],
      end: [r2(hit.point.x), r2(hit.point.y), r2(hit.point.z)],
      surface: hit.material,
      hitType: hit.type,
      zone: hit.zone || null,
      victim: hit.type === 'player' ? hit.target.id : null,
      lethal: false,
    };

    if (hit.type === 'player' && hit.target.ref && hit.target.team !== player.team) {
      const victim = hit.target.ref;
      const damage = computeDamage({
        weapon: w,
        distance: hit.distance,
        zone: hit.zone,
        health: victim.health,
      });
      const killed = this._applyDamage({
        attacker: player,
        victim,
        damage,
        zone: hit.zone,
        dir,
      });
      shotEvent.lethal = killed;
      shotEvent.damage = Math.round(damage);
    }

    this.broadcast(shotEvent);
    this.recentShots.push({ t: this.time, by: player.id, team: player.team, pos: { ...origin } });
    if (this.recentShots.length > 40) this.recentShots.shift();

    if (ammo.mag === 0 && ammo.reserve > 0) {
      // Auto-reload is a client-side quality-of-life; the server accepts it.
      this.requestReload(player);
    }
  }

  _applyDamage({ attacker, victim, damage, zone, dir }) {
    if (!victim.alive) return false;
    if (this.match.state !== 'live') return false;
    if (this.time < victim.spawnProtectUntil) return false;
    if (victim.team === attacker.team && victim.id !== attacker.id) return false;

    victim.health = Math.max(0, victim.health - damage);
    victim.lastDamageAt = this.time;
    victim.lastAttackerId = attacker.id;

    victim.send( {
      t: S2C.DAMAGE,
      attacker: attacker.id,
      attackerName: attacker.name,
      damage: Math.round(damage),
      zone,
      health: victim.health,
      dir: [r2(dir.x), r2(dir.y), r2(dir.z)],
      from: [r2(attacker.move.pos.x), r2(attacker.move.pos.y + 1), r2(attacker.move.pos.z)],
    });

    if (victim.health <= 0) {
      this._kill({ attacker, victim, weapon: WEAPONS[attacker.weapon], zone });
      return true;
    }
    return false;
  }

  _kill({ attacker, victim, weapon, zone }) {
    victim.alive = false;
    victim.deaths += 1;
    victim.streak = 0;
    victim.respawnAt = this.time + MATCH.RESPAWN_DELAY;
    victim.health = 0;
    victim.reloading = false;

    attacker.kills += 1;
    attacker.streak += 1;
    if (attacker.team !== victim.team) {
      this.match.scores[attacker.team] += 1;
    }

    this.broadcast({
      t: S2C.KILL,
      killer: attacker.id,
      killerName: attacker.name,
      killerTeam: attacker.team,
      victim: victim.id,
      victimName: victim.name,
      victimTeam: victim.team,
      weapon: weapon?.id ?? 'ar',
      headshot: zone === 'head',
      scores: { ...this.match.scores },
      time: this.time,
    });

    if (
      this.match.state === 'live' &&
      this.match.scores[attacker.team] >= this.match.scoreLimit
    ) {
      this._endMatch(attacker.team);
    }
  }

  _endMatch(winner) {
    this.match.state = 'ended';
    this.match.winner = winner;
    this.stateTimer = MATCH.ROUND_RESTART;
    this.broadcast({
      t: S2C.MATCH,
      match: this.match,
      event: 'ended',
    });
    this.log(`[game] match ended, winner ${winner} ${JSON.stringify(this.match.scores)}`);
  }

  _startRound() {
    this.match.state = 'warmup';
    this.match.scores = { blue: 0, red: 0 };
    this.match.timeLeft = MATCH.DURATION;
    this.match.winner = null;
    this.match.round += 1;
    this.stateTimer = MATCH.WARMUP;
    for (const p of this.players.values()) {
      p.kills = 0;
      p.deaths = 0;
      p.streak = 0;
      this._respawn(p, true);
    }
    this.broadcast({ t: S2C.MATCH, match: this.match, event: 'started' });
  }

  // -------------------------------------------------------------------------
  // Simulation
  // -------------------------------------------------------------------------
  update(dt) {
    this.time += dt;
    this.tick += 1;

    // Match clock / state machine.
    if (this.match.state === 'warmup') {
      this.stateTimer -= dt;
      this.match.timeLeft = MATCH.DURATION;
      if (this.stateTimer <= 0) {
        this.match.state = 'live';
        this.broadcast({ t: S2C.MATCH, match: this.match, event: 'live' });
      }
    } else if (this.match.state === 'live') {
      this.match.timeLeft = Math.max(0, this.match.timeLeft - dt);
      if (this.match.timeLeft === 0) {
        const { blue, red } = this.match.scores;
        const winner = blue === red ? null : blue > red ? 'blue' : 'red';
        if (winner) this._endMatch(winner);
        else {
          this.match.state = 'ended';
          this.match.winner = null;
          this.match.draw = true;
          this.stateTimer = MATCH.ROUND_RESTART;
          this.broadcast({ t: S2C.MATCH, match: this.match, event: 'ended' });
        }
      }
    } else if (this.match.state === 'ended') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) this._startRound();
    }

    for (const p of this.players.values()) {
      if (!p.isBot) this._updateHuman(p, dt);
      else updateBot(this, p, dt);
      this._updateWeaponTimers(p);
      if (!p.alive && this.time >= p.respawnAt) this._respawn(p);
      this._recordHistory(p);
    }

    // Expose the phase countdown so the HUD can show "WARMUP 7" / "COMPLETE 12".
    this.match.countdown = Math.max(0, this.stateTimer);

    this.snapshotAccum += dt;
    if (this.snapshotAccum >= 1 / NET.SNAPSHOT_HZ) {
      this.snapshotAccum = 0;
      this._broadcastSnapshot();
    }
  }

  _updateHuman(p, dt) {
    // Input budget: at most INPUT_HZ inputs per second, so a modified client
    // cannot simulate faster than everyone else.
    p.inputBudget = Math.min(12, p.inputBudget + dt * NET.INPUT_HZ);
    let processed = 0;
    while (p.inputQueue.length > 0 && processed < 4 && p.inputBudget >= 1) {
      const input = p.inputQueue.shift();
      p.inputBudget -= 1;
      p.lastProcessedSeq = input.seq;
      this._applyInput(p, input, dt);
      processed += 1;
    }
    if (processed === 0) {
      const stale = this.time - p.lastInputAt > 0.25;
      if (p.lastInput && !stale) {
        const held = { ...p.lastInput, flags: p.lastInput.flags & ~1 }; // no held jumps
        this._applyInput(p, held, dt);
      } else {
        this._applyInput(
          p,
          { moveFwd: 0, moveRight: 0, yaw: p.aim.yaw, pitch: p.aim.pitch, flags: 0 },
          dt
        );
      }
    }
  }

  _applyInput(p, input, dt) {
    const flags = Number.isInteger(input.flags)
      ? unpackFlags(input.flags)
      : {
          jump: !!input.jump,
          crouch: !!input.crouch,
          sprint: !!input.sprint,
          ads: !!input.ads,
          fire: !!input.fire,
        };
    p.lastInput = input;
    p.ads = flags.ads;
    // Keep the server's copy of the aim in sync with the input stream so AI
    // perception and snapshot interpolation have authoritative facing.
    p.aim.yaw = input.yaw;
    p.aim.pitch = input.pitch;

    const result = stepMovement(
      p.move,
      {
        moveFwd: input.moveFwd,
        moveRight: input.moveRight,
        yaw: input.yaw,
        jump: flags.jump,
        crouch: flags.crouch,
        sprint: flags.sprint,
        ads: flags.ads,
      },
      this.world,
      dt
    );

    if (result.landed && result.impactSpeed > PLAYER.FALL_DAMAGE_SPEED && this.match.state === 'live') {
      const dmg = (result.impactSpeed - PLAYER.FALL_DAMAGE_SPEED) * PLAYER.FALL_DAMAGE_SCALE;
      if (dmg > 1) {
        this._applyDamage({
          attacker: p,
          victim: p,
          damage: Math.min(dmg, 100),
          zone: 'fall',
          dir: { x: 0, y: -1, z: 0 },
        });
      }
    }

    // Bloom decays when the trigger is released.
    if (!flags.fire && this.time - p.lastFireAt > 0.25) {
      p.bloomShots = Math.max(0, p.bloomShots - dt * 8);
    }
  }

  _updateWeaponTimers(p) {
    if (!p.reloading) return;
    if (this.time < p.reloadEnd) return;
    const w = WEAPONS[p.weapon];
    const ammo = p.ammo[p.weapon];
    const need = w.magSize - ammo.mag;
    const take = Math.min(need, ammo.reserve);
    ammo.mag += take;
    ammo.reserve -= take;
    p.reloading = false;
    p.bloomShots = 0;
    p.send( { t: 'reloadDone', weapon: p.weapon, ammo });
  }

  _recordHistory(p) {
    p.history.push({
      t: this.time,
      x: p.move.pos.x,
      y: p.move.pos.y,
      z: p.move.pos.z,
      height: p.move.height,
      alive: p.alive,
    });
    const cutoff = this.time - NET.HISTORY_MS / 1000;
    while (p.history.length > 2 && p.history[0].t < cutoff) p.history.shift();
  }

  /** Interpolate a player's recorded position at an earlier server time. */
  _sampleHistory(p, atTime) {
    const h = p.history;
    if (h.length === 0) {
      return { x: p.move.pos.x, y: p.move.pos.y, z: p.move.pos.z, height: p.move.height };
    }
    if (atTime >= h[h.length - 1].t) {
      const s = h[h.length - 1];
      return { x: s.x, y: s.y, z: s.z, height: s.height };
    }
    if (atTime <= h[0].t) {
      const s = h[0];
      return { x: s.x, y: s.y, z: s.z, height: s.height };
    }
    for (let i = h.length - 1; i > 0; i--) {
      const b = h[i];
      const a = h[i - 1];
      if (atTime >= a.t && atTime <= b.t) {
        const span = b.t - a.t || 1;
        const f = (atTime - a.t) / span;
        return {
          x: a.x + (b.x - a.x) * f,
          y: a.y + (b.y - a.y) * f,
          z: a.z + (b.z - a.z) * f,
          height: a.height + (b.height - a.height) * f,
        };
      }
    }
    const s = h[0];
    return { x: s.x, y: s.y, z: s.z, height: s.height };
  }

  // -------------------------------------------------------------------------
  // Snapshots
  // -------------------------------------------------------------------------
  _playerList() {
    return [...this.players.values()].map(snapshotPlayer);
  }

  _youState(p) {
    return {
      id: p.id,
      health: Math.round(p.health),
      alive: p.alive,
      weapon: p.weapon,
      loadout: p.loadout,
      ammo: p.ammo,
      reloading: p.reloading,
      reloadEnd: p.reloadEnd,
      reloadProgress: p.reloading
        ? Math.max(0, Math.min(1, (this.time - p.reloadStart) / Math.max(0.01, p.reloadEnd - p.reloadStart)))
        : 0,
      reloadDuration: p.reloading ? Math.max(0.01, p.reloadEnd - p.reloadStart) : 0,
      switchEnd: p.switchEnd,
      respawnAt: p.alive ? 0 : p.respawnAt,
      spawnProtectUntil: p.spawnProtectUntil,
      kills: p.kills,
      deaths: p.deaths,
      streak: p.streak,
      ping: Math.round(p.rtt),
      // Full authoritative movement state for the owner so prediction can be
      // replayed exactly after a correction.
      moveState: {
        pos: [r3(p.move.pos.x), r3(p.move.pos.y), r3(p.move.pos.z)],
        vel: [r3(p.move.vel.x), r3(p.move.vel.y), r3(p.move.vel.z)],
        onGround: p.move.onGround,
        height: r2(p.move.height, 3),
        crouched: p.move.crouched,
        sprinting: p.move.sprinting,
        ads: p.move.ads,
        sliding: p.move.sliding,
        slideTimer: r2(p.move.slideTimer, 3),
        slideCooldown: r2(p.move.slideCooldown, 3),
        jumpCooldown: r2(p.move.jumpCooldown, 3),
        speed: r2(p.move.speed, 3),
      },
    };
  }

  _broadcastSnapshot() {
    const base = {
      t: S2C.SNAPSHOT,
      time: r2(this.time, 3),
      tick: this.tick,
      match: this.match,
      players: this._playerList(),
    };
    for (const p of this.players.values()) {
      if (p.isBot) continue;
      p.send( {
        ...base,
        ack: p.lastProcessedSeq,
        you: this._youState(p),
      });
    }
  }

  /** Force a full snapshot to a single player (used right after respawn). */
  syncPlayer(p) {
    if (p.isBot) return;
    p.send( {
      t: S2C.SNAPSHOT,
      time: r2(this.time, 3),
      tick: this.tick,
      match: this.match,
      players: this._playerList(),
      ack: p.lastProcessedSeq,
      you: this._youState(p),
    });
  }
}

function sanitiseName(name) {
  const s = String(name || '').replace(/[^\w \-.]/g, '').trim().slice(0, 16);
  return s || `OPERATOR-${Math.floor(Math.random() * 900 + 100)}`;
}

function r3(v) {
  return Math.round(v * 1000) / 1000;
}

function r2(v, dp = 2) {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
}

export { BOT_NAMES };
