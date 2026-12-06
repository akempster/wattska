import { afterEach, describe, expect, it, vi } from 'vitest';
import { BleHeartRate, CONNECT_TIMEOUT_MS } from '../src/index.ts';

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
