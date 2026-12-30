/**
 * Live ride relay: the riding client posts a `LiveFrame` a few times a second,
 * and any number of watch screens receive it through the server. See
 * docs/protocol.md.
 */
import type { RideNote } from './liveCareer.ts';
import type { RiderLook } from './looks.ts';
import type { LiveSegment } from './segments.ts';
import type { HudTileId } from './setup.ts';
import type { RideSnapshot } from './snapshot.ts';
import type { StandUpPrompt } from './standup.ts';

export interface LiveFrame {
  v: 1;
  snap: RideSnapshot;
  /** The rider's FTP, for power zone colours. */
  ftpW: number | null;
  /** HUD tiles the rider chose in their setup. */
  hud: HudTileId[];
  /** Current stand-up prompt, if any. */
  standUp: StandUpPrompt | null;
  standUpScore: { completed: number; prompted: number; streak: number };
  /** How the rider and bike look (added in 0.2; optional). */
  look?: RiderLook;
  /** Gels to spend (added in 0.2; optional; left out when everything is open). */
  gels?: LiveGels;
  /** The achievement or level-up showing (added in 0.2.1; optional). */
  note?: RideNote;
  /** The timed climb or sprint coming up, under way or just done (added in 0.6; optional). */
  segment?: LiveSegment;
}

/** Gels to spend, and the last the ride earned (`at` on the sender's clock). */
export interface LiveGels {
  balance: number;
  award: { total: number; at: number; firsts: string[] } | null;
}

/** Senders post this often; watchers extrapolate in between. */
export const LIVE_SEND_MS = 250;

/** Cheap shape check for frames arriving at the server. */
export function isLiveFrame(x: unknown): x is LiveFrame {
  if (!x || typeof x !== 'object') return false;
  const f = x as Partial<LiveFrame>;
  const s = f.snap as Partial<RideSnapshot> | undefined;
  return (
    f.v === 1 &&
    !!s &&
    typeof s === 'object' &&
    s.v === 1 &&
    typeof s.rideId === 'string' &&
    s.rideId.length > 0 &&
    s.rideId.length <= 100 &&
    typeof s.routeId === 'string' &&
    typeof s.distanceM === 'number' &&
    Number.isFinite(s.distanceM) &&
    typeof s.speedMs === 'number' &&
    typeof s.state === 'string' &&
    Array.isArray(s.ghosts) &&
    Array.isArray(f.hud)
  );
}

/**
 * Move a snapshot forward by `dtMs` as if the rider kept the same speed, so a
 * watch screen moves smoothly between frames. Only while riding, and never
 * more than 2 s ahead (after that the link is stale and the screen says so).
 * Point-to-point routes stop at the finish; loops keep counting.
 */
export function extrapolateSnapshot(s: RideSnapshot, dtMs: number, loop: boolean): RideSnapshot {
  if (s.state !== 'riding' || s.autoPaused || dtMs <= 0) return s;
  const dt = Math.min(dtMs, 2000);
  let ds = (s.speedMs * dt) / 1000;
  if (!loop && s.routeLengthM > 0) ds = Math.max(0, Math.min(ds, s.routeLengthM - s.distanceM));
  return {
    ...s,
    distanceM: s.distanceM + ds,
    lapDistanceM: s.lapDistanceM + ds,
    elapsedMs: s.elapsedMs + dt,
    movingMs: s.movingMs + dt,
  };
}
