/**
 * How much the 3D view draws, scaled to the device: a starting level from what
 * the device says about itself, then a governor that watches the frame rate and
 * steps down (resolution first, then shadows, detail and draw distance) when
 * frames come too slowly, and back up when there's headroom. No Three.js here,
 * so it can be tested on its own.
 */

export type Quality = 'low' | 'medium' | 'high';
export type QualityPref = 'auto' | Quality;
export const QUALITY_PREFS: { id: QualityPref; label: string }[] = [
  { id: 'auto', label: 'Auto (adjusts to this device)' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
];

export interface QualityLevel {
  tier: Quality;
  /** Largest device-pixel ratio to render at. */
  maxDpr: number;
  /** Shadow map size, or 0 for no shadows. */
  shadowMap: number;
  /** Landmarks up to this detail level are shown (see core scenery.ts). */
  detail: 0 | 1 | 2;
  /** Where the fog closes in (m): how far you can see. */
  fogFar: number;
}

/** Best first. Each step costs less than the one above it. */
export const LEVELS: QualityLevel[] = [
  { tier: 'high', maxDpr: 2, shadowMap: 2048, detail: 2, fogFar: 2600 },
  { tier: 'high', maxDpr: 1.5, shadowMap: 2048, detail: 2, fogFar: 2600 },
  { tier: 'medium', maxDpr: 1.5, shadowMap: 1024, detail: 1, fogFar: 2300 },
  { tier: 'medium', maxDpr: 1.15, shadowMap: 1024, detail: 1, fogFar: 2300 },
  { tier: 'low', maxDpr: 1, shadowMap: 0, detail: 0, fogFar: 1700 },
  { tier: 'low', maxDpr: 0.75, shadowMap: 0, detail: 0, fogFar: 1400 },
];

const firstOf = (t: Quality) => LEVELS.findIndex((l) => l.tier === t);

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
 * Picks the quality level as you ride. In auto it starts at the device's tier
 * and steps one level at a time; a level that turned out too slow after
 * stepping up makes the next try up wait twice as long.
 */
export class QualityGovernor {
  index: number;
  readonly auto: boolean;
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

  constructor(pref: QualityPref, hints: DeviceHints) {
    this.auto = pref === 'auto';
    this.index = firstOf(pref === 'auto' ? startTier(hints) : pref);
  }

  get level(): QualityLevel {
    return LEVELS[this.index]!;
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
    if (avg < FAST_MS) {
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
    return v === 'low' || v === 'medium' || v === 'high' ? v : 'auto';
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
  const name = l.tier[0]!.toUpperCase() + l.tier.slice(1);
  const detail = `${l.maxDpr}× resolution, ${l.shadowMap ? `${l.shadowMap} shadows` : 'no shadows'}, detail ${l.detail}, ${l.fogFar} m view`;
  return { name, detail };
}
