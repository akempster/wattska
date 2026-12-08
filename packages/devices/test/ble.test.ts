import { afterEach, describe, expect, it, vi } from 'vitest';
import { BleHeartRate, CONNECT_TIMEOUT_MS, FEC_UUID, TacxFecTrainer } from '../src/index.ts';

/** A fake BluetoothDevice whose connect() never answers, like the first hardware session. */
function hungDevice(id = 'dev-1') {
  const listeners: (() => void)[] = [];
  const gatt = {
    connected: false,
    connect: vi.fn(() => new Promise<never>(() => {})),
    disconnect: vi.fn(),
  };
  const device = {
    id,
    name: 'HRM-Fake',
    gatt,
    addEventListener: (_: string, fn: () => void) => listeners.push(fn),
  };
  return { device: device as unknown as BluetoothDevice, gatt };
}

afterEach(() => vi.useRealTimers());

describe('BLE connect', () => {
  it('gives up on a hung connect with a helpful message and cancels the attempt', async () => {
    vi.useFakeTimers();
    const { device, gatt } = hungDevice();
    const hr = new BleHeartRate(device);
    const p = hr.connect();
    const caught = p.catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS + 10);
    const err = await caught;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/no answer from "HRM-Fake".*another app/);
    expect(gatt.disconnect).toHaveBeenCalled();
    expect(hr.state).toBe('error');
  });

  it('connects devices one at a time', async () => {
    vi.useFakeTimers();
    const a = hungDevice('a');
    const b = hungDevice('b');
    const pa = new BleHeartRate(a.device).connect().catch(() => {});
    const pb = new BleHeartRate(b.device).connect().catch(() => {});
    await vi.advanceTimersByTimeAsync(10);
    expect(a.gatt.connect).toHaveBeenCalledTimes(1);
    expect(b.gatt.connect).not.toHaveBeenCalled(); // waits for a
    await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS + 10);
    expect(b.gatt.connect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS + 10);
    await Promise.all([pa, pb]);
  });
});

/** A fake FE-C trainer whose notifications hang on the first `hangs` attempts, as seen on the Neo. */
function stallingTrainer(hangs: number) {
  let attempts = 0;
  const rx = {
    properties: { notify: true },
    value: new DataView(new Uint8Array([0xa4, 0x01, 0x4e, 0x00, 0xeb]).buffer) as DataView | undefined,
    addEventListener: vi.fn((_: string, fn: () => void) => (rx.fire = fn)),
    fire: () => {},
    startNotifications: vi.fn(() => (attempts++ < hangs ? new Promise<never>(() => {}) : Promise.resolve(rx))),
  };
  const tx = { properties: { write: true }, writeValueWithResponse: vi.fn(async () => {}) };
  const svc = { uuid: FEC_UUID.SERVICE, getCharacteristic: vi.fn(async (u: string) => (u === FEC_UUID.RX ? rx : tx)) };
  const gatt = {
    connected: false,
    connect: vi.fn(async () => {
      gatt.connected = true;
      return gatt;
    }),
    disconnect: vi.fn(() => {
      gatt.connected = false;
    }),
    getPrimaryService: vi.fn(async () => svc),
    getPrimaryServices: vi.fn(async () => [svc]),
  };
  const device = { id: 'neo', name: 'Tacx Neo 2T', gatt, addEventListener: vi.fn() };
  return { device: device as unknown as BluetoothDevice, gatt, rx };
}

describe('notification stall recovery', () => {
  it('drops the link and connects again once when data never starts', async () => {
    vi.useFakeTimers();
    const { device, gatt, rx } = stallingTrainer(1);
    const t = new TacxFecTrainer(device);
    const p = t.connect();
    await vi.advanceTimersByTimeAsync(30_000);
    await p;
    expect(t.state).toBe('connected');
    expect(gatt.connect).toHaveBeenCalledTimes(2);
    expect(gatt.disconnect).toHaveBeenCalledTimes(1);
    expect(rx.startNotifications).toHaveBeenCalledTimes(2);
  });

  it('gives up after the second stall and names the likely causes', async () => {
    vi.useFakeTimers();
    const { device, gatt } = stallingTrainer(5);
    const t = new TacxFecTrainer(device);
    const caught = t.connect().catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(60_000);
    const err = (await caught) as Error;
    expect(err.message).toMatch(/won't start sending data.*MyWhoosh/);
    expect(gatt.connect).toHaveBeenCalledTimes(2);
    expect(t.state).toBe('error');
  });

  it('carries on when Chrome never confirms but data arrives anyway', async () => {
    vi.useFakeTimers();
    const { device, gatt, rx } = stallingTrainer(1);
    const t = new TacxFecTrainer(device);
    const p = t.connect();
    await vi.advanceTimersByTimeAsync(9000); // past the 8 s notification timeout
    rx.fire();
    await vi.advanceTimersByTimeAsync(1000);
    await p;
    expect(t.state).toBe('connected');
    expect(gatt.connect).toHaveBeenCalledTimes(1);
    expect(gatt.disconnect).not.toHaveBeenCalled();
  });
});
