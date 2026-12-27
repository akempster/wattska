/**
 * What the country looks like from place to place: how thickly trees grow and which kinds, and
 * the colour of the grass. It comes from the kinds of country a world's scenery says its roads run
 * through (core scenery.ts), blending from one to the next. Every quality level and everything
 * that is coloured like grass goes by it, so they all agree.
 */
import * as THREE from 'three';
import type { Area, AreaKind } from '@neutron/core';

export type TreeKind = 'round' | 'fir' | 'poplar' | 'pine';
export const TREE_KINDS: readonly TreeKind[] = ['round', 'fir', 'poplar', 'pine'];

interface Character {
  /** What the grass leans towards, and how far (0 to 1). */
  grass: THREE.Color;
  lean: number;
  /** Added to the woods' share of the land (metres of the hills' noise: +20 is far more woods, −20 far fewer). */
  woods: number;
  /** How the trees are shared out among the kinds. */
  trees: Record<TreeKind, number>;
  /** How many of its broad trees have turned copper (0 to 1). */
  copper: number;
}

const of = (grass: string, lean: number, woods: number, copper: number, trees: Partial<Character['trees']>): Character => ({
  grass: new THREE.Color(grass),
  lean,
  woods,
  copper,
  trees: { round: 0, fir: 0, poplar: 0, pine: 0, ...trees },
});

const CHARACTERS: Record<AreaKind, Character> = {
  // Meadows and copses.
  farm: of('#6aa84f', 0.3, 0, 0.04, { round: 0.86, fir: 0.08, poplar: 0.06 }),
  // Wet meadows with lines of poplars.
  river: of('#7cab4a', 0.5, -4, 0.03, { round: 0.5, poplar: 0.5 }),
  // Salt-bleached turf, and few trees: pines.
  coast: of('#b3ae6c', 0.66, -24, 0, { pine: 0.8, round: 0.2 }),
  // Beech woods, well into autumn, over fallen leaves.
  beech: of('#97924a', 0.55, 60, 0.55, { round: 0.95, fir: 0.05 }),
  // Dry, sunny slopes.
  orchard: of('#abb052', 0.55, -10, 0.08, { round: 0.7, poplar: 0.3 }),
  // Dark firs and thin upland grass.
  mountain: of('#8a8560', 0.68, 6, 0, { fir: 0.94, pine: 0.06 }),
};

/** Without any areas (a rider's own route): meadows low down, firs higher up. */
const FIRS_FROM = 180;
const FIRS_ONLY = 420;

/** Worked out on a grid this fine (m) as it's needed, and in between by blending: it's looked up some hundred thousand times. */
const GRID = 100;
const KINDS = Object.keys(CHARACTERS) as AreaKind[];
const LIST = KINDS.map((k) => CHARACTERS[k]);

export class Country {
  private readonly areas: readonly { k: number; x: number; z: number }[];
  private readonly grid = new Map<number, Float32Array>();
  /** What `at` returns, used over again. */
  private readonly share = new Float32Array(KINDS.length);

  constructor(areas: readonly Area[] = []) {
    this.areas = areas.map((a) => ({ k: KINDS.indexOf(a.kind), x: a.x, z: a.z }));
  }

  private corner(ix: number, iz: number): Float32Array {
    const key = ix * 100003 + iz;
    let s = this.grid.get(key);
    if (s) return s;
    this.grid.set(key, (s = new Float32Array(KINDS.length)));
    let total = 0;
    for (const a of this.areas) {
      const w = 1 / ((a.x - ix * GRID) ** 2 + (a.z - iz * GRID) ** 2 + 120 ** 2) ** 2;
      s[a.k]! += w;
      total += w;
    }
    for (let i = 0; i < s.length; i++) s[i]! /= total;
    return s;
  }

  /** How much of each kind of country (x, z) is: shares that add up to 1, good until the next call. */
  private at(x: number, z: number, h: number): Float32Array {
    const out = this.share;
    if (!this.areas.length) {
      const up = Math.max(0, Math.min(1, (h - FIRS_FROM) / (FIRS_ONLY - FIRS_FROM)));
      out.fill(0);
      out[KINDS.indexOf('farm')] = 1 - up;
      out[KINDS.indexOf('mountain')] = up;
      return out;
    }
    const ix = Math.floor(x / GRID);
    const iz = Math.floor(z / GRID);
    const fx = x / GRID - ix;
    const fz = z / GRID - iz;
    const [a, b, c, d] = [this.corner(ix, iz), this.corner(ix + 1, iz), this.corner(ix, iz + 1), this.corner(ix + 1, iz + 1)];
    for (let i = 0; i < out.length; i++) out[i] = (a[i]! * (1 - fx) + b[i]! * fx) * (1 - fz) + (c[i]! * (1 - fx) + d[i]! * fx) * fz;
    return out;
  }

  /** Colours grass (changes and returns `c`) as it grows here. */
  grass(c: THREE.Color, x: number, z: number, h = 0): THREE.Color {
    let r = 0;
    let g = 0;
    let b = 0;
    let lean = 0;
    const here = this.at(x, z, h);
    for (let i = 0; i < here.length; i++) {
      const k = LIST[i]!;
      const s = here[i]! * k.lean;
      r += k.grass.r * s;
      g += k.grass.g * s;
      b += k.grass.b * s;
      lean += s;
    }
    return c.setRGB(c.r * (1 - lean) + r, c.g * (1 - lean) + g, c.b * (1 - lean) + b);
  }

  /** How far the woods spread here (see Character). */
  woods(x: number, z: number): number {
    return this.at(x, z, 0).reduce((s, w, i) => s + LIST[i]!.woods * w, 0);
  }

  /** The kind of tree at (x, z), and whether its leaves have turned: `r` and `t` are its own random numbers, 0 to 1. */
  tree(x: number, z: number, h: number, r: number, t: number): { kind: TreeKind; copper: boolean } {
    const here = this.at(x, z, h);
    const share = (k: TreeKind) => here.reduce((s, w, i) => s + LIST[i]!.trees[k] * w, 0);
    let left = r;
    let kind: TreeKind = 'round';
    for (const k of TREE_KINDS) {
      const s = share(k);
      if (s > 0) kind = k;
      if ((left -= s) < 0) break;
    }
    return { kind, copper: kind === 'round' && t < here.reduce((s, w, i) => s + LIST[i]!.copper * w, 0) };
  }
}
