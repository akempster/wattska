import { describe, expect, it } from 'vitest';
import {
  checkCompatibility,
  compareSemver,
  DEFAULT_PROFILE,
  decodeFit,
  encodeFit,
  parseSemver,
  RideEngine,
  versionFromGit,
} from '../src/index.ts';
import { allRoutes } from './fixtures.ts';

describe('semver', () => {
  it('parses versions with pre-release and build metadata', () => {
    expect(parseSemver('0.2.1-dev.4+9e1d0c7.dirty')).toEqual({
      major: 0,
      minor: 2,
      patch: 1,
      pre: ['dev', '4'],
      build: ['9e1d0c7', 'dirty'],
    });
    expect(parseSemver('v1.2.3')?.major).toBe(1);
    expect(parseSemver('1.2')).toBeNull();
  });

  it('orders by semver precedence', () => {
    const sorted = ['1.0.0', '0.2.0', '0.2.1-dev.10', '0.2.1-dev.2', '0.2.1', '0.2.0+abc', '0.10.0'].sort(compareSemver);
    expect(sorted).toEqual(['0.2.0', '0.2.0+abc', '0.2.1-dev.2', '0.2.1-dev.10', '0.2.1', '0.10.0', '1.0.0']);
    expect(compareSemver('1.0.0-alpha', '1.0.0-alpha.1')).toBeLessThan(0);
    expect(compareSemver('1.0.0-1', '1.0.0-alpha')).toBeLessThan(0);
  });
});

describe('compatibility', () => {
  it('0.x needs the same minor; 1.x+ the same major', () => {
    expect(checkCompatibility('0.2.0', '0.2.5-dev.3+abc')).toEqual({ ok: true, exact: false });
    expect(checkCompatibility('0.2.0+abc', '0.2.0+abc')).toEqual({ ok: true, exact: true });
    expect(checkCompatibility('1.4.0', '1.9.2').ok).toBe(true);
    const old = checkCompatibility('0.1.3', '0.2.0');
    expect(old.ok).toBe(false);
    if (!old.ok) expect(old.newer).toBe('server');
    const ahead = checkCompatibility('2.0.0', '1.9.0');
    expect(ahead.ok).toBe(false);
    if (!ahead.ok) expect(ahead.reason).toMatch(/update the server/);
    expect(checkCompatibility('garbage', '0.1.0').ok).toBe(false);
  });
});

describe('versionFromGit', () => {
  it('uses the plain version on a clean tagged release', () => {
    expect(versionFromGit('0.2.0', 'v0.2.0-0-g3f9c2ab', '3f9c2ab', 40, false)).toBe('0.2.0+3f9c2ab');
  });
  it('marks commits after a release as a pre-release of the next patch', () => {
    expect(versionFromGit('0.2.0', 'v0.2.0-4-g9e1d0c7', '9e1d0c7', 44, false)).toBe('0.2.1-dev.4+9e1d0c7');
    expect(versionFromGit('0.2.0', 'v0.2.0-0-g3f9c2ab-dirty', '3f9c2ab', 40, true)).toBe('0.2.1-dev.0+3f9c2ab.dirty');
  });
  it('uses the package version when it is ahead of the last tag', () => {
    expect(versionFromGit('0.3.0', 'v0.2.0-7-g1111111', '1111111', 47, false)).toBe('0.3.0-dev.7+1111111');
  });
  it('counts all commits before the first tag', () => {
    expect(versionFromGit('0.1.0', null, 'abcdef1', 5, true)).toBe('0.1.0-dev.5+abcdef1.dirty');
    expect(parseSemver(versionFromGit('0.1.0', null, null, 0, false))).not.toBeNull();
  });
});

describe('FIT creator info', () => {
  it('records the app version that wrote the file', () => {
    const eng = new RideEngine({ route: allRoutes()[0]!, profile: DEFAULT_PROFILE });
    let now = Date.UTC(2026, 11, 4, 9);
    eng.start(now);
    for (let i = 0; i < 200; i++) {
      now += 100;
      eng.pushTelemetry({ powerW: 200, cadenceRpm: 90 }, now);
      eng.tick(now);
    }
    const s = decodeFit(encodeFit(eng.finish(now), { software: '0.1.0+abc1234' }));
    expect(s.ok).toBe(true);
    expect(s.software).toBe('Neutron 0.1.0+abc1234');
  });
});
