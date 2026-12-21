/**
 * HUD controller. DOM based: cheap, crisp at any resolution, and trivially
 * accessible/restylable compared with drawing UI into the WebGL canvas.
 */

import { WEAPONS } from '../../shared/weapons.js';
import { MATCH, TEAM_INFO, clamp } from '../../shared/constants.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

export class HUD {
  constructor() {
    this.root = $('#hud');
    this.healthValue = $('#health-value');
    this.healthFill = $('#health-fill');
    this.operatorName = $('#operator-name');
    this.streakValue = $('#streak-value');

    this.weaponName = $('#weapon-name');
    this.weaponRole = $('#weapon-role');
    this.ammoMag = $('#ammo-mag');
    this.ammoReserve = $('#ammo-reserve');
    this.reloadBar = $('.reload-bar');
    this.reloadFill = $('#reload-fill');
    this.weaponSlots = $('#weapon-slots');

    this.crosshair = $('#crosshair');
    this.scope = $('#scope');
    this.hitmarkerEl = $('#hitmarker');
    this.damageLayer = $('#damage-layer');
    this.killfeedEl = $('#killfeed');
    this.bannerEl = $('#banner');
    this.clockValue = $('#clock-value');
    this.matchState = $('#match-state');
    this.objectiveText = $('#objective-text');

    this.deathScreen = $('#death-screen');
    this.deathBy = $('#death-by');
    this.respawnCount = $('#respawn-count');
    this.deathVisible = false;

    this.scoreboard = $('#scoreboard');
    this.sbBlue = $('#sb-blue');
    this.sbRed = $('#sb-red');
    this.sbPing = $('#sb-ping');

    this.matchEnd = $('#match-end');
    this.meWinner = $('#me-winner');
    this.meStats = $('#me-stats');
    this.meCountdown = $('#me-countdown');

    this.netPing = $('#net-ping');
    this.netTick = $('#net-tick');
    this.netFps = $('#net-fps');
    this.hintEl = $('#hint');
    this.toastEl = $('#toast');

    this._bannerTimer = null;
    this._toastTimer = null;
    this._lastSlots = '';
    this._matchEndVisible = false;
    this._lastSecond = -1;
  }

  show() {
    this.root.classList.remove('hidden');
  }

  hide() {
    this.root.classList.add('hidden');
  }

  setName(name) {
    this.operatorName.textContent = name;
  }

  /* ----------------------------- match ------------------------------- */
  setMatch(match) {
    if (!match) return;
    for (const el of $$('[data-score-blue]')) el.textContent = String(match.scores.blue);
    for (const el of $$('[data-score-red]')) el.textContent = String(match.scores.red);

    const t = Math.max(0, match.timeLeft ?? 0);
    const mm = Math.floor(t / 60);
    const ss = Math.floor(t % 60);
    this.clockValue.textContent = `${mm}:${String(ss).padStart(2, '0')}`;

    const countdown = Math.ceil(match.countdown ?? 0);
    const stateLabel =
      match.state === 'warmup'
        ? `WARMUP ${countdown}`
        : match.state === 'live'
          ? 'LIVE'
          : `COMPLETE ${countdown}`;
    this.matchState.textContent = stateLabel;
    this.objectiveText.textContent =
      match.state === 'live'
        ? `Eliminate hostiles. First to ${match.scoreLimit} wins.`
        : match.state === 'warmup'
          ? 'Weapons free at match start. Take position.'
          : 'Match complete. Redeploying shortly.';
  }

  setWarmup(seconds) {
    this._warmupRemaining = Math.max(0, seconds);
  }

  banner(text, sub = '', duration = 1800) {
    this.bannerEl.innerHTML = `${text}${sub ? `<span class="sub">${sub}</span>` : ''}`;
    this.bannerEl.classList.remove('hidden');
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => this.bannerEl.classList.add('hidden'), duration);
  }

  killfeed(msg, myId) {
    const row = document.createElement('div');
    row.className = 'kf-row';
    const killerIsMe = msg.killer === myId;
    const victimIsMe = msg.victim === myId;
    const killerColor = msg.killerTeam === 'blue' ? 'var(--blue)' : 'var(--red)';
    const victimColor = msg.victimTeam === 'blue' ? 'var(--blue)' : 'var(--red)';
    const w = WEAPONS[msg.weapon];
    row.innerHTML = `
      <span class="n${killerIsMe ? ' me' : ''}" style="color:${killerColor}">${escapeHtml(msg.killerName)}</span>
      <span class="w">${w ? w.name : '—'}${msg.headshot ? ' <span class="hs">◉</span>' : ''}</span>
      <span class="n${victimIsMe ? ' me' : ''}" style="color:${victimColor}">${escapeHtml(msg.victimName)}</span>`;
    this.killfeedEl.prepend(row);
    while (this.killfeedEl.children.length > 5) this.killfeedEl.lastChild.remove();
    setTimeout(() => {
      row.style.transition = 'opacity 0.3s';
      row.style.opacity = '0';
      setTimeout(() => row.remove(), 320);
    }, 6500);
  }

  /* ---------------------------- feedback ----------------------------- */
  hitmarker(lethal = false, headshot = false) {
    const el = this.hitmarkerEl;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.toggle('kill', lethal || headshot);
    el.classList.add('show');
  }

  damage(dir, from, myPos, myYaw) {
    const layer = this.damageLayer;
    layer.classList.remove('flash');
    void layer.offsetWidth;
    layer.classList.add('flash');

    if (from && myPos) {
      const dx = from[0] - myPos.x;
      const dz = from[2] - myPos.z;
      const worldAngle = Math.atan2(dx, dz);
      const local = worldAngle - myYaw;
      const arc = document.createElement('div');
      arc.className = 'dmg-arc';
      arc.style.transform = `rotate(${(-local * 180) / Math.PI}deg)`;
      layer.appendChild(arc);
      setTimeout(() => arc.remove(), 1000);
    }
    setTimeout(() => layer.classList.remove('flash'), 460);
  }

  /* ----------------------------- vitals ------------------------------ */
  updateVitals(health) {
    const h = Math.max(0, Math.min(100, Math.round(health)));
    if (this.healthValue.textContent !== String(h)) this.healthValue.textContent = String(h);
    this.healthFill.style.width = `${h}%`;
    this.healthFill.classList.toggle('low', h <= 40);
  }

  updateWeapon(state) {
    const w = WEAPONS[state.weapon];
    if (!w) return;
    this.weaponName.textContent = w.name;
    this.weaponRole.textContent = w.role.toUpperCase();
    const ammo = state.ammo || { mag: 0, reserve: 0 };
    this.ammoMag.textContent = String(ammo.mag);
    this.ammoReserve.textContent = String(ammo.reserve);
    this.ammoMag.classList.toggle('low', ammo.mag <= Math.ceil(w.magSize * 0.25));

    this.reloadBar.classList.toggle('active', state.reloading);
    if (state.reloading) {
      this.reloadFill.style.width = `${Math.round(clamp(state.reloadProgress, 0, 1) * 100)}%`;
    } else {
      this.reloadFill.style.width = '0%';
    }

    const key = state.loadout.join(',') + ':' + state.slot;
    if (key !== this._lastSlots) {
      this._lastSlots = key;
      this.weaponSlots.innerHTML = state.loadout
        .map((id, i) => {
          const ww = WEAPONS[id];
          return `<span class="wslot${i === state.slot ? ' active' : ''}">${i + 1} ${ww ? ww.name.split(' ')[0] : ''}</span>`;
        })
        .join('');
    }
  }

  updateStreak(streak) {
    this.streakValue.textContent = `STREAK ${streak ?? 0}`;
  }

  updateCrosshair(spreadDeg, adsBlend, alive) {
    const px = clamp(4 + spreadDeg * 7, 4, 46);
    this.crosshair.style.setProperty('--gap', `${px}px`);
    this.crosshair.classList.toggle('ads', adsBlend > 0.6);
    this.crosshair.classList.toggle('hidden-cross', !alive || adsBlend > 0.94);
  }

  setScope(on) {
    this.scope.classList.toggle('hidden', !on);
    this.crosshair.classList.toggle('hidden-cross', on);
  }

  setNetgraph(ping, tick, fps) {
    this.netPing.textContent = `${Math.round(ping)} ms`;
    this.netTick.textContent = tick !== null && tick !== undefined ? String(tick) : '--';
    this.netFps.textContent = String(fps);
  }

  /* ------------------------------ death ------------------------------ */
  showDeath(killerName) {
    this.deathVisible = true;
    this.deathBy.textContent = killerName ? `BY — ${killerName.toUpperCase()}` : 'BY — UNKNOWN';
    this.deathScreen.classList.remove('hidden');
    this.setScope(false);
  }

  hideDeath() {
    this.deathVisible = false;
    this.deathScreen.classList.add('hidden');
  }

  updateRespawn(seconds, alive) {
    if (alive) {
      if (this.deathVisible) this.hideDeath();
      this._lastSecond = -1;
      return;
    }
    const n = Math.max(0, Math.ceil(seconds));
    if (n !== this._lastSecond) {
      this._lastSecond = n;
      this.respawnCount.textContent = String(n);
    }
  }

  /* --------------------------- scoreboard ---------------------------- */
  toggleScoreboard(show, players = [], myId = null, match = null) {
    if (!show) {
      this.scoreboard.classList.add('hidden');
      return;
    }
    this.scoreboard.classList.remove('hidden');
    this.updateScoreboard(players, myId, match);
  }

  updateScoreboard(players, myId, match) {
    if (this.scoreboard.classList.contains('hidden')) return;
    const build = (team) => {
      const members = players.filter((p) => p.team === team).sort((a, b) => b.kills - a.kills);
      const rows = members
        .map(
          (p) => `<div class="sb-row${p.id === myId ? ' me' : ''}">
            <span class="${p.bot ? 'bot' : ''}">${escapeHtml(p.name)}${p.alive ? '' : ' ✕'}</span>
            <span>${p.kills}</span><span>${p.deaths}</span><span>${p.bot ? 'AI' : '—'}</span>
          </div>`
        )
        .join('');
      return `<div class="sb-row head"><span>OPERATOR</span><span>K</span><span>D</span><span>PING</span></div>${rows}`;
    };
    this.sbBlue.innerHTML = build('blue');
    this.sbRed.innerHTML = build('red');
    const me = players.find((p) => p.id === myId);
    this.sbPing.textContent = me ? `${me.ping ?? '--'} ms` : '-- ms';
  }

  /* --------------------------- match end ----------------------------- */
  showMatchEnd(match, myId, players) {
    this._matchEndVisible = true;
    this.matchEnd.classList.remove('hidden');
    const winner = match.winner ? TEAM_INFO[match.winner] : null;
    this.meWinner.textContent = winner ? `${winner.short} VICTORY` : 'DRAW';
    this.meWinner.style.color = winner ? winner.tint : 'var(--text)';
    for (const el of $$('[data-score-blue]')) el.textContent = String(match.scores.blue);
    for (const el of $$('[data-score-red]')) el.textContent = String(match.scores.red);
    const me = players.find((p) => p.id === myId);
    this.meStats.innerHTML = me
      ? `<span>KILLS ${me.kills}</span><span>DEATHS ${me.deaths}</span><span>K/D ${(me.kills / Math.max(1, me.deaths)).toFixed(2)}</span>`
      : '';
  }

  hideMatchEnd() {
    this._matchEndVisible = false;
    this.matchEnd.classList.add('hidden');
  }

  updateMatchEnd(countdown) {
    if (!this._matchEndVisible) return;
    this.meCountdown.textContent = String(Math.max(0, Math.ceil(countdown)));
  }

  get matchEndVisible() {
    return this._matchEndVisible;
  }

  /* ------------------------------ misc ------------------------------- */
  showHint(text) {
    this.hintEl.textContent = text;
    this.hintEl.classList.remove('hidden');
  }

  hideHint() {
    this.hintEl.classList.add('hidden');
  }

  toast(text, ms = 2600) {
    this.toastEl.textContent = text;
    this.toastEl.classList.remove('hidden');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.toastEl.classList.add('hidden'), ms);
  }

  setObjective(text) {
    this.objectiveText.textContent = text;
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
