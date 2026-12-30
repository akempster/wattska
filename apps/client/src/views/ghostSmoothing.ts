import type { GhostState, RideSnapshot } from '@wattska/core';

/**
 * Ghost positions only change when a new snapshot arrives (10 Hz on the bike,
 * about 4 Hz on a watch screen), so drawn as-is they step along. This moves
 * each ghost on at its recent speed between updates and eases towards that,
 * the same way the views treat the rider.
 */
export class GhostSmoother {
  private seen = new Map<string, { d: number; at: number; speed: number; every: number; shown: number }>();

  update(s: RideSnapshot | null, now = performance.now()): GhostState[] {
    if (!s) {
      this.seen.clear();
      return [];
    }
    const riding = s.state === 'riding' && !s.autoPaused;
    const out: GhostState[] = [];
    const ids = new Set<string>();
    for (const g of s.ghosts) {
      ids.add(g.id);
      let e = this.seen.get(g.id);
      if (!e) {
        e = { d: g.distanceM, at: now, speed: 0, every: 250, shown: g.distanceM };
        this.seen.set(g.id, e);
      } else if (g.distanceM !== e.d) {
        const dt = (now - e.at) / 1000;
        const v = dt > 0.02 ? (g.distanceM - e.d) / dt : e.speed;
        // A big jump (ghost reset, view rebuilt) isn't a speed.
        e.speed = Math.abs(g.distanceM - e.d) > 200 ? 0 : e.speed ? e.speed + (v - e.speed) * 0.3 : v;
        // How often updates come, so a ghost that stops updating isn't carried on.
        e.every += (Math.min(1000, Math.max(20, now - e.at)) - e.every) * 0.2;
        e.d = g.distanceM;
        e.at = now;
      }
      // Coast on for about one update interval. A ghost that has finished its
      // ride stops getting updates, so after that it settles where it is.
      const since = now - e.at;
      const coast = since < e.every * 2 ? Math.min(since, e.every * 1.2) / 1000 : 0;
      const target = e.d + (riding ? Math.max(0, e.speed) * coast : 0);
      e.shown = Math.abs(target - e.shown) > 200 ? target : e.shown + (target - e.shown) * 0.25;
      out.push({ ...g, distanceM: e.shown });
    }
    for (const id of this.seen.keys()) if (!ids.has(id)) this.seen.delete(id);
    return out;
  }
}
