/**
 * Where Bluetooth comes from. In a browser that is Web Bluetooth. In the Android shell app
 * (Capacitor, see docs/native-android.md) it is a small adapter over the native plugin that
 * looks like the part of Web Bluetooth the device classes use, so they run unchanged.
 *
 * Why: since an Android 17 update (Dec 2026) Chromium can't turn on the Tacx Neo's FE-C
 * notifications, while Android's own Bluetooth API can.
 */
import type {
  BleCharacteristic,
  BleDevice as PluginDevice,
  BleService,
  InitializeOptions,
  RequestBleDeviceOptions,
} from '@capacitor-community/bluetooth-le';

/** The part of the plugin's BleClient the adapter uses (a fake one in tests). */
export interface NativeBleClient {
  /** Turn off the plugin's own queue: one for all devices, so a connect nobody answers holds up every other device. */
  disableQueue?(): void;
  initialize(options?: InitializeOptions): Promise<void>;
  requestDevice(options?: RequestBleDeviceOptions): Promise<PluginDevice>;
  connect(deviceId: string, onDisconnect?: (deviceId: string) => void, options?: { timeout?: number }): Promise<void>;
  disconnect(deviceId: string): Promise<void>;
  getServices(deviceId: string): Promise<BleService[]>;
  discoverServices(deviceId: string): Promise<void>;
  read(deviceId: string, service: string, characteristic: string): Promise<DataView>;
  write(deviceId: string, service: string, characteristic: string, value: DataView): Promise<void>;
  writeWithoutResponse(deviceId: string, service: string, characteristic: string, value: DataView): Promise<void>;
  startNotifications(deviceId: string, service: string, characteristic: string, cb: (v: DataView) => void): Promise<void>;
  stopNotifications(deviceId: string, service: string, characteristic: string): Promise<void>;
}

/**
 * The native picker takes one filter set where Web Bluetooth ORs several. Device classes say
 * what the native picker should look for; without this the adapter derives it from the filters.
 */
export interface NativeFilter {
  services?: BluetoothServiceUUID[];
  namePrefix?: string;
}

type CapacitorGlobal = { isNativePlatform?: () => boolean };

/** True inside the Android shell app. */
export function isNativeShell(): boolean {
  const cap = (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
  return !!cap?.isNativePlatform?.();
}

export const shell = (): 'native' | 'browser' => (isNativeShell() ? 'native' : 'browser');

let native: NativeBluetooth | null = null;

/** Web Bluetooth, or the native adapter in the shell app. Undefined if neither exists. */
export function bluetooth(): Bluetooth {
  if (isNativeShell()) {
    native ??= new NativeBluetooth(async () => (await import('@capacitor-community/bluetooth-le')).BleClient);
    return native as unknown as Bluetooth;
  }
  return navigator.bluetooth;
}

/** Ask the user to pick a device: Web Bluetooth's chooser, or the native picker in the shell app. */
export function requestDevice(options: RequestDeviceOptions, nativeFilter?: NativeFilter): Promise<BluetoothDevice> {
  if (isNativeShell()) {
    bluetooth();
    return native!.requestDevice(options, nativeFilter);
  }
  return navigator.bluetooth.requestDevice(options);
}

/**
 * A device picked before, by its id, without the picker: only in the shell app, where Android can
 * connect to a known address directly (Web Bluetooth needs the chooser each session). Null in a browser.
 */
export function knownDevice(id: string, name?: string): BluetoothDevice | null {
  if (!isNativeShell()) return null;
  bluetooth();
  return native!.known(id, name);
}

/** Canonical 128-bit lower-case UUID string (BluetoothUUID doesn't exist outside Web Bluetooth). */
export function uuidString(u: BluetoothServiceUUID | BluetoothCharacteristicUUID): string {
  if (typeof u === 'number') return `0000${u.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
  const s = u.toLowerCase();
  if (/^[0-9a-f]{4}$/.test(s)) return `0000${s}-0000-1000-8000-00805f9b34fb`;
  if (/^[0-9a-f]{8}$/.test(s)) return `${s}-0000-1000-8000-00805f9b34fb`;
  return s;
}

/** Try counts and wait for the Android 17 empty-service-list quirk. */
export const REDISCOVER_TRIES = 5;
export const REDISCOVER_STEP_MS = 500;
/** Longer than the device code's own connect timeout, so its clearer message wins. */
const NATIVE_CONNECT_TIMEOUT_MS = 25_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function domError(name: string, message: string): Error {
  const e = new Error(message);
  e.name = name;
  return e;
}

function toDataView(b: BufferSource): DataView {
  if (b instanceof DataView) return b;
  if (ArrayBuffer.isView(b)) return new DataView(b.buffer, b.byteOffset, b.byteLength);
  return new DataView(b);
}

export class NativeBluetooth {
  private client: Promise<NativeBleClient> | null = null;
  /** One object per physical device, as Chrome does: roles sharing a link see the same state. */
  private devices = new Map<string, NativeDevice>();

  private readonly load: () => Promise<NativeBleClient>;
  constructor(load: () => Promise<NativeBleClient>) {
    this.load = load;
  }

  ble(): Promise<NativeBleClient> {
    this.client ??= this.load().then(async (c) => {
      // Each device queues its own operations instead (NativeDevice.run).
      c.disableQueue?.();
      await c.initialize({ androidNeverForLocation: true });
      return c;
    });
    // Let a failed start (Bluetooth permission refused) be tried again.
    this.client.catch(() => (this.client = null));
    return this.client;
  }

  async requestDevice(options: RequestDeviceOptions, nativeFilter?: NativeFilter): Promise<BluetoothDevice> {
    const ble = await this.ble();
    const f = nativeFilter ?? deriveFilter(options);
    let picked: PluginDevice;
    try {
      picked = await ble.requestDevice({
        services: f.services?.map(uuidString),
        namePrefix: f.namePrefix,
        optionalServices: options.optionalServices?.map(uuidString),
      });
    } catch (e) {
      // Web Bluetooth reports a cancelled chooser as NotFoundError; the app relies on that.
      throw domError('NotFoundError', `chooser: ${(e as Error).message}`);
    }
    let dev = this.devices.get(picked.deviceId);
    if (!dev) this.devices.set(picked.deviceId, (dev = new NativeDevice(this, picked)));
    return dev as unknown as BluetoothDevice;
  }

  known(deviceId: string, name?: string): BluetoothDevice {
    let dev = this.devices.get(deviceId);
    if (!dev) this.devices.set(deviceId, (dev = new NativeDevice(this, { deviceId, name })));
    return dev as unknown as BluetoothDevice;
  }

  getAvailability(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

/** Without a hint: the services named in the filters, or failing that the first name prefix. */
function deriveFilter(options: RequestDeviceOptions): NativeFilter {
  const filters = 'filters' in options ? (options.filters ?? []) : [];
  const services = filters.flatMap((f) => f.services ?? []);
  if (services.length) return { services };
  const namePrefix = filters.find((f) => f.namePrefix)?.namePrefix;
  return namePrefix ? { namePrefix } : {};
}

class NativeDevice extends EventTarget {
  readonly id: string;
  readonly name: string | undefined;
  readonly gatt: NativeGatt;
  readonly bt: NativeBluetooth;
  private tail: Promise<unknown> = Promise.resolve();

  /** One operation at a time on this device, as Android needs. Connecting and disconnecting don't wait their turn. */
  run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.tail.then(fn);
    this.tail = p.catch(() => {});
    return p;
  }

  /** The link went: whatever was waiting on it must not hold up the next one. */
  freshQueue(): void {
    this.tail = Promise.resolve();
  }

  constructor(bt: NativeBluetooth, d: PluginDevice) {
    super();
    this.bt = bt;
    this.id = d.deviceId;
    this.name = d.name;
    this.gatt = new NativeGatt(this);
  }
}

class NativeGatt {
  connected = false;
  private services: NativeService[] = [];
  /** Bumped by disconnect(), so a connect that finishes after being cancelled is dropped. */
  private gen = 0;
  readonly device: NativeDevice;
  constructor(device: NativeDevice) {
    this.device = device;
  }

  async connect(): Promise<NativeGatt> {
    if (this.connected) return this;
    const gen = ++this.gen;
    const ble = await this.device.bt.ble();
    const id = this.device.id;
    const cancelled = () => gen !== this.gen;
    await ble.connect(
      id,
      () => {
        if (!this.connected) return;
        this.connected = false;
        this.device.dispatchEvent(new Event('gattserverdisconnected'));
      },
      { timeout: NATIVE_CONNECT_TIMEOUT_MS },
    );
    if (cancelled()) throw domError('AbortError', 'Connection cancelled.');
    this.device.freshQueue();
    this.connected = true;
    // Android 17: straight after connecting the service list can be empty. Wait and rediscover.
    let list = await ble.getServices(id);
    for (let i = 1; !list.length && i <= REDISCOVER_TRIES; i++) {
      await sleep(REDISCOVER_STEP_MS * i);
      try {
        await ble.discoverServices(id);
      } catch {
        /* try again */
      }
      if (cancelled()) throw domError('AbortError', 'Connection cancelled.');
      list = await ble.getServices(id);
    }
    // Fresh objects each connect, so listeners from the previous link don't pile up.
    this.services = list.map((s) => new NativeService(this, s));
    return this;
  }

  disconnect(): void {
    const was = this.connected;
    this.gen++;
    this.connected = false;
    this.services = [];
    void this.device.bt
      .ble()
      .then((ble) => ble.disconnect(this.device.id))
      .catch(() => {});
    // Web Bluetooth fires this on a requested disconnect too.
    if (was) this.device.dispatchEvent(new Event('gattserverdisconnected'));
  }

  async getPrimaryService(uuid: BluetoothServiceUUID): Promise<NativeService> {
    this.assertConnected();
    const want = uuidString(uuid);
    const s = this.services.find((x) => x.uuid === want);
    if (!s) throw domError('NotFoundError', `No Services matching UUID ${want} found in Device.`);
    return s;
  }

  async getPrimaryServices(uuid?: BluetoothServiceUUID): Promise<NativeService[]> {
    this.assertConnected();
    if (uuid === undefined) return this.services.slice();
    const want = uuidString(uuid);
    return this.services.filter((x) => x.uuid === want);
  }

  private assertConnected(): void {
    if (!this.connected) throw domError('NetworkError', 'GATT Server is disconnected.');
  }
}

class NativeService {
  readonly uuid: string;
  readonly isPrimary = true;
  private chars: NativeCharacteristic[];
  readonly gatt: NativeGatt;
  constructor(gatt: NativeGatt, s: BleService) {
    this.gatt = gatt;
    this.uuid = uuidString(s.uuid);
    this.chars = s.characteristics.map((c) => new NativeCharacteristic(this, c));
  }
  get device(): NativeDevice {
    return this.gatt.device;
  }

  async getCharacteristic(uuid: BluetoothCharacteristicUUID): Promise<NativeCharacteristic> {
    const want = uuidString(uuid);
    const c = this.chars.find((x) => x.uuid === want);
    if (!c) throw domError('NotFoundError', `No Characteristics matching UUID ${want} found in Service.`);
    return c;
  }

  async getCharacteristics(uuid?: BluetoothCharacteristicUUID): Promise<NativeCharacteristic[]> {
    if (uuid === undefined) return this.chars.slice();
    const want = uuidString(uuid);
    return this.chars.filter((x) => x.uuid === want);
  }
}

class NativeCharacteristic extends EventTarget {
  readonly uuid: string;
  readonly properties: BleCharacteristic['properties'];
  value: DataView | undefined;
  readonly service: NativeService;
  constructor(service: NativeService, c: BleCharacteristic) {
    super();
    this.service = service;
    this.uuid = uuidString(c.uuid);
    this.properties = c.properties;
  }

  private async call<T>(fn: (ble: NativeBleClient, id: string, svc: string) => Promise<T>): Promise<T> {
    const ble = await this.service.device.bt.ble();
    return this.service.device.run(() => fn(ble, this.service.device.id, this.service.uuid));
  }

  async startNotifications(): Promise<NativeCharacteristic> {
    await this.call((ble, id, svc) =>
      ble.startNotifications(id, svc, this.uuid, (dv) => {
        this.value = dv;
        this.dispatchEvent(new Event('characteristicvaluechanged'));
      }),
    );
    return this;
  }

  async stopNotifications(): Promise<NativeCharacteristic> {
    await this.call((ble, id, svc) => ble.stopNotifications(id, svc, this.uuid));
    return this;
  }

  async readValue(): Promise<DataView> {
    const dv = await this.call((ble, id, svc) => ble.read(id, svc, this.uuid));
    this.value = dv;
    return dv;
  }

  writeValueWithResponse(v: BufferSource): Promise<void> {
    return this.call((ble, id, svc) => ble.write(id, svc, this.uuid, toDataView(v)));
  }
  writeValue(v: BufferSource): Promise<void> {
    return this.writeValueWithResponse(v);
  }
  writeValueWithoutResponse(v: BufferSource): Promise<void> {
    return this.call((ble, id, svc) => ble.writeWithoutResponse(id, svc, this.uuid, toDataView(v)));
  }
}
