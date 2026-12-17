/** The ride clock, fast-forward and markers on test rides. */
import { computed, signal } from '@preact/signals';
import { RideClock } from '../rideClock.ts';
import { log } from './log.ts';
import { tickRide } from './rides.ts';
import { activeSetup } from './setups.ts';
import { ride, trainer } from './state.ts';

// Rides run on their own clock. It is the wall clock, except on the simulator,
// where a test ride can be fast-forwarded: the clock then runs `warp` times as fast.

/** How many times real time the ride clock runs (simulator test rides only). */
export const warp = signal(1);
export const WARPS = [1, 2, 5, 10, 30] as const;
/** Ride time: monotonic, so a device clock correction can't make the recorded distance jump. */
const clock = new RideClock();
/** Longest single engine step while fast-forwarding (the engine caps a step at 1 s). */
export const WARP_STEP_MS = 250;
/** Longest gap fast-forward catches up in slices (30× for 2 s). */
export const MAX_CATCH_UP_MS = 60_000;

export function rideNow(): number {
  return clock.now();
}

export function resetClock(): void {
  warp.value = 1;
  clock.reset();
}
resetClock();

/** The trainer is the simulator (fast-forward and jumping need it). */
export const onSimulator = computed(() => trainer.value?.transport === 'sim');

/** Fast-forward a test ride on the simulator. Ignored on a real trainer. */
export function setWarp(x: number): void {
  if (x !== 1 && !onSimulator.value) return;
  clock.setWarp(x);
  warp.value = x;
  ride.value?.flagTest('sim');
  log(`simulator: ${x}× speed`);
}

/** Jump along the road (test rides on the simulator only). */
export function seekRide(distanceM: number): void {
  const eng = ride.value;
  if (!eng || !onSimulator.value) return;
  eng.flagTest('sim');
  if (eng.seek(distanceM)) {
    log(`simulator: jumped to ${(eng.distanceM / 1000).toFixed(2)} km`);
    tickRide();
  }
}

/** What the screen shows, for a marker: the 3D view sets this to its quality and frame rate. */
let describeView: (() => string) | null = null;
export function setViewDescriber(f: (() => string) | null): void {
  describeView = f;
}

/** Drop a marker on a test ride. */
export function dropMarker(): void {
  const eng = ride.value;
  if (!eng?.test) return;
  const m = eng.mark(rideNow(), describeView?.() ?? (activeSetup.value.view === 'chase' ? '3D' : '2D'));
  if (m) {
    log(`marker ${m.n} at ${(m.distanceM / 1000).toFixed(2)} km`);
    tickRide();
  }
}
