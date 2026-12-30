/**
 * Replays a recorded trace as if it were a live trainer (plus any HR /
 * cadence traffic in the same trace). Used to reproduce real-hardware
 * behaviour in development without the hardware.
 */
import type { TrainerCommand } from '@wattska/core';
import { chKey, type Trace } from './trace.ts';
import { CscDecoder, fromHex, parseHeartRate, parseIndoorBikeData } from './protocol.ts';
import { Emitter, type ConnState, type DeviceEvents, type Trainer, type TrainerCapabilities } from './types.ts';

export class ReplayTrainer extends Emitter<DeviceEvents> implements Trainer {
  readonly id = 'replay';
  readonly name: string;
  readonly kind = 'trainer' as const;
  readonly transport = 'replay' as const;
  readonly capabilities: TrainerCapabilities = { erg: true, sim: true, resistance: true };
  state: ConnState = 'disconnected';
  speed = 1;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private csc = new CscDecoder();
  readonly sent: TrainerCommand[] = [];

  private readonly trace: Trace;
  constructor(trace: Trace, name = 'Trace replay') {
    super();
    this.trace = trace;
    this.name = name;
  }

  async connect(): Promise<void> {
    this.state = 'connected';
    this.emit('state', this.state);
    const ibd = chKey(0x2ad2);
    const hr = chKey(0x2a37);
    const csc = chKey(0x2a5b);
    for (const e of this.trace.entries) {
      if (e.dir !== 'rx' || !e.hex) continue;
      if (e.ch !== ibd && e.ch !== hr && e.ch !== csc) continue;
      const t = setTimeout(() => {
        const dv = fromHex(e.hex!);
        if (e.ch === ibd) this.emit('data', parseIndoorBikeData(dv));
        else if (e.ch === hr) this.emit('data', parseHeartRate(dv));
        else this.emit('data', this.csc.parse(dv, Date.now()));
      }, e.t / this.speed);
      this.timers.push(t);
    }
  }

  async disconnect(): Promise<void> {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.state = 'disconnected';
    this.emit('state', this.state);
  }

  async send(cmd: TrainerCommand): Promise<void> {
    this.sent.push(cmd);
  }
}
