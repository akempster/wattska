import { riderUrl } from '../api.ts';
import { signal, useSignal } from '@preact/signals';
import { useEffect, useMemo } from 'preact/hooks';
import { extrapolateSnapshot, navRoute, type LiveFrame, type ViewId, type RideSnapshot, type Route, type Workout } from '@neutron/core';
import { loadRoute, loadWorkout, ride } from '../store.ts';
import { RideScene, ViewToggle } from './RidePage.tsx';

/** True while a watched ride fills the screen, so the app hides its nav bar. */
export const watchingLive = signal(false);

/** Each watch screen picks its own view (a desktop can show 3D while the phone shows 2D). */
const watchView = signal<ViewId>(localStorage.getItem('neutron.watchView') === 'chase' ? 'chase' : 'profile');

/** After this long without a frame the screen says the bike has gone quiet. */
const STALE_MS = 5000;

/**
 * Watch a ride happening on another device (usually the phone on the bike).
 * It follows the server's live relay, needs no Bluetooth, and has no ride
 * controls. Open #watch on a laptop, desktop or TV browser.
 */
export function WatchPage() {
  const frame = useSignal<{ f: LiveFrame; at: number } | null>(null);
  const view = useSignal<RideSnapshot | null>(null);
  const standing = useSignal(false);
  const route = useSignal<Route | null>(null);
  const workout = useSignal<Workout | null>(null);
  const link = useSignal<'connecting' | 'open' | 'error'>('connecting');
  const ended = useSignal(false);
  const now = useSignal(Date.now());

  // Follow the relay. EventSource reconnects by itself after a drop.
  useEffect(() => {
    const es = new EventSource(riderUrl('/api/live/stream'));
    es.onopen = () => (link.value = 'open');
    es.onerror = () => (link.value = 'error');
    es.addEventListener('frame', (e) => {
      try {
        frame.value = { f: JSON.parse((e as MessageEvent<string>).data) as LiveFrame, at: Date.now() };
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

  // Between frames, move the rider on at their last speed. The snapshot's own
  // clock is the sender's, so time is re-based on when the frame arrived here.
  useEffect(() => {
    const id = setInterval(() => {
      const t = Date.now();
      now.value = t;
      const fr = frame.value;
      if (!fr) {
        view.value = null;
        return;
      }
      const dt = t - fr.at;
      const s = dt < STALE_MS ? extrapolateSnapshot(fr.f.snap, dt, route.value?.loop ?? true) : fr.f.snap;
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

  // Keep this screen awake while a ride is on it.
  const live = !!f && !ride.value;
  useEffect(() => {
    watchingLive.value = live;
    return () => (watchingLive.value = false);
  }, [live]);
  useEffect(() => {
    if (!live || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const take = () =>
      navigator.wakeLock
        .request('screen')
        .then((l) => (gone ? void l.release() : (lock = l)))
        .catch(() => {});
    const onVis = () => document.visibilityState === 'visible' && void take();
    void take();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', onVis);
      void lock?.release();
    };
  }, [live]);

  if (ride.value)
    return (
      <section class="watch-idle">
        <h2>Watch</h2>
        <p>This device is riding. Open this page on another screen to watch: {location.origin}/#watch</p>
      </section>
    );

  if (!f)
    return (
      <section class="watch-idle">
        <h2>Watch</h2>
        <p>{ended.value ? 'The ride has ended.' : 'Waiting for a ride.'} Start riding on the bike and it will appear here.</p>
        <p class="hint">
          {link.value === 'open' ? 'Connected to the server.' : link.value === 'error' ? 'Can’t reach the server; retrying…' : 'Connecting…'}
        </p>
      </section>
    );

  const quietS = Math.floor((now.value - frame.value!.at) / 1000);
  return (
    <div class="ride watch">
      <RideScene
        view={watchView.value}
        s={view.value}
        route={navRoad ?? route.value}
        ftpW={f.ftpW}
        hud={f.hud}
        look={look}
        gels={f.gels ?? null}
        note={f.note ?? null}
        workout={workout.value}
        standUp={f.standUp}
        standUpScore={f.standUpScore}
        controls={false}
        source={view}
        standing={standing}
      />
      <div class="watch-bar">
        <span class="pill">Watching</span>
        <ViewToggle
          view={watchView.value}
          set={(v) => {
            watchView.value = v;
            localStorage.setItem('neutron.watchView', v);
          }}
        />
        {f.snap.state === 'ready' && <span class="pill">On the start line</span>}
        {f.snap.state === 'paused' && <span class="pill">Paused</span>}
        <button
          class="small"
          onClick={() => (document.fullscreenElement ? void document.exitFullscreen() : void document.documentElement.requestFullscreen().catch(() => {}))}
          aria-label="Toggle full screen"
        >
          ⛶
        </button>
        <a class="small" href="#ride">
          Exit
        </a>
      </div>
      {quietS * 1000 >= STALE_MS && <div class="toast">No update from the bike for {quietS} s</div>}
    </div>
  );
}
