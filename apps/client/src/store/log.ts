/** The app log, shown on the devices page. */
import { signal } from '@preact/signals';

export const logLines = signal<string[]>([]);

export function log(msg: string): void {
  const line = `${new Date().toLocaleTimeString('en-GB')} ${msg}`;
  logLines.value = [...logLines.value.slice(-199), line];
}
