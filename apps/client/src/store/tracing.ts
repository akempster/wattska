/** The Bluetooth trace: recorded from start-up and sent with each ride. */
import { signal } from '@preact/signals';
import { type Trace, tracer, TraceRecorder } from '@wattska/devices';
import { api } from '../api.ts';
import { BUILD } from '../build.ts';
import { log } from './log.ts';

TraceRecorder.appVersion = BUILD.version;
export const traceSize = signal(0);
export const tracing = signal(false);

export function startTrace(): void {
  tracer.start();
  tracing.value = true;
}

/**
 * Record the Bluetooth trace from start-up and send it with each ride (this
 * device; on by default). Cheap: a few small entries a second, capped.
 */
export const autoTrace = signal(localStorage.getItem('neutron.auto-trace') !== 'off');
export function setAutoTrace(on: boolean): void {
  autoTrace.value = on;
  localStorage.setItem('neutron.auto-trace', on ? 'on' : 'off');
  if (on && !tracing.value) startTrace();
}

/** Send what the trace holds with the ride just ended, then start a fresh one. */
export async function sendRideTrace(rideId: string): Promise<void> {
  if (!autoTrace.value || !tracing.value || tracer.size === 0) return;
  const t = { ...tracer.export(), rideId };
  startTrace();
  try {
    const r = await api.uploadTrace(t);
    log(`trace for ${rideId} sent (${r.entries} entries)`);
  } catch (e) {
    log(`trace for ${rideId} not sent: ${(e as Error).message}`);
  }
}
export function stopTrace(): Trace {
  tracer.stop();
  tracing.value = false;
  return tracer.export();
}
setInterval(() => (traceSize.value = tracer.size), 1000);
