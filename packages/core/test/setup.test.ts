import { describe, expect, it } from 'vitest';
import { DEFAULT_SETUP, HUD_TILES, normaliseSetup, normaliseSetups, setupIdFromName, syntheticRoutes } from '../src/index.ts';

describe('setups', () => {
  it('moves a setup off a built-in route that is gone, and leaves others alone', () => {
    const routeOf = (routeId: string) => normaliseSetups([{ ...DEFAULT_SETUP, ride: { ...DEFAULT_SETUP.ride, routeId } }])[0]!.ride.routeId;
    expect(routeOf('rolling')).toBe('valley-river-2');
    expect(syntheticRoutes().some((r) => r.id === DEFAULT_SETUP.ride.routeId)).toBe(true);
    for (const id of ['valley-pass-2', 'valley-hairpins-2-reverse', 'free-neutron-valley', 'r-0123456789ab']) expect(routeOf(id)).toBe(id);
    // A course from before its line moved to the village gate: the one that replaced it.
    expect(routeOf('valley-beeches')).toBe('valley-beeches-2');
    expect(routeOf('valley-grand-reverse')).toBe('valley-grand-2-reverse');
  });

  it('fills in defaults and clamps bad values', () => {
    const s = normaliseSetup({
      id: 'erg-phone',
      name: '  ERG on the phone ',
      view: 'chase',
      devices: { trainer: 'fec', controller: true, hr: 'yes' },
      hud: ['time', 'power', 'bogus'],
      ride: { mode: 'resistance', ergWatts: 99999, intensityPct: 80, hrCapBpm: 150 },
      feel: { difficultyPct: 70, minGrade: -0.5 },
      standUp: { enabled: true, durationS: 30 },
    });
    expect(s.id).toBe('erg-phone');
    expect(s.name).toBe('ERG on the phone');
    expect(s.view).toBe('chase');
    expect(s.devices).toEqual({ trainer: 'fec', hr: true, cadence: false, controller: true });
    expect(s.hud).toEqual(['power', 'time']); // canonical order, unknown dropped
    expect(s.ride.mode).toBe('sim');
    expect(s.ride.ergWatts).toBe(DEFAULT_SETUP.ride.ergWatts);
    expect(s.ride.hrCapBpm).toBe(150);
    expect(s.feel).toEqual({ difficultyPct: 70, minGrade: DEFAULT_SETUP.feel.minGrade, maxGrade: DEFAULT_SETUP.feel.maxGrade });
    expect(s.standUp.enabled).toBe(true);
    expect(s.standUp.durationS).toBe(30);
  });

  it('shows the gear buttons unless turned off, also in setups saved when they were off by default', () => {
    expect(normaliseSetup({ ride: { screenGears: false } }).ride.gearButtons).toBe(true);
    expect(normaliseSetup({ ride: { gearButtons: false } }).ride.gearButtons).toBe(false);
  });

  it('never hides every HUD tile and rejects unsafe ids', () => {
    expect(normaliseSetup({ hud: [] }).hud).toHaveLength(HUD_TILES.length);
    expect(normaliseSetup({ id: '../etc' }, 'fallback').id).toBe('fallback');
  });

  it('keeps ids unique and always returns at least one setup', () => {
    expect(normaliseSetups(null)).toEqual([DEFAULT_SETUP]);
    const list = normaliseSetups([{ id: 'a', name: 'One' }, { id: 'a', name: 'One' }, { name: 'Sunday ride!' }]);
    expect(list.map((s) => s.id)).toEqual(['a', 'one', 'sunday-ride']);
    expect(setupIdFromName('Sunday ride', ['sunday-ride'])).toBe('sunday-ride-2');
  });
});
