/** Free rides: where the last one stopped, and where the next one starts. */
import { signal } from '@preact/signals';
import { builtInWorld, normalisePlace, shopPlace, turnedRound, type WorldPlace, worldShops } from '@neutron/core';
import { api } from '../api.ts';
import { roadOpen, shopReachable } from './exploring.ts';

// Where the last free ride stopped. Kept on this device and on the server, newest
// wins, so any device can carry on and an offline ride is sent later.
const PLACE_KEY = 'neutron.world-place';
function localPlace(): WorldPlace | null {
  try {
    return normalisePlace(JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null'));
  } catch {
    return null;
  }
}
export const worldPlace = signal<WorldPlace | null>(localPlace());

export function keepPlace(p: WorldPlace): void {
  worldPlace.value = p;
  localStorage.setItem(PLACE_KEY, JSON.stringify(p));
}

/** Where a free ride begins: the last place, or outside a bike shop (the first one if there's no last place), facing either way. */
export function freeStart(from: string, turn: boolean): WorldPlace {
  const shops = worldShops(builtInWorld());
  const shop = shops.find((s) => s.id === from && shopReachable(s));
  const last = worldPlace.value;
  const p = shop || !last || !roadOpen(last.leg.road) ? null : last;
  return p ? (turn ? turnedRound(p) : p) : shopPlace(shop ?? shops[0]!);
}

/** Bring this device and the server to the newest place. */
export async function syncPlace(): Promise<void> {
  try {
    const server = (await api.getPlace()).place;
    const mine = worldPlace.value;
    if (server && (!mine || server.at >= mine.at)) keepPlace(server);
    else if (mine) keepPlace((await api.putPlace(mine)).place);
  } catch {
    /* offline: this device's own place, sent next time */
  }
}
