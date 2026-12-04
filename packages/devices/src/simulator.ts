/**
 * Simulated smart trainer. It behaves like a real FTMS trainer from the
 * app's point of view: it accepts the same commands and emits Indoor Bike
 * Data bytes that go through the same parser as the real device.
 *
 * The "rider" is controlled by the developer: a power slider or keys, a target
 * cadence, and an optional scripted power profile. In ERG mode the trainer
 * holds the target power whenever the rider is pedalling, like the real thing.
 */
import type { SimParams, TrainerCommand } from '@neutron/core';
import { encodeIndoorBikeData, parseIndoorBikeData } from './protocol.ts';
import { tracer } from './trace.ts';
import { Emitter, type ConnState, type DeviceEvents, type Trainer, type TrainerCapabilities } from './types.ts';

export interface SimRider {
  /** Power the rider is putting out in sim/resistance mode. */
  powerW: number;
  /** Pedalling cadence; 0 = not pedalling. */
  cadenceRpm: number;
  /** Simulate a heart rate (included in the bike data like some trainers do). */
  heartRate: boolean;
}

export interface SimulatorOptions {
  /** Notification rate (Hz). */
  hz?: number;
  /** Chainring/cog used to derive the trainer's own speed reading. */
  chainring?: number;
  cog?: number;
  wheelCircumferenceM?: number;
}

export class SimulatedTrainer extends Emitter<DeviceEvents> implements Trainer {
  readonly id = 'sim-trainer';
  readonly name = 'Simulated trainer';
  readonly kind = 'trainer' as const;
  readonly transport = 'sim' as const;
  readonly capabilities: TrainerCapabilities = {
    erg: true,
    sim: true,
    resistance: true,
    powerRange: { min: 0, max: 2200, step: 1 },
  };
  state: ConnState = 'disconnected';

  rider: SimRider = { powerW: 150, cadenceRpm: 85, heartRate: true };
  /** Last command received (for display/tests). */
  lastCommand: TrainerCommand | null = null;
  simParams: SimParams | null = null;

  private timer: ReturnType<typeof setInterval> | null = null;
  private hr = 70;
  private distance = 0;
  private dropoutUntil = 0;
  private opts: Required<SimulatorOptions>;
  /** Optional scripted power: f(seconds since connect) → watts. */
  script: ((s: number) => number) | null = null;
  private connectedAt = 0;

  constructor(opts: SimulatorOptions = {}) {
    super();
    this.opts = { hz: 4, chainring: 50, cog: 17, wheelCircumferenceM: 2.105, ...opts };
  }

  async connect(): Promise<void> {
    this.setState('connecting');
    await new Promise((r) => setTimeout(r, 300));
    this.connectedAt = Date.now();
    this.timer = setInterval(() => this.tick(), 1000 / this.opts.hz);
    this.setState('connected');
  }

  async disconnect(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.setState('disconnected');
  }

  /** Fault injection: stop sending data for `ms`, as if the link dropped. */
  dropout(ms: number): void {
    this.dropoutUntil = Date.now() + ms;
    this.setState('reconnecting');
    setTimeout(() => {
      if (this.timer) this.setState('connected');
    }, ms);
  }

  async send(cmd: TrainerCommand): Promise<void> {
    this.lastCommand = cmd;
    if (cmd.kind === 'sim') this.simParams = cmd.params;
    tracer.event('trainer', `sim cmd ${JSON.stringify(cmd)}`);
  }

  /** The power the trainer would report right now. */
  currentPower(): number {
    const pedalling = this.rider.cadenceRpm > 0;
    if (!pedalling) return 0;
    if (this.lastCommand?.kind === 'erg') return this.lastCommand.watts;
    const base = this.script ? this.script((Date.now() - this.connectedAt) / 1000) : this.rider.powerW;
    // A little noise so charts look real.
    return Math.max(0, Math.round(base + (Math.random() - 0.5) * base * 0.04));
  }

  private tick(): void {
    if (Date.now() < this.dropoutUntil) return;
    const power = this.currentPower();
    const cad = this.rider.cadenceRpm > 0 ? this.rider.cadenceRpm + (Math.random() - 0.5) * 2 : 0;
    const speedMs = (cad / 60) * (this.opts.chainring / this.opts.cog) * this.opts.wheelCircumferenceM;
    this.distance += speedMs / this.opts.hz;
    const hrTarget = 65 + power * 0.28;
    this.hr += (hrTarget - this.hr) * (0.02 * (4 / this.opts.hz));
    const dv = encodeIndoorBikeData({
      speedKmh: speedMs * 3.6,
      cadenceRpm: Math.max(0, cad),
      distanceM: this.distance,
      powerW: power,
      heartRateBpm: this.rider.heartRate ? this.hr : undefined,
    });
    tracer.rx('trainer', 0x2ad2, dv);
    this.emit('data', parseIndoorBikeData(dv));
  }

  private setState(s: ConnState): void {
    this.state = s;
    this.emit('state', s);
  }
}
