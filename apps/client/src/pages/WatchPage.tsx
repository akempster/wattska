import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { ViewId } from '@wattska/core';
import { ride } from '../store.ts';
import { STALE_MS, useLiveRide } from './liveRide.ts';
import { DernyToggle, RideScene, ViewToggle } from './RidePage.tsx';

/** True while a watched ride fills the screen, so the app hides its nav bar. */
export const watchingLive = signal(false);

/** Each watch screen picks its own view (a desktop can show 3D while the phone shows 2D). */
const watchView = signal<ViewId>(localStorage.getItem('neutron.watchView') === 'chase' ? 'chase' : 'profile');

/**
 * Watch a ride happening on another device (usually the phone on the bike).
 * It follows the server's live relay, needs no Bluetooth, and has no ride
 * controls. Open #watch on a laptop, desktop or TV browser.
 */
export function WatchPage() {
  const { f, frame, view, standing, route, look, workout, link, ended, now } = useLiveRide();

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
        route={route}
        ftpW={f.ftpW}
        hud={f.hud}
        look={look}
        gels={f.gels ?? null}
        note={f.note ?? null}
        segment={f.segment ?? null}
        workout={workout}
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
        <DernyToggle view={watchView.value} />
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
