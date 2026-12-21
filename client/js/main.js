/**
 * PROJECT FRONTLINE - application entry point.
 *
 * Owns the frame loop, menu/deploy flow, network event routing and the bridge
 * between simulation state and presentation (HUD, audio, effects).
 */

import { World } from './world.js';
import { ViewModel } from './viewmodel.js';
import { LocalPlayer } from './player.js';
import { NetClient } from './net.js';
import { LocalNet } from './localnet.js';
import { InputManager } from './input.js';
import { AudioEngine } from './audio.js';
import { HUD } from './hud.js';
import { TouchControls } from './touch.js';
import { loadSettings, saveSettings, resetSettings, isTouchDevice } from './settings.js';
import { CollisionWorld } from '../../shared/collision.js';
import { MAP } from '../../shared/map.js';
import { WEAPONS, WEAPON_ORDER } from '../../shared/weapons.js';
import { MATCH, NET, TEAM_INFO } from '../../shared/constants.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const settings = loadSettings();
const canvas = $('#scene');
const hud = new HUD();
const audio = new AudioEngine(settings);
const world = new World(canvas, settings);
const viewmodel = new ViewModel(world.renderer, settings);
const input = new InputManager(canvas, settings);
const collisionWorld = new CollisionWorld(MAP.colliders);

const player = new LocalPlayer({
  world: collisionWorld,
  viewport: world,
  camera: world.camera,
  input,
  audio,
  settings,
  hud,
  viewmodel,
  net: null,
});

let lockLossPausedAt = -1000;

const app = {
  mode: 'menu', // menu | connecting | playing
  playing: false,
  paused: false,
  matchEndAt: null,
  frame: 0,
};

const netHandlers = {
  onWelcome: handleWelcome,
  onSnapshot: handleSnapshot,
  onShot: handleShot,
  onDamage: handleDamage,
  onKill: handleKill,
  onRespawn: handleRespawn,
  onMatch: handleMatch,
  onPlayerJoin: (msg) => hud.toast(`${msg.player.name} joined ${TEAM_INFO[msg.player.team]?.short ?? ''}`),
  onPlayerLeave: (msg) => hud.toast(`${msg.name} left the match`),
  onWeaponEvent: handleWeaponEvent,
  onDisconnect: handleDisconnect,
  onError: (msg) => hud.toast(`Server: ${msg.code ?? 'error'}`),
};

/** Transport can be swapped at deploy time: WebSocket server, or local AI. */
let net = new NetClient(netHandlers);
player.net = net;
let serverOnline = false;

/* ------------------------------------------------------------------ */
/* Input wiring                                                        */
/* ------------------------------------------------------------------ */
const touch = new TouchControls(input, settings, {
  onReload: () => player.requestReload(),
  onSwitch: () => cycleWeapon(),
});
if (isTouchDevice() && touch.state) input.mergeTouch(touch.state);

input
  .on('onReload', () => player.requestReload())
  .on('onSwitch', (slot) => player.requestSwitch(slot))
  .on('onScoreboard', (show) => {
    if (!app.playing) return;
    hud.toggleScoreboard(show, net.latestPlayers(), player.id, net.match);
  })
  .on('onPause', () => {
    if (app.paused) {
      // Esc that released pointer lock also arrives as a keydown in some
      // browsers; ignore it so the menu does not close and immediately reopen.
      if (performance.now() - lockLossPausedAt < 450) return;
      closePause();
    } else if (app.playing) {
      openPause();
    }
  })
  .on('onPointerLockLost', () => {
    if (app.playing && !app.paused && player.alive && !input.touch && !input.fallbackLook) {
      openPause();
      lockLossPausedAt = performance.now();
    }
  })
  .on('onEngage', () => audio.ensure());

function cycleWeapon() {
  const next = (player.slot + 1) % player.loadout.length;
  player.requestSwitch(next);
}

/* ------------------------------------------------------------------ */
/* Deploy flow                                                         */
/* ------------------------------------------------------------------ */
const menuEl = $('#menu');
const pauseEl = $('#pause');
const callsignEl = $('#callsign');
const teamSelect = $('#team-select');
const deployBtn = $('#deploy');
const serverStatus = $('#server-status');

function randomCallsign() {
  return `OPERATOR-${Math.floor(Math.random() * 900 + 100)}`;
}

function initMenu() {
  callsignEl.value = settings.callsign || '';
  callsignEl.placeholder = randomCallsign();
  teamSelect.value = settings.team || 'auto';
  $('#share-url').textContent = window.location.origin === 'null' ? window.location.href : window.location.origin;

  callsignEl.addEventListener('input', () => {
    settings.callsign = callsignEl.value.trim();
    saveSettings(settings);
  });
  teamSelect.addEventListener('change', () => {
    settings.team = teamSelect.value;
    saveSettings(settings);
  });

  deployBtn.addEventListener('click', deploy);
  $('#deploy-offline').addEventListener('click', deploy);

  for (const tab of $$('.tab')) {
    tab.addEventListener('click', () => selectTab(tab.dataset.tab));
  }

  buildLoadoutCards();
  bindSettingsUI();
  fetchStatus();
  setInterval(fetchStatus, 15000);
}

async function fetchStatus() {
  try {
    const res = await fetch('/health', { cache: 'no-store' });
    const data = await res.json();
    // A static host may answer 200 with index.html for unknown paths, so a
    // successful response is not enough: the body has to be a real health probe.
    if (data?.ok !== true) throw new Error('not a game server');
    serverOnline = true;
    serverStatus.textContent = `ONLINE · ${data.players} HUMAN · ${data.bots} AI`;
    serverStatus.classList.remove('offline');
    deployBtn.textContent = 'DEPLOY TO KARST';
  } catch {
    serverOnline = false;
    serverStatus.textContent = 'NO SERVER · OFFLINE PRACTICE AVAILABLE';
    serverStatus.classList.add('offline');
    deployBtn.textContent = 'DEPLOY OFFLINE (VS AI)';
  }
}

function selectTab(name) {
  for (const tab of $$('.tab')) tab.classList.toggle('active', tab.dataset.tab === name);
  for (const pane of $$('.pane')) pane.classList.toggle('active', pane.dataset.pane === name);
}

async function deploy() {
  if (app.playing) {
    // Used as "return to match" from the settings view.
    menuEl.classList.add('hidden');
    closePause();
    return;
  }
  if (app.mode === 'connecting') return;
  audio.ensure();
  app.mode = 'connecting';
  deployBtn.disabled = true;
  deployBtn.textContent = 'CONNECTING…';
  const name = (callsignEl.value.trim() || callsignEl.placeholder || randomCallsign()).slice(0, 16);
  settings.callsign = name;
  saveSettings(settings);
  hud.setName(name);

  try {
    if (serverOnline) {
      try {
        await net.connect({
          name,
          team: settings.team,
          loadout: [settings.primary, settings.secondary],
        });
      } catch (err) {
        // The health probe said online but the match server refused us: rather
        // than dead-ending the player, start a local match and say so.
        hud.toast(err.message || 'Server unavailable — starting AI practice', 4200);
        await startLocalMatch(name);
      }
    } else {
      await startLocalMatch(name);
    }
  } catch (err) {
    app.mode = 'menu';
    deployBtn.disabled = false;
    deployBtn.textContent = 'DEPLOY TO KARST';
    serverStatus.textContent = 'OFFLINE';
    serverStatus.classList.add('offline');
    hud.toast(err.message || 'Unable to join the match', 4200);
  }
}

/**
 * Runs the authoritative simulation inside the tab (static hosting, or a server
 * that is down). Same code as the Node server, bots as opponents.
 */
async function startLocalMatch(name) {
  net = new LocalNet(netHandlers);
  player.net = net;
  await net.connect({
    name,
    team: settings.team,
    loadout: [settings.primary, settings.secondary],
  });
}

function handleWelcome(msg) {
  player.onWelcome(msg);
  world.setLocalId(msg.id);
  hud.setName(msg.name);
  hud.show();
  hud.setMatch(msg.match);
  hud.setObjective(`Eliminate hostiles. First to ${msg.match.scoreLimit} wins.`);
  menuEl.classList.add('hidden');
  app.mode = 'playing';
  app.playing = true;
  app.paused = false;
  input.setEnabled(true);
  deployBtn.disabled = false;
  deployBtn.textContent = 'DEPLOY TO KARST';

  if (input.touch) {
    touch.setVisible(true);
    hud.showHint('LEFT STICK TO MOVE · DRAG RIGHT TO LOOK');
    setTimeout(() => hud.hideHint(), 5000);
  } else {
    input.requestLock();
    hud.showHint('CLICK TO CAPTURE MOUSE');
    setTimeout(() => hud.hideHint(), 4000);
  }
  if (net.offline) {
    hud.banner('OFFLINE PRACTICE', 'AI OPPONENTS · NO SERVER CONNECTION', 2800);
    hud.setObjective('Practice against AI. First to 30 wins.');
  } else {
    hud.banner('DEPLOYED', `${MAP.name} · OPERATION BLACKOUT`, 2400);
  }
  audio.startAmbience();
}

/* ------------------------------------------------------------------ */
/* Network handlers                                                    */
/* ------------------------------------------------------------------ */
function handleSnapshot(msg) {
  player.onSnapshot(msg.you, msg.ack, msg.time);
  if (msg.match) {
    hud.setMatch(msg.match);
    hud.setWarmup(msg.match.countdown ?? 0);
    if (msg.you) {
      hud.updateStreak(msg.you.streak);
      if (!msg.you.alive) hud.updateRespawn(msg.you.respawnAt - net.serverNow(), false);
      else hud.updateRespawn(0, true);
    }
    if ($('#scoreboard') && !$('#scoreboard').classList.contains('hidden')) {
      hud.updateScoreboard(msg.players, player.id, msg.match);
    }
    if (msg.match.state === 'ended' && !hud.matchEndVisible) {
      beginMatchEnd(msg.match);
    }
    if (msg.match.state !== 'ended' && hud.matchEndVisible) {
      hud.hideMatchEnd();
      app.matchEndAt = null;
    }
  }
}

function beginMatchEnd(match) {
  app.matchEndAt = performance.now() + MATCH.ROUND_RESTART * 1000;
  hud.showMatchEnd(match, player.id, net.latestPlayers());
}

function handleShot(msg) {
  const from = { x: msg.origin[0], y: msg.origin[1], z: msg.origin[2] };
  const to = { x: msg.end[0], y: msg.end[1], z: msg.end[2] };
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dy, dz) || 1;
  const dir = { x: dx / len, y: dy / len, z: dz / len };

  const isLocalShooter = msg.shooter === player.id;
  world.spawnTracer(from, to, msg.hitType === 'player' ? 0xffd2a0 : 0xfff0cf);
  if (msg.hitType !== 'none') {
    const material = msg.hitType === 'player' ? (msg.zone === 'head' ? 'flesh_head' : 'flesh') : msg.surface;
    world.spawnImpact(to, { x: -dir.x, y: -dir.y, z: -dir.z }, material);
  }
  if (!isLocalShooter) {
    const muzzle = world.muzzlePosition(msg.shooter) || from;
    world.spawnMuzzleFlash(muzzle, 0.7);
  }

  const w = WEAPONS[msg.weapon] || WEAPONS.ar;
  if (!isLocalShooter) {
    const sp = audio.spatial(from, player.camera.position, player.aim.yaw, 80);
    audio.shot(w.audio, { pan: sp.pan, gain: Math.max(0.05, sp.gain), remote: true });
    audio.impact(msg.hitType === 'player' ? 'flesh' : msg.surface || 'concrete', {
      pan: sp.pan,
      gain: Math.max(0.05, sp.gain * 0.7),
    });
  } else if (msg.hitType === 'player') {
    hud.hitmarker(!!msg.lethal, msg.zone === 'head');
    audio.hitmarker(msg.zone === 'head');
  }
}

function handleDamage(msg) {
  player.health = msg.health;
  hud.damage(msg.dir, msg.from, player.move.pos, player.aim.yaw);
  hud.updateVitals(msg.health);
  audio.hurt();
  player.viewKick.pitch += (Math.random() - 0.5) * 0.03;
  player.viewKick.yaw += (Math.random() - 0.5) * 0.03;
  if (msg.health <= 0) player.die(msg.attackerName);
}

function handleKill(msg) {
  hud.killfeed(msg, player.id);
  if (msg.victim === player.id) {
    player.die(msg.killerName);
  } else if (msg.killer === player.id) {
    hud.hitmarker(true, msg.headshot);
    audio.hitmarker(true);
  }
}

function handleRespawn(msg) {
  player.onRespawn(msg);
  hud.hideDeath();
  if (!input.touch) setTimeout(() => input.requestLock(), 100);
}

function handleMatch(msg) {
  hud.setMatch(msg.match);
  if (msg.event === 'ended') {
    beginMatchEnd(msg.match);
  } else if (msg.event === 'started' || msg.match.state === 'warmup') {
    app.matchEndAt = null;
    hud.hideMatchEnd();
    hud.banner('NEW MATCH', 'TAKE POSITION', 2200);
  } else if (msg.event === 'live') {
    hud.banner('MATCH LIVE', 'WEAPONS FREE', 1600);
  }
}

function handleWeaponEvent(msg) {
  if (msg.t === 'switch') {
    if (WEAPONS[msg.weapon]) {
      player.weapon = msg.weapon;
      player.slot = Math.max(0, player.loadout.indexOf(msg.weapon));
      viewmodel.setWeapon(msg.weapon);
    }
  } else if (msg.t === 'reloadDone') {
    if (msg.ammo) player.ammo[msg.weapon] = msg.ammo;
    player.reloading = false;
    audio.click({ freq: 1500, gain: 0.3 });
  } else if (msg.t === 'dry') {
    audio.click({ freq: 600, gain: 0.3 });
    hud.toast('MAGAZINE EMPTY', 1200);
  } else if (msg.t === 'loadout' && msg.ammo) {
    player.loadout = msg.loadout;
    player.ammo = msg.ammo;
  }
}

function handleDisconnect() {
  if (app.mode === 'menu') return;
  app.playing = false;
  app.mode = 'menu';
  input.setEnabled(false);
  input.exitLock();
  touch.setVisible(false);
  hud.hide();
  hud.hideMatchEnd();
  pauseEl.classList.add('hidden');
  menuEl.classList.remove('hidden');
  deployBtn.disabled = false;
  deployBtn.textContent = 'DEPLOY TO KARST';
  hud.toast('Disconnected from the server', 4000);
  fetchStatus();
}

/* ------------------------------------------------------------------ */
/* Pause                                                               */
/* ------------------------------------------------------------------ */
function openPause() {
  if (!app.playing || app.paused) return;
  app.paused = true;
  input.setEnabled(false);
  input.exitLock();
  pauseEl.classList.remove('hidden');
  audio.suspend();
}

function closePause() {
  if (!app.paused) return;
  app.paused = false;
  pauseEl.classList.add('hidden');
  input.setEnabled(true);
  audio.resume();
  if (!input.touch) input.requestLock();
}

$('#resume').addEventListener('click', closePause);
$('#pause-settings').addEventListener('click', () => {
  pauseEl.classList.add('hidden');
  menuEl.classList.remove('hidden');
  selectTab('settings');
  app.paused = true;
  deployBtn.textContent = 'RETURN TO MATCH';
});
for (const tab of $$('.tab')) {
  tab.addEventListener('click', () => {
    if (app.playing) deployBtn.textContent = 'RETURN TO MATCH';
  });
}
$('#leave').addEventListener('click', () => {
  net.disconnect();
  setTimeout(() => location.reload(), 120);
});

/* ------------------------------------------------------------------ */
/* Loadout + settings UI                                               */
/* ------------------------------------------------------------------ */
function buildLoadoutCards() {
  const grid = $('#loadout-grid');
  grid.innerHTML = WEAPON_ORDER.map((id) => {
    const w = WEAPONS[id];
    const accuracy = Math.round(100 - w.spread.hip * 12);
    const handling = Math.round(100 - w.adsTime * 90 - w.reloadTime * 8);
    const power = Math.round((w.damage / 92) * 100);
    const rate = Math.round((w.rpm / 640) * 100);
    const primary = settings.primary === id;
    const secondary = settings.secondary === id;
    return `<div class="gun-card${primary || secondary ? ' selected' : ''}" data-weapon="${id}">
      <div class="tier">${primary ? 'PRIMARY' : secondary ? 'SECONDARY' : w.role.toUpperCase()}</div>
      <div class="pick"></div>
      <h4>${w.name}</h4>
      <div class="role">${w.role.toUpperCase()}</div>
      <div class="bars">
        ${bar('DAMAGE', power)}${bar('FIRE RATE', rate)}${bar('ACCURACY', accuracy)}${bar('HANDLING', handling)}
      </div>
      <div class="desc">${w.magSize} ROUNDS · ${(60 / w.rpm).toFixed(2)}s CYCLE · ${w.auto ? 'AUTOMATIC' : 'SEMI / BOLT'}${w.scoped ? ' · SCOPED' : ''}</div>
    </div>`;
  }).join('');

  for (const card of grid.querySelectorAll('.gun-card')) {
    card.addEventListener('click', () => {
      const id = card.dataset.weapon;
      if (id === 'pistol') return;
      if (settings.primary === id) {
        [settings.primary, settings.secondary] = [settings.secondary, settings.primary];
      } else if (settings.secondary === id) {
        settings.secondary = settings.primary === id ? settings.secondary : settings.secondary;
        settings.primary = id;
        if (settings.primary === settings.secondary) settings.secondary = id === 'ar' ? 'sniper' : 'ar';
      } else {
        settings.primary = id;
        if (settings.secondary === id) settings.secondary = id === 'ar' ? 'sniper' : 'ar';
      }
      saveSettings(settings);
      buildLoadoutCards();
      if (net.connected) net.setLoadout([settings.primary, settings.secondary]);
    });
  }
}

function bar(label, pct) {
  return `<div class="bar-row"><span>${label}</span><div class="bar-track"><div class="bar-fill" style="width:${Math.max(6, Math.min(100, pct))}%"></div></div></div>`;
}

const RANGE_BINDINGS = [
  ['#s-sensitivity', 'sensitivity', (v) => v.toFixed(2)],
  ['#s-adsMultiplier', 'adsMultiplier', (v) => v.toFixed(2)],
  ['#s-fov', 'fov', (v) => `${Math.round(v)}°`],
  ['#s-renderScale', 'renderScale', (v) => `${Math.round(v * 100)}%`],
  ['#s-volume', 'volume', (v) => `${Math.round(v * 100)}%`],
];

const CHECK_BINDINGS = [
  ['#s-invertY', 'invertY'],
  ['#s-aimToggle', 'aimToggle'],
  ['#s-showFps', 'showFps'],
];

function bindSettingsUI() {
  for (const [sel, key, fmt] of RANGE_BINDINGS) {
    const el = $(sel);
    el.value = settings[key];
    const out = document.querySelector(`[data-out="${key}"]`);
    if (out) out.textContent = fmt(settings[key]);
    el.addEventListener('input', () => {
      settings[key] = Number(el.value);
      if (out) out.textContent = fmt(settings[key]);
      saveSettings(settings);
      applySettings();
    });
  }
  for (const [sel, key] of CHECK_BINDINGS) {
    const el = $(sel);
    el.checked = !!settings[key];
    el.addEventListener('change', () => {
      settings[key] = el.checked;
      saveSettings(settings);
      applySettings();
    });
  }
  const graphics = $('#s-graphics');
  graphics.value = settings.graphics;
  graphics.addEventListener('change', () => {
    settings.graphics = graphics.value;
    saveSettings(settings);
    applySettings();
  });
  $('#reset-settings').addEventListener('click', () => {
    const fresh = resetSettings();
    Object.assign(settings, fresh);
    for (const [sel, key] of RANGE_BINDINGS) {
      const el = $(sel);
      el.value = settings[key];
      const out = document.querySelector(`[data-out="${key}"]`);
      if (out) out.textContent = RANGE_BINDINGS.find((b) => b[1] === key)[2](settings[key]);
    }
    for (const [sel, key] of CHECK_BINDINGS) $(sel).checked = !!settings[key];
    $('#s-graphics').value = settings.graphics;
    buildLoadoutCards();
    applySettings();
    hud.toast('Settings reset');
  });
}

function applySettings() {
  audio.setVolume(settings.volume);
  world.setQuality(settings.graphics);
  world.resize();
  touch.applyScale(settings.touchScale || 1);
  $('#netgraph').style.display = settings.showFps ? '' : 'none';
}

/* ------------------------------------------------------------------ */
/* Frame loop                                                          */
/* ------------------------------------------------------------------ */
let lastTime = performance.now();
let accumulator = 0;
let frames = 0;
let fpsAccum = 0;
let fps = 0;
let menuTime = 0;

function frame(now) {
  const dt = Math.min(0.1, (now - lastTime) / 1000);
  lastTime = now;
  frames += 1;
  fpsAccum += dt;
  if (fpsAccum >= 0.4) {
    fps = Math.round(frames / fpsAccum);
    frames = 0;
    fpsAccum = 0;
    updateFpsTags();
  }

  input.update();

  if (app.playing && !app.paused) {
    accumulator += dt;
    let steps = 0;
    while (accumulator >= 1 / NET.INPUT_HZ && steps < 6) {
      player.fixedUpdate(1 / NET.INPUT_HZ);
      accumulator -= 1 / NET.INPUT_HZ;
      steps += 1;
    }
    if (steps === 6) accumulator = 0;

    player.updateVisual(dt);
    world.syncPlayers(net.entitiesAt(net.renderTime()), dt);
    world.updateEffects(dt);
    world.setSkyRotation(now * 0.001);
    hud.setNetgraph(net.rtt, net.tick, fps);

    if (app.matchEndAt) hud.updateMatchEnd((app.matchEndAt - now) / 1000);
    if (!player.alive) hud.updateRespawn(player.respawnAt - net.serverNow(), false);
    if (!hud.scoreboard.classList.contains('hidden')) {
      hud.updateScoreboard(net.latestPlayers(), player.id, net.match);
    }
    hud.updateVitals(player.health);
  } else if (app.playing && app.paused) {
    // Paused: freeze the frame, keep the world visible behind the overlay.
    world.updateEffects(0);
  } else {
    menuTime += dt;
    const radius = 33;
    const a = menuTime * 0.05;
    world.camera.position.set(Math.cos(a) * radius, 15 + Math.sin(a * 0.7) * 1.6, Math.sin(a) * radius);
    world.camera.lookAt(0, 2.5, 0);
    world.setFov(app.mode === 'menu' ? 62 : 80);
    world.syncPlayers([], dt);
    world.updateEffects(dt);
    world.setSkyRotation(now * 0.001);
  }

  world.render();
  if (app.playing && !app.paused && player.alive) {
    world.renderOverlay(viewmodel.scene, viewmodel.camera);
  }

  requestAnimationFrame(frame);
}

function updateFpsTags() {
  $('#fps-tag').textContent = `${fps} FPS`;
}

window.addEventListener('resize', () => {
  world.resize();
  viewmodel.camera.aspect = window.innerWidth / window.innerHeight;
  viewmodel.camera.updateProjectionMatrix();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    audio.suspend();
    if (app.playing && !app.paused) openPause();
  } else if (!app.paused) {
    audio.resume();
  }
});

/* ------------------------------------------------------------------ */
/* Boot                                                               */
/* ------------------------------------------------------------------ */
function boot() {
  initMenu();
  applySettings();
  world.resize();
  viewmodel.camera.aspect = window.innerWidth / window.innerHeight;
  viewmodel.camera.updateProjectionMatrix();
  world.setLocalId(null);
  hud.setName(settings.callsign || 'OPERATOR');

  const loadFill = $('#load-fill');
  const loadSub = $('#load-sub');
  const stages = ['compiling materials…', 'building collision…', 'lighting Karst facility…', 'spawning simulation…'];
  let stage = 0;
  const tick = setInterval(() => {
    stage += 1;
    loadFill.style.width = `${Math.min(100, 30 + stage * 22)}%`;
    if (stages[stage]) loadSub.textContent = stages[stage];
    if (stage >= stages.length) {
      clearInterval(tick);
      loadFill.style.width = '100%';
      setTimeout(() => {
        $('#loading').classList.add('done');
        setTimeout(() => $('#loading').classList.add('hidden'), 420);
      }, 220);
    }
  }, 170);

  requestAnimationFrame((t) => {
    lastTime = t;
    frame(t);
  });
}

boot();

// Expose a tiny debug handle for QA and for the browser console. `net` is
// swapped when deploying offline, so expose it through a getter.
const debugApi = { player, world, settings, hud, input };
Object.defineProperty(debugApi, 'net', { get: () => net, enumerable: true });
window.FRONTLINE = debugApi;
