/**
 * Home Assistant over MQTT (docs/home-assistant.md): publishes the live ride as
 * sensors that appear by themselves through MQTT discovery. Off unless
 * WATTSKA_MQTT_URL is set. It only publishes; nothing is subscribed to.
 *
 * The server tells it about the frames the riding client posts (live.ts). A broker
 * that is away never holds the app up: the client reconnects in the background and
 * publishes the state of the moment when it is back.
 */
import mqtt, { type MqttClient } from 'mqtt';
import type { LiveFrame, RideSnapshot } from '@wattska/core';
import { setting } from './setting.ts';

export interface MqttOptions {
  /** mqtt://host:1883, or mqtts:// for TLS. */
  url: string;
  username?: string;
  password?: string;
  /** Home Assistant's discovery prefix. */
  discoveryPrefix?: string;
  /** Root of wattska's own topics; also its id in Home Assistant, so two servers need different ones. */
  topic?: string;
  /** Publish test rides (simulator, replay) too: for trying out automations. */
  testRides?: boolean;
  /** Timings (ms); the tests shorten them. */
  intervalMs?: number;
  staleMs?: number;
  goneMs?: number;
}

/** Readings go out this often; a change of ride state goes out at once. */
const INTERVAL_MS = 2000;
/** With no frames for this long the readings are unknown: a fan mustn't follow an old heart rate. */
const STALE_MS = 15_000;
/** With no frames for this long the ride is over as far as Home Assistant is concerned (long enough to ride out a Wi-Fi drop). */
const GONE_MS = 5 * 60_000;

export const RIDE_STATES = ['idle', 'ready', 'riding', 'paused', 'finished'] as const;

export interface RideState {
  /** A ride is under way (riding or paused). */
  active: 'ON' | 'OFF';
  state: (typeof RIDE_STATES)[number];
  power: number | null;
  power_3s: number | null;
  heart_rate: number | null;
  hr_zone: number | null;
  cadence: number | null;
  speed: number | null;
  grade: number | null;
  distance: number | null;
  moving_time: number | null;
}

const IDLE: RideState = {
  active: 'OFF',
  state: 'idle',
  power: null,
  power_3s: null,
  heart_rate: null,
  hr_zone: null,
  cadence: null,
  speed: null,
  grade: null,
  distance: null,
  moving_time: null,
};

const round = (v: number | null | undefined, digits = 0): number | null => (typeof v === 'number' && Number.isFinite(v) ? +v.toFixed(digits) : null);

/** What Home Assistant sees of a snapshot. `fresh` false: the link is quiet, so the readings are unknown. */
export function rideState(s: RideSnapshot, fresh = true): RideState {
  const state = s.state === 'riding' && s.autoPaused ? 'paused' : s.state;
  const now = (v: number | null | undefined, digits = 0) => (fresh ? round(v, digits) : null);
  return {
    active: state === 'riding' || state === 'paused' ? 'ON' : 'OFF',
    state,
    power: now(s.powerW),
    power_3s: now(s.power3sW),
    heart_rate: now(s.heartRateBpm),
    hr_zone: now(s.hrZone, 1),
    cadence: now(s.cadenceRpm),
    speed: now(s.speedMs * 3.6, 1),
    grade: now(s.grade * 100, 1),
    distance: round(s.distanceM / 1000, 2),
    moving_time: round(s.movingMs / 1000),
  };
}

/** The discovery message: one device with all its sensors (Home Assistant 2024.11 or newer). */
export function discovery(topic: string, version: string): object {
  const sensor = (key: keyof RideState, name: string, extra: Record<string, unknown>) => ({
    [key]: {
      platform: 'sensor',
      name,
      unique_id: `${topic}_${key}`,
      value_template: `{{ value_json.${key} }}`,
      ...extra,
    },
  });
  const measured = { state_class: 'measurement' };
  return {
    device: { identifiers: [topic], name: 'Wattska', model: 'Indoor trainer', sw_version: version },
    origin: { name: 'wattska', sw_version: version },
    state_topic: `${topic}/ride`,
    availability_topic: `${topic}/status`,
    components: {
      active: { platform: 'binary_sensor', name: 'Ride', unique_id: `${topic}_active`, device_class: 'running', value_template: '{{ value_json.active }}' },
      ...sensor('state', 'Ride state', { device_class: 'enum', options: RIDE_STATES, icon: 'mdi:bike' }),
      ...sensor('power', 'Power', { ...measured, device_class: 'power', unit_of_measurement: 'W' }),
      ...sensor('power_3s', 'Power 3 s', { ...measured, device_class: 'power', unit_of_measurement: 'W' }),
      ...sensor('heart_rate', 'Heart rate', { ...measured, unit_of_measurement: 'bpm', icon: 'mdi:heart-pulse' }),
      ...sensor('hr_zone', 'Heart rate zone', { ...measured, icon: 'mdi:heart-flash', suggested_display_precision: 1 }),
      ...sensor('cadence', 'Cadence', { ...measured, unit_of_measurement: 'rpm', icon: 'mdi:rotate-right' }),
      ...sensor('speed', 'Speed', { ...measured, device_class: 'speed', unit_of_measurement: 'km/h' }),
      ...sensor('grade', 'Grade', { ...measured, unit_of_measurement: '%', icon: 'mdi:slope-uphill' }),
      ...sensor('distance', 'Distance', { device_class: 'distance', unit_of_measurement: 'km', suggested_display_precision: 2 }),
      ...sensor('moving_time', 'Moving time', { device_class: 'duration', unit_of_measurement: 's' }),
    },
  };
}

export interface Log {
  info(msg: string): void;
  warn(msg: string): void;
}

export class RidePublisher {
  private client: MqttClient;
  private log: Log;
  private topic: string;
  private testRides: boolean;
  private intervalMs: number;
  private staleMs: number;
  private goneMs: number;
  private timer: ReturnType<typeof setInterval>;
  private last: { snap: RideSnapshot; at: number } | null = null;
  private sent = '';
  private sentState = '';
  private sentAt = 0;
  private problem = '';

  constructor(o: MqttOptions, version: string, log: Log) {
    this.log = log;
    this.topic = o.topic || 'wattska';
    if (!/^[a-zA-Z0-9_-]+$/.test(this.topic)) throw new Error('the MQTT topic may only have letters, digits, _ and -');
    this.testRides = !!o.testRides;
    this.intervalMs = o.intervalMs ?? INTERVAL_MS;
    this.staleMs = o.staleMs ?? STALE_MS;
    this.goneMs = o.goneMs ?? GONE_MS;
    const status = `${this.topic}/status`;
    this.client = mqtt.connect(o.url, {
      ...(o.username ? { username: o.username } : {}),
      ...(o.password ? { password: o.password } : {}),
      // The broker says "offline" for us if the server dies.
      will: { topic: status, payload: Buffer.from('offline'), qos: 1, retain: true },
      reconnectPeriod: 5000,
      connectTimeout: 10_000,
    });
    this.client.on('connect', () => {
      this.problem = '';
      this.log.info('mqtt: connected');
      // Everything is retained, so a Home Assistant that restarts finds it all again.
      const config = `${o.discoveryPrefix || 'homeassistant'}/device/${this.topic}/config`;
      this.put(config, JSON.stringify(discovery(this.topic, version)));
      this.sent = '';
      this.publish(true);
      this.put(status, 'online');
    });
    // Say what is wrong once, not at every retry. (Never the URL: it could hold a password.)
    this.client.on('error', (e) => this.trouble(e.message || (e as NodeJS.ErrnoException).code || 'connection failed'));
    this.client.on('offline', () => this.trouble('broker not reachable'));
    this.timer = setInterval(() => this.publish(), this.intervalMs);
    this.timer.unref();
  }

  get connected(): boolean {
    return this.client.connected;
  }

  /** A frame from the riding client. */
  frame(f: LiveFrame): void {
    if (f.snap.test && !this.testRides) {
      if (this.last?.snap.rideId === f.snap.rideId) this.end();
      return;
    }
    this.last = { snap: f.snap, at: Date.now() };
    this.publish();
  }

  /** The ride was saved or left. */
  end(): void {
    this.last = null;
    this.publish();
  }

  private current(): RideState {
    const age = this.last ? Date.now() - this.last.at : Infinity;
    return this.last && age < this.goneMs ? rideState(this.last.snap, age < this.staleMs) : IDLE;
  }

  private publish(now = false): void {
    if (!this.client.connected) return;
    const s = this.current();
    if (!now && s.state === this.sentState && Date.now() - this.sentAt < this.intervalMs * 0.9) return;
    const body = JSON.stringify(s);
    if (body === this.sent) return;
    this.sent = body;
    this.sentState = s.state;
    this.sentAt = Date.now();
    this.put(`${this.topic}/ride`, body);
  }

  private put(topic: string, payload: string): void {
    this.client.publish(topic, payload, { qos: 1, retain: true }, (e) => {
      if (e) this.trouble(e.message);
    });
  }

  private trouble(what: string): void {
    if (this.problem) return;
    this.problem = what;
    this.log.warn(`mqtt: ${what}; retrying in the background`);
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    if (this.client.connected) {
      // Leave nothing behind that looks like a ride; a broker that doesn't answer can't hold up the shutdown.
      const bye = Promise.all([
        this.client.publishAsync(`${this.topic}/ride`, JSON.stringify(IDLE), { qos: 1, retain: true }),
        this.client.publishAsync(`${this.topic}/status`, 'offline', { qos: 1, retain: true }),
      ]).catch(() => {});
      await Promise.race([bye, new Promise((ok) => setTimeout(ok, 1000))]);
    }
    this.client.end(true);
  }
}

/** Settings from the environment, or null when MQTT isn't set up. */
export function mqttFromEnv(env: Record<string, string | undefined>): MqttOptions | null {
  const url = setting('MQTT_URL', env)?.trim();
  if (!url) return null;
  return {
    url,
    username: setting('MQTT_USER', env),
    password: setting('MQTT_PASSWORD', env),
    discoveryPrefix: setting('MQTT_DISCOVERY_PREFIX', env),
    // Set up when this was Neutron: Home Assistant knows its sensors by that id, and automations use them.
    topic: setting('MQTT_TOPIC', env) ?? (env.WATTSKA_MQTT_URL ? undefined : 'neutron'),
    testRides: setting('MQTT_TEST_RIDES', env) === '1',
  };
}
