import { describe, expect, it } from 'vitest';
import { firstOf, HOT_HEADROOM, LEVELS, QualityGovernor, startTier, WARM_HEADROOM } from '../src/views/chase/quality.ts';

const desktop = { coarse: false, cores: 16, memoryGb: 8, gpu: 'NVIDIA GeForce RTX 3070' };
const phone = { coarse: true, cores: 8, memoryGb: 6, gpu: 'Mali-G78' };

/** Feed `seconds` of frames at `ms` each; returns the levels it changed to. */
function run(g: QualityGovernor, ms: number, seconds: number) {
  const out: number[] = [];
  for (let t = 0; t < seconds * 1000; t += ms) if (g.frame(ms)) out.push(g.index);
  return out;
}

describe('3D quality', () => {
  it('starts from what the device says', () => {
    expect(startTier(desktop)).toBe('high');
    expect(startTier(phone)).toBe('medium');
    expect(startTier({ coarse: true, cores: 4, memoryGb: 2 })).toBe('low');
    expect(startTier({ coarse: false, cores: 8, gpu: 'Google SwiftShader' })).toBe('low');
    expect(startTier({ coarse: false, cores: 8, memoryGb: 8, gpu: 'Intel(R) UHD Graphics 620' })).toBe('medium');
  });

  it('steps down while frames are slow and drawing less helps, never below the lowest', () => {
    const g = new QualityGovernor('auto', desktop);
    // Each level down is a fifth quicker, but never fast enough.
    for (let s = 0; s < 120; s++) {
      const ms = 80 * Math.pow(0.8, g.index);
      for (let t = 0; t < 1000; t += ms) g.frame(ms);
    }
    expect(g.index).toBe(LEVELS.length - 1);
  });

  it('holds steady at a good frame rate, and climbs back with headroom', () => {
    const g = new QualityGovernor('auto', phone);
    const start = g.index;
    expect(run(g, 1000 / 55, 30)).toEqual([]);
    // Slow at this level, quicker one down.
    for (let s = 0; s < 12; s++) {
      const ms = g.index === start ? 40 : 30;
      for (let t = 0; t < 1000; t += ms) g.frame(ms);
    }
    expect(g.index).toBeGreaterThan(start);
    const low = g.index;
    run(g, 1000 / 60, 60);
    expect(g.index).toBeLessThan(low);
  });

  it('waits longer before trying a level that was too slow again', () => {
    const g = new QualityGovernor('auto', phone);
    // Fine at this level, too slow one up: it should not keep bouncing.
    let changes = 0;
    for (let s = 0; s < 300; s++) {
      const ms = g.index < firstOf('high') + 2 ? 30 : 15;
      for (let t = 0; t < 1000; t += ms) if (g.frame(ms)) changes++;
    }
    expect(changes).toBeLessThan(10);
  });

  it('stops stepping down when that does not help (a capped frame rate)', () => {
    const g = new QualityGovernor('auto', desktop);
    // 30 fps whatever it draws.
    run(g, 1000 / 30, 120);
    expect(g.index).toBe(firstOf('high'));
  });

  it('leaves a chosen level alone', () => {
    const g = new QualityGovernor('high', phone);
    run(g, 60, 30);
    expect(g.level.tier).toBe('high');
  });

  it('ignores stalls (a hidden tab)', () => {
    const g = new QualityGovernor('auto', desktop);
    for (let i = 0; i < 20; i++) g.frame(2000);
    expect(g.index).toBe(firstOf('high'));
  });

  it('climbs to Ultra with headroom, adding scenery before full resolution', () => {
    const g = new QualityGovernor('auto', desktop);
    run(g, 1000 / 60, 120);
    expect(g.index).toBe(0);
    expect(LEVELS[0]!.tier).toBe('ultra');
    expect(LEVELS[1]!).toMatchObject({ tier: 'ultra', maxDpr: 2, detail: 3 });
    expect(LEVELS[firstOf('high')]!.maxDpr).toBe(2);
  });

  it('does not step up while the phone is warm, and steps down when it is hot', () => {
    const g = new QualityGovernor('auto', phone);
    const start = g.index;
    g.heat(WARM_HEADROOM);
    run(g, 1000 / 60, 120);
    expect(g.index).toBe(start);
    g.heat(0.4);
    run(g, 1000 / 60, 120);
    expect(g.index).toBeLessThan(start);
    const up = g.index;
    g.heat(HOT_HEADROOM);
    run(g, 1000 / 60, 3);
    expect(g.index).toBe(up + 1);
    // Once per reading: still at 60 fps but warm, it stays put.
    run(g, 1000 / 60, 60);
    expect(g.index).toBe(up + 1);
  });

  it('a chosen Ultra stays Ultra', () => {
    const g = new QualityGovernor('ultra', phone);
    g.heat(HOT_HEADROOM);
    run(g, 60, 30);
    expect(g.level.tier).toBe('ultra');
  });
});

describe('Grand Tour', () => {
  it('is only ever chosen, and stays put however slow the frames', () => {
    expect(LEVELS.some((l) => l.tier === 'tour')).toBe(false);
    const g = new QualityGovernor('tour', desktop);
    expect(g.level.tier).toBe('tour');
    expect(run(g, 60, 60)).toEqual([]);
    expect(g.level.tier).toBe('tour');
    // Auto on a fast computer tops out at Ultra.
    const auto = new QualityGovernor('auto', desktop);
    run(auto, 5, 600);
    expect(auto.level.tier).toBe('ultra');
  });
});
