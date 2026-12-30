/** Exploring: which roads are unlocked, Gels earned and spent, and the career level the shops go by. */
import { computed, signal } from '@preact/signals';
import {
  CURRENCY,
  exits,
  type ExplorationView,
  fmtCurrency,
  type GelAward,
  isRoadOpen,
  type LiveGels,
  missingRoads,
  ownRoutesOpen,
  homeWorld,
  roadById,
  roadPrice,
  type Shop,
  type Unlock,
  worldById,
  worldOfRoad,
  worldOfRoute,
} from '@wattska/core';
import { api } from '../api.ts';
import { riderKey } from '../rider.ts';
import { log } from './log.ts';
import { stored } from './persist.ts';
import { ridesKept } from './rideKeys.ts';
import { finished, ride, routes } from './state.ts';

// Which roads are unlocked, and the currency to unlock more. The server keeps it; this device
// remembers the last it heard, and holds on to roads bought while offline until they can be sent.
const EXPLORE_KEY = riderKey('exploration');
const UNSENT_KEY = riderKey('unlocks-unsent');
/** Null until a server has said: then nothing is locked. */
export const exploration = signal<ExplorationView | null>(stored(EXPLORE_KEY));
/** Gels earned on the ride under way (not yet on the server), and the last award, for the ride screen. */
export const rideGels = signal<{ earned: number; award: (GelAward & { at: number }) | null }>({ earned: 0, award: null });
/** What there is to spend right now: the server's balance, less roads bought, plus this ride's earnings. */
/** What watchers and this screen show of the Gels: null when everything is open. */
export const liveGels = computed<LiveGels | null>(() => {
  const v = exploration.value;
  if (!v || v.openAll) return null;
  const a = rideGels.value.award;
  return { balance: gelBalance.value, award: a ? { total: a.total, at: a.at, firsts: a.firsts.map((f) => f.name) } : null };
});
export const gelBalance = computed(() => {
  const v = exploration.value;
  return v ? Math.max(0, v.balance + rideGels.value.earned) : 0;
});
/** The road just unlocked, for the ride screen to say so. */
export const unlockedRoad = signal<{ name: string; price: number; at: number } | null>(null);

function keepExploration(v: ExplorationView): void {
  exploration.value = v;
  localStorage.setItem(EXPLORE_KEY, JSON.stringify(v));
}

export const roadOpen = (road: string): boolean => {
  const w = worldOfRoad(road);
  return !exploration.value || (!!w && isRoadOpen(w, exploration.value, road));
};
const roadName = (road: string): string => {
  const w = worldOfRoad(road);
  return w ? roadById(w, road).name : road;
};

/** A free ride can start from a shop with an open road out of its junction (its lane is always open). */
export const shopReachable = (shop: Shop): boolean => {
  const w = worldById(shop.world)!;
  return exits(w, shop.near).some((l) => !roadById(w, l.road).shop && roadOpen(l.road));
};

/** Why a route can't be ridden yet: roads still locked, or the rider's own route. Null when it can. */
export function routeLock(id: string): { roads: string[] } | { own: true } | null {
  const v = exploration.value;
  if (!v) return null;
  const r = routes.value.find((x) => x.id === id);
  if (r && r.source !== 'synthetic') return ownRoutesOpen(v) ? null : { own: true };
  const w = worldOfRoute(id);
  const roads = w ? missingRoads(w, v, id) : [];
  return roads.length ? { roads } : null;
}

let sendingUnlocks = false;
/** Send roads bought while offline, then fetch where things stand. */
export async function refreshExploration(): Promise<void> {
  if (sendingUnlocks) return;
  sendingUnlocks = true;
  try {
    const next = () => (stored<string[]>(UNSENT_KEY) ?? [])[0];
    let v: ExplorationView;
    do {
      for (let road = next(); road; road = next()) {
        // Asked first: the ride may reach the server while it's refusing, and then it's worth another go.
        const unsaved = await rideUnsaved();
        if (!(await api.unlockRoad(road))) {
          // Bought with Gels from a ride that isn't saved yet: send it again once it is.
          if (unsaved) break;
          log(`${road} could not be unlocked: not enough left`);
        }
        localStorage.setItem(UNSENT_KEY, JSON.stringify((stored<string[]>(UNSENT_KEY) ?? []).filter((r) => r !== road)));
      }
      v = await api.exploration();
    } while (next() && !(await rideUnsaved())); // bought another meanwhile: this answer is already old
    keepExploration(withUnsent(v));
  } catch {
    /* offline: the last known, sent next time */
  } finally {
    sendingUnlocks = false;
  }
}

/**
 * A ride is under way, being saved, waiting to be recovered or not yet on the server: its Gels aren't
 * counted there yet. What's kept on the device covers the moment between a ride's end and its summary,
 * and the app being closed or reloaded before the ride was sent.
 */
async function rideUnsaved(): Promise<boolean> {
  const e = ride.value;
  return (!!e && e.state !== 'finished') || (!!finished.value && finished.value.upload !== 'ok') || (await ridesKept());
}

/** The server's view with roads bought here but not yet accepted there taken off, as they were when bought. */
function withUnsent(v: ExplorationView): ExplorationView {
  let out = { ...v, done: v.done ?? [] };
  for (const road of stored<string[]>(UNSENT_KEY) ?? []) {
    if (out.unlocked.includes(road)) continue;
    const price = roadPrice(worldOfRoad(road) ?? homeWorld(), road, out.unlocked.length);
    // The balance can go below nothing for now: the ride paying for it is added in rideGels.
    out = { ...out, unlocked: [...out.unlocked, road], spent: out.spent + price, balance: out.balance - price };
  }
  return out;
}

/** A road was bought on the ride. A test ride's unlocks last only as long as the ride. */
export function roadBought(u: Unlock, test: boolean): void {
  const name = roadName(u.road);
  unlockedRoad.value = { name, price: test ? 0 : u.price, at: Date.now() };
  log(`unlocked ${name}${test ? ' for this test ride' : ` for ${fmtCurrency(u.price)}`}`);
  const v = exploration.value;
  if (test || !v) return;
  keepExploration({ ...v, unlocked: [...v.unlocked, u.road], spent: v.spent + u.price, balance: v.balance - u.price });
  localStorage.setItem(UNSENT_KEY, JSON.stringify([...(stored<string[]>(UNSENT_KEY) ?? []), u.road]));
  void refreshExploration();
}

/**
 * Buy roads off the map, outside a ride: one at a time, cheapest price first as each makes the
 * next dearer. Needs the server (it holds the balance). Says what went wrong, or null.
 */
export async function buyRoads(roads: string[]): Promise<string | null> {
  if (!exploration.value) return 'Not connected to the server.';
  try {
    for (const road of roads) {
      if (!roadOpen(road) && !(await api.unlockRoad(road))) {
        return `Not enough ${CURRENCY.many} for ${roadName(road)}${(await rideUnsaved()) ? ' until the last ride is saved' : ''}.`;
      }
      log(`unlocked ${roadName(road)} from the map`);
    }
    return null;
  } catch {
    return 'Not connected to the server: try again when it is.';
  } finally {
    await refreshExploration();
  }
}

/** Lock everything again, or open it all. */
export async function setOpenAll(on: boolean): Promise<void> {
  keepExploration(await api.setOpenAll(on));
}

/** The rider's career level, for what the bike shops have unlocked (the last known while offline). */
const LEVEL_KEY = riderKey('level');
export const careerLevel = signal(Math.max(1, Math.floor(Number(localStorage.getItem(LEVEL_KEY))) || 1));
export async function refreshLevel(): Promise<void> {
  try {
    careerLevel.value = (await api.career()).level.n;
    localStorage.setItem(LEVEL_KEY, String(careerLevel.value));
  } catch {
    /* offline */
  }
}
