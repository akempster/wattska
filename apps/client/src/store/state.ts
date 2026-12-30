/** The signals most of the app shares: rider profile, devices and live telemetry, the ride and its last snapshot. */
import { computed, signal } from '@preact/signals';
import {
  BUILTIN_WORKOUTS,
  type CareerDelta,
  type JoinOffer,
  DEFAULT_PROFILE,
  normaliseProfile,
  type RideEarning, type SegmentResult,
  RideEngine,
  type RideRecord,
  type RiderProfile,
  type RideSnapshot,
  type Route,
  type RouteSummary,
  type StandUpPrompt,
  summariseWorkout,
  syntheticRoutes,
  type TrainerCommand,
  type WorkoutSummary,
} from '@wattska/core';
import { type ConnState, type Device, type DeviceData, type DeviceKind, isTrainer } from '@wattska/devices';
import type { PersonalBest } from '../api.ts';
import { stored } from './persist.ts';
import { riderKey } from '../rider.ts';

export const profile = signal<RiderProfile>(normaliseProfile({ ...DEFAULT_PROFILE, ...stored<Partial<RiderProfile>>(riderKey('profile')) }));
export const profileIsDefault = signal(localStorage.getItem(riderKey('profile')) == null);
export const devices = signal<Record<DeviceKind, Device | null>>({ trainer: null, hr: null, cadence: null, controller: null });
export const deviceStates = signal<Record<DeviceKind, ConnState>>({
  trainer: 'disconnected',
  hr: 'disconnected',
  cadence: 'disconnected',
  controller: 'disconnected',
});
export const live = signal<DeviceData & { at: number }>({ at: 0 });
export const routes = signal<RouteSummary[]>(syntheticRoutes().map((r) => ({ ...summaryOf(r) })));
export const ride = signal<RideEngine | null>(null);
export const snap = signal<RideSnapshot | null>(null);
/** The ride screen is up. Away from it (Settings, Devices), keys and remotes leave the ride alone. */
export const rideScreen = signal(false);
/** Set off and not ended: riding or paused. */
export const rideUnderWay = computed(() => snap.value?.state === 'riding' || snap.value?.state === 'paused');
/** A real ride is under way: the simulator or a replay would turn it into a test ride for good. */
export const realRideUnderWay = computed(() => rideUnderWay.value && !ride.value?.test);
export const lastCommand = signal<TrainerCommand | null>(null);
export const standUpPrompt = signal<StandUpPrompt | null>(null);
export const standUpScore = signal({ completed: 0, prompted: 0, streak: 0 });
export const workouts = signal<WorkoutSummary[]>(BUILTIN_WORKOUTS.map(summariseWorkout));
/** Last remote/gamepad/key action, for the controls test panel. */
export const lastInput = signal<{
  source: string;
  code: string;
  /** Binding id, e.g. click:up, key:ArrowUp, pad:12. */
  input: string;
  action: string | null;
  at: number;
  raw?: string;
} | null>(null);
/** Shown briefly on the ride screen after each shift. */
export const shiftFlash = signal<{ gear: number; dir: 1 | -1; by: string; at: number; limit: boolean } | null>(null);
/** Shown briefly on the ride screen for other presses on the Click: proof that it arrived, and what it did. */
export const pressFlash = signal<{ button: string; did: string; at: number } | null>(null);

export interface FinishedRide {
  record: RideRecord;
  fit: Uint8Array;
  pbs?: PersonalBest[];
  /** XP, level, achievements and records this ride earned (from the server). */
  career?: CareerDelta;
  /** Currency this ride earned (from the server). */
  earned?: RideEarning;
  /** Times over the timed climbs and sprints (from the server). */
  segments?: SegmentResult[];
  /** Suggested FTP after an FTP test (ramp or 20-minute). */
  ftpEstimate?: number | null;
  /** Highest heart rate held for a few seconds this ride (offered as max HR if it beats it). */
  hrPeak?: number | null;
  upload: 'pending' | 'ok' | 'error' | 'offline';
  error?: string;
  /** This device couldn't store it: until the server has it, this page holds the only whole copy. */
  unstored?: boolean;
  serverId?: string;
  /** The ride just before it, if they could be joined; true once they are. */
  joins?: JoinOffer | null;
  joined?: boolean;
}
export const finished = signal<FinishedRide | null>(null);
export const recovery = signal<RideRecord | null>(null);

export const trainer = computed(() => {
  const d = devices.value.trainer;
  return d && isTrainer(d) ? d : null;
});

function summaryOf(r: Route): RouteSummary {
  return { id: r.id, name: r.name, lengthM: r.lengthM, ascentM: 0, maxGrade: 0, loop: r.loop, geo: r.geo, source: r.source };
}
/** The full map of the valley is up over the ride. */
export const mapOpen = signal(false);
