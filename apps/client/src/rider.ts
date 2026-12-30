/** Who this device is signed in as, and which of its storage is theirs. Fixed until the app reloads: signing in or out reloads it. */
import type { AccountUser } from '@wattska/core';

// Everything stored on a device is still called `neutron`, the app's old name: rides waiting to be
// sent are in there, and nobody sees the names.
const KEY = 'neutron.rider';

function read(): AccountUser | null {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? 'null') as AccountUser | null;
    return r && /^[0-9a-f-]{36}$/.test(r.id) ? r : null;
  } catch {
    return null;
  }
}

/** Null: not signed in, so the server's home rider. */
export const rider = read();

/** The owner's account has the home rider's data, so shares its storage too. Anyone else's is kept apart. */
const own = rider && !rider.owner ? rider.id : null;

/** The localStorage name for something that belongs to the rider, not to the device. */
export const riderKey = (key: string): string => (own ? `neutron.r.${own}.${key}` : `neutron.${key}`);
/** The rider's own database: rides waiting to be sent must only ever go to them. */
export const RIDER_DB = own ? `neutron-${own}` : 'neutron';

/** Be this rider from now on (null: signed out). Reloads the app. */
export function becomeRider(r: AccountUser | null): void {
  if (r) localStorage.setItem(KEY, JSON.stringify(r));
  else localStorage.removeItem(KEY);
  location.reload();
}
