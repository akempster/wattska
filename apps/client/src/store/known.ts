/** Devices connected before, connected again on their own in the shell app. */
import {
  BleCadence,
  BleDevice,
  BleFtmsTrainer,
  BleHeartRate,
  type Device,
  type DeviceKind,
  knownDevice,
  TacxFecTrainer,
  ZwiftController,
} from '@wattska/devices';
import { attach } from './devices.ts';
import { log } from './log.ts';
import { loadLocal, saveLocal } from './persist.ts';
import { activeSetup } from './setups.ts';
import { devices, deviceStates, profile } from './state.ts';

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

export function remember(kind: DeviceKind, dev: Device): void {
  const driver = driverOf(dev);
  if (!driver || !(dev instanceof BleDevice)) return;
  const k = known[kind];
  if (k && k.id === dev.id && k.driver === driver) return;
  known[kind] = { id: dev.id, name: dev.name, driver };
  saveLocal('known-devices', known);
}

export function forget(kind: DeviceKind): void {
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

/** Whether the setup in use has this device: one it leaves out isn't looked for. */
const wanted = (kind: DeviceKind): boolean => kind === 'trainer' || activeSetup.value.devices[kind];

/**
 * In the shell app, connect remembered devices that aren't connected: at start and then every 15 s,
 * so one switched on (or woken) mid-ride joins on its own. A device that drops after connecting is
 * retried by the device itself (see BleDevice); this covers ones that never connected this session.
 */
export async function connectKnown(): Promise<void> {
  for (const kind of ['trainer', 'hr', 'controller', 'cadence'] as DeviceKind[]) {
    const k = known[kind];
    const cur = devices.value[kind];
    if (!k || trying.has(kind) || !wanted(kind)) continue;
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
