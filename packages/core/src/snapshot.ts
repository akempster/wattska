import type { RealGear } from './gears.ts';
import type { NavSnapshot, TurnRound } from './nav.ts';

/**
 * RideSnapshot — the one message every view consumes.
 *
 * It is deliberately plain JSON so that views can run in the same tab, in
 * another browser (remote render node), or in a native renderer written in
 * another language. Bump `v` on breaking changes; see docs/protocol.md.
 */
export interface GhostState {
  id: string;
  label: string;
  distanceM: number;
  /** Positive = ghost ahead of rider (seconds). */
  gapS: number;
  kind: 'self' | 'pr' | 'bot';
}

export interface WorkoutStatus {
  id: string;
  name: string;
  index: number;
  count: number;
  label: string | null;
  kind: 'steady' | 'ramp' | 'free' | null;
  stepElapsedS: number;
  stepRemainingS: number;
  elapsedS: number;
  totalS: number;
  /** Current ERG target after intensity and HR cap; null on free-ride steps. */
  targetW: number | null;
  nextTargetW: number | null;
  cadenceRpm: number | null;
  intensityPct: number;
  /** True while the heart-rate cap is reducing the target. */
  hrCapped: boolean;
  ftpW: number;
  done: boolean;
}

export interface RideSnapshot {
  v: 1;
  /** Epoch ms when the snapshot was taken. */
  t: number;
  rideId: string;
  state: 'ready' | 'riding' | 'paused' | 'finished';
  autoPaused: boolean;
  mode: 'sim' | 'erg' | 'resistance' | 'workout';
  ergWatts: number;
  difficultyPct: number;
  /** Virtual gear, when virtual shifting is on (added in 0.2; optional for older senders). */
  gear?: { n: number; of: number; ratio: number } | null;
  /**
   * The bike's own gear, worked out from cadence and trainer speed (added in 0.3; optional). Absent
   * with virtual shifting or a trainer that gives no speed; null when there's nothing to go on.
   */
  realGear?: RealGear | null;
  routeId: string;
  distanceM: number;
  routeLengthM: number;
  lapDistanceM: number;
  lapCount: number;
  elapsedMs: number;
  movingMs: number;
  speedMs: number;
  altitudeM: number;
  /** Road grade as a fraction (not the scaled trainer grade). */
  grade: number;
  powerW: number | null;
  power3sW: number | null;
  cadenceRpm: number | null;
  heartRateBpm: number | null;
  /** Heart-rate zone to one decimal (e.g. 3.7), when max HR is known (added in 0.1.1; optional). */
  hrZone?: number | null;
  trainerSpeedKmh: number | null;
  position: { lat: number; lon: number } | null;
  /** Where across the road the rider is: metres from the centre line, + = right (added in 0.2; optional). */
  lateralM?: number;
  /** True while following the racing line on its own (added in 0.2; optional). */
  racingLine?: boolean;
  ghosts: GhostState[];
  /** In a connected world: the ride road's legs and the next junction (added in 0.2; optional). */
  nav?: NavSnapshot | null;
  /** Present when riding a structured workout. */
  workout: WorkoutStatus | null;
  /** A test ride (simulator or replay), with how many markers so far (added in 0.2; optional). */
  test?: 'sim' | 'replay';
  markers?: number;
  /**
   * On a loop or a world course (added in 0.2; optional): metres to the next
   * start/finish line (null when none is planned ahead), the lap of the course
   * under way (1 = first), the last full lap's moving time and how long ago it ended.
   */
  finish?: { toM: number | null; lap: number; lastLapS: number | null; sinceLineS: number | null; /** Out and back along one road: which end is next. */ next?: 'end' | 'start' } | null;
  /** Stopped in a connected world: whether the rider can turn round here, or why not (too near a junction, or the start or last turn). */
  turnRound?: TurnRound;
  /** How much faster than real time the ride clock runs (simulator fast-forward; 1 or absent = real time). */
  warp?: number;
}
