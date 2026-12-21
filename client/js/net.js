/**
 * WebSocket client: connection lifecycle, snapshot buffering, interpolation and
 * time synchronisation.
 *
 * The client never sends damage, health or score. It sends movement inputs
 * (sequence numbered) and fire/reload/switch intents, then reconciles against
 * authoritative snapshots.
 */

import { NET } from '../../shared/constants.js';
import { C2S } from '../../shared/protocol.js';

const nowSec = () => performance.now() / 1000;

export class NetClient {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.ws = null;
    this.connected = false;
    this.playerId = null;
    this.you = null;
    this.match = null;
    this.snapshots = [];
    this.serverTimeOffset = null;
    this.rtt = 0;
    this.pingSentAt = 0;
    this.pingTimer = null;
    this.lastMessageAt = 0;
    this.team = 'blue';
    this.name = '';
  }

  connect({ name, team, loadout }) {
    return new Promise((resolve, reject) => {
      const loc = window.location;
      const proto = loc.protocol === 'https:' ? 'wss' : 'ws';
      let ws;
      try {
        ws = new WebSocket(`${proto}://${loc.host}/ws`);
      } catch (err) {
        reject(err);
        return;
      }
      this.ws = ws;
      this.name = name;
      this.team = team;
      let settled = false;

      ws.addEventListener('open', () => {
        this.connected = true;
        this.send({
          t: C2S.JOIN,
          name,
          team: team === 'auto' ? undefined : team,
          loadout,
        });
        this.pingTimer = setInterval(() => this.ping(), 1500);
        this.ping();
      });

      ws.addEventListener('message', (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        this.lastMessageAt = performance.now();
        this._handle(msg, resolve, reject, () => (settled = true), () => settled);
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          reject(new Error('Unable to reach the game server'));
        }
      });

      ws.addEventListener('close', () => {
        this.connected = false;
        clearInterval(this.pingTimer);
        this.handlers.onDisconnect?.();
        if (!settled) {
          settled = true;
          reject(new Error('Connection closed before joining'));
        }
      });
    });
  }

  _handle(msg, resolve, reject, markSettled, isSettled) {
    switch (msg.t) {
      case 'welcome': {
        this.playerId = msg.id;
        this.match = msg.match;
        this.you = msg.you;
        this.serverTimeOffset = msg.serverTime - nowSec();
        this.handlers.onWelcome?.(msg);
        if (!isSettled()) {
          markSettled();
          resolve(msg);
        }
        break;
      }
      case 'snap': {
        this.tick = msg.tick;
        this.snapshots.push({ time: msg.time, players: msg.players, receivedAt: nowSec() });
        if (this.snapshots.length > NET.SNAPSHOT_BUFFER) this.snapshots.shift();
        this.match = msg.match;
        this.you = msg.you;
        // Smooth the server clock: snapshots are timestamped on the server, so
        // local receive time plus offset gives a monotonic playhead.
        const sample = msg.time - nowSec();
        if (this.serverTimeOffset === null) this.serverTimeOffset = sample;
        else {
          const delta = sample - this.serverTimeOffset;
          this.serverTimeOffset += Math.max(-0.05, Math.min(0.05, delta)) * 0.08;
        }
        this.handlers.onSnapshot?.(msg);
        break;
      }
      case 'shot':
        this.handlers.onShot?.(msg);
        break;
      case 'damage':
        this.handlers.onDamage?.(msg);
        break;
      case 'kill':
        this.handlers.onKill?.(msg);
        break;
      case 'respawn':
        this.handlers.onRespawn?.(msg);
        break;
      case 'match':
        this.match = msg.match;
        this.handlers.onMatch?.(msg);
        break;
      case 'pjoin':
        this.handlers.onPlayerJoin?.(msg);
        break;
      case 'pleave':
        this.handlers.onPlayerLeave?.(msg);
        break;
      case 'reload':
      case 'reloadDone':
      case 'switch':
      case 'dry':
      case 'loadout':
        this.handlers.onWeaponEvent?.(msg);
        break;
      case 'pong':
        if (msg.ts) {
          const sample = performance.now() - msg.ts;
          this.rtt = this.rtt ? this.rtt * 0.7 + sample * 0.3 : sample;
        }
        break;
      case 'sping':
        this.send({ t: 'pong', ts: msg.ts });
        break;
      case 'error':
        this.handlers.onError?.(msg);
        break;
      default:
        break;
    }
  }

  send(msg) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  sendInput(input) {
    this.send({ t: C2S.INPUT, ...input });
  }

  sendFire(yaw, pitch, shotIndex) {
    this.send({ t: C2S.FIRE, yaw, pitch, shotIndex, clientTime: this.serverNow() });
  }

  requestReload() {
    this.send({ t: C2S.RELOAD });
  }

  requestSwitch(slot) {
    this.send({ t: C2S.SWITCH, slot });
  }

  setLoadout(loadout) {
    this.send({ t: C2S.SET_LOADOUT, loadout });
  }

  ping() {
    this.pingSentAt = performance.now();
    this.send({ t: C2S.PING, ts: this.pingSentAt });
  }

  disconnect() {
    clearInterval(this.pingTimer);
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
  }

  /** Estimated authoritative server clock (seconds since match start). */
  serverNow() {
    if (this.serverTimeOffset === null) return 0;
    return nowSec() + this.serverTimeOffset;
  }

  /** Playhead used to render remote players (deliberately behind the server). */
  renderTime() {
    return this.serverNow() - NET.INTERP_MS / 1000;
  }

  /**
   * Interpolated remote entities at `time`. Returns [] when there is not enough
   * data yet, which keeps the first frames from snapping avatars around.
   */
  entitiesAt(time) {
    const snaps = this.snapshots;
    if (snaps.length === 0) return [];
    if (snaps.length === 1) return this._decorate(snaps[0].players);

    let a = snaps[0];
    let b = snaps[0];
    for (let i = snaps.length - 1; i >= 0; i--) {
      if (snaps[i].time <= time) {
        a = snaps[i];
        b = snaps[i + 1] || snaps[i];
        break;
      }
      a = snaps[i];
      b = snaps[i];
    }
    if (a.time === b.time) return this._decorate(a.players);
    const f = Math.max(0, Math.min(1, (time - a.time) / (b.time - a.time)));
    const mapB = new Map(b.players.map((p) => [p.id, p]));
    return a.players.map((pa) => {
      const pb = mapB.get(pa.id) || pa;
      return {
        id: pa.id,
        name: pa.name,
        team: pa.team,
        bot: pa.bot,
        health: pb.health,
        alive: pb.alive,
        weapon: pb.weapon,
        speed: pb.speed,
        reloading: pb.reloading,
        kills: pb.kills,
        deaths: pb.deaths,
        height: lerp(pa.height, pb.height, f),
        yaw: lerpAngle(pa.yaw, pb.yaw, f),
        pitch: lerp(pa.pitch, pb.pitch, f),
        pos: {
          x: lerp(pa.pos[0], pb.pos[0], f),
          y: lerp(pa.pos[1], pb.pos[1], f),
          z: lerp(pa.pos[2], pb.pos[2], f),
        },
      };
    });
  }

  _decorate(players) {
    return players.map((p) => ({
      ...p,
      pos: { x: p.pos[0], y: p.pos[1], z: p.pos[2] },
    }));
  }

  latestPlayers() {
    const last = this.snapshots[this.snapshots.length - 1];
    return last ? last.players : [];
  }
}

const lerp = (a, b, t) => a + (b - a) * t;

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
