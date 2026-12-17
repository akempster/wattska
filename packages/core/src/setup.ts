/**
 * Setups: named presets for a kind of session ("weekday ERG on the phone",
 * "Sunday route on the laptop"). A setup bundles the view, which devices to
 * pair, the HUD tiles, ride defaults, trainer feel and stand-up prompts.
 *
 * Setups are stored on the server (data volume, not the repository); each
 * client remembers which one it uses.
 */
import { currentCourseId } from './world.ts';
import { DEFAULT_FEEL, type RideMode, type TrainerFeel } from './control.ts';
import { normaliseBindings, type Bindings } from './controls.ts';
import { DEFAULT_STANDUP, type StandUpSettings } from './standup.ts';

/** Ride views. Only the profile view (A) exists so far; the others come with M2+. */
export const VIEWS = [
  { id: 'profile', label: 'A · Profile racer (2.5D)', available: true },
  { id: 'chase', label: 'B · Low-poly chase cam (3D)', available: true },
  { id: 'atlas', label: 'C · Atlas hub', available: false },
  { id: 'polished', label: 'D · High-polish 3D', available: false },
] as const;
export type ViewId = (typeof VIEWS)[number]['id'];

export const HUD_TILES = [
  { id: 'power', label: 'Power' },
  { id: 'hr', label: 'Heart rate' },
  { id: 'cadence', label: 'Cadence' },
  { id: 'speed', label: 'Speed' },
  { id: 'grade', label: 'Grade' },
  { id: 'distance', label: 'Distance' },
  { id: 'time', label: 'Time' },
  { id: 'lap', label: 'Lap' },
] as const;
export type HudTileId = (typeof HUD_TILES)[number]['id'];

/** How to connect the trainer: standard FTMS, the Tacx FE-C fallback, or the simulator. */
export type TrainerLink = 'ftms' | 'fec' | 'sim';

export interface SetupRideDefaults {
  mode: Extract<RideMode, 'sim' | 'erg' | 'workout'>;
  routeId: string;
  ergWatts: number;
  workoutId: string;
  intensityPct: number;
  hrCapBpm?: number;
  /** Who rides with you: your best and last ride on the route, and a steady-power bot (0 W = off). */
  ghosts: RideGhostChoice;
  /** Follow the road's racing line on its own (Left/Right still pick a lane). */
  racingLine: boolean;
  /**
   * Gear buttons on the ride screen even with a remote connected: a Click can go quiet while still
   * connected. On unless turned off. (Replaces `screenGears`, which was off by default and saved
   * as off in every setup.)
   */
  gearButtons: boolean;
}

export interface RideGhostChoice {
  best: boolean;
  last: boolean;
  botW: number;
}

export interface Setup {
  id: string;
  name: string;
  view: ViewId;
  devices: { trainer: TrainerLink; hr: boolean; cadence: boolean; controller: boolean };
  hud: HudTileId[];
  ride: SetupRideDefaults;
  feel: TrainerFeel;
  standUp: StandUpSettings;
  /** Button and key bindings that differ from the defaults (see controls.ts). */
  controls: Bindings;
}

export const DEFAULT_SETUP: Setup = {
  id: 'default',
  name: 'Everyday',
  view: 'profile',
  devices: { trainer: 'ftms', hr: true, cadence: false, controller: false },
  hud: HUD_TILES.map((t) => t.id),
  ride: {
    mode: 'sim',
    routeId: 'valley-river-2',
    ergWatts: 150,
    workoutId: 'recovery-30',
    intensityPct: 100,
    ghosts: { best: true, last: false, botW: 0 },
    racingLine: false,
    gearButtons: true,
  },
  feel: { ...DEFAULT_FEEL },
  standUp: { ...DEFAULT_STANDUP },
  controls: {},
};

/** Built-in routes that are gone (the standalone loops, removed Dec 2026): setups that used one get the default. */
const RETIRED_ROUTES = new Set(['flat', 'rolling', 'climb', 'valley', 'coast', 'two-climbs', 'repeats', 'ramble']);

const MAX_SETUPS = 50;

/** Ids are short slugs: safe in URLs and file names. */
export function isSetupId(v: unknown): v is string {
  return typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(v);
}

export function setupIdFromName(name: string, taken: Iterable<string> = []): string {
  const used = new Set(taken);
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'setup';
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** Clean up a setup from storage or the network; anything invalid falls back to the defaults. */
export function normaliseSetup(raw: unknown, fallbackId = DEFAULT_SETUP.id): Setup {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
  const num = (v: unknown, min: number, max: number, d: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : d;
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  const str = (v: unknown, d: string, max = 60) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : d);
  const D = DEFAULT_SETUP;

  const dev = obj(r.devices);
  const ride = obj(r.ride);
  const feel = obj(r.feel);
  const su = obj(r.standUp);
  const hud = Array.isArray(r.hud) ? r.hud.filter((t): t is HudTileId => HUD_TILES.some((h) => h.id === t)) : D.hud;
  const mode = ride.mode === 'erg' || ride.mode === 'workout' || ride.mode === 'sim' ? ride.mode : D.ride.mode;
  const hrCap = num(ride.hrCapBpm, 80, 220, 0);
  const gh = obj(ride.ghosts);
  const botW = Math.round(num(gh.botW, 0, 1500, 0));
  const minGrade = num(feel.minGrade, -0.15, 0, D.feel.minGrade);
  const maxGrade = num(feel.maxGrade, 0.05, 0.25, D.feel.maxGrade);

  return {
    id: isSetupId(r.id) ? r.id : fallbackId,
    name: str(r.name, D.name),
    view: VIEWS.some((v) => v.id === r.view) ? (r.view as ViewId) : D.view,
    devices: {
      trainer: dev.trainer === 'fec' || dev.trainer === 'sim' || dev.trainer === 'ftms' ? dev.trainer : D.devices.trainer,
      hr: bool(dev.hr, D.devices.hr),
      cadence: bool(dev.cadence, D.devices.cadence),
      controller: bool(dev.controller, D.devices.controller),
    },
    // Keep the canonical order; an empty list would hide everything, so fall back.
    hud: hud.length ? HUD_TILES.map((t) => t.id).filter((id) => hud.includes(id)) : D.hud,
    ride: {
      mode,
      routeId: RETIRED_ROUTES.has(ride.routeId as string) ? D.ride.routeId : currentCourseId(str(ride.routeId, D.ride.routeId, 80)),
      ergWatts: Math.round(num(ride.ergWatts, 50, 1500, D.ride.ergWatts)),
      workoutId: str(ride.workoutId, D.ride.workoutId, 80),
      intensityPct: Math.round(num(ride.intensityPct, 50, 150, D.ride.intensityPct)),
      ...(hrCap ? { hrCapBpm: Math.round(hrCap) } : {}),
      ghosts: {
        best: bool(gh.best, D.ride.ghosts.best),
        last: bool(gh.last, D.ride.ghosts.last),
        botW: botW >= 50 ? botW : 0,
      },
      racingLine: bool(ride.racingLine, D.ride.racingLine),
      gearButtons: bool(ride.gearButtons, D.ride.gearButtons),
    },
    feel: {
      difficultyPct: Math.round(num(feel.difficultyPct, 0, 100, D.feel.difficultyPct)),
      minGrade,
      maxGrade,
    },
    standUp: {
      enabled: bool(su.enabled, D.standUp.enabled),
      everyMin: Math.round(num(su.everyMin, 0, 120, D.standUp.everyMin)),
      durationS: Math.round(num(su.durationS, 5, 300, D.standUp.durationS)),
      onClimbs: bool(su.onClimbs, D.standUp.onClimbs),
      climbGrade: num(su.climbGrade, 0.01, 0.2, D.standUp.climbGrade),
    },
    controls: normaliseBindings(r.controls),
  };
}

/** Clean a list: valid setups, unique ids, at least one. */
export function normaliseSetups(raw: unknown): Setup[] {
  const list = Array.isArray(raw) ? raw.slice(0, MAX_SETUPS) : [];
  const out: Setup[] = [];
  for (const item of list) {
    const s = normaliseSetup(item, setupIdFromName(String((item as { name?: unknown })?.name ?? 'setup'), out.map((o) => o.id)));
    if (out.some((o) => o.id === s.id)) s.id = setupIdFromName(s.name, out.map((o) => o.id));
    out.push(s);
  }
  return out.length ? out : [structuredClone(DEFAULT_SETUP)];
}
