/**
 * Client application state: connected devices, live telemetry, the active
 * ride, and persistence. UI components read these signals.
 */
import { computed, effect, signal } from '@preact/signals';
import {
  type CareerDelta,
  actionFor,
  inputId,
  keyCode,
  type ControlAction as CoreControlAction,
  BUILTIN_WORKOUTS,
  CommandThrottle,
  DEFAULT_STANDUP,
  gradeAt,
  ftpTestEstimate,
  peakHr,
  StandUpCoach,
  summariseWorkout,
  type StandUpPrompt,
  type StandUpSettings,
  type Workout,
  type WorkoutSummary,
  decodeFit,
  DEFAULT_FEEL,
  DEFAULT_PROFILE,
  encodeFit,
  encodeSections,
  normaliseProfile,
  RideEngine,
  syntheticRoutes,
  type RideMode,
  type RideRecord,
  type TestSource,
  type RideSnapshot,
  type LiveFrame,
  type LiveGels,
  LIVE_SEND_MS,
  type RiderProfile,
  type Route,
  type RouteSummary,
  type BuildInfo,
  DEFAULT_SETUP,
  normaliseSetups,
  type Setup,
  checkCompatibility,
  type Compatibility,
  type TrainerCommand,
  type TrainerFeel,
  type RideGhostChoice,
  isFreeRide,
  normalisePlace,
  turnedRound,
  builtInWorld,
  riderLook,
  shopPlace,
  worldShops,
  WorldNav,
  isRoadOpen,
  missingRoads,
  ownRoutesOpen,
  RoadAccess,
  fmtCurrency,
  roadById,
  exits,
  type Shop,
  type ExplorationView,
  type RideEarning,
  type Unlock,
  type WorldPlace,
  RideEarner,
  roadPrice,
  type GelAward,
} from '@neutron/core';
import {
  BleCadence,
  BleFtmsTrainer,
  BleHeartRate,
  isTrainer,
  knownDevice,
  ReplayTrainer,
  SimulatedTrainer,
  TacxFecTrainer,
  tracer,
  TraceRecorder,
  ZwiftController,
  type ConnState,
  type Device,
  type DeviceData,
  type DeviceKind,
  type Trace,
  type Trainer,
  BleDevice,
} from '@neutron/devices';
import { api, type GhostOffer, type PersonalBest } from './api.ts';
import { BUILD } from './build.ts';
import { kv } from './idb.ts';
import { RideClock } from './rideClock.ts';

// ------------------------------------------------------------- persistence

function loadLocal<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(`neutron.${key}`);
    return v ? { ...fallback, ...JSON.parse(v) } : fallback;
  } catch {
    return fallback;
  }
}
function saveLocal(key: string, v: unknown): void {
  try {
    localStorage.setItem(`neutron.${key}`, JSON.stringify(v));
  } catch {
    /* private mode etc. */
  }
}

// ------------------------------------------------------------------ signals

export const profile = signal<RiderProfile>(normaliseProfile(loadLocal('profile', DEFAULT_PROFILE)));
export const profileIsDefault = signal(localStorage.getItem('neutron.profile') == null);

// ------------------------------------------------------------------ setups

/** Setups from this device's cache; the server copy replaces them in init(). */
function loadSetupsLocal(): Setup[] {
  try {
    const v = localStorage.getItem('neutron.setups');
    if (v) return normaliseSetups(JSON.parse(v));
  } catch {
    /* fall through */
  }
  // First run with setups: carry over this device's earlier settings and last ride choices.
  const last = (k: string) => localStorage.getItem(`neutron.${k}`) ?? undefined;
  return normaliseSetups([
    {
      ...DEFAULT_SETUP,
      feel: loadLocal('feel', DEFAULT_FEEL),
      standUp: loadLocal('standup', DEFAULT_STANDUP),
      ride: { ...DEFAULT_SETUP.ride, routeId: last('lastRoute'), mode: last('lastMode'), workoutId: last('lastWorkout') },
    },
  ]);
}

export const setups = signal<Setup[]>(loadSetupsLocal());
/** Which setup this device uses (each phone/laptop picks its own). */
export const activeSetupId = signal<string>(localStorage.getItem('neutron.activeSetup') ?? setups.value[0]!.id);
export const activeSetup = computed<Setup>(() => setups.value.find((s) => s.id === activeSetupId.value) ?? setups.value[0]!);
export const setupsSync = signal<'saved' | 'saving' | 'local'>('saved');

let pushTimer: ReturnType<typeof setTimeout> | null = null;

function storeSetups(list: Setup[], push = true): void {
  setups.value = list;
  saveLocal('setups', list);
  if (!push) return;
  localStorage.setItem('neutron.setupsDirty', '1');
  setupsSync.value = 'saving';
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void pushSetups(), 800);
}

async function pushSetups(): Promise<void> {
  pushTimer = null;
  try {
    const r = await api.putSetups(setups.value);
    setups.value = r.setups;
    saveLocal('setups', r.setups);
    localStorage.removeItem('neutron.setupsDirty');
    setupsSync.value = 'saved';
  } catch (e) {
    setupsSync.value = 'local';
    log(`setups not saved to server (${(e as Error).message}); kept on this device`);
  }
}

/** Replace or add a setup. */
export function saveSetup(next: Setup): void {
  const list = setups.value.some((s) => s.id === next.id)
    ? setups.value.map((s) => (s.id === next.id ? next : s))
    : [...setups.value, next];
  storeSetups(normaliseSetups(list));
  applySetup();
}

export function updateActiveSetup(patch: Partial<Setup>): void {
  saveSetup({ ...activeSetup.value, ...patch });
}

export function deleteSetup(id: string): void {
  if (setups.value.length <= 1) return;
  storeSetups(setups.value.filter((s) => s.id !== id));
  if (activeSetupId.value === id) activateSetup(setups.value[0]!.id);
}

export function activateSetup(id: string): void {
  activeSetupId.value = id;
  localStorage.setItem('neutron.activeSetup', id);
  applySetup();
}

/** Push the active setup's feel and stand-up settings into a ride in progress. */
function applySetup(): void {
  const s = activeSetup.value;
  if (ride.value) ride.value.feel = s.feel;
  if (coach) coach.settings = s.standUp;
}

/** Fetch setups from the server. Unsaved local edits win; a fresh server gets this device's setups. */
async function syncSetups(): Promise<void> {
  try {
    const r = await api.getSetups();
    if (r.isDefault || localStorage.getItem('neutron.setupsDirty')) await pushSetups();
    else storeSetups(r.setups, false);
    if (!setups.value.some((s) => s.id === activeSetupId.value)) activateSetup(setups.value[0]!.id);
    applySetup();
  } catch (e) {
    setupsSync.value = 'local';
    log(`setups: ${(e as Error).message}`);
  }
}

/** Trainer feel and stand-up prompts belong to the active setup. */
export const feel = computed<TrainerFeel>(() => activeSetup.value.feel);
export const serverOnline = signal<boolean | null>(null);
/** The server's version and build, from /api/health. */
export const serverBuild = signal<BuildInfo | null>(null);
/** Whether this app can talk to that server (null until known). */
export const compatibility = computed<Compatibility | null>(() =>
  serverBuild.value ? checkCompatibility(BUILD.version, serverBuild.value.version) : null,
);

TraceRecorder.appVersion = BUILD.version;

/** Ask the server for its health and version. Also re-run when the app comes back into view. */
export async function checkServer(): Promise<boolean> {
  try {
    const h = await api.health();
    serverOnline.value = true;
    if (h.build) serverBuild.value = h.build;
    else if (typeof h.version === 'string') serverBuild.value = { version: h.version, base: h.version, commit: null, dirty: false, builtAt: '' };
    return true;
  } catch {
    serverOnline.value = false;
    return false;
  }
}

/** Fetch the newest app files (service worker first) and reload. */
export async function reloadApp(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
  } catch {
    /* offline or no service worker */
  }
  location.reload();
}

export const devices = signal<Record<DeviceKind, Device | null>>({ trainer: null, hr: null, cadence: null, controller: null });
export const deviceStates = signal<Record<DeviceKind, ConnState>>({
  trainer: 'disconnected',
  hr: 'disconnected',
  cadence: 'disconnected',
  controller: 'disconnected',
});
export const live = signal<DeviceData & { at: number }>({ at: 0 });
export const logLines = signal<string[]>([]);
export const traceSize = signal(0);
export const tracing = signal(false);

export const routes = signal<RouteSummary[]>(syntheticRoutes().map((r) => ({ ...summaryOf(r) })));
export const ride = signal<RideEngine | null>(null);
export const snap = signal<RideSnapshot | null>(null);
export const lastCommand = signal<TrainerCommand | null>(null);

export const standUpSettings = computed<StandUpSettings>(() => activeSetup.value.standUp);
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

export interface FinishedRide {
  record: RideRecord;
  fit: Uint8Array;
  pbs?: PersonalBest[];
  /** XP, level, achievements and records this ride earned (from the server). */
  career?: CareerDelta;
  /** Currency this ride earned (from the server). */
  earned?: RideEarning;
  /** Suggested FTP after an FTP test (ramp or 20-minute). */
  ftpEstimate?: number | null;
  /** Highest heart rate held for a few seconds this ride (offered as max HR if it beats it). */
  hrPeak?: number | null;
  upload: 'pending' | 'ok' | 'error' | 'offline';
  error?: string;
  serverId?: string;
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

export function log(msg: string): void {
  const line = `${new Date().toLocaleTimeString('en-GB')} ${msg}`;
  logLines.value = [...logLines.value.slice(-199), line];
}

// ------------------------------------------------------------ profile & feel

/** How this device's rider and bike look. */
export const myLook = computed(() => riderLook(profile.value));

export async function saveProfile(p: RiderProfile): Promise<void> {
  const clean = normaliseProfile(p);
  profile.value = clean;
  profileIsDefault.value = false;
  saveLocal('profile', clean);
  ride.value?.setProfile(clean);
  const t = devices.value.trainer;
  if (t instanceof TacxFecTrainer) t.configure(clean.riderMassKg, clean.bikeMassKg);
  try {
    await api.putProfile(clean);
  } catch (e) {
    log(`profile not saved to server (${(e as Error).message}); kept locally`);
  }
}

export function saveFeel(f: TrainerFeel): void {
  updateActiveSetup({ feel: f });
}

// ------------------------------------------------------------------ devices

const lastFrom: Record<DeviceKind, number> = { trainer: 0, hr: 0, cadence: 0, controller: 0 };

function onDeviceData(kind: DeviceKind, data: DeviceData): void {
  const now = Date.now();
  lastFrom[kind] = now;
  const d = { ...data };
  // Prefer dedicated sensors over values the trainer estimates.
  if (kind === 'trainer') {
    if (devices.value.hr && now - lastFrom.hr < 3000) delete d.heartRateBpm;
    if (devices.value.cadence && now - lastFrom.cadence < 3000) delete d.cadenceRpm;
  }
  live.value = { ...live.value, ...d, at: now };
  ride.value?.pushTelemetry(
    { powerW: d.powerW, cadenceRpm: d.cadenceRpm, heartRateBpm: d.heartRateBpm, trainerSpeedKmh: d.speedKmh },
    rideNow(),
  );
}

function attach(kind: DeviceKind, dev: Device): void {
  const old = devices.value[kind];
  if (old && old !== dev) void old.disconnect();
  devices.value = { ...devices.value, [kind]: dev };
  dev.on('data', (d) => onDeviceData(kind, d));
  dev.on('state', (s) => {
    deviceStates.value = { ...deviceStates.value, [kind]: s };
    log(`${kind}: ${s}`);
    if (s === 'connected') remember(kind, dev);
    if (kind === 'trainer' && s === 'connected') throttle.reset();
  });
  dev.on('log', (m) => log(`${kind}: ${m}`));
  dev.on('button', ({ button, raw }) => {
    const input = inputId('click', button);
    const action = actionFor(activeSetup.value.controls, input);
    lastInput.value = { source: dev.name, code: button, input, action, at: Date.now(), raw };
    if (action) controlAction(action, `Click ${button}`);
  });
}

export async function connectBle(kind: DeviceKind): Promise<void> {
  try {
    const dev =
      kind === 'trainer'
        ? await BleFtmsTrainer.request()
        : kind === 'hr'
          ? await BleHeartRate.request()
          : await BleCadence.request();
    attach(kind, dev);
    log(`${kind}: selected ${dev.name}`);
    await dev.connect();
  } catch (e) {
    const err = e as Error;
    if (err.name === 'NotFoundError') log(`${kind}: chooser cancelled`);
    else log(`${kind}: ${err.name}: ${err.message}`);
  }
}

/** Zwift Click (or Play/Ride) as a remote. */
export async function connectController(): Promise<void> {
  try {
    const dev = await ZwiftController.request();
    attach('controller', dev);
    log(`controller: selected ${dev.name}`);
    await dev.connect();
  } catch (e) {
    const err = e as Error;
    log(err.name === 'NotFoundError' ? 'controller: chooser cancelled' : `controller: ${err.name}: ${err.message}`);
  }
}

/** Tacx FE-C over BLE: the fallback when FTMS misbehaves. */
export async function connectTacxFec(): Promise<void> {
  try {
    const dev = await TacxFecTrainer.request();
    dev.configure(profile.value.riderMassKg, profile.value.bikeMassKg);
    attach('trainer', dev);
    log(`trainer: selected ${dev.name} (Tacx FE-C)`);
    await dev.connect();
  } catch (e) {
    const err = e as Error;
    log(err.name === 'NotFoundError' ? 'trainer: chooser cancelled' : `trainer: ${err.name}: ${err.message}`);
  }
}

export const simulator = signal<SimulatedTrainer | null>(null);

export async function connectSimulator(): Promise<void> {
  const p = profile.value;
  const sim = new SimulatedTrainer({ chainring: p.chainrings[0], cog: p.cassette[5] ?? 17 });
  simulator.value = sim;
  attach('trainer', sim);
  await sim.connect();
}

export async function connectReplay(trace: Trace, name: string): Promise<void> {
  const rep = new ReplayTrainer(trace, `Replay: ${name}`);
  attach('trainer', rep);
  await rep.connect();
}

export async function disconnect(kind: DeviceKind): Promise<void> {
  forget(kind); // disconnecting by hand: stop connecting to it on its own
  const d = devices.value[kind];
  if (!d) return;
  await d.disconnect();
  devices.value = { ...devices.value, [kind]: null };
  deviceStates.value = { ...deviceStates.value, [kind]: 'disconnected' };
  if (kind === 'trainer') simulator.value = null;
}

/** Send a command now (device test page). */
export async function sendManual(cmd: TrainerCommand): Promise<void> {
  const t = trainer.value;
  if (!t) return log('no trainer connected');
  try {
    await t.send(cmd);
    lastCommand.value = cmd;
    log(`sent ${describe(cmd)}`);
  } catch (e) {
    log(`command failed: ${(e as Error).message}`);
  }
}

export function describe(cmd: TrainerCommand): string {
  switch (cmd.kind) {
    case 'sim':
      return `sim grade ${(cmd.params.grade * 100).toFixed(1)}% crr ${cmd.params.crr} cw ${cmd.params.cw.toFixed(2)}`;
    case 'erg':
      return `ERG ${cmd.watts} W`;
    case 'resistance':
      return `resistance ${cmd.pct}%`;
  }
}

// ------------------------------------------------- known devices (shell app)

/** Which driver a remembered device was connected with. */
type Driver = 'ftms' | 'fec' | 'hr' | 'cadence' | 'zwift';
interface KnownDevice {
  id: string;
  name: string;
  driver: Driver;
}
/** Devices connected before, per role; kept on this phone only. */
const known: Partial<Record<DeviceKind, KnownDevice>> = loadLocal('known-devices', {});

function driverOf(dev: Device): Driver | null {
  if (dev instanceof TacxFecTrainer) return 'fec';
  if (dev instanceof BleFtmsTrainer) return 'ftms';
  if (dev instanceof BleHeartRate) return 'hr';
  if (dev instanceof BleCadence) return 'cadence';
  if (dev instanceof ZwiftController) return 'zwift';
  return null; // simulator, replay
}

function remember(kind: DeviceKind, dev: Device): void {
  const driver = driverOf(dev);
  if (!driver || !(dev instanceof BleDevice)) return;
  const k = known[kind];
  if (k && k.id === dev.id && k.driver === driver) return;
  known[kind] = { id: dev.id, name: dev.name, driver };
  saveLocal('known-devices', known);
}

function forget(kind: DeviceKind): void {
  if (!known[kind]) return;
  delete known[kind];
  localStorage.removeItem('neutron.known-devices');
  saveLocal('known-devices', known);
}

function deviceFor(k: KnownDevice): BleDevice | null {
  const bt = knownDevice(k.id, k.name);
  if (!bt) return null;
  switch (k.driver) {
    case 'ftms':
      return new BleFtmsTrainer(bt);
    case 'fec': {
      const t = new TacxFecTrainer(bt);
      t.configure(profile.value.riderMassKg, profile.value.bikeMassKg);
      return t;
    }
    case 'hr':
      return new BleHeartRate(bt);
    case 'cadence':
      return new BleCadence(bt);
    case 'zwift':
      return new ZwiftController(bt);
  }
}

/** Background tries at a remembered device: short, so a sleeping one never holds the radio up. */
const KNOWN_TRY_TIMEOUT_MS = 8000;
export const KNOWN_TRY_EVERY_MS = 15_000;
const trying = new Set<DeviceKind>();

/**
 * In the shell app, connect remembered devices that aren't connected: at start and then every 15 s,
 * so one switched on (or woken) mid-ride joins on its own. A device that drops after connecting is
 * retried by the device itself (see BleDevice); this covers ones that never connected this session.
 */
export async function connectKnown(): Promise<void> {
  for (const kind of ['trainer', 'hr', 'controller', 'cadence'] as DeviceKind[]) {
    const k = known[kind];
    const cur = devices.value[kind];
    if (!k || trying.has(kind)) continue;
    if (cur && deviceStates.value[kind] !== 'error' && deviceStates.value[kind] !== 'disconnected') continue;
    const dev = deviceFor(k);
    if (!dev) return; // not the shell app
    trying.add(kind);
    try {
      // Attach only once it's up, so a failed try doesn't replace anything on screen.
      await dev.connect(KNOWN_TRY_TIMEOUT_MS);
      if (known[kind]?.id !== k.id) {
        await dev.disconnect(); // forgotten meanwhile
        continue;
      }
      attach(kind, dev);
      deviceStates.value = { ...deviceStates.value, [kind]: 'connected' };
      log(`${kind}: connected to ${k.name} on its own`);
    } catch {
      void dev.disconnect().catch(() => {});
    } finally {
      trying.delete(kind);
    }
  }
}

/** Names of remembered devices, for the devices page. */
export function knownDevices(): Partial<Record<DeviceKind, string>> {
  return Object.fromEntries(Object.entries(known).map(([kind, k]) => [kind, k!.name]));
}

// ------------------------------------------------------------------- tracing

export function startTrace(): void {
  tracer.start();
  tracing.value = true;
}

/**
 * Record the Bluetooth trace from start-up and send it with each ride (this
 * device; on by default). Cheap: a few small entries a second, capped.
 */
export const autoTrace = signal(localStorage.getItem('neutron.auto-trace') !== 'off');
export function setAutoTrace(on: boolean): void {
  autoTrace.value = on;
  localStorage.setItem('neutron.auto-trace', on ? 'on' : 'off');
  if (on && !tracing.value) startTrace();
}

/** Send what the trace holds with the ride just ended, then start a fresh one. */
async function sendRideTrace(rideId: string): Promise<void> {
  if (!autoTrace.value || !tracing.value || tracer.size === 0) return;
  const t = { ...tracer.export(), rideId };
  startTrace();
  try {
    const r = await api.uploadTrace(t);
    log(`trace for ${rideId} sent (${r.entries} entries)`);
  } catch (e) {
    log(`trace for ${rideId} not sent: ${(e as Error).message}`);
  }
}
export function stopTrace(): Trace {
  tracer.stop();
  tracing.value = false;
  return tracer.export();
}
setInterval(() => (traceSize.value = tracer.size), 1000);

// --------------------------------------------------------------------- rides

const throttle = new CommandThrottle(750, 10000);
let loop: ReturnType<typeof setInterval> | null = null;
let wakeLock: WakeLockSentinel | null = null;
let lastCheckpoint = 0;

async function keepAwake(on: boolean): Promise<void> {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    /* not allowed / unsupported */
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && ride.value?.state === 'riding') void keepAwake(true);
});

export async function loadRoute(id: string): Promise<Route> {
  const local = syntheticRoutes().find((r) => r.id === id);
  if (local) return local;
  const cached = await kv.get<Route>(`route:${id}`);
  try {
    const r = await api.getRoute(id);
    await kv.set(`route:${id}`, r);
    return r;
  } catch (e) {
    if (cached) return cached;
    throw e;
  }
}

export function saveStandUp(s: StandUpSettings): void {
  updateActiveSetup({ standUp: s });
}

export async function loadWorkout(id: string): Promise<Workout> {
  const b = BUILTIN_WORKOUTS.find((w) => w.id === id);
  if (b) return b;
  const cached = await kv.get<Workout>(`workout:${id}`);
  try {
    const w = await api.getWorkout(id);
    await kv.set(`workout:${id}`, w);
    return w;
  } catch (e) {
    if (cached) return cached;
    throw e;
  }
}

export async function refreshWorkouts(): Promise<void> {
  try {
    workouts.value = (await api.listWorkouts()).workouts;
  } catch {
    /* offline: built-ins only */
  }
}

export interface RideSetup {
  routeId: string;
  mode: RideMode;
  ergWatts: number;
  workoutId?: string;
  intensityPct?: number;
  hrCapBpm?: number;
  ghosts?: RideGhostChoice;
  /** Free ride: 'last' for where the last one stopped (the default), or a bike shop's id. */
  from?: string;
  /** Free ride: set off the other way. (A course the other way round is a route of its own.) */
  turnRound?: boolean;
}

// ------------------------------------------------------------ free ride
// Where the last free ride stopped. Kept on this device and on the server, newest
// wins, so any device can carry on and an offline ride is sent later.
const PLACE_KEY = 'neutron.world-place';
function localPlace(): WorldPlace | null {
  try {
    return normalisePlace(JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null'));
  } catch {
    return null;
  }
}
export const worldPlace = signal<WorldPlace | null>(localPlace());

function keepPlace(p: WorldPlace): void {
  worldPlace.value = p;
  localStorage.setItem(PLACE_KEY, JSON.stringify(p));
}

/** Where a free ride begins: the last place, or outside a bike shop (the first one if there's no last place), facing either way. */
export function freeStart(from: string, turn: boolean): WorldPlace {
  const shops = worldShops(builtInWorld());
  const shop = shops.find((s) => s.id === from && shopReachable(s));
  const last = worldPlace.value;
  const p = shop || !last || !roadOpen(last.leg.road) ? null : last;
  return p ? (turn ? turnedRound(p) : p) : shopPlace(shop ?? shops[0]!);
}

// ------------------------------------------------------------ exploring
// Which roads are unlocked, and the currency to unlock more. The server keeps it; this device
// remembers the last it heard, and holds on to roads bought while offline until they can be sent.
const EXPLORE_KEY = 'neutron.exploration';
const UNSENT_KEY = 'neutron.unlocks-unsent';
function stored<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}
/** Null until a server has said: then nothing is locked. */
export const exploration = signal<ExplorationView | null>(stored(EXPLORE_KEY));
/** Gels earned on the ride under way (not yet on the server), and the last award, for the ride screen. */
export const rideGels = signal<{ earned: number; award: (GelAward & { at: number }) | null }>({ earned: 0, award: null });
/** What there is to spend right now: the server's balance, less roads bought, plus this ride's earnings. */
/** What watchers and this screen show of the Gels: null when everything is open. */
export const liveGels = computed<LiveGels | null>(() => {
  const v = exploration.value;
  if (!v || v.openAll) return null;
  const a = rideGels.value.award;
  return { balance: gelBalance.value, award: a ? { total: a.total, at: a.at, firsts: a.firsts.map((f) => f.name) } : null };
});
export const gelBalance = computed(() => {
  const v = exploration.value;
  return v ? Math.max(0, v.balance + rideGels.value.earned) : 0;
});
/** The road just unlocked, for the ride screen to say so. */
export const unlockedRoad = signal<{ name: string; price: number; at: number } | null>(null);

function keepExploration(v: ExplorationView): void {
  exploration.value = v;
  localStorage.setItem(EXPLORE_KEY, JSON.stringify(v));
}

export const roadOpen = (road: string): boolean => !exploration.value || isRoadOpen(builtInWorld(), exploration.value, road);

/** A free ride can start from a shop with an open road out of its junction (its lane is always open). */
export const shopReachable = (shop: Shop): boolean => {
  const w = builtInWorld();
  return exits(w, shop.near).some((l) => !roadById(w, l.road).shop && roadOpen(l.road));
};

/** Why a route can't be ridden yet: roads still locked, or the rider's own route. Null when it can. */
export function routeLock(id: string): { roads: string[] } | { own: true } | null {
  const v = exploration.value;
  if (!v) return null;
  const r = routes.value.find((x) => x.id === id);
  if (r && r.source !== 'synthetic') return ownRoutesOpen(v) ? null : { own: true };
  const roads = missingRoads(builtInWorld(), v, id);
  return roads.length ? { roads } : null;
}

let sendingUnlocks = false;
/** Send roads bought while offline, then fetch where things stand. */
export async function refreshExploration(): Promise<void> {
  if (sendingUnlocks) return;
  sendingUnlocks = true;
  try {
    const next = () => (stored<string[]>(UNSENT_KEY) ?? [])[0];
    let v: ExplorationView;
    do {
      for (let road = next(); road; road = next()) {
        if (!(await api.unlockRoad(road))) {
          // Bought with Gels from a ride that isn't saved yet: send it again once it is.
          if (rideUnsaved()) break;
          log(`${road} could not be unlocked: not enough left`);
        }
        localStorage.setItem(UNSENT_KEY, JSON.stringify((stored<string[]>(UNSENT_KEY) ?? []).filter((r) => r !== road)));
      }
      v = await api.exploration();
    } while (next() && !rideUnsaved()); // bought another meanwhile: this answer is already old
    keepExploration(withUnsent(v));
  } catch {
    /* offline: the last known, sent next time */
  } finally {
    sendingUnlocks = false;
  }
}

/** A ride is under way, or saved here but not yet on the server: its Gels aren't counted there yet. */
function rideUnsaved(): boolean {
  const e = ride.value;
  return (!!e && e.state !== 'finished') || (!!finished.value && finished.value.upload !== 'ok');
}

/** The server's view with roads bought here but not yet accepted there taken off, as they were when bought. */
function withUnsent(v: ExplorationView): ExplorationView {
  const w = builtInWorld();
  let out = { ...v, done: v.done ?? [] };
  for (const road of stored<string[]>(UNSENT_KEY) ?? []) {
    if (out.unlocked.includes(road)) continue;
    const price = roadPrice(w, road, out.unlocked.length);
    // The balance can go below nothing for now: the ride paying for it is added in rideGels.
    out = { ...out, unlocked: [...out.unlocked, road], spent: out.spent + price, balance: out.balance - price };
  }
  return out;
}

/** A road was bought on the ride. A test ride's unlocks last only as long as the ride. */
function roadBought(u: Unlock, test: boolean): void {
  const name = roadById(builtInWorld(), u.road).name;
  unlockedRoad.value = { name, price: test ? 0 : u.price, at: Date.now() };
  log(`unlocked ${name}${test ? ' for this test ride' : ` for ${fmtCurrency(u.price)}`}`);
  const v = exploration.value;
  if (test || !v) return;
  keepExploration({ ...v, unlocked: [...v.unlocked, u.road], spent: v.spent + u.price, balance: v.balance - u.price });
  localStorage.setItem(UNSENT_KEY, JSON.stringify([...(stored<string[]>(UNSENT_KEY) ?? []), u.road]));
  void refreshExploration();
}

/** Lock everything again, or open it all. */
export async function setOpenAll(on: boolean): Promise<void> {
  keepExploration(await api.setOpenAll(on));
}

/** The rider's career level, for what the bike shops have unlocked (the last known while offline). */
const LEVEL_KEY = 'neutron.level';
export const careerLevel = signal(Math.max(1, Math.floor(Number(localStorage.getItem(LEVEL_KEY))) || 1));
export async function refreshLevel(): Promise<void> {
  try {
    careerLevel.value = (await api.career()).level.n;
    localStorage.setItem(LEVEL_KEY, String(careerLevel.value));
  } catch {
    /* offline */
  }
}

/** Bring this device and the server to the newest place. */
export async function syncPlace(): Promise<void> {
  try {
    const server = (await api.getPlace()).place;
    const mine = worldPlace.value;
    if (server && (!mine || server.at >= mine.at)) keepPlace(server);
    else if (mine) keepPlace((await api.putPlace(mine)).place);
  } catch {
    /* offline: this device's own place, sent next time */
  }
}

/** The full map of the valley is up over the ride. */
export const mapOpen = signal(false);

/** Ghosts on offer for the route being set up (from the server). */
export const ghostOffers = signal<{ routeId: string; ghosts: GhostOffer[] } | null>(null);

export async function loadGhostOffers(routeId: string): Promise<GhostOffer[]> {
  if (ghostOffers.value?.routeId === routeId) return ghostOffers.value.ghosts;
  try {
    const { ghosts } = await api.ghosts(routeId);
    ghostOffers.value = { routeId, ghosts };
    return ghosts;
  } catch {
    return []; // offline: pace bot only
  }
}

let coach: StandUpCoach | null = null;
/** This ride's roads and what it has earned so far (none on a test ride or with everything open). */
let rideAccess: RoadAccess | null = null;
let earner: RideEarner | null = null;
let earnCheckedAt = 0;

/** Credit Gels earned on the ride so far: at the end of a lap or a stretch of a course, and a first time round at once. */
function earnOnRide(eng: RideEngine, real: number): void {
  if (!earner || !eng.nav || eng.test || eng.state === 'ready' || real - earnCheckedAt < 1000) return;
  earnCheckedAt = real;
  const a = earner.update({ sections: eng.nav.sections(eng.distanceM), distanceM: eng.distanceM, ascentM: eng.ascentM, laps: eng.lapsDone });
  if (!a) return;
  rideAccess?.earn(a.total);
  rideGels.value = { earned: rideGels.value.earned + a.total, award: { ...a, at: Date.now() } };
  log(`earned ${fmtCurrency(a.total)}${a.firsts.length ? ` (first time round ${a.firsts.map((f) => f.name).join(', ')})` : ''}`);
}

/** Take way i at the coming junction (tapped). */
export function pickWay(i: number): void {
  const eng = ride.value;
  if (eng?.pickWay(i)) log(`picked way ${i + 1} at the junction`);
}

/** Ride on from a shop's door (the bike is held there until then). */
export function leaveShop(): void {
  ride.value?.leaveShop();
}

/** How many of the ride's unlocks have been dealt with. */
let boughtSoFar = 0;

export async function prepareRide(setup: RideSetup): Promise<void> {
  const route = await loadRoute(setup.routeId);
  const free = isFreeRide(route.id);
  if (routeLock(route.id)) throw new Error('this route is still locked');
  const v = exploration.value;
  const access = v ? new RoadAccess(builtInWorld(), v, testSource() != null) : null;
  rideAccess = access;
  earner = v && !v.openAll ? new RideEarner(builtInWorld(), v.done ?? []) : null;
  earnCheckedAt = 0;
  rideGels.value = { earned: 0, award: null };
  const workout = setup.mode === 'workout' && setup.workoutId ? await loadWorkout(setup.workoutId) : undefined;
  const eng = new RideEngine({
    route,
    profile: profile.value,
    feel: feel.value,
    mode: setup.mode,
    ergWatts: setup.ergWatts,
    workout,
    intensityPct: setup.intensityPct,
    hrCapBpm: setup.hrCapBpm,
    racingLine: activeSetup.value.ride.racingLine,
    nav: free ? WorldNav.free(freeStart(setup.from ?? 'last', !!setup.turnRound), access) : WorldNav.forRoute(route, access),
  });
  // Ghosts ride routes, not workouts or free rides.
  const g = setup.ghosts;
  if (g && !free && setup.mode !== 'workout' && setup.mode !== 'erg') {
    const offers = g.best || g.last ? await loadGhostOffers(route.id) : [];
    eng.ghosts = offers.filter((o) => (o.kind === 'pr' && g.best) || (o.kind === 'self' && g.last));
    if (g.botW >= 50) eng.ghosts.push(eng.paceBot(g.botW));
  }
  coach = new StandUpCoach(standUpSettings.value);
  standUpPrompt.value = null;
  standUpScore.value = { completed: 0, prompted: 0, streak: 0 };
  resetClock();
  ride.value = eng;
  boughtSoFar = 0;
  unlockedRoad.value = null;
  finished.value = null;
  throttle.reset();
  startLoop();
}

// ------------------------------------------------------------ live relay
// The ride is sent to the server a few times a second so other screens can watch
// it (#watch). Best effort: a failed send is dropped, and sending pauses for a
// few seconds so an offline server costs nothing.
let liveSentAt = 0;
let liveBusy = false;
let livePausedUntil = 0;
let liveRideId: string | null = null;

function publishLive(sn: RideSnapshot): void {
  const now = Date.now();
  if (liveBusy || now < livePausedUntil || now - liveSentAt < LIVE_SEND_MS) return;
  liveSentAt = now;
  liveBusy = true;
  liveRideId = sn.rideId;
  const frame: LiveFrame = {
    v: 1,
    snap: sn,
    ftpW: sn.workout?.ftpW ?? profile.value.ftpW ?? null,
    hud: activeSetup.value.hud,
    standUp: standUpPrompt.value,
    standUpScore: standUpScore.value,
    look: myLook.value,
    ...(liveGels.value ? { gels: liveGels.value } : {}),
  };
  api
    .postLive(frame)
    .catch(() => (livePausedUntil = Date.now() + 5000))
    .finally(() => (liveBusy = false));
}

// When the ride goes away (saved, discarded, or Back from the start line), tell watchers.
effect(() => {
  if (ride.value || !liveRideId) return;
  const id = liveRideId;
  liveRideId = null;
  void api.endLive(id).catch(() => {});
});

// ------------------------------------------------------------ ride clock
// Rides run on their own clock. It is the wall clock, except on the simulator,
// where a test ride can be fast-forwarded: the clock then runs `warp` times as fast.

/** How many times real time the ride clock runs (simulator test rides only). */
export const warp = signal(1);
export const WARPS = [1, 2, 5, 10, 30] as const;
/** Ride time: monotonic, so a device clock correction can't make the recorded distance jump. */
const clock = new RideClock();
let lastRideTick = 0;
/** Longest single engine step while fast-forwarding (the engine caps a step at 1 s). */
const WARP_STEP_MS = 250;
/** Longest gap fast-forward catches up in slices (30× for 2 s). */
const MAX_CATCH_UP_MS = 60_000;

function rideNow(): number {
  return clock.now();
}

function resetClock(): void {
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

function startLoop(): void {
  if (loop) clearInterval(loop);
  loop = setInterval(tickRide, 100);
}

/**
 * The end-to-end tests ride the simulator through the real-ride save path. Dev
 * server only: a production build drops this, so the app can't be talked into it.
 */
const SIM_AS_REAL = import.meta.env.DEV && localStorage.getItem('neutron.e2e.simAsReal') === '1';

/** The trainer in use makes this a test ride: the simulator, or a replayed trace. */
function testSource(): TestSource | null {
  const tr = trainer.value?.transport;
  if (tr === 'sim') return SIM_AS_REAL ? null : 'sim';
  return tr === 'replay' ? 'replay' : null;
}

function tickRide(): void {
  const eng = ride.value;
  if (!eng) return;
  const real = Date.now();
  const now = rideNow();
  const src = testSource();
  if (src && eng.state !== 'ready') eng.flagTest(src);
  if (warp.value > 1 && !onSimulator.value) setWarp(1); // the simulator went away
  if (warp.value > 1) {
    // Fast-forward: keep the simulator's power fresh on the fast clock, and step in short slices.
    const l = live.value;
    eng.pushTelemetry({ powerW: l.powerW, cadenceRpm: l.cadenceRpm, heartRateBpm: l.heartRateBpm, trainerSpeedKmh: l.speedKmh }, now);
    // Only catch up a short gap (a stalled tab skips rather than replaying minutes in one go).
    if (now > lastRideTick && now - lastRideTick < MAX_CATCH_UP_MS)
      for (let t = lastRideTick + WARP_STEP_MS; t < now; t += WARP_STEP_MS) eng.tick(t);
  }
  eng.tick(now);
  lastRideTick = now;
  earnOnRide(eng, real);
  while (eng.nav && boughtSoFar < eng.nav.unlocks.length) roadBought(eng.nav.unlocks[boughtSoFar++]!, !!eng.test);
  const sn = eng.snapshot(now);
  if (warp.value > 1) sn.warp = warp.value;
  snap.value = sn;
  publishLive(sn);
  pollGamepads();
  if (coach) {
    const ahead = gradeAt(eng.route, eng.distanceM + 60, 60, 0);
    const prompt = coach.update(eng.movingMs / 1000, ahead, eng.state === 'riding');
    if (prompt?.n !== standUpPrompt.value?.n || prompt?.remainingS !== standUpPrompt.value?.remainingS)
      standUpPrompt.value = prompt ? { ...prompt } : null;
    if (coach.completed !== standUpScore.value.completed || coach.prompted !== standUpScore.value.prompted)
      standUpScore.value = { completed: coach.completed, prompted: coach.prompted, streak: coach.streak };
    eng.standUp = coach.stats;
  }
  const t = trainer.value;
  if (t && t.state === 'connected' && eng.state !== 'finished') {
    const cmd = eng.command();
    if (throttle.offer(cmd, real)) {
      lastCommand.value = cmd;
      t.send(cmd).catch((e: Error) => log(`trainer: ${e.message}`));
    }
  }
  if ((eng.state === 'riding' || eng.state === 'paused') && real - lastCheckpoint > 10000) {
    lastCheckpoint = real;
    void kv.set('active-ride', eng.checkpoint(now));
  }
}

export function startRide(): void {
  const eng = ride.value;
  if (!eng) return;
  const src = testSource();
  if (src) eng.flagTest(src);
  eng.start(rideNow());
  lastRideTick = rideNow();
  void keepAwake(true);
  log('ride started');
}

export function togglePause(): void {
  const eng = ride.value;
  if (!eng) return;
  if (eng.state === 'riding') eng.pause(rideNow());
  else if (eng.state === 'paused') eng.resume(rideNow());
}

export function lap(): void {
  ride.value?.lap(rideNow());
}

export function setMode(mode: RideMode): void {
  const eng = ride.value;
  if (eng) eng.mode = mode;
}

export function adjustErg(delta: number): void {
  const eng = ride.value;
  if (eng) eng.ergWatts = Math.max(50, Math.min(1500, eng.ergWatts + delta));
}

export async function finishRide(): Promise<void> {
  const eng = ride.value;
  if (!eng) return;
  const record = eng.finish(rideNow());
  if (loop) clearInterval(loop);
  loop = null;
  resetClock();
  void keepAwake(false);
  // Leave the trainer flat and easy.
  const t = trainer.value;
  if (t && t.state === 'connected')
    t.send({ kind: 'sim', params: { grade: 0, crr: 0.004, cw: 0.2, windMs: 0 } }).catch(() => {});
  ride.value = null;
  snap.value = null;
  await kv.del('active-ride');
  void sendRideTrace(record.id);
  if (record.samples.length < 10 && !record.markers?.length) {
    log('ride too short to save (under 10 s)');
    return;
  }
  await saveRecord(record);
}

async function saveRecord(record: RideRecord): Promise<void> {
  if (record.test) return saveTestRide(record);
  const fit = encodeFit(record, { software: BUILD.version });
  const check = decodeFit(fit);
  if (!check.ok) log(`warning: FIT self-check failed: ${check.errors.join('; ')}`);
  const ftpEstimate = ftpTestEstimate(record.workout?.id, record.samples.map((s) => s.powerW ?? 0));
  const hrPeak = peakHr(record.samples.map((s) => s.heartRateBpm));
  const fin: FinishedRide = { record, fit, upload: 'pending', ftpEstimate, hrPeak };
  await kv.set(`pending-name:${record.id}`, rideName(record));
  // Workout rides don't count as rides of the route (for ghosts).
  if (!record.workout) await kv.set(`pending-route:${record.id}`, record.routeId);
  if (!record.workout && record.sections?.length) await kv.set(`pending-sections:${record.id}`, encodeSections(record.sections));
  finished.value = fin;
  // The journey moves on only with a saved ride: not a discarded one, nor a test ride.
  if (record.place && record.place.at >= (worldPlace.value?.at ?? 0)) {
    keepPlace(record.place);
    void syncPlace();
  }
  await kv.set(`pending-upload:${record.id}`, fit);
  await uploadPending(record.id, fit);
}

async function uploadPending(id: string, fit: Uint8Array): Promise<void> {
  try {
    const name = await kv.get<string>(`pending-name:${id}`);
    const routeId = await kv.get<string>(`pending-route:${id}`);
    const sections = await kv.get<string>(`pending-sections:${id}`);
    const res = await api.uploadRide(fit, name, routeId ?? undefined, sections ?? undefined);
    await kv.del(`pending-upload:${id}`);
    await kv.del(`pending-name:${id}`);
    await kv.del(`pending-route:${id}`);
    await kv.del(`pending-sections:${id}`);
    if (routeId && ghostOffers.value?.routeId === routeId) ghostOffers.value = null; // a new best or last ride
    if (finished.value?.record.id === id)
      finished.value = { ...finished.value, upload: 'ok', serverId: res.ride.id, pbs: res.pbs, career: res.career, earned: res.earned };
    // The server has this ride's Gels now.
    if (!ride.value) rideGels.value = { earned: 0, award: null };
    void refreshExploration();
    log(`ride ${id} uploaded${res.duplicate ? ' (already on server)' : ''}`);
  } catch (e) {
    if (finished.value?.record.id === id)
      finished.value = { ...finished.value, upload: 'error', error: (e as Error).message };
    log(`upload failed for ${id}: ${(e as Error).message} — will retry`);
  }
}

/**
 * A test ride (simulator or replay) goes to the server's test-ride store, never
 * the ride list: it doesn't count in stats, bests, career or ghosts, and doesn't
 * offer an FTP or max HR from made-up numbers.
 */
async function saveTestRide(record: RideRecord): Promise<void> {
  finished.value = { record, fit: encodeFit(record, { software: BUILD.version }), upload: 'pending' };
  await kv.set(`pending-test:${record.id}`, record);
  await uploadTestRide(record);
}

async function uploadTestRide(record: RideRecord): Promise<void> {
  try {
    await api.saveTestRide(record);
    await kv.del(`pending-test:${record.id}`);
    if (finished.value?.record.id === record.id) finished.value = { ...finished.value, upload: 'ok' };
    log(`test ride ${record.id} saved (${record.markers?.length ?? 0} markers)`);
  } catch (e) {
    if (finished.value?.record.id === record.id)
      finished.value = { ...finished.value, upload: 'error', error: (e as Error).message };
    log(`test ride save failed for ${record.id}: ${(e as Error).message} — will retry`);
  }
}

/** Notes typed against the finished test ride's markers: save them with it. */
export async function saveMarkerNotes(notes: Record<number, string>): Promise<void> {
  const f = finished.value;
  if (!f?.record.test || !f.record.markers) return;
  const markers = f.record.markers.map((m) => {
    const out = { ...m };
    const note = notes[m.n]?.trim();
    if (note) out.note = note.slice(0, 500);
    else delete out.note;
    return out;
  });
  const record = { ...f.record, markers };
  finished.value = { ...f, record, upload: 'pending' };
  await kv.set(`pending-test:${record.id}`, record);
  await uploadTestRide(record);
}

function rideName(r: RideRecord): string {
  return r.workout ? `${r.workout.name}` : r.routeName;
}

// ------------------------------------------------------- remote controls

export type ControlAction = CoreControlAction | 'start';

/**
 * Context-sensitive controls shared by keyboard, Bluetooth remotes (which
 * appear as keyboards) and gamepads. "up"/"down" adjust ERG watts, workout
 * intensity, or trainer difficulty depending on the ride mode.
 */
export function controlAction(a: ControlAction, by = 'screen'): void {
  const eng = ride.value;
  if (!eng) return;
  const now = rideNow();
  switch (a) {
    case 'mark':
      dropMarker();
      break;
    case 'start':
      if (eng.state === 'ready') startRide();
      else togglePause();
      break;
    case 'pause':
      if (eng.state === 'ready') startRide();
      else togglePause();
      break;
    case 'lap':
      eng.lap(now);
      break;
    case 'skip':
      eng.skipStep();
      break;
    case 'standup-skip':
      coach?.skip(eng.movingMs / 1000);
      standUpPrompt.value = null;
      break;
    case 'turn-left':
    case 'turn-right': {
      // At a junction this picks the way on; elsewhere it moves a lane (and takes over from the racing line).
      const wasLine = eng.racingLine;
      eng.steer(a === 'turn-left' ? -1 : 1);
      if (wasLine && !eng.racingLine) setRacingLine(false);
      break;
    }
    case 'map':
      mapOpen.value = !mapOpen.value && !!eng.nav;
      break;
    case 'turn-round':
      if (eng.turnRound()) log(`turned round at ${(eng.distanceM / 1000).toFixed(2)} km`);
      break;
    case 'racing-line':
      setRacingLine(!eng.racingLine);
      break;
    case 'up':
    case 'down': {
      const sign = a === 'up' ? 1 : -1;
      if (eng.mode === 'workout' && eng.workoutTarget() != null)
        eng.intensityPct = Math.max(50, Math.min(150, eng.intensityPct + sign * 5));
      else if (eng.mode === 'erg') adjustErg(sign * 10);
      else if (eng.virtualShifting) {
        // Send the new gear's feel at once rather than waiting for the throttle.
        const moved = eng.shift(sign);
        if (moved) throttle.reset();
        shiftFlash.value = { gear: eng.gear, dir: sign as 1 | -1, by, at: Date.now(), limit: !moved };
      } else saveFeel({ ...feel.value, difficultyPct: Math.max(0, Math.min(100, feel.value.difficultyPct + sign * 10)) });
      break;
    }
  }
}

/** Racing line on or off, for this ride and as the setup's default. */
export function setRacingLine(on: boolean): void {
  ride.value?.setRacingLine(on);
  if (activeSetup.value.ride.racingLine !== on) updateActiveSetup({ ride: { ...activeSetup.value.ride, racingLine: on } });
}

export function keyAction(e: KeyboardEvent): ControlAction | null {
  return actionFor(activeSetup.value.controls, inputId('key', keyCode(e.key)));
}

/** Only typing fields swallow keys; checkboxes, sliders and buttons keep remote keys working. */
function isTextEntry(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el?.tagName) return false;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true;
  if (el.tagName !== 'INPUT') return false;
  return !['checkbox', 'radio', 'range', 'button', 'submit', 'file', 'color'].includes((el as HTMLInputElement).type);
}

window.addEventListener('keydown', (e) => {
  if (isTextEntry(e.target)) return;
  const code = keyCode(e.key);
  const action = keyAction(e);
  lastInput.value = { source: 'key', code, input: inputId('key', code), action, at: Date.now() };
  if (!action || !ride.value) return;
  e.preventDefault();
  controlAction(action, `key ${code}`);
});

const padDown = new Map<string, boolean>();

export function pollGamepads(): void {
  if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
  for (const gp of navigator.getGamepads()) {
    if (!gp) continue;
    gp.buttons.forEach((b, i) => {
      const key = `${gp.index}:${i}`;
      const was = padDown.get(key) ?? false;
      if (b.pressed && !was) {
        const input = inputId('pad', i);
        const action = actionFor(activeSetup.value.controls, input);
        lastInput.value = { source: `gamepad ${gp.id.slice(0, 40)}`, code: `button ${i}`, input, action, at: Date.now() };
        if (action) controlAction(action, `pad ${i}`);
      }
      padDown.set(key, b.pressed);
    });
  }
}
// Poll even outside rides so the Settings test panel works.
setInterval(() => {
  if (!ride.value) pollGamepads();
}, 100);

/** Save a ride recovered after a crash/reload. */
export async function saveRecovered(): Promise<void> {
  const r = recovery.value;
  if (!r) return;
  recovery.value = null;
  await kv.del('active-ride');
  await saveRecord(r);
}

export async function discardRecovered(): Promise<void> {
  recovery.value = null;
  await kv.del('active-ride');
}

// --------------------------------------------------------------------- start

export async function init(): Promise<void> {
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  const active = await kv.get<RideRecord>('active-ride');
  if (active && active.samples.length > 0) recovery.value = active;
  console.info(`Neutron app ${BUILD.version}`);
  if (autoTrace.value) startTrace();
  await checkServer();
  void connectKnown();
  setInterval(() => void connectKnown(), KNOWN_TRY_EVERY_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !ride.value) void checkServer();
  });
  if (serverOnline.value) {
    try {
      const p = await api.getProfile();
      if (!p.isDefault) {
        profile.value = p.profile;
        profileIsDefault.value = false;
        saveLocal('profile', p.profile);
      } else if (!profileIsDefault.value) {
        await api.putProfile(profile.value); // push local profile to a fresh server
      }
    } catch (e) {
      log(`profile: ${(e as Error).message}`);
    }
    await syncSetups();
    await refreshRoutes();
    await refreshWorkouts();
    await syncPlace();
    await refreshExploration();
    // Retry any uploads that failed earlier.
    for (const k of await kv.keys()) {
      if (!k.startsWith('pending-upload:')) continue;
      const fit = await kv.get<Uint8Array>(k);
      if (fit) await uploadPending(k.slice('pending-upload:'.length), fit);
    }
    for (const k of await kv.keys()) {
      if (!k.startsWith('pending-test:')) continue;
      const r = await kv.get<RideRecord>(k);
      if (r) await uploadTestRide(r);
    }
  }
}

export async function refreshRoutes(): Promise<void> {
  try {
    routes.value = (await api.listRoutes()).routes;
  } catch {
    /* offline: keep synthetic */
  }
}

export type { Trainer };
