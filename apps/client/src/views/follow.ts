import type { Route, RideSnapshot } from '@neutron/core';

/** Further than this from the ride (a jump on the simulator, a reroute) and the view cuts rather than eases. */
const CUT_M = 200;

/**
 * The distance a view shows: extrapolated between ~10 Hz snapshots, then eased
 * towards, so motion is smooth. Extrapolates from when each snapshot arrived
 * (not its timestamp), so a watch screen's clock or a fast-forwarded ride clock
 * doesn't throw it.
 */
export class DistanceFollower {
  shownD: number;
  private seen: RideSnapshot | null = null;
  private seenAt = 0;

  constructor(d: number) {
    this.shownD = d;
  }

  update(s: RideSnapshot | null, route: Route): number {
    const now = Date.now();
    if (s !== this.seen) {
      this.seen = s;
      this.seenAt = now;
    }
    let target = s ? s.distanceM + (s.state === 'riding' ? (s.speedMs * (s.warp ?? 1) * (now - this.seenAt)) / 1000 : 0) : 0;
    if (!route.loop) target = Math.min(target, route.lengthM);
    this.shownD = Math.abs(target - this.shownD) > CUT_M ? target : this.shownD + (target - this.shownD) * 0.25;
    return this.shownD;
  }
}
