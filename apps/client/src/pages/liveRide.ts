/** Follow a ride happening on another device, through the server's live relay. */
import { extrapolateSnapshot, type LiveFrame, navRoute, type RideSnapshot, type Route, type Workout } from '@wattska/core';
import { useSignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { riderUrl } from '../api.ts';
import { loadRoute, loadWorkout } from '../store.ts';
import { SenderClock } from './senderClock.ts';

/** After this long without a frame the bike has gone quiet. */
export const STALE_MS = 5000;

export function useLiveRide() {
  /** The latest frame, when it got here and when it was taken, both by this device's clock. */
  const frame = useSignal<{ f: LiveFrame; at: number; taken: number } | null>(null);
  const view = useSignal<RideSnapshot | null>(null);
  const standing = useSignal(false);
  const route = useSignal<Route | null>(null);
  const workout = useSignal<Workout | null>(null);
  const link = useSignal<'connecting' | 'open' | 'error'>('connecting');
  const ended = useSignal(false);
  const now = useSignal(Date.now());

  // Follow the relay. EventSource reconnects by itself after a drop.
  useEffect(() => {
    const clock = new SenderClock();
    const es = new EventSource(riderUrl('/api/live/stream'));
    es.onopen = () => (link.value = 'open');
    es.onerror = () => (link.value = 'error');
    es.addEventListener('frame', (e) => {
      try {
        const f = JSON.parse((e as MessageEvent<string>).data) as LiveFrame;
        const at = Date.now();
        frame.value = { f, at, taken: clock.placed(f.snap.t, at) };
        ended.value = false;
      } catch {
        /* ignore a bad frame */
      }
    });
    es.addEventListener('end', () => {
      frame.value = null;
      ended.value = true;
    });
    return () => es.close();
  }, []);

  // Between frames, move the rider on at their last speed, from when the frame was taken.
  useEffect(() => {
    const id = setInterval(() => {
      const t = Date.now();
      now.value = t;
      const fr = frame.value;
      if (!fr) {
        view.value = null;
        return;
      }
      const s = t - fr.at < STALE_MS ? extrapolateSnapshot(fr.f.snap, t - fr.taken, route.value?.loop ?? true) : fr.f.snap;
      view.value = { ...s, t };
      standing.value = !!fr.f.standUp;
    }, 100);
    return () => clearInterval(id);
  }, []);

  const f = frame.value?.f ?? null;
  // In a connected world the ride road is rebuilt from the legs the rider has taken.
  const nav = f?.snap.nav ?? null;
  const navKey = nav ? `${nav.courseId}|${nav.legs.map((l) => `${l.reverse ? '-' : '+'}${l.road}:${l.fromM ?? ''}:${l.toM ?? ''}`).join(',')}` : '';
  const navRoad = useMemo(() => (nav ? navRoute(nav) : null), [navKey]);
  // A new object comes with every frame: keep the same one while nothing about it changes.
  const lookKey = JSON.stringify(f?.look ?? null);
  const look = useMemo(() => f?.look, [lookKey]);
  const routeId = nav ? undefined : f?.snap.routeId;
  const workoutId = f?.snap.workout?.id;
  useEffect(() => {
    route.value = null;
    if (routeId) void loadRoute(routeId).then((r) => (route.value = r)).catch(() => {});
  }, [routeId]);
  useEffect(() => {
    workout.value = null;
    if (workoutId) void loadWorkout(workoutId).then((w) => (workout.value = w)).catch(() => {});
  }, [workoutId]);

  return { f, frame, view, standing, route: navRoad ?? route.value, look, workout: workout.value, link, ended, now };
}
