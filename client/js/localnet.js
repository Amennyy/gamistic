/**
 * Offline transport: runs the authoritative simulation in the browser.
 *
 * Static hosts (Vercel, Netlify, GitHub Pages, Cloudflare Pages, S3) cannot run
 * a persistent WebSocket server, so on those platforms the match is simulated
 * locally by the very same `Game` class the Node server uses. Because
 * `server/game.js` and `shared/*` are free of Node APIs and DOM APIs, the same
 * code that validates shots on a server can own the match inside the tab.
 *
 * `LocalNet` deliberately exposes the exact surface of `NetClient`, so the rest
 * of the client - prediction, reconciliation, HUD, audio - is unchanged. The
 * only difference is that bots are the only opponents and latency is zero.
 */

import { NetClient } from './net.js';
import { Game } from '../../server/game.js';
import { NET } from '../../shared/constants.js';
import { sanitiseInput, sanitiseFire } from '../../shared/protocol.js';

const nowSec = () => performance.now() / 1000;

export class LocalNet extends NetClient {
  constructor(handlers = {}) {
    super(handlers);
    this.offline = true;
    this.game = null;
    this.loop = null;
    this.lastStepAt = 0;
    this.accumulator = 0;
    this._resolve = null;
  }

  connect({ name, team, loadout }) {
    return new Promise((resolve, reject) => {
      let settled = false;
      this._resolve = (msg) => {
        if (settled) return;
        settled = true;
        resolve(msg);
      };
      this.name = name;
      this.team = team && team !== 'auto' ? team : 'blue';

      try {
        this.game = new Game({
          send: (id, msg) => {
            if (this.playerId === null || id === this.playerId) this._emit(msg);
          },
          broadcast: (msg) => this._emit(msg),
          log: () => {},
        });

        const player = this.game.addHuman({
          name,
          team: team && team !== 'auto' ? team : undefined,
          send: (msg) => this._emit(msg),
        });
        this.playerId = player.id;
        if (Array.isArray(loadout) && loadout.length >= 2) {
          this.game.setLoadout(player, loadout);
        }

        this.connected = true;
        this._startLoop();

        // The welcome was delivered synchronously by addHuman; if the local
        // match failed to build, fail loudly instead of hanging on the menu.
        setTimeout(() => {
          if (!settled) {
            settled = true;
            reject(new Error('Local match failed to start'));
          }
        }, 2000);
      } catch (err) {
        reject(err);
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Simulation loop                                                     */
  /* ------------------------------------------------------------------ */
  _startLoop() {
    const step = 1 / NET.TICK_HZ;
    this.lastStepAt = performance.now();
    this.accumulator = 0;

    this.loop = setInterval(() => {
      if (!this.game) return;
      const now = performance.now();
      let dt = (now - this.lastStepAt) / 1000;
      this.lastStepAt = now;
      if (dt > 0.25) dt = 0.25; // tab throttling must not teleport anyone
      this.accumulator += dt;

      let steps = 0;
      while (this.accumulator >= step && steps < 8) {
        this.game.update(step);
        this.accumulator -= step;
        steps += 1;
      }
      if (steps === 8) this.accumulator = 0;
    }, 1000 / NET.TICK_HZ);
  }

  _stopLoop() {
    if (this.loop) clearInterval(this.loop);
    this.loop = null;
    this.game = null;
  }

  /* ------------------------------------------------------------------ */
  /* Message routing (same shapes the WebSocket server sends)            */
  /* ------------------------------------------------------------------ */
  /**
   * Delivers a message the way a socket would: as a copy.
   *
   * Passing the simulation's own objects straight to the client let predicted
   * fire mutate authoritative ammo (one client shot spent two rounds, and the
   * server's rate gate saw the wrong magazine). Serialising the message is both
   * the cheapest fix and the honest model of what the network does.
   */
  _emit(msg) {
    this._onMessage(JSON.parse(JSON.stringify(msg)));
  }

  _onMessage(msg) {
    switch (msg.t) {
      case 'welcome': {
        this.playerId = msg.id;
        this.match = msg.match;
        this.you = msg.you;
        this.serverTimeOffset = msg.serverTime - nowSec();
        this.handlers.onWelcome?.(msg);
        this._resolve?.(msg);
        break;
      }
      case 'snap': {
        this.tick = msg.tick;
        this.snapshots.push({ time: msg.time, players: msg.players, receivedAt: nowSec() });
        if (this.snapshots.length > NET.SNAPSHOT_BUFFER) this.snapshots.shift();
        this.match = msg.match;
        this.you = msg.you;
        const sample = msg.time - nowSec();
        this.serverTimeOffset = sample;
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
      case 'error':
        this.handlers.onError?.(msg);
        break;
      default:
        break;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Intents                                                             */
  /* ------------------------------------------------------------------ */
  get player() {
    return this.game && this.playerId !== null ? this.game.players.get(this.playerId) : null;
  }

  sendInput(input) {
    if (!this.game) return;
    const player = this.player;
    if (!player) return;
    const clean = sanitiseInput({ ...input, t: 'input' });
    if (clean) this.game.queueInput(player, clean);
  }

  sendFire(yaw, pitch, shotIndex) {
    if (!this.game) return;
    const player = this.player;
    if (!player) return;
    const clean = sanitiseFire({ yaw, pitch, shotIndex, clientTime: this.serverNow() });
    if (clean) this.game.fire(player, clean);
  }

  requestReload() {
    if (this.game && this.player) this.game.requestReload(this.player);
  }

  requestSwitch(slot) {
    if (this.game && this.player) this.game.requestSwitch(this.player, slot);
  }

  setLoadout(loadout) {
    if (this.game && this.player) this.game.setLoadout(this.player, loadout);
  }

  ping() {
    this.pingSentAt = performance.now();
    this.rtt = 0;
  }

  send() {
    // No wire, no messages to send.
  }

  disconnect() {
    if (!this.game && !this.connected) return; // idempotent: callers may clean up twice
    this._stopLoop();
    this.connected = false;
    this.snapshots.length = 0;
    this.handlers.onDisconnect?.();
  }
}

export default LocalNet;
