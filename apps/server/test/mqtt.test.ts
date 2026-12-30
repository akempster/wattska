import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Aedes } from 'aedes';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE, RideEngine, type LiveFrame, type RideSnapshot } from '@wattska/core';
import { buildApp } from '../src/app.ts';
import { discovery, mqttFromEnv, rideState, RIDE_STATES, type MqttOptions, type RideState } from '../src/mqtt.ts';
import { allRoutes } from '../../../packages/core/test/fixtures.ts';

function frame(over: Partial<RideSnapshot> = {}): LiveFrame {
  const eng = new RideEngine({ route: allRoutes()[0]!, profile: DEFAULT_PROFILE, id: 'ride-1' });
  eng.start(1000);
  return {
    v: 1,
    snap: { ...eng.snapshot(1000), powerW: 200, power3sW: 198.6, heartRateBpm: 140, hrZone: 2.94, cadenceRpm: 88, speedMs: 10, grade: 0.0312, distanceM: 1234, movingMs: 61_400, ...over },
    ftpW: 250,
    hud: ['power'],
    standUp: null,
    standUpScore: { completed: 0, prompted: 0, streak: 0 },
  };
}

async function until(ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe('ride state for Home Assistant', () => {
  it('turns a snapshot into readings', () => {
    expect(rideState(frame().snap)).toEqual({
      active: 'ON', state: 'riding', power: 200, power_3s: 199, heart_rate: 140, hr_zone: 2.9, cadence: 88, speed: 36, grade: 3.1, distance: 1.23, moving_time: 61,
    });
  });

  it('counts a pause as still riding, and the start line and finish as not', () => {
    expect(rideState(frame({ autoPaused: true }).snap)).toMatchObject({ active: 'ON', state: 'paused' });
    expect(rideState(frame({ state: 'ready' }).snap).active).toBe('OFF');
    expect(rideState(frame({ state: 'finished' }).snap).active).toBe('OFF');
  });

  it('describes a sensor for every value it sends', () => {
    const d = discovery('wattska', '1.2.3') as { components: Record<string, { unique_id: string; value_template: string }> };
    const keys = Object.keys(rideState(frame().snap));
    expect(Object.keys(d.components).sort()).toEqual([...keys].sort());
    for (const k of keys) expect(d.components[k]).toMatchObject({ unique_id: `wattska_${k}`, value_template: `{{ value_json.${k} }}` });
    expect(RIDE_STATES).toContain('idle');
  });

  it('is off without a broker address', () => {
    expect(mqttFromEnv({})).toBeNull();
    expect(mqttFromEnv({ WATTSKA_MQTT_URL: '' })).toBeNull();
    expect(mqttFromEnv({ WATTSKA_MQTT_URL: 'mqtt://broker', WATTSKA_MQTT_TEST_RIDES: '1' })).toMatchObject({ url: 'mqtt://broker', testRides: true });
  });

  it('still takes settings from when it was Neutron, and keeps the sensors they made', () => {
    const old = { NEUTRON_MQTT_URL: 'mqtt://broker', NEUTRON_MQTT_USER: 'me', WATTSKA_MQTT_USER: '' };
    expect(mqttFromEnv(old)).toMatchObject({ url: 'mqtt://broker', username: 'me', topic: 'neutron' });
    expect(mqttFromEnv({ ...old, NEUTRON_MQTT_TOPIC: 'garage' })?.topic).toBe('garage');
    expect(mqttFromEnv({ ...old, WATTSKA_MQTT_URL: 'mqtt://new' })).toMatchObject({ url: 'mqtt://new', topic: undefined });
  });
});

describe('publishing to a broker', () => {
  let dir: string;
  let broker: Aedes;
  let net: Server;
  let port: number;
  let app: Awaited<ReturnType<typeof buildApp>> | null = null;
  let seen: { topic: string; payload: string; retain: boolean }[];

  const listen = async (p = 0) => {
    broker = await Aedes.createBroker();
    broker.on('publish', (pkt) => {
      if (!pkt.topic.startsWith('$SYS')) seen.push({ topic: pkt.topic, payload: pkt.payload.toString(), retain: pkt.retain });
    });
    net = createServer(broker.handle);
    await new Promise<void>((ok) => net.listen(p, '127.0.0.1', ok));
    port = (net.address() as AddressInfo).port;
  };
  const start = async (o: Partial<MqttOptions> = {}) => {
    app = await buildApp({ dataDir: dir, mqtt: { url: `mqtt://127.0.0.1:${port}`, intervalMs: 40, ...o } });
    await until(() => last('wattska/status') === 'online', 'online');
    return app;
  };
  const last = (topic: string) => seen.filter((m) => m.topic === topic).at(-1)?.payload;
  const ride = () => JSON.parse(last('wattska/ride') ?? '{}') as Partial<RideState>;
  const post = (f: LiveFrame) => app!.inject({ method: 'POST', url: '/api/live', payload: f });

  beforeEach(async () => {
    seen = [];
    dir = await mkdtemp(join(tmpdir(), 'wattska-mqtt-'));
    await listen();
  });
  afterEach(async () => {
    await app?.close();
    app = null;
    await new Promise<void>((ok) => broker.close(() => net.close(() => ok())));
    await rm(dir, { recursive: true, force: true });
  });

  it('announces itself, follows a ride and goes idle at its end', async () => {
    await start();
    const config = seen.find((m) => m.topic === 'homeassistant/device/wattska/config')!;
    expect(config.retain).toBe(true);
    expect(JSON.parse(config.payload)).toMatchObject({ state_topic: 'wattska/ride', availability_topic: 'wattska/status' });
    expect(ride()).toMatchObject({ active: 'OFF', state: 'idle', power: null });
    expect((await app!.inject('/api/health')).json()).toMatchObject({ ok: true, mqtt: 'connected' });

    await post(frame());
    await until(() => ride().state === 'riding', 'riding');
    expect(ride()).toMatchObject({ active: 'ON', power: 200, heart_rate: 140 });
    await app!.inject({ method: 'DELETE', url: '/api/live?ride=ride-1' });
    await until(() => ride().state === 'idle', 'idle');
    expect(ride()).toMatchObject({ active: 'OFF', heart_rate: null });
  });

  it('thins out readings but sends a change of state at once', async () => {
    await start({ intervalMs: 60_000 });
    await post(frame());
    for (let w = 201; w < 220; w++) await post(frame({ powerW: w }));
    await post(frame({ state: 'paused', powerW: 0 }));
    await until(() => ride().state === 'paused', 'paused');
    const states = seen.filter((m) => m.topic === 'wattska/ride').map((m) => (JSON.parse(m.payload) as RideState).state);
    expect(states).toEqual(['idle', 'riding', 'paused']);
  });

  it('drops old readings when frames stop, and later the ride', async () => {
    await start({ staleMs: 150, goneMs: 600 });
    await post(frame());
    await until(() => ride().heart_rate === 140, 'a reading');
    await until(() => ride().heart_rate === null, 'stale');
    expect(ride()).toMatchObject({ active: 'ON', state: 'riding', distance: 1.23 });
    await until(() => ride().state === 'idle', 'gone');
  });

  it('leaves test rides out unless asked', async () => {
    await start();
    await post(frame({ test: 'sim' }));
    await new Promise((r) => setTimeout(r, 120));
    expect(ride().state).toBe('idle');
    await app!.close();
    seen = [];
    await start({ testRides: true });
    await post(frame({ test: 'sim' }));
    await until(() => ride().state === 'riding', 'a test ride');
  });

  it('says it is offline when the server stops', async () => {
    await start();
    await post(frame());
    await until(() => ride().state === 'riding', 'riding');
    await app!.close();
    app = null;
    await until(() => last('wattska/status') === 'offline', 'offline');
    expect(ride().state).toBe('idle');
  });

  it('keeps the app running with no broker or a bad address', async () => {
    for (const url of ['mqtt://127.0.0.1:1', 'nonsense']) {
      const a = await buildApp({ dataDir: dir, mqtt: { url } });
      expect((await a.inject({ method: 'POST', url: '/api/live', payload: frame() })).statusCode).toBe(204);
      expect((await a.inject('/api/health')).json()).toMatchObject({ ok: true, mqtt: 'disconnected' });
      const t = Date.now();
      await a.close();
      expect(Date.now() - t).toBeLessThan(2000);
    }
  });
});
