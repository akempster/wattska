import type { TrainerCommand } from '@wattska/core';

export type DeviceKind = 'trainer' | 'hr' | 'cadence' | 'controller';
export type Transport = 'ble' | 'sim' | 'replay';
export type ConnState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'error';

/** Partial readings; a device emits whatever fields it has. */
export interface DeviceData {
  powerW?: number;
  cadenceRpm?: number;
  heartRateBpm?: number;
  speedKmh?: number;
  /** Wheel circumference `speedKmh` is based on (m), where known. */
  wheelM?: number;
  distanceM?: number;
  resistance?: number;
}

export interface TrainerCapabilities {
  erg: boolean;
  sim: boolean;
  resistance: boolean;
  powerRange?: { min: number; max: number; step: number };
  resistanceRange?: { min: number; max: number; step: number };
}

type Listener<T> = (v: T) => void;

/** Tiny typed event emitter. */
export class Emitter<E extends Record<string, unknown>> {
  private ls: { [K in keyof E]?: Set<Listener<E[K]>> } = {};
  on<K extends keyof E>(ev: K, fn: Listener<E[K]>): () => void {
    (this.ls[ev] ??= new Set()).add(fn);
    return () => this.ls[ev]!.delete(fn);
  }
  protected emit<K extends keyof E>(ev: K, v: E[K]): void {
    this.ls[ev]?.forEach((fn) => {
      try {
        fn(v);
      } catch (e) {
        console.error(e);
      }
    });
  }
}

export interface DeviceEvents extends Record<string, unknown> {
  data: DeviceData;
  state: ConnState;
  log: string;
  /** A button went down on a controller (Zwift Click etc.). */
  button: { button: string; raw: string };
}

export interface Device {
  readonly id: string;
  readonly name: string;
  readonly kind: DeviceKind;
  readonly transport: Transport;
  readonly state: ConnState;
  on<K extends keyof DeviceEvents>(ev: K, fn: (v: DeviceEvents[K]) => void): () => void;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
}

export interface Trainer extends Device {
  readonly kind: 'trainer';
  readonly capabilities: TrainerCapabilities;
  /** Send a control command. Resolves when acknowledged (or immediately if not applicable). */
  send(cmd: TrainerCommand): Promise<void>;
  /** It hasn't taken a command for several seconds (where that can be told). */
  readonly stalled?: boolean;
}

export function isTrainer(d: Device): d is Trainer {
  return d.kind === 'trainer';
}
