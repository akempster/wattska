/**
 * Time of day and weather for the 3D view: a "look" is the sun (height, bearing,
 * colour, strength), how dark shadows fall, the sky and haze colours, how far you
 * can see, and rain. Fixed looks to pick from, or Auto: a time of day that drifts
 * from day to day (so riding at the same hour isn't always the same light), under
 * weather that comes and goes; it holds at dusk rather than going dark (a black
 * screen is no use). No Three.js here, so it can be tested on its own.
 */

export type SkyPref = 'auto' | 'morning' | 'midday' | 'afternoon' | 'sunset' | 'overcast' | 'rain';

export const SKY_PREFS: { id: SkyPref; label: string }[] = [
  { id: 'auto', label: 'Auto (time of day and weather vary)' },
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
  /** Sky gradient, from the top of the screen to the bottom. The land hides most of its lower half: see hazeColour. */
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

/** How far down the screen the sky gradient's middle colour is, and about where the sky meets the land. */
export const SKY_MID_AT = 0.55;
const LAND_AT = 0.48;

/**
 * The haze's colour: the sky's own where it meets the land, a little paler. The
 * gradient's `horizon` is further down, behind the land, and as haze it made far
 * country look like snow under a blue sky.
 */
export function hazeColour(l: Pick<SkyLook, 'skyTop' | 'skyMid' | 'horizon'>): string {
  return mixColour(mixColour(l.skyTop, l.skyMid, LAND_AT / SKY_MID_AT), l.horizon, 0.15);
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
  hour = ((hour % 24) + 24) % 24;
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

/** Repeatable noise in 0–1: smooth between knots at whole numbers, each knot its own hashed value. */
function hash01(n: number, salt: number): number {
  let h = Math.imul(n ^ salt, 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function noise(x: number, salt: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const a = hash01(i, salt);
  return a + (hash01(i + 1, salt) - a) * f * f * (3 - 2 * f);
}

const HOUR_MS = 3_600_000;
/**
 * Auto doesn't show the clock as it is: the hour is shifted by between SHIFT_EARLY hours
 * earlier and SHIFT_LATE later, drifting from one day to the next (a new value each day at
 * 4 am, blended between), so a ride at the same time each day sees midday one day and
 * sunset the next. Weighted towards earlier: indoor rides are mostly evenings.
 */
const SHIFT_EARLY = 7;
const SHIFT_LATE = 2;
/** Weather drifts on this scale (minutes): it can cloud over or clear during a long ride. */
const WEATHER_MIN = 90;
/** How cloudy (0–1) from the weather value, and how wet. Over time about 65% clear, 23% cloudy, 12% wet. */
const CLOUD_FROM = 0.48;
const CLOUD_FULL = 0.70;
const RAIN_FROM = 0.68;
const RAIN_FULL = 0.82;

const ease = (lo: number, hi: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

export interface AutoSky {
  /** The hour shown (0–24). */
  hour: number;
  /** Cloud and rain, 0–1. */
  cloud: number;
  rain: number;
}

/** What Auto shows at a moment: the shifted hour and the weather. */
export function autoSky(at: Date): AutoSky {
  // Local time, in hours since the epoch, so days turn at local midnight.
  const local = (at.getTime() - at.getTimezoneOffset() * 60_000) / HOUR_MS;
  const shift = -SHIFT_EARLY + (SHIFT_EARLY + SHIFT_LATE) * noise((local - 4) / 24, 0x51f7);
  const hour = (((local + shift) % 24) + 24) % 24;
  const minutes = local * 60;
  const w = 0.75 * noise(minutes / WEATHER_MIN, 0x7e47) + 0.25 * noise(minutes / (WEATHER_MIN / 2.5), 0x2a1d);
  const rain = ease(RAIN_FROM, RAIN_FULL, w);
  return { hour, cloud: Math.max(ease(CLOUD_FROM, CLOUD_FULL, w), rain), rain };
}

/**
 * A time of day under cloud and rain: the sun keeps its place, but its light, the sky and
 * the haze go towards the overcast (or rain) look, kept as bright or dim as the hour is.
 */
export function weathered(l: SkyLook, cloud: number, rain: number): SkyLook {
  if (cloud <= 0) return l;
  const grey = mixLook(LOOKS.overcast, LOOKS.rain, rain);
  const day = LOOKS.afternoon;
  const light = (l.sunIntensity + l.hemiIntensity) / (day.sunIntensity + day.hemiIntensity);
  const target: SkyLook = {
    ...grey,
    sunElevDeg: l.sunElevDeg,
    sunAzDeg: l.sunAzDeg,
    sunIntensity: grey.sunIntensity * light,
    hemiIntensity: grey.hemiIntensity * light,
    // A little of the hour's colour shows through the cloud (a warm grey at sunset).
    skyMid: mixColour(grey.skyMid, l.skyMid, 0.2),
    horizon: mixColour(grey.horizon, l.horizon, 0.25),
    exposure: l.exposure,
    rain,
  };
  return mixLook(l, target, cloud);
}

/** The Auto look at a moment: the shifted time of day under that moment's weather. */
export function autoLook(at: Date): SkyLook {
  const a = autoSky(at);
  return weathered(lookAtHour(a.hour), a.cloud, a.rain);
}

/** The look for a choice, at a time. */
export function skyLook(pref: SkyPref, at: Date = new Date()): SkyLook {
  return pref === 'auto' ? autoLook(at) : LOOKS[pref];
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
