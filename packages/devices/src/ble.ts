/**
 * Web Bluetooth devices: FTMS trainer, heart-rate strap, CSC cadence sensor.
 * All GATT operations go through a per-device queue because Chrome rejects
 * overlapping operations ("GATT operation already in progress").
 */
import type { TrainerCommand } from '@wattska/core';
import {
  cpRequestControl,
  cpReset,
  cpSimParams,
  cpStartResume,
  cpTargetPower,
  cpTargetResistance,
  CscDecoder,
  parseCpResponse,
  parseFtmsFeature,
  parseHeartRate,
  parseIndoorBikeData,
  parseRange,
  STATUS_TEXT,
  UUID,
  type CpResponse,
} from './protocol.ts';
import { isNativeShell, requestDevice } from './bluetooth.ts';
import { chKey, tracer } from './trace.ts';
import {
  Emitter,
  type ConnState,
  type Device,
  type DeviceEvents,
  type DeviceKind,
  type Trainer,
  type TrainerCapabilities,
} from './types.ts';

export function bluetoothAvailable(): boolean {
  return isNativeShell() || (typeof navigator !== 'undefined' && 'bluetooth' in navigator);
}

export function secureContextOk(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext;
}

class GattQueue {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** How long to wait for the radio link, and then for service setup, before giving up. */
export const CONNECT_TIMEOUT_MS = 20_000;
export const SETUP_TIMEOUT_MS = 30_000;
/** After a dropout: quick tries first (0.5 s doubling to 10 s, about a minute in all)… */
export const FAST_RECONNECTS = 7;
/** …then one short try every so often for as long as the device is wanted (a Zwift Click sleeps and wakes on a press). */
export const SLOW_RECONNECT_EVERY_MS = 15_000;
/** Short, so a sleeping device never holds up another device's reconnect for long. */
export const SLOW_CONNECT_TIMEOUT_MS = 8_000;

export class TimeoutError extends Error {
  override name = 'TimeoutError';
}

/** The link is up but the device never confirmed notifications, so no data will come. */
export class NotifyStallError extends Error {
  override name = 'NotifyStallError';
}

/** Wait before the one automatic retry after a notification stall. */
export const STALL_RETRY_MS = 3000;

export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(`${what} timed out after ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

/**
 * Android's Bluetooth stack copes badly with several connection attempts at
 * once (one hung attempt can stall the others), so connects are done one at
 * a time across all devices.
 */
const connectLock = new GattQueue();

/**
 * Live device objects per physical device. One device can fill two roles
 * (the trainer also used as the cadence sensor; FTMS then FE-C on the same
 * Neo), and they share one radio link: only drop it when the last one goes.
 */
const linkUsers = new Map<string, Set<BleDevice>>();

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export abstract class BleDevice extends Emitter<DeviceEvents> implements Device {
  abstract readonly kind: DeviceKind;
  readonly transport = 'ble' as const;
  state: ConnState = 'disconnected';
  protected server: BluetoothRemoteGATTServer | null = null;
  protected q = new GattQueue();
  private userDisconnect = false;
  private reconnecting = false;
  /**
   * Pause between link-up and the first GATT request. Without it a Garmin HRM 200 on Android Chrome never
   * enabled notifications; with 1 s it worked at once (traces of 6 Dec 2026).
   */
  protected settleMs = 1000;
  /** Set by subscribe() when notifications were requested but Chrome never confirmed them. */
  protected unconfirmed = false;

  protected readonly device: BluetoothDevice;
  constructor(device: BluetoothDevice) {
    super();
    this.device = device;
    device.addEventListener('gattserverdisconnected', () => this.onDropped());
  }

  get id(): string {
    return this.device.id;
  }
  get name(): string {
    return this.device.name ?? 'Unknown device';
  }

  protected setState(s: ConnState): void {
    this.state = s;
    tracer.event(this.kind, `state ${s}`);
    this.emit('state', s);
  }

  protected log(msg: string): void {
    tracer.event(this.kind, msg);
    this.emit('log', msg);
  }

  /** Other live objects using the same physical device. */
  private sharers(): BleDevice[] {
    return [...(linkUsers.get(this.id) ?? [])].filter((d) => d !== this);
  }

  /** `connectTimeoutMs`: shorter for background tries at a device that may be asleep. */
  async connect(connectTimeoutMs = CONNECT_TIMEOUT_MS): Promise<void> {
    this.userDisconnect = false;
    let users = linkUsers.get(this.id);
    if (!users) linkUsers.set(this.id, (users = new Set()));
    users.add(this);
    const other = this.sharers()[0];
    if (other) this.log(`"${this.name}" is also in use as the ${other.kind}; sharing its link`);
    this.setState('connecting');
    try {
      try {
        await this.open(connectTimeoutMs);
      } catch (e) {
        if (!(e instanceof NotifyStallError) || this.userDisconnect) throw e;
        // Seen on Android: data never starts on the first try, but a fresh link often works.
        // Drop the link (unless another role shares it), start a fresh queue, and try once more.
        this.log(`${e.message}; dropping the link and trying once more in ${secs(STALL_RETRY_MS)}`);
        if (!this.sharers().length) this.device.gatt?.disconnect();
        this.q = new GattQueue();
        await sleep(STALL_RETRY_MS);
        if (this.userDisconnect) throw new Error('cancelled');
        try {
          await this.open();
        } catch (e2) {
          if (!(e2 instanceof NotifyStallError)) throw e2;
          if (!this.sharers().length) this.device.gatt?.disconnect();
          throw new Error(
            `"${this.name}" accepts the connection but won't start sending data, twice. Usually another app or ` +
              'device is using it: MyWhoosh, Zwift, Tacx Training, a Garmin Edge or watch, or another browser tab ' +
              'with this app open. If those connect fine, Android may have a stale or missing pairing with it: in Android ' +
              'Settings → Connected devices, Forget it if it is listed (or pair it there if it is not, as the heart-rate ' +
              "strap needed), turn the phone's Bluetooth off and on, then try again.",
          );
        }
      }
      this.setState('connected');
    } catch (e) {
      this.log(`connect failed: ${(e as Error).message}`);
      this.setState('error');
      throw e;
    }
  }

  private open(connectTimeoutMs = CONNECT_TIMEOUT_MS): Promise<void> {
    return connectLock.run(async () => {
      const gatt = this.device.gatt;
      if (!gatt) throw new Error('device has no GATT server');
      if (this.userDisconnect) throw new Error('cancelled');
      const t0 = Date.now();
      this.log(`connecting to "${this.name}" (id ${this.id.slice(0, 8)})${gatt.connected ? ', link already up' : ''}`);
      try {
        this.server = await withTimeout(gatt.connect(), connectTimeoutMs, 'Bluetooth connect');
      } catch (e) {
        if (!this.sharers().length) gatt.disconnect(); // cancel the pending attempt
        if (e instanceof TimeoutError)
          throw new Error(
            `no answer from "${this.name}" after ${secs(connectTimeoutMs)}. It is probably connected to another app ` +
              '(Tacx Training, Zwift, Zwift Companion, Garmin Connect, an Edge or a watch), or asleep. Close those apps, ' +
              'wake it (pedal, or wet the strap) and try again. If it still fails, turn the phone\'s Bluetooth off and on.',
          );
        throw e;
      }
      this.log(`link up after ${secs(Date.now() - t0)}`);
      // Give the device a moment (and Android time to re-encrypt a bonded link) before GATT requests.
      await sleep(this.settleMs);
      await this.logServices(this.server);
      try {
        await withTimeout(this.setup(this.server), SETUP_TIMEOUT_MS, 'setup');
      } catch (e) {
        if (e instanceof TimeoutError && !this.sharers().length) gatt.disconnect();
        throw e;
      }
      this.log(`ready after ${secs(Date.now() - t0)}`);
    });
  }

  /** Record which services the device offers (only those we asked permission for are visible). */
  private async logServices(server: BluetoothRemoteGATTServer): Promise<void> {
    try {
      const svcs = await withTimeout(
        this.q.run(() => server.getPrimaryServices()),
        10_000,
        'service discovery',
      );
      this.log(`services: ${svcs.map((s) => s.uuid.replace(/^0000(....)-0000-1000-8000-00805f9b34fb$/, '0x$1')).join(', ') || 'none'}`);
      const info = svcs.find((s) => s.uuid === '0000180a-0000-1000-8000-00805f9b34fb');
      if (info) await this.logFirmware(info);
    } catch (e) {
      this.log(`service discovery: ${(e as Error).message}`);
    }
  }

  /** Firmware and software revision, so a trace shows when a device's firmware changed. */
  private async logFirmware(info: BluetoothRemoteGATTService): Promise<void> {
    const parts: string[] = [];
    for (const [uuid, label] of [
      [0x2a26, 'firmware'],
      [0x2a28, 'software'],
    ] as const) {
      try {
        const dv = await withTimeout(
          this.q.run(async () => (await info.getCharacteristic(uuid)).readValue()),
          3000,
          `${label} revision`,
        );
        parts.push(`${label} ${new TextDecoder().decode(dv).replace(/\0+$/, '').trim()}`);
      } catch (e) {
        // A stuck read holds the queue: start a fresh one so setup can go on.
        if (e instanceof TimeoutError) this.q = new GattQueue();
      }
    }
    if (parts.length) this.log(parts.join(', '));
  }

  async disconnect(): Promise<void> {
    this.userDisconnect = true;
    linkUsers.get(this.id)?.delete(this);
    try {
      await this.teardown();
    } catch {
      /* ignore */
    }
    // Keep the link if another role (e.g. the trainer as cadence sensor) still uses it.
    if (!this.sharers().some((d) => d.state !== 'disconnected' && d.state !== 'error')) this.device.gatt?.disconnect();
    this.setState('disconnected');
  }

  private async onDropped(): Promise<void> {
    // During the first connect, connect() itself reports the failure.
    if (this.userDisconnect || this.reconnecting || this.state !== 'connected') return;
    this.reconnecting = true;
    this.setState('reconnecting');
    // Keep trying until it's back or the user disconnects it: a device that went to sleep
    // (the Click does after a few minutes untouched) comes back when it wakes.
    for (let attempt = 1; !this.userDisconnect; attempt++) {
      const fast = attempt <= FAST_RECONNECTS;
      await sleep(fast ? Math.min(10000, 500 * 2 ** (attempt - 1)) : SLOW_RECONNECT_EVERY_MS);
      if (this.userDisconnect) break;
      try {
        if (fast || attempt % 4 === 0) this.log(`reconnect attempt ${attempt}`);
        await this.open(fast ? CONNECT_TIMEOUT_MS : SLOW_CONNECT_TIMEOUT_MS);
        this.reconnecting = false;
        this.setState('connected');
        this.log(`reconnected (attempt ${attempt})`);
        this.onReconnected();
        return;
      } catch (e) {
        if (fast) this.log(`reconnect failed: ${(e as Error).message}`);
        else if (attempt === FAST_RECONNECTS + 1) this.log('still not back; trying every 15 s until it is (wake it, or disconnect it to stop)');
      }
    }
    this.reconnecting = false;
  }

  protected abstract setup(server: BluetoothRemoteGATTServer): Promise<void>;
  protected async teardown(): Promise<void> {}
  protected onReconnected(): void {}

  protected async subscribe(
    service: BluetoothRemoteGATTService,
    uuid: number | string,
    handler: (dv: DataView) => void,
    opts: { softNotify?: boolean; unconfirmedOk?: boolean } = {},
  ): Promise<BluetoothRemoteGATTCharacteristic> {
    const name = chKey(uuid);
    const ch = await this.step(`characteristic ${name}`, () => service.getCharacteristic(uuid));
    const p = ch.properties;
    this.log(`${name}: ${['read', 'write', 'notify', 'indicate'].filter((k) => p[k as keyof typeof p]).join('/') || 'no properties'}`);
    ch.addEventListener('characteristicvaluechanged', () => {
      const dv = ch.value;
      // A replaced object (e.g. FTMS swapped for FE-C on the same trainer) may share characteristics: stay quiet.
      if (!dv || this.userDisconnect) return;
      tracer.rx(this.kind, uuid, dv);
      handler(dv);
    });
    try {
      await this.step(`notifications on ${name}`, () => ch.startNotifications());
    } catch (e) {
      if (e instanceof TimeoutError && opts.softNotify) {
        // Seen with a Garmin HRM 200 on Android Chrome: the strap streams fine in nRF Connect, but Chrome never
        // confirms and no data comes. Try once more after a pause (outside the queue, which the stuck call holds),
        // then stay connected: if notifications do get enabled, data still arrives.
        this.log(`${name}: Chrome did not confirm notifications; retrying once after 2 s`);
        await sleep(2000);
        try {
          await withTimeout(ch.startNotifications(), 8000, `second notifications on ${name}`);
          this.log(`${name}: notifications on at the second try`);
        } catch (e2) {
          this.log(`${name}: ${(e2 as Error).message}; staying connected in case data arrives anyway`);
        }
        return ch;
      }
      if (e instanceof TimeoutError && opts.unconfirmedOk) {
        // Chrome may have turned notifications on without confirming. The stuck call still holds the queue,
        // so start a fresh one; the caller then checks whether data actually arrives.
        this.log(`${name}: Chrome did not confirm notifications; carrying on to see if data arrives anyway`);
        this.q = new GattQueue();
        this.unconfirmed = true;
        return ch;
      }
      if (e instanceof TimeoutError) throw new NotifyStallError((e as Error).message);
      throw e;
    }
    return ch;
  }

  /** Log once if a sensor stays silent after connecting. */
  protected watchForData(got: () => boolean, what: string, ms = 15_000): void {
    setTimeout(() => {
      if (!got() && this.state === 'connected') this.log(`no ${what} data ${Math.round(ms / 1000)} s after connecting`);
    }, ms);
  }

  /** One logged GATT step with its own timeout, so a trace shows exactly where setup stalls. */
  protected async step<T>(label: string, fn: () => Promise<T>, ms = 8000): Promise<T> {
    const t0 = Date.now();
    this.log(`${label}…`);
    const r = await withTimeout(this.q.run(fn), ms, label);
    this.log(`${label} ok (${secs(Date.now() - t0)})`);
    return r;
  }
}

// ------------------------------------------------------------------- Trainer

export class BleFtmsTrainer extends BleDevice implements Trainer {
  readonly kind = 'trainer' as const;
  capabilities: TrainerCapabilities = { erg: true, sim: true, resistance: true };
  private cp: BluetoothRemoteGATTCharacteristic | null = null;
  private pending: { op: number; resolve: (r: CpResponse) => void; timer: ReturnType<typeof setTimeout> } | null =
    null;
  private lastCmd: TrainerCommand | null = null;
  private haveControl = false;

  static async request(): Promise<BleFtmsTrainer> {
    const dev = await requestDevice({
      filters: [{ services: [UUID.FTMS] }],
      optionalServices: [UUID.CYCLING_POWER, UUID.DEVICE_INFO, UUID.BATTERY, UUID.TACX_FEC],
    });
    return new BleFtmsTrainer(dev);
  }

  protected async setup(server: BluetoothRemoteGATTServer): Promise<void> {
    this.haveControl = false;
    const svc = await this.step('FTMS service', () => server.getPrimaryService(UUID.FTMS));
    await this.readCapabilities(svc);
    await this.subscribe(svc, UUID.INDOOR_BIKE_DATA, (dv) => this.emit('data', parseIndoorBikeData(dv)));
    try {
      await this.subscribe(svc, UUID.FTMS_STATUS, (dv) => this.onStatus(dv));
    } catch (e) {
      this.log(`no status characteristic: ${(e as Error).message}`);
    }
    this.cp = await this.subscribe(svc, UUID.FTMS_CONTROL_POINT, (dv) => this.onCpResponse(dv));
    await this.takeControl();
  }

  private async readCapabilities(svc: BluetoothRemoteGATTService): Promise<void> {
    const read = async (uuid: number) => {
      try {
        const ch = await this.q.run(() => svc.getCharacteristic(uuid));
        const dv = await this.q.run(() => ch.readValue());
        tracer.rx(this.kind, uuid, dv);
        return dv;
      } catch {
        return null;
      }
    };
    const feat = await read(UUID.FTMS_FEATURE);
    if (feat) this.capabilities = { ...this.capabilities, ...parseFtmsFeature(feat) };
    const pr = await read(UUID.SUPPORTED_POWER_RANGE);
    if (pr) this.capabilities.powerRange = parseRange(pr);
    const rr = await read(UUID.SUPPORTED_RESISTANCE_RANGE);
    if (rr) this.capabilities.resistanceRange = parseRange(rr, 0.1);
    this.log(`capabilities ${JSON.stringify(this.capabilities)}`);
  }

  private async takeControl(): Promise<void> {
    const r = await this.write(cpRequestControl());
    this.haveControl = r.ok;
    if (!r.ok) {
      this.log(`request control: ${r.text}`);
      return;
    }
    const s = await this.write(cpStartResume());
    if (!s.ok) this.log(`start/resume: ${s.text}`);
  }

  protected onReconnected(): void {
    // Re-apply the last command after a reconnect.
    if (this.lastCmd) void this.send(this.lastCmd).catch((e) => this.log(`resend failed: ${e.message}`));
  }

  private onStatus(dv: DataView): void {
    const op = dv.getUint8(0);
    this.log(`status: ${STATUS_TEXT[op] ?? `0x${op.toString(16)}`}`);
    if (op === 0xff) this.haveControl = false;
  }

  private onCpResponse(dv: DataView): void {
    const r = parseCpResponse(dv);
    if (!r) return;
    if (this.pending && this.pending.op === r.requestOp) {
      clearTimeout(this.pending.timer);
      const p = this.pending;
      this.pending = null;
      p.resolve(r);
    }
  }

  /** Write to the control point and wait for its indication. */
  private write(bytes: Uint8Array): Promise<CpResponse> {
    return this.q.run(async () => {
      const cp = this.cp;
      if (!cp) throw new Error('not connected');
      const op = bytes[0]!;
      const resp = new Promise<CpResponse>((resolve) => {
        const timer = setTimeout(() => {
          this.pending = null;
          resolve({ requestOp: op, result: 0, ok: false, text: 'timeout' });
        }, 2000);
        this.pending = { op, resolve, timer };
      });
      tracer.tx(this.kind, UUID.FTMS_CONTROL_POINT, bytes);
      await cp.writeValueWithResponse(bytes as Uint8Array<ArrayBuffer>);
      return resp;
    });
  }

  async send(cmd: TrainerCommand): Promise<void> {
    this.lastCmd = cmd;
    if (this.state !== 'connected') return;
    if (!this.haveControl) await this.takeControl();
    let bytes: Uint8Array;
    switch (cmd.kind) {
      case 'sim':
        bytes = cpSimParams(cmd.params);
        break;
      case 'erg':
        bytes = cpTargetPower(cmd.watts);
        break;
      case 'resistance': {
        const range = this.capabilities.resistanceRange ?? { min: 0, max: 100, step: 1 };
        bytes = cpTargetResistance(range.min + ((range.max - range.min) * cmd.pct) / 100);
        break;
      }
    }
    const r = await this.write(bytes);
    if (!r.ok) {
      this.log(`${cmd.kind} command: ${r.text}`);
      if (r.result === 5) {
        this.haveControl = false;
        await this.takeControl();
        const again = await this.write(bytes);
        if (!again.ok) throw new Error(`${cmd.kind}: ${again.text}`);
      } else {
        throw new Error(`${cmd.kind}: ${r.text}`);
      }
    }
  }

  async resetTrainer(): Promise<void> {
    await this.write(cpReset());
  }

  protected async teardown(): Promise<void> {
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending = null;
    }
  }
}

// ---------------------------------------------------------------- Heart rate

export class BleHeartRate extends BleDevice {
  readonly kind = 'hr' as const;

  static async request(): Promise<BleHeartRate> {
    const dev = await requestDevice({
      filters: [{ services: [UUID.HEART_RATE] }],
      optionalServices: [UUID.BATTERY, UUID.DEVICE_INFO],
    });
    return new BleHeartRate(dev);
  }

  protected async setup(server: BluetoothRemoteGATTServer): Promise<void> {
    const svc = await this.step('heart rate service', () => server.getPrimaryService(UUID.HEART_RATE));
    let got = false;
    await this.subscribe(
      svc,
      UUID.HEART_RATE_MEASUREMENT,
      (dv) => {
        if (!got) this.log('first heart rate data');
        got = true;
        this.emit('data', parseHeartRate(dv));
      },
      { softNotify: true },
    );
    this.watchForData(() => got, 'heart rate');
  }
}

// ------------------------------------------------------------------- Cadence

export class BleCadence extends BleDevice {
  readonly kind = 'cadence' as const;
  private decoder = new CscDecoder();

  static async request(): Promise<BleCadence> {
    const dev = await requestDevice({
      filters: [{ services: [UUID.CSC] }],
      optionalServices: [UUID.BATTERY, UUID.DEVICE_INFO],
    });
    return new BleCadence(dev);
  }

  protected async setup(server: BluetoothRemoteGATTServer): Promise<void> {
    this.decoder = new CscDecoder();
    const svc = await this.step('cadence service', () => server.getPrimaryService(UUID.CSC));
    let got = false;
    await this.subscribe(
      svc,
      UUID.CSC_MEASUREMENT,
      (dv) => {
        if (!got) this.log('first cadence data');
        got = true;
        const d = this.decoder.parse(dv, Date.now());
        if (d.cadenceRpm != null) this.emit('data', d);
      },
      { softNotify: true },
    );
    this.watchForData(() => got, 'cadence');
  }
}
