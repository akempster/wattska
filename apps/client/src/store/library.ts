/** Routes, workouts and ghosts: from the app itself or the server, cached for offline. */
import { signal } from '@preact/signals';
import { BUILTIN_WORKOUTS, endlessRoute, type Route, syntheticRoutes, type Workout } from '@neutron/core';
import { api, type GhostOffer } from '../api.ts';
import { kv } from '../idb.ts';
import { routes, workouts } from './state.ts';

/** A route to ride: an imported one never runs out (core endlessRoute). */
export const loadRoute = async (id: string): Promise<Route> => endlessRoute(await storedRoute(id));

async function storedRoute(id: string): Promise<Route> {
  const local = syntheticRoutes().find((r) => r.id === id);
  if (local) return local;
  const cached = await kv.get<Route>(`route:${id}`);
  try {
    const r = await api.getRoute(id);
    await kv.set(`route:${id}`, r);
    return r;
  } catch (e) {
    if (cached) return cached;
    throw e;
  }
}

export async function loadWorkout(id: string): Promise<Workout> {
  const b = BUILTIN_WORKOUTS.find((w) => w.id === id);
  if (b) return b;
  const cached = await kv.get<Workout>(`workout:${id}`);
  try {
    const w = await api.getWorkout(id);
    await kv.set(`workout:${id}`, w);
    return w;
  } catch (e) {
    if (cached) return cached;
    throw e;
  }
}

export async function refreshWorkouts(): Promise<void> {
  try {
    workouts.value = (await api.listWorkouts()).workouts;
  } catch {
    /* offline: built-ins only */
  }
}

/** Ghosts on offer for the route being set up (from the server). */
export const ghostOffers = signal<{ routeId: string; ghosts: GhostOffer[] } | null>(null);

export async function loadGhostOffers(routeId: string): Promise<GhostOffer[]> {
  if (ghostOffers.value?.routeId === routeId) return ghostOffers.value.ghosts;
  try {
    const { ghosts } = await api.ghosts(routeId);
    ghostOffers.value = { routeId, ghosts };
    return ghosts;
  } catch {
    return []; // offline: pace bot only
  }
}

export async function refreshRoutes(): Promise<void> {
  try {
    routes.value = (await api.listRoutes()).routes;
  } catch {
    /* offline: keep synthetic */
  }
}
