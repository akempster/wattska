import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BleService, RequestBleDeviceOptions } from '@capacitor-community/bluetooth-le';
import {
  BleHeartRate,
  bluetooth,
  FEC_UUID,
  isNativeShell,
  NativeBluetooth,
  shell,
  TacxFecTrainer,
  uuidString,
  type NativeBleClient,
} from '../src/index.ts';

const HR_SVC = uuidString(0x180d);
const HR_MEAS = uuidString(0x2a37);
const props = { broadcast: false, read: false, writeWithoutResponse: false, write: false, notify: true, indicate: false, authenticatedSignedWrites: false };

const hrService: BleService = {
  uuid: HR_SVC,
  characteristics: [{ uuid: HR_MEAS, properties: props, descriptors: [] }],
};
const fecService: BleService = {
  uuid: FEC_UUID.SERVICE,
  characteristics: [
    { uuid: FEC_UUID.RX, properties: props, descriptors: [] },
    { uuid: FEC_UUID.TX, properties: { ...props, notify: false, write: true }, descriptors: [] },
  ],
};

/** A fake plugin BleClient. `emptyLists` is how many getServices calls come back empty (the Android 17 quirk). */
function fakeClient(opts: { services?: BleService[]; emptyLists?: number; name?: string } = {}) {
  let empty = opts.emptyLists ?? 0;
  const onDisconnect = new Map<string, (id: string) => void>();
  const notify = new Map<string, (v: DataView) => void>();
  const client = {
    initialize: vi.fn(async () => {}),
    requestDevice: vi.fn(async (_o?: RequestBleDeviceOptions) => ({ deviceId: 'AA:BB:CC:DD:EE:FF', name: opts.name ?? 'HRM-Fake' })),
    connect: vi.fn(async (id: string, cb?: (id: string) => void) => {
      if (cb) onDisconnect.set(id, cb);
    }),
    disconnect: vi.fn(async () => {}),
    getServices: vi.fn(async () => {
      if (empty > 0) {
        empty--;
        return [];
      }
      return opts.services ?? [hrService];
    }),
    discoverServices: vi.fn(async () => {}),
    read: vi.fn(async () => new DataView(new Uint8Array([1, 2]).buffer)),
    write: vi.fn(async (_id: string, _s: string, _c: string, _v: DataView) => {}),
    writeWithoutResponse: vi.fn(async () => {}),
    startNotifications: vi.fn(async (_id: string, _s: string, c: string, cb: (v: DataView) => void) => {
      notify.set(c, cb);
    }),
    stopNotifications: vi.fn(async () => {}),
  } satisfies NativeBleClient;
  return {
    client,
    /** The device sends a notification. */
    send: (c: string, bytes: number[]) => notify.get(c)?.(new DataView(new Uint8Array(bytes).buffer)),
    /** Android reports the link dropped. */
    drop: (id = 'AA:BB:CC:DD:EE:FF') => onDisconnect.get(id)?.(id),
  };
}

const adapter = (c: NativeBleClient) => new NativeBluetooth(async () => c);

afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
});

describe('uuidString', () => {
  it('turns 16-bit and short forms into canonical lower-case UUIDs', () => {
    expect(uuidString(0x180d)).toBe('0000180d-0000-1000-8000-00805f9b34fb');
    expect(uuidString('FC82')).toBe('0000fc82-0000-1000-8000-00805f9b34fb');
    expect(uuidString('6E40FEC1-B5A3-F393-E0A9-E50E24DCCA9E')).toBe(FEC_UUID.SERVICE);
  });
});

describe('bluetooth()', () => {
  it('is Web Bluetooth in a browser and the adapter in the shell app', () => {
    expect(isNativeShell()).toBe(false);
    expect(shell()).toBe('browser');
    (globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    expect(shell()).toBe('native');
    expect(bluetooth()).toBeInstanceOf(NativeBluetooth);
  });
});

describe('native adapter: choosing a device', () => {
  it('uses the native filter when given, and canonical UUIDs', async () => {
    const { client } = fakeClient();
    await adapter(client).requestDevice({ filters: [{ namePrefix: 'Zwift' }], optionalServices: [0x180f] }, { services: [0xfc82] });
    expect(client.initialize).toHaveBeenCalledWith({ androidNeverForLocation: true });
    expect(client.requestDevice).toHaveBeenCalledWith({
      services: ['0000fc82-0000-1000-8000-00805f9b34fb'],
      namePrefix: undefined,
      optionalServices: ['0000180f-0000-1000-8000-00805f9b34fb'],
    });
  });

  it('derives a filter from Web Bluetooth filters: services first, else a name prefix', async () => {
    const { client } = fakeClient();
    const bt = adapter(client);
    await bt.requestDevice({ filters: [{ services: [0x180d] }] });
    expect(client.requestDevice.mock.calls[0]![0]).toMatchObject({ services: [HR_SVC] });
    await bt.requestDevice({ filters: [{ namePrefix: 'Tacx' }, { namePrefix: 'Neo' }] });
    expect(client.requestDevice.mock.calls[1]![0]).toMatchObject({ services: undefined, namePrefix: 'Tacx' });
  });

  it('reports a cancelled picker as NotFoundError, like Web Bluetooth', async () => {
    const { client } = fakeClient();
    client.requestDevice.mockRejectedValueOnce(new Error('requestDevice cancelled'));
    const err = (await adapter(client).requestDevice({ acceptAllDevices: true }).catch((e: Error) => e)) as Error;
    expect(err.name).toBe('NotFoundError');
  });

  it('returns the same device object for the same physical device', async () => {
    const { client } = fakeClient();
    const bt = adapter(client);
    const a = await bt.requestDevice({ acceptAllDevices: true });
    const b = await bt.requestDevice({ acceptAllDevices: true });
    expect(a).toBe(b);
    expect(a.id).toBe('AA:BB:CC:DD:EE:FF');
    expect(a.name).toBe('HRM-Fake');
  });
});

describe('native adapter: GATT', () => {
  it('rediscovers services when the list comes back empty after connecting (Android 17)', async () => {
    vi.useFakeTimers();
    const { client } = fakeClient({ emptyLists: 2 });
    const dev = await adapter(client).requestDevice({ acceptAllDevices: true });
    const p = dev.gatt!.connect();
    await vi.advanceTimersByTimeAsync(499);
    expect(client.discoverServices).not.toHaveBeenCalled(); // waits 500 ms before the first try
    await vi.advanceTimersByTimeAsync(1);
    expect(client.discoverServices).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000); // then 1000 ms before the second
    await p;
    expect(client.discoverServices).toHaveBeenCalledTimes(2);
    expect(dev.gatt!.connected).toBe(true);
    expect((await dev.gatt!.getPrimaryService(0x180d)).uuid).toBe(HR_SVC);
  });

  it('gives up after 5 rediscoveries, and the missing service is a NotFoundError', async () => {
    vi.useFakeTimers();
    const { client } = fakeClient({ emptyLists: 99 });
    const dev = await adapter(client).requestDevice({ acceptAllDevices: true });
    const p = dev.gatt!.connect();
    await vi.advanceTimersByTimeAsync(500 * (1 + 2 + 3 + 4 + 5));
    await p;
    expect(client.discoverServices).toHaveBeenCalledTimes(5);
    expect(await dev.gatt!.getPrimaryServices()).toEqual([]);
    const err = (await dev.gatt!.getPrimaryService(0x180d).catch((e: Error) => e)) as Error;
    expect(err.name).toBe('NotFoundError');
  });

  it('does not rediscover when services are there at once', async () => {
    const { client } = fakeClient();
    const dev = await adapter(client).requestDevice({ acceptAllDevices: true });
    await dev.gatt!.connect();
    expect(client.discoverServices).not.toHaveBeenCalled();
    expect(client.connect).toHaveBeenCalledTimes(1);
    await dev.gatt!.connect(); // already up: no second native connect, as with a shared link
    expect(client.connect).toHaveBeenCalledTimes(1);
  });

  it('maps notifications, reads and writes', async () => {
    const { client, send } = fakeClient({ services: [fecService], name: 'Tacx Neo 2T' });
    const dev = await adapter(client).requestDevice({ acceptAllDevices: true });
    const svc = await (await dev.gatt!.connect()).getPrimaryService(FEC_UUID.SERVICE);
    const rx = await svc.getCharacteristic(FEC_UUID.RX);
    expect(rx.properties.notify).toBe(true);
    const seen: number[][] = [];
    rx.addEventListener('characteristicvaluechanged', () => seen.push([...new Uint8Array(rx.value!.buffer)]));
    await rx.startNotifications();
    expect(client.startNotifications).toHaveBeenCalledWith('AA:BB:CC:DD:EE:FF', FEC_UUID.SERVICE, FEC_UUID.RX, expect.any(Function));
    send(FEC_UUID.RX, [0xa4, 0x01]);
    expect(seen).toEqual([[0xa4, 0x01]]);

    const tx = await svc.getCharacteristic(FEC_UUID.TX);
    await tx.writeValueWithResponse(new Uint8Array([1, 2, 3]));
    const written = client.write.mock.calls[0]![3] as DataView;
    expect([...new Uint8Array(written.buffer, written.byteOffset, written.byteLength)]).toEqual([1, 2, 3]);
    await tx.writeValueWithoutResponse(new Uint8Array([4]));
    expect(client.writeWithoutResponse).toHaveBeenCalledTimes(1);
    expect((await tx.readValue()).getUint8(1)).toBe(2);
  });

  it('fires gattserverdisconnected when Android drops the link, and once on a requested disconnect', async () => {
    const { client, drop } = fakeClient();
    const dev = await adapter(client).requestDevice({ acceptAllDevices: true });
    const dropped = vi.fn();
    dev.addEventListener('gattserverdisconnected', dropped);
    await dev.gatt!.connect();
    drop();
    expect(dropped).toHaveBeenCalledTimes(1);
    expect(dev.gatt!.connected).toBe(false);
    await dev.gatt!.connect();
    dev.gatt!.disconnect();
    drop(); // the plugin's own callback after our disconnect: not a second event
    expect(dropped).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(client.disconnect).toHaveBeenCalledWith('AA:BB:CC:DD:EE:FF'));
  });

  it('drops a connect that finishes after it was cancelled', async () => {
    const { client } = fakeClient();
    let finish!: () => void;
    client.connect.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
    const dev = await adapter(client).requestDevice({ acceptAllDevices: true });
    const p = dev.gatt!.connect().catch((e: Error) => e);
    await vi.waitFor(() => expect(finish).toBeDefined());
    dev.gatt!.disconnect();
    finish();
    expect(((await p) as Error).name).toBe('AbortError');
    expect(dev.gatt!.connected).toBe(false);
  });
});

describe('native adapter: several devices', () => {
  /** A client with the real plugin's queue: one for every device, until it's turned off. */
  function queued() {
    const f = fakeClient({ services: [fecService] });
    let on = true;
    let tail: Promise<unknown> = Promise.resolve();
    const q = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => (...a: A): Promise<R> => {
      if (!on) return fn(...a);
      const p = tail.then(() => fn(...a));
      tail = p.catch(() => {});
      return p;
    };
    const c = f.client;
    const connect = async (id: string) => (id === 'asleep' ? new Promise<void>(() => {}) : undefined);
    return { c, client: { ...c, disableQueue: () => void (on = false), connect: q(connect), disconnect: q(c.disconnect), write: q(c.write), getServices: q(c.getServices), requestDevice: q(c.requestDevice) } as NativeBleClient };
  }

  it('a device that never answers holds up neither the trainer nor the picker', async () => {
    const { c, client } = queued();
    const bt = adapter(client);
    const svc = await (await bt.known('trainer').gatt!.connect()).getPrimaryService(FEC_UUID.SERVICE);
    const tx = await svc.getCharacteristic(FEC_UUID.TX);
    const click = bt.known('asleep');
    void click.gatt!.connect().catch(() => {});
    await new Promise((r) => setTimeout(r, 0));
    await tx.writeValueWithResponse(new Uint8Array([1]));
    expect(c.write).toHaveBeenCalledTimes(1);
    click.gatt!.disconnect(); // and it can be cancelled at once
    await vi.waitFor(() => expect(c.disconnect).toHaveBeenCalledWith('asleep'));
    await bt.requestDevice({ acceptAllDevices: true });
  });

  it('still does one operation at a time on each device', async () => {
    const { client } = fakeClient({ services: [fecService] });
    const done: (() => void)[] = [];
    client.write.mockImplementation(() => new Promise<void>((r) => done.push(r)));
    const svc = await (await adapter(client).known('trainer').gatt!.connect()).getPrimaryService(FEC_UUID.SERVICE);
    const tx = await svc.getCharacteristic(FEC_UUID.TX);
    const a = tx.writeValueWithResponse(new Uint8Array([1]));
    const b = tx.writeValueWithResponse(new Uint8Array([2]));
    await vi.waitFor(() => expect(done).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(client.write).toHaveBeenCalledTimes(1);
    done[0]!();
    await a;
    await vi.waitFor(() => expect(done).toHaveLength(2));
    done[1]!();
    await b;
  });

  it('a slow trainer gets the newest gradient next, not every one it missed', async () => {
    const { client, send } = fakeClient({ services: [fecService] });
    const t = new TacxFecTrainer(adapter(client).known('trainer', 'Tacx'));
    await t.connect();
    send(FEC_UUID.RX, [0]);
    const sim = (grade: number) => ({ kind: 'sim' as const, params: { grade, crr: 0.004, cw: 0.23, windMs: 0 } });
    await t.send(sim(0));
    client.write.mockClear();
    const done: (() => void)[] = [];
    client.write.mockImplementation(() => new Promise<void>((r) => done.push(r)));
    const all = [0.01, 0.02, 0.03, 0.04].map((g) => t.send(sim(g)));
    await vi.waitFor(() => expect(done).toHaveLength(1));
    done[0]!();
    await vi.waitFor(() => expect(done).toHaveLength(2));
    done[1]!();
    await Promise.all(all);
    const grades = client.write.mock.calls.map((c) => ((c[3] as DataView).getUint16(9, true) - 20000) / 10000);
    expect(grades).toEqual([0.01, 0.04]);
  });
});

describe('device classes over the native adapter', () => {
  it('a heart-rate strap connects and sends data unchanged', async () => {
    vi.useFakeTimers();
    const { client, send } = fakeClient({ emptyLists: 1 });
    const dev = await adapter(client).requestDevice({ filters: [{ services: [0x180d] }] });
    const hr = new BleHeartRate(dev);
    const data: unknown[] = [];
    hr.on('data', (d) => data.push(d));
    const p = hr.connect();
    await vi.advanceTimersByTimeAsync(5000);
    await p;
    expect(hr.state).toBe('connected');
    send(HR_MEAS, [0x00, 72]);
    expect(data).toEqual([{ heartRateBpm: 72 }]);
  });

  it('keeps trying after a dropout until the device wakes, however long it sleeps', async () => {
    vi.useFakeTimers();
    const { client, drop } = fakeClient();
    const bt = adapter(client);
    const hr = new BleHeartRate(bt.known('AA:BB:CC:DD:EE:FF', 'HRM-Fake'));
    const p = hr.connect();
    await vi.advanceTimersByTimeAsync(5000);
    await p;
    // Asleep: connects hang.
    let asleep = true;
    client.connect.mockImplementation(async () => {
      if (asleep) await new Promise(() => {});
    });
    drop();
    expect(hr.state).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(5 * 60_000); // far longer than the old ~70 s give-up
    expect(hr.state).toBe('reconnecting');
    asleep = false;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(hr.state).toBe('connected');
  });

  it('stops trying once disconnected by hand', async () => {
    vi.useFakeTimers();
    const { client, drop } = fakeClient();
    const hr = new BleHeartRate(adapter(client).known('AA:BB:CC:DD:EE:FF'));
    const p = hr.connect();
    await vi.advanceTimersByTimeAsync(5000);
    await p;
    client.connect.mockImplementation(() => new Promise(() => {}));
    drop();
    await vi.advanceTimersByTimeAsync(120_000);
    await hr.disconnect();
    const calls = client.connect.mock.calls.length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(client.connect.mock.calls.length).toBe(calls);
    expect(hr.state).toBe('disconnected');
  });
});
