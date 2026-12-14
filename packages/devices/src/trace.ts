/**
 * Raw traffic recorder. Every notification received and every write sent is
 * kept with a timestamp so a real ride can be replayed in development.
 * Traces can contain device names/ids: they are stored on the server's data
 * volume and must never be committed to the repository.
 */
import { shell } from './bluetooth.ts';
import { toHex } from './protocol.ts';

export interface TraceEntry {
  /** ms since trace start. */
  t: number;
  /** Device label, e.g. "trainer", "hr". */
  dev: string;
  dir: 'rx' | 'tx' | 'evt';
  /** Characteristic (16-bit as hex, or full UUID) for rx/tx. */
  ch?: string;
  hex?: string;
  /** Free text for evt entries. */
  msg?: string;
}

export interface Trace {
  v: 1;
  startedAt: number;
  userAgent?: string;
  /** App version that recorded the trace. */
  app?: string;
  /** Bluetooth path: the Android shell app's native plugin, or the browser's Web Bluetooth. */
  shell?: 'native' | 'browser';
  /** The ride it was sent with, when recorded automatically. */
  rideId?: string;
  entries: TraceEntry[];
}

export function chKey(uuid: string | number): string {
  if (typeof uuid === 'number') return uuid.toString(16).padStart(4, '0');
  const m = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/i.exec(uuid);
  return m ? m[1]!.toLowerCase() : uuid.toLowerCase();
}

export class TraceRecorder {
  /** Set once by the app at start-up; stamped into every exported trace. */
  static appVersion: string | undefined;

  private entries: TraceEntry[] = [];
  private startedAt = Date.now();
  enabled = false;
  /** Hard cap to keep memory bounded (~2–3 h of busy traffic). */
  maxEntries = 200_000;

  start(): void {
    this.entries = [];
    this.startedAt = Date.now();
    this.enabled = true;
    this.event('trace', 'started');
  }

  stop(): void {
    this.event('trace', 'stopped');
    this.enabled = false;
  }

  get size(): number {
    return this.entries.length;
  }

  private push(e: Omit<TraceEntry, 't'>): void {
    if (!this.enabled || this.entries.length >= this.maxEntries) return;
    this.entries.push({ t: Date.now() - this.startedAt, ...e });
  }

  rx(dev: string, ch: string | number, data: DataView | Uint8Array): void {
    if (this.enabled) this.push({ dev, dir: 'rx', ch: chKey(ch), hex: toHex(data) });
  }

  tx(dev: string, ch: string | number, data: DataView | Uint8Array): void {
    if (this.enabled) this.push({ dev, dir: 'tx', ch: chKey(ch), hex: toHex(data) });
  }

  event(dev: string, msg: string): void {
    this.push({ dev, dir: 'evt', msg });
  }

  export(): Trace {
    return {
      v: 1,
      startedAt: this.startedAt,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
      app: TraceRecorder.appVersion,
      shell: shell(),
      entries: this.entries.slice(),
    };
  }
}

/** One shared recorder; devices write to it when enabled. */
export const tracer = new TraceRecorder();
