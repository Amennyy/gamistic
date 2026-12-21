/**
 * Persisted user settings. Everything the player can tune lives here, with sane
 * defaults so a first launch is immediately playable on PC and mobile.
 */

const KEY = 'frontline.settings.v1';

export const DEFAULT_SETTINGS = {
  // input
  sensitivity: 1.0,
  adsMultiplier: 0.72,
  fov: 80,
  invertY: false,
  aimToggle: false,
  // video
  graphics: 'medium',
  renderScale: 1.0,
  showFps: true,
  // audio
  volume: 0.8,
  // identity / loadout
  callsign: '',
  team: 'auto',
  primary: 'ar',
  secondary: 'sniper',
  // ui
  touchScale: 1,
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* storage disabled (private mode) - settings simply do not persist */
  }
}

export function resetSettings() {
  const fresh = { ...DEFAULT_SETTINGS };
  saveSettings(fresh);
  return fresh;
}

export const QUALITY_PROFILES = {
  low: {
    label: 'LOW',
    pixelRatioCap: 1,
    shadows: false,
    shadowMapSize: 512,
    anisotropy: 1,
    textures: 256,
    fogFar: 120,
    postprocessing: false,
    pointLights: 0,
    maxDecals: 24,
    particles: 260,
  },
  medium: {
    label: 'MEDIUM',
    pixelRatioCap: 1.5,
    shadows: true,
    shadowMapSize: 1024,
    anisotropy: 4,
    textures: 512,
    fogFar: 155,
    postprocessing: false,
    pointLights: 2,
    maxDecals: 48,
    particles: 520,
  },
  high: {
    label: 'HIGH',
    pixelRatioCap: 2,
    shadows: true,
    shadowMapSize: 2048,
    anisotropy: 8,
    textures: 512,
    fogFar: 185,
    postprocessing: true,
    pointLights: 4,
    maxDecals: 96,
    particles: 900,
  },
};

export function qualityProfile(name) {
  return QUALITY_PROFILES[name] || QUALITY_PROFILES.medium;
}

/**
 * True only for genuine touch-first devices. A Windows laptop with a touchscreen
 * also reports touch support, so we key off the primary pointer type instead.
 */
export function isTouchDevice() {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches;
  if (coarse) return true;
  const fine = window.matchMedia?.('(pointer: fine)')?.matches;
  if (fine) return false;
  return (navigator?.maxTouchPoints || 0) > 0 && !fine;
}
