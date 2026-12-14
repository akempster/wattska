/**
 * Time of day and weather for the 3D view: a "look" is the sun (height, bearing,
 * colour, strength), how dark shadows fall, the sky and haze colours, how far you
 * can see, and rain. Fixed looks to pick from, or Auto, which follows the local
 * time through the day and holds at dusk after dark (indoor rides happen late, and
 * a black screen is no use). No Three.js here, so it can be tested on its own.
 */

export type SkyPref = 'auto' | 'morning' | 'midday' | 'afternoon' | 'sunset' | 'overcast' | 'rain';

export const SKY_PREFS: { id: SkyPref; label: string }[] = [
  { id: 'auto', label: 'Auto (follows the time of day)' },
  { id: 'morning', label: 'Morning' },
  { id: 'midday', label: 'Midday' },
  { id: 'afternoon', label: 'Afternoon' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'overcast', label: 'Overcast' },
  { id: 'rain', label: 'Light rain' },
];

export interface SkyLook {
  /** Sun height above the horizon (degrees). */
  sunElevDeg: number;
  /** Sun bearing (degrees, turned from the afternoon sun's; + is towards morning). */
  sunAzDeg: number;
  sunColour: string;
  sunIntensity: number;
  /** How dark shadows are (0 none, 1 full). */
  shadow: number;
  /** Sky and ground light (hemisphere). */
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  /** Sky gradient: top, middle, and the horizon (also the haze/fog colour). */
  skyTop: string;
  skyMid: string;
  horizon: string;
  /** Where haze starts (m), and how much of the quality level's view distance is kept. */
  fogNear: number;
  fogFarScale: number;
  exposure: number;
  /** The sun disc: how much it shows (0–1), its tint, and its size (1 = midday). */
  disc: number;
  discColour: string;
  discSize: number;
  /** Rain (0 none, 1 light rain). */
  rain: number;
}

export const LOOKS: Record<Exclude<SkyPref, 'auto'>, SkyLook> = {
  morning: {
    sunElevDeg: 22,
    sunAzDeg: 110,
    sunColour: '#ffe2b8',
    sunIntensity: 1.9,
    shadow: 1,
    hemiSky: '#d6e6fb',
    hemiGround: '#4d6b3a',
    hemiIntensity: 1.5,
    skyTop: '#5f97cf',
    skyMid: '#a9cbe6',
    horizon: '#dde6ea',
    fogNear: 300,
    fogFarScale: 1,
    exposure: 1.05,
    disc: 1,
    discColour: '#fff0d8',
    discSize: 1.15,
    rain: 0,
  },
  midday: {
    sunElevDeg: 58,
    sunAzDeg: 45,
    sunColour: '#fff6e6',
    sunIntensity: 2.4,
    shadow: 1,
    hemiSky: '#dcecff',
    hemiGround: '#4d6b3a',
    hemiIntensity: 1.6,
    skyTop: '#4f8cc8',
    skyMid: '#96c0e5',
    horizon: '#cfe0ea',
    fogNear: 380,
    fogFarScale: 1,
    exposure: 1.05,
    disc: 1,
    discColour: '#ffffff',
    discSize: 1,
    rain: 0,
  },
  afternoon: {
    sunElevDeg: 35,
    sunAzDeg: 0,
    sunColour: '#fff1d6',
    sunIntensity: 2.2,
    shadow: 1,
    hemiSky: '#dcecff',
    hemiGround: '#4d6b3a',
    hemiIntensity: 1.6,
    skyTop: '#5b93c9',
    skyMid: '#9cc3e4',
    horizon: '#cfe0ea',
    fogNear: 350,
    fogFarScale: 1,
    exposure: 1.05,
    disc: 1,
    discColour: '#fff8ea',
    discSize: 1,
    rain: 0,
  },
  sunset: {
    sunElevDeg: 7,
    sunAzDeg: -35,
    sunColour: '#ffa560',
    sunIntensity: 2.1,
    shadow: 0.85,
    hemiSky: '#d8c2cc',
    hemiGround: '#56603e',
    hemiIntensity: 1.6,
    skyTop: '#3d5a8c',
    skyMid: '#d99a86',
    horizon: '#f2c08f',
    fogNear: 260,
    fogFarScale: 0.95,
    exposure: 1.1,
    disc: 1,
    discColour: '#ffc58a',
    discSize: 1.5,
    rain: 0,
  },
  overcast: {
    sunElevDeg: 40,
    sunAzDeg: 10,
    sunColour: '#e8edf2',
    sunIntensity: 0.55,
    shadow: 0.25,
    hemiSky: '#dfe5ea',
    hemiGround: '#55654c',
    hemiIntensity: 2.3,
    skyTop: '#8a96a2',
    skyMid: '#aab3bb',
    horizon: '#c1c7cc',
    fogNear: 220,
    fogFarScale: 0.8,
    exposure: 1.0,
    disc: 0,
    discColour: '#ffffff',
    discSize: 1,
    rain: 0,
  },
  rain: {
    sunElevDeg: 40,
    sunAzDeg: 10,
    sunColour: '#dfe5ea',
    sunIntensity: 0.35,
    shadow: 0.1,
    hemiSky: '#cfd6dc',
    hemiGround: '#4c5a45',
    hemiIntensity: 2.0,
    skyTop: '#6e7984',
    skyMid: '#8d969f',
    horizon: '#a3abb1',
    fogNear: 120,
    fogFarScale: 0.55,
    exposure: 1.0,
    disc: 0,
    discColour: '#ffffff',
    discSize: 1,
    rain: 1,
  },
};

const DAWN: SkyLook = { ...LOOKS.sunset, sunAzDeg: 140, horizon: '#f0c8a4', skyMid: '#d8a99a' };
const DUSK: SkyLook = {
  ...LOOKS.sunset,
  sunElevDeg: 3,
  sunAzDeg: -50,
  sunIntensity: 1.5,
  hemiIntensity: 1.3,
  skyTop: '#2e3f68',
  skyMid: '#a77f8a',
  horizon: '#d9a383',
  exposure: 1.15,
  discColour: '#ff9f6a',
};

/**
 * Through the day for Auto: the look at each hour (6 am to 6 am the next day), blended
 * between. The night holds at dusk, then eases round to dawn; the sun's bearing only
 * ever turns one way (dawn's 140° is -220° by then).
 */
const DAY: { hour: number; look: SkyLook }[] = [
  { hour: 6, look: DAWN },
  { hour: 8.5, look: LOOKS.morning },
  { hour: 12.5, look: LOOKS.midday },
  { hour: 15.5, look: LOOKS.afternoon },
  { hour: 18.5, look: LOOKS.sunset },
  { hour: 20.5, look: DUSK },
  { hour: 25, look: DUSK },
  { hour: 30, look: { ...DAWN, sunAzDeg: DAWN.sunAzDeg - 360 } },
];

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const toHex = (v: number[]) => '#' + v.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');

/** In between two colours (#rrggbb). */
export function mixColour(a: string, b: string, t: number): string {
  const x = hex(a);
  const y = hex(b);
  return toHex(x.map((v, i) => v + (y[i]! - v) * t));
}

/** In between two looks. */
export function mixLook(a: SkyLook, b: SkyLook, t: number): SkyLook {
  const out = { ...a };
  for (const k of Object.keys(a) as (keyof SkyLook)[]) {
    const x = a[k];
    const y = b[k];
    (out as Record<string, unknown>)[k] =
      typeof x === 'number' ? x + ((y as number) - x) * t : mixColour(x, y as string, t);
  }
  return out;
}

/** The Auto look at an hour of the day (0–24, local). */
export function lookAtHour(hour: number): SkyLook {
  // Small hours belong to the night before.
  if (hour < DAY[0]!.hour) hour += 24;
  for (let i = 1; i < DAY.length; i++) {
    const b = DAY[i]!;
    if (hour <= b.hour) {
      const a = DAY[i - 1]!;
      // Smooth in and out of each key look.
      const t = (hour - a.hour) / (b.hour - a.hour);
      return mixLook(a.look, b.look, t * t * (3 - 2 * t));
    }
  }
  return DAY[DAY.length - 1]!.look;
}

/** The look for a choice, at a time (Auto follows the local clock). */
export function skyLook(pref: SkyPref, at: Date = new Date()): SkyLook {
  if (pref !== 'auto') return LOOKS[pref];
  return lookAtHour(at.getHours() + at.getMinutes() / 60);
}

const KEY = 'neutron.sky';

/** This device's choice (kept on the device, like 3D quality). */
export function skyPref(): SkyPref {
  try {
    const v = localStorage.getItem(KEY) as SkyPref | null;
    return v && SKY_PREFS.some((p) => p.id === v) ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function setSkyPref(p: SkyPref): void {
  try {
    if (p === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, p);
  } catch {
    /* private mode */
  }
}
