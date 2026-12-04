/**
 * Web Bluetooth devices: FTMS trainer, heart-rate strap, CSC cadence sensor.
 * All GATT operations go through a per-device queue because Chrome rejects
 * overlapping operations ("GATT operation already in progress").
 */
import type { TrainerCommand } from '@neutron/core';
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
import { tracer } from './trace.ts';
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
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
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

export abstract class BleDevice extends Emitter<DeviceEvents> implements Device {
  abstract readonly kind: DeviceKind;
  readonly transport = 'ble' as const;
  state: ConnState = 'disconnected';
  protected server: BluetoothRemoteGATTServer | null = null;
  protected q = new GattQueue();
  private userDisconnect = false;
  private reconnecting = false;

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

  async connect(): Promise<void> {
    this.userDisconnect = false;
    this.setState('connecting');
    try {
      await this.open();
      this.setState('connected');
    } catch (e) {
      this.log(`connect failed: ${(e as Error).message}`);
      this.setState('error');
      throw e;
    }
  }

  private async open(): Promise<void> {
    const gatt = this.device.gatt;
    if (!gatt) throw new Error('device has no GATT server');
    this.server = await gatt.connect();
    await this.setup(this.server);
  }

  async disconnect(): Promise<void> {
    this.userDisconnect = true;
    try {
      await this.teardown();
    } catch {
      /* ignore */
    }
    this.device.gatt?.disconnect();
    this.setState('disconnected');
  }

  private async onDropped(): Promise<void> {
    if (this.userDisconnect || this.reconnecting) return;
    this.reconnecting = true;
    this.setState('reconnecting');
    for (let attempt = 1; attempt <= 10 && !this.userDisconnect; attempt++) {
      await sleep(Math.min(10000, 500 * 2 ** (attempt - 1)));
      try {
        this.log(`reconnect attempt ${attempt}`);
        await this.open();
        this.reconnecting = false;
        this.setState('connected');
        this.onReconnected();
        return;
      } catch (e) {
        this.log(`reconnect failed: ${(e as Error).message}`);
      }
    }
    this.reconnecting = false;
    if (!this.userDisconnect) this.setState('error');
  }

  protected abstract setup(server: BluetoothRemoteGATTServer): Promise<void>;
  protected async teardown(): Promise<void> {}
  protected onReconnected(): void {}

  protected async subscribe(
    service: BluetoothRemoteGATTService,
    uuid: number | string,
    handler: (dv: DataView) => void,
  ): Promise<BluetoothRemoteGATTCharacteristic> {
    const ch = await this.q.run(() => service.getCharacteristic(uuid));
    ch.addEventListener('characteristicvaluechanged', () => {
      const dv = ch.value;
      if (!dv) return;
      tracer.rx(this.kind, uuid, dv);
      handler(dv);
    });
    await this.q.run(() => ch.startNotifications());
    return ch;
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
    const dev = await navigator.bluetooth.requestDevice({
      filters: [{ services: [UUID.FTMS] }],
      optionalServices: [UUID.CYCLING_POWER, UUID.DEVICE_INFO, UUID.BATTERY, UUID.TACX_FEC],
    });
    return new BleFtmsTrainer(dev);
  }

  protected async setup(server: BluetoothRemoteGATTServer): Promise<void> {
    this.haveControl = false;
    const svc = await this.q.run(() => server.getPrimaryService(UUID.FTMS));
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
    const dev = await navigator.bluetooth.requestDevice({
      filters: [{ services: [UUID.HEART_RATE] }],
      optionalServices: [UUID.BATTERY, UUID.DEVICE_INFO],
    });
    return new BleHeartRate(dev);
  }

  protected async setup(server: BluetoothRemoteGATTServer): Promise<void> {
    const svc = await this.q.run(() => server.getPrimaryService(UUID.HEART_RATE));
    await this.subscribe(svc, UUID.HEART_RATE_MEASUREMENT, (dv) => this.emit('data', parseHeartRate(dv)));
  }
}

// ------------------------------------------------------------------- Cadence

export class BleCadence extends BleDevice {
  readonly kind = 'cadence' as const;
  private decoder = new CscDecoder();

  static async request(): Promise<BleCadence> {
    const dev = await navigator.bluetooth.requestDevice({
      filters: [{ services: [UUID.CSC] }],
      optionalServices: [UUID.BATTERY, UUID.DEVICE_INFO],
    });
    return new BleCadence(dev);
  }

  protected async setup(server: BluetoothRemoteGATTServer): Promise<void> {
    this.decoder = new CscDecoder();
    const svc = await this.q.run(() => server.getPrimaryService(UUID.CSC));
    await this.subscribe(svc, UUID.CSC_MEASUREMENT, (dv) => {
      const d = this.decoder.parse(dv, Date.now());
      if (d.cadenceRpm != null) this.emit('data', d);
    });
  }
}
