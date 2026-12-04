/**
 * Client application state: connected devices, live telemetry, the active
 * ride, and persistence. UI components read these signals.
 */
import { computed, signal } from '@preact/signals';
import {
  CommandThrottle,
  decodeFit,
  DEFAULT_FEEL,
  DEFAULT_PROFILE,
  encodeFit,
  normaliseProfile,
  RideEngine,
  syntheticRoutes,
  type RideMode,
  type RideRecord,
  type RideSnapshot,
  type RiderProfile,
  type Route,
  type RouteSummary,
  type TrainerCommand,
  type TrainerFeel,
} from '@neutron/core';
import {
  BleCadence,
  BleFtmsTrainer,
  BleHeartRate,
  isTrainer,
  ReplayTrainer,
  SimulatedTrainer,
  TacxFecTrainer,
  tracer,
  type ConnState,
  type Device,
  type DeviceData,
  type DeviceKind,
  type Trace,
  type Trainer,
} from '@neutron/devices';
import { api } from './api.ts';
import { kv } from './idb.ts';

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
export const feel = signal<TrainerFeel>(loadLocal('feel', DEFAULT_FEEL));
export const serverOnline = signal<boolean | null>(null);

export const devices = signal<Record<DeviceKind, Device | null>>({ trainer: null, hr: null, cadence: null });
export const deviceStates = signal<Record<DeviceKind, ConnState>>({
  trainer: 'disconnected',
  hr: 'disconnected',
  cadence: 'disconnected',
});
export const live = signal<DeviceData & { at: number }>({ at: 0 });
export const logLines = signal<string[]>([]);
export const traceSize = signal(0);
export const tracing = signal(false);

export const routes = signal<RouteSummary[]>(syntheticRoutes().map((r) => ({ ...summaryOf(r) })));
export const ride = signal<RideEngine | null>(null);
export const snap = signal<RideSnapshot | null>(null);
export const lastCommand = signal<TrainerCommand | null>(null);

export interface FinishedRide {
  record: RideRecord;
  fit: Uint8Array;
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
  feel.value = f;
  saveLocal('feel', f);
  if (ride.value) ride.value.feel = f;
}

// ------------------------------------------------------------------ devices

const lastFrom: Record<DeviceKind, number> = { trainer: 0, hr: 0, cadence: 0 };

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
    now,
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
    if (kind === 'trainer' && s === 'connected') throttle.reset();
  });
  dev.on('log', (m) => log(`${kind}: ${m}`));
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

// ------------------------------------------------------------------- tracing

export function startTrace(): void {
  tracer.start();
  tracing.value = true;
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

export async function prepareRide(routeId: string, mode: RideMode, ergWatts: number): Promise<void> {
  const route = await loadRoute(routeId);
  const eng = new RideEngine({ route, profile: profile.value, feel: feel.value, mode, ergWatts });
  ride.value = eng;
  finished.value = null;
  throttle.reset();
  startLoop();
}

function startLoop(): void {
  if (loop) clearInterval(loop);
  loop = setInterval(tickRide, 100);
}

function tickRide(): void {
  const eng = ride.value;
  if (!eng) return;
  const now = Date.now();
  eng.tick(now);
  snap.value = eng.snapshot(now);
  const t = trainer.value;
  if (t && t.state === 'connected' && eng.state !== 'finished') {
    const cmd = eng.command();
    if (throttle.offer(cmd, now)) {
      lastCommand.value = cmd;
      t.send(cmd).catch((e: Error) => log(`trainer: ${e.message}`));
    }
  }
  if ((eng.state === 'riding' || eng.state === 'paused') && now - lastCheckpoint > 10000) {
    lastCheckpoint = now;
    void kv.set('active-ride', eng.checkpoint(now));
  }
}

export function startRide(): void {
  const eng = ride.value;
  if (!eng) return;
  eng.start(Date.now());
  void keepAwake(true);
  log('ride started');
}

export function togglePause(): void {
  const eng = ride.value;
  if (!eng) return;
  if (eng.state === 'riding') eng.pause(Date.now());
  else if (eng.state === 'paused') eng.resume(Date.now());
}

export function lap(): void {
  ride.value?.lap(Date.now());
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
  const record = eng.finish(Date.now());
  if (loop) clearInterval(loop);
  loop = null;
  void keepAwake(false);
  // Leave the trainer flat and easy.
  const t = trainer.value;
  if (t && t.state === 'connected')
    t.send({ kind: 'sim', params: { grade: 0, crr: 0.004, cw: 0.2, windMs: 0 } }).catch(() => {});
  ride.value = null;
  snap.value = null;
  await kv.del('active-ride');
  if (record.samples.length < 10) {
    log('ride too short to save (under 10 s)');
    return;
  }
  await saveRecord(record);
}

async function saveRecord(record: RideRecord): Promise<void> {
  const fit = encodeFit(record);
  const check = decodeFit(fit);
  if (!check.ok) log(`warning: FIT self-check failed: ${check.errors.join('; ')}`);
  const fin: FinishedRide = { record, fit, upload: 'pending' };
  finished.value = fin;
  await kv.set(`pending-upload:${record.id}`, fit);
  await uploadPending(record.id, fit);
}

async function uploadPending(id: string, fit: Uint8Array): Promise<void> {
  try {
    const res = await api.uploadRide(fit);
    await kv.del(`pending-upload:${id}`);
    if (finished.value?.record.id === id)
      finished.value = { ...finished.value, upload: 'ok', serverId: res.ride.id };
    log(`ride ${id} uploaded${res.duplicate ? ' (already on server)' : ''}`);
  } catch (e) {
    if (finished.value?.record.id === id)
      finished.value = { ...finished.value, upload: 'error', error: (e as Error).message };
    log(`upload failed for ${id}: ${(e as Error).message} — will retry`);
  }
}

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
  try {
    await api.health();
    serverOnline.value = true;
  } catch {
    serverOnline.value = false;
  }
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
    await refreshRoutes();
    // Retry any uploads that failed earlier.
    for (const k of await kv.keys()) {
      if (!k.startsWith('pending-upload:')) continue;
      const fit = await kv.get<Uint8Array>(k);
      if (fit) await uploadPending(k.slice('pending-upload:'.length), fit);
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
