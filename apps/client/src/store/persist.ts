/** Saving small things on this device: localStorage under `neutron.*`, the app's old name (what belongs to the rider goes through riderKey). */
import { riderKey } from '../rider.ts';


export function loadLocal<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(`neutron.${key}`);
    return v ? { ...fallback, ...JSON.parse(v) } : fallback;
  } catch {
    return fallback;
  }
}
export function saveLocal(key: string, v: unknown): void {
  try {
    localStorage.setItem(`neutron.${key}`, JSON.stringify(v));
  } catch {
    /* private mode etc. */
  }
}
/** The same, for the rider's own things. */
export function saveRiders(key: string, v: unknown): void {
  try {
    localStorage.setItem(riderKey(key), JSON.stringify(v));
  } catch {
    /* private mode etc. */
  }
}
export function stored<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}
