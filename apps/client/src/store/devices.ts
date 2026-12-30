/** Connecting trainers, sensors and remotes, and feeding their data to the ride. */
import { signal } from '@preact/signals';
import { actionFor, inputId, type TrainerCommand } from '@wattska/core';
import {
  BleCadence,
  BleFtmsTrainer,
  BleHeartRate,
  type Device,
  type DeviceData,
  type DeviceKind,
  ReplayTrainer,
  SimulatedTrainer,
  TacxFecTrainer,
  type Trace,
  ZwiftController,
} from '@wattska/devices';
import { rideNow } from './clock.ts';
import { controlAction, describeAction } from './controls.ts';
import { forget, remember } from './known.ts';
import { log } from './log.ts';
import { keepUp, throttle } from './rides.ts';
import { activeSetup } from './setups.ts';
import { devices, deviceStates, lastCommand, lastInput, live, pressFlash, profile, ride, shiftFlash, trainer } from './state.ts';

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
    { powerW: d.powerW, cadenceRpm: d.cadenceRpm, heartRateBpm: d.heartRateBpm, trainerSpeedKmh: d.speedKmh, trainerWheelM: d.wheelM },
    rideNow(),
  );
  keepUp();
}

export function attach(kind: DeviceKind, dev: Device): void {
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
    const shifted = shiftFlash.peek();
    if (action) controlAction(action, `Click ${button}`);
    // A virtual shift has its own flash.
    if (shiftFlash.peek() === shifted) pressFlash.value = { button, did: describeAction(action), at: Date.now() };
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
