import type { FitSummary, RiderProfile, Route, RouteSummary } from '@neutron/core';
import type { Trace } from '@neutron/devices';

export interface RideIndexEntry {
  id: string;
  file: string;
  uploadedAt: string;
  name?: string;
  summary: FitSummary;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error + (body.details ? `: ${body.details.join(', ')}` : '');
    } catch {
      /* not json */
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => fetch('/api/health').then((r) => json<{ ok: boolean }>(r)),
  getProfile: () => fetch('/api/profile').then((r) => json<{ profile: RiderProfile; isDefault: boolean }>(r)),
  putProfile: (p: RiderProfile) =>
    fetch('/api/profile', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p) }).then(
      (r) => json<{ profile: RiderProfile }>(r),
    ),
  listRoutes: () => fetch('/api/routes').then((r) => json<{ routes: RouteSummary[] }>(r)),
  getRoute: (id: string) => fetch(`/api/routes/${encodeURIComponent(id)}`).then((r) => json<Route>(r)),
  importGpx: (text: string, name?: string) =>
    fetch(`/api/routes${name ? `?name=${encodeURIComponent(name)}` : ''}`, {
      method: 'POST',
      headers: { 'content-type': 'application/gpx+xml' },
      body: text,
    }).then((r) => json<{ route: RouteSummary }>(r)),
  deleteRoute: (id: string) => fetch(`/api/routes/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((r) => json(r)),
  uploadRide: (fit: Uint8Array) =>
    fetch('/api/rides', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: fit as Uint8Array<ArrayBuffer>,
    }).then((r) => json<{ ride: RideIndexEntry; duplicate: boolean }>(r)),
  listRides: () => fetch('/api/rides').then((r) => json<{ rides: RideIndexEntry[] }>(r)),
  deleteRide: (id: string) => fetch(`/api/rides/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((r) => json(r)),
  uploadTrace: (t: Trace) =>
    fetch('/api/traces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(t) }).then(
      (r) => json<{ name: string; entries: number }>(r),
    ),
  listTraces: () =>
    fetch('/api/traces').then((r) => json<{ traces: { name: string; size: number; mtime: number }[] }>(r)),
  getTrace: (name: string) => fetch(`/api/traces/${encodeURIComponent(name)}`).then((r) => json<Trace>(r)),
};

export function downloadBytes(bytes: Uint8Array | string, filename: string, type: string): void {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
