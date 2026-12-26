/**
 * How much the 3D view draws, scaled to the device: a starting level from what
 * the device says about itself, then a governor that watches the frame rate and
 * steps down (resolution first, then shadows, detail and draw distance) when
 * frames come too slowly, and back up when there's headroom (but not into a hot
 * phone: see `heat`). No Three.js here,
 * so it can be tested on its own.
 */

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type QualityPref = 'auto' | Quality | 'tour';
export const QUALITY_PREFS: { id: QualityPref; label: string }[] = [
  { id: 'auto', label: 'Auto (adjusts to this device)' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'ultra', label: 'Ultra (more trees and scenery, further view, full resolution)' },
  { id: 'tour', label: 'Grand Tour (real foliage, clouds and light; needs a big graphics card)' },
];

export interface QualityLevel {
  tier: Quality | 'tour';
  /** Largest device-pixel ratio to render at. */
  maxDpr: number;
  /** Shadow map size round the rider, or 0 for no shadows. */
  shadowMap: number;
  /** Size of the wide shadow map for the middle distance (out to 250 m), or 0 for none. */
  farShadow: number;
  /**
   * How much scenery: landmarks up to this level (core scenery.ts has 0 to 2), and with it the
   * share of the trees and how far hedges, fields and animals are drawn. 3 adds more trees and
   * draws those further out still.
   */
  detail: 0 | 1 | 2 | 3;
  /** Where the fog closes in (m): how far you can see. */
  fogFar: number;
}

/**
 * Best first. Each step costs less than the one above it. Ultra adds scenery and view first,
 * and full resolution only on top of that (the dearest step on a phone's dense screen).
 */
export const LEVELS: QualityLevel[] = [
  { tier: 'ultra', maxDpr: 3, shadowMap: 4096, farShadow: 2048, detail: 3, fogFar: 3400 },
  { tier: 'ultra', maxDpr: 2, shadowMap: 4096, farShadow: 2048, detail: 3, fogFar: 3400 },
  { tier: 'high', maxDpr: 2, shadowMap: 4096, farShadow: 0, detail: 2, fogFar: 2600 },
  { tier: 'high', maxDpr: 1.5, shadowMap: 2048, farShadow: 0, detail: 2, fogFar: 2600 },
  { tier: 'medium', maxDpr: 1.5, shadowMap: 1024, farShadow: 0, detail: 1, fogFar: 2300 },
  { tier: 'medium', maxDpr: 1.15, shadowMap: 1024, farShadow: 0, detail: 1, fogFar: 2300 },
  { tier: 'low', maxDpr: 1, shadowMap: 0, farShadow: 0, detail: 0, fogFar: 1700 },
  { tier: 'low', maxDpr: 0.75, shadowMap: 0, farShadow: 0, detail: 0, fogFar: 1400 },
];

/**
 * Above them all, for a computer with a big graphics card: the same world built from finer things
 * (`fine/`, only downloaded for this). Never chosen by Auto, nor stepped down from, as the world
 * has to be built for it.
 */
export const GRAND_TOUR: QualityLevel = { tier: 'tour', maxDpr: 2, shadowMap: 4096, farShadow: 4096, detail: 3, fogFar: 3800 };

/** The best level of a tier. */
export const firstOf = (t: Quality) => LEVELS.findIndex((l) => l.tier === t);

export interface DeviceHints {
  /** Touch screen (a phone or tablet). */
  coarse: boolean;
  cores: number;
  /** navigator.deviceMemory (GB), where the browser tells. */
  memoryGb?: number;
  /** The GPU's name, where the browser tells (WEBGL_debug_renderer_info). */
  gpu?: string;
}

/** Where to start, before any frames have been measured. */
export function startTier(h: DeviceHints): Quality {
  const gpu = (h.gpu ?? '').toLowerCase();
  if (/swiftshader|llvmpipe|software/.test(gpu)) return 'low';
  if (h.coarse) {
    // Phones: medium unless it says it's small (old Mali/Adreno parts, little memory).
    if ((h.memoryGb ?? 4) <= 2 || h.cores <= 4 || /mali-[gt]?[4-6]\d\b|adreno \(tm\) [3-5]\d\d/.test(gpu)) return 'low';
    return 'medium';
  }
  if ((h.memoryGb ?? 8) <= 4 || /intel.*(hd|uhd) graphics [2-6]\d\d\b/.test(gpu)) return 'medium';
  return 'high';
}

/** Frames this slow on average (ms) step the quality down; this quick for long enough step it up. */
const SLOW_MS = 1000 / 48;
const FAST_MS = 1000 / 58;
const WINDOW_MS = 2000;
/** Ignore the first frames after a change (shader compiles, new textures). */
const SETTLE_MS = 3000;
/**
 * Android's thermal headroom (1 = throttling about to start). From this warm, no stepping up;
 * from HOT, step down a level, then wait for the next reading.
 */
export const WARM_HEADROOM = 0.75;
export const HOT_HEADROOM = 0.9;

/**
 * Picks the quality level as you ride. In auto it starts at the device's tier
 * and steps one level at a time; a level that turned out too slow after
 * stepping up makes the next try up wait twice as long.
 */
export class QualityGovernor {
  index: number;
  readonly auto: boolean;
  private readonly tour: boolean;
  private windowMs = 0;
  private frames = 0;
  private settleMs = SETTLE_MS;
  private fastWindows = 0;
  private slowWindows = 0;
  /** Fast windows needed before stepping up (grows after a failed step up). */
  private upAfter = 8;
  private lastUp = -1;
  /** After a step down: where from, and how slow it was, to check it helped. */
  private check: { from: number; avg: number } | null = null;
  /** Never step below this (a level that didn't help: the frame rate is capped, not the GPU). */
  private floor = LEVELS.length - 1;
  /** The phone is warm (no stepping up), or hot (step down once). */
  private warm = false;
  private hot = false;

  constructor(pref: QualityPref, hints: DeviceHints) {
    this.auto = pref === 'auto';
    this.tour = pref === 'tour';
    this.index = pref === 'tour' ? 0 : firstOf(pref === 'auto' ? startTier(hints) : pref);
  }

  get level(): QualityLevel {
    return this.tour ? GRAND_TOUR : LEVELS[this.index]!;
  }

  /**
   * The phone's thermal headroom, as read every 30 s (undefined where the device doesn't say).
   * A fast frame rate alone doesn't mean a level can last a long ride: heat catches up later.
   */
  heat(headroom: number | undefined): void {
    this.warm = headroom != null && headroom >= WARM_HEADROOM;
    this.hot = headroom != null && headroom >= HOT_HEADROOM;
  }

  /** Feed one frame's time (ms). Returns the new level when it changes, else null. */
  frame(ms: number): QualityLevel | null {
    if (!this.auto) return null;
    // A hidden tab or a stall isn't the GPU's fault.
    if (ms > 250) return null;
    if (this.settleMs > 0) {
      this.settleMs -= ms;
      return null;
    }
    this.windowMs += ms;
    this.frames++;
    if (this.windowMs < WINDOW_MS) return null;
    const avg = this.windowMs / this.frames;
    this.windowMs = 0;
    this.frames = 0;
    if (this.check) {
      const c = this.check;
      this.check = null;
      // Drawing less didn't make frames quicker: the screen or the battery saver sets the pace. Go back, and stay.
      if (avg > c.avg * 0.92) {
        this.floor = c.from;
        this.index = c.from;
        this.settleMs = SETTLE_MS;
        return this.level;
      }
    }
    if (this.hot && this.index < LEVELS.length - 1) {
      this.hot = false;
      this.fastWindows = 0;
      return this.step(1);
    }
    this.slowWindows = avg > SLOW_MS ? this.slowWindows + 1 : 0;
    // Two slow windows running, so a blip doesn't count (and the second is all slow frames, to compare against).
    if (this.slowWindows >= 2 && this.index < this.floor) {
      this.slowWindows = 0;
      // Too slow just after stepping up: that level is out of reach, wait longer next time.
      if (this.lastUp === this.index) this.upAfter *= 2;
      this.fastWindows = 0;
      this.check = { from: this.index, avg };
      return this.step(1);
    }
    if (avg < FAST_MS && !this.warm) {
      if (++this.fastWindows >= this.upAfter && this.index > 0) {
        this.fastWindows = 0;
        const l = this.step(-1);
        this.lastUp = this.index;
        return l;
      }
    } else this.fastWindows = 0;
    return null;
  }

  private step(d: number): QualityLevel {
    this.slowWindows = 0;
    this.index = Math.max(0, Math.min(LEVELS.length - 1, this.index + d));
    this.settleMs = SETTLE_MS;
    return this.level;
  }
}

const KEY = 'neutron.quality3d';

/** This device's choice (kept on the device: setups are shared between devices). */
export function qualityPref(): QualityPref {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'low' || v === 'medium' || v === 'high' || v === 'ultra' || v === 'tour' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function setQualityPref(p: QualityPref): void {
  try {
    if (p === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, p);
  } catch {
    /* private mode */
  }
}

/** A level in words: "Medium", with the details for a log line. */
export function describeLevel(l: QualityLevel): { name: string; detail: string } {
  const name = l.tier === 'tour' ? 'Grand Tour' : l.tier[0]!.toUpperCase() + l.tier.slice(1);
  const detail = `${l.maxDpr}× resolution, ${l.shadowMap ? `${l.shadowMap}${l.farShadow ? `+${l.farShadow}` : ''} shadows` : 'no shadows'}, detail ${l.detail}, ${l.fogFar} m view`;
  return { name, detail };
}
