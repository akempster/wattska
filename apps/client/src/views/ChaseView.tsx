import type { ReadonlySignal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { DEFAULT_LANE, LANES, type Route, type RideSnapshot } from '@neutron/core';
import { log, reloadApp, ride, snap, standUpPrompt } from '../store.ts';
import { drawStrip, ProfileView } from './ProfileView.tsx';
import type { ChaseScene } from './chase/scene.ts';
import { GhostSmoother } from './ghostSmoothing.ts';

/**
 * View B: low-poly 3D chase cam. Three.js is only downloaded when this view
 * is used. If WebGL isn't available it falls back to the profile racer.
 */
export function ChaseView({
  route,
  source = snap,
  standing,
}: {
  route: Route;
  source?: ReadonlySignal<RideSnapshot | null>;
  standing?: ReadonlySignal<boolean>;
}) {
  const glRef = useRef<HTMLCanvasElement>(null);
  const stripRef = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  /** Why the 3D view couldn't start, shown over the profile view. */
  const [why, setWhy] = useState<{ msg: string; stale: boolean } | null>(null);
  // In a connected world the ride road changes at junctions; the world itself doesn't, so the scene is kept.
  const routeRef = useRef(route);
  routeRef.current = route;
  const worldKey = route.world ?? route.id;

  useEffect(() => {
    let raf = 0;
    let scene: ChaseScene | null = null;
    let gone = false;
    setState('loading');
    let loaded = false;
    import('./chase/scene.ts')
      .then((m) => {
        loaded = true;
        if (gone) return;
        const t0 = performance.now();
        scene = new m.ChaseScene(glRef.current!, route);
        log(`3D view: built ${route.name} in ${Math.round(performance.now() - t0)} ms`);
        setState('ready');
        let shownD = source.peek()?.distanceM ?? 0;
        let shownRoute = route;
        let last = performance.now();
        const ghostSmoother = new GhostSmoother();
        const draw = () => {
          raf = requestAnimationFrame(draw);
          const now = performance.now();
          const dt = Math.min(0.1, (now - last) / 1000);
          last = now;
          const s = source.peek();
          const route = routeRef.current;
          if (route !== shownRoute) {
            scene!.setRoute(route);
            shownRoute = route;
          }
          const ghosts = ghostSmoother.update(s, now);
          // Extrapolate between snapshots, then ease towards it, as the profile view does.
          let target = s ? s.distanceM + (s.state === 'riding' ? (s.speedMs * (Date.now() - s.t)) / 1000 : 0) : 0;
          if (!route.loop) target = Math.min(target, route.lengthM);
          shownD = Math.abs(target - shownD) > 200 ? target : shownD + (target - shownD) * 0.25;
          scene!.frame({
            d: shownD,
            dt,
            cadenceRpm: s?.cadenceRpm ?? 0,
            riding: s?.state === 'riding',
            standing: standing ? standing.peek() : !!standUpPrompt.peek(),
            ghosts: ghosts,
            lateralM: s?.lateralM ?? LANES[DEFAULT_LANE]!,
          });
          const strip = stripRef.current;
          if (strip) {
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            const w = strip.clientWidth;
            const h = strip.clientHeight;
            if (strip.width !== Math.round(w * dpr) || strip.height !== Math.round(h * dpr)) {
              strip.width = Math.round(w * dpr);
              strip.height = Math.round(h * dpr);
            }
            const ctx = strip.getContext('2d')!;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            drawStrip(ctx, w, 0, h, route, shownD, ghosts);
          }
        };
        raf = requestAnimationFrame(draw);
      })
      .catch((e) => {
        const msg = e instanceof Error ? e.message : String(e);
        log(`3D view failed, using the profile view: ${msg}`);
        if (gone) return;
        // Its code didn't load: almost always an app opened before the server was updated.
        setWhy({ msg, stale: !loaded });
        setState('failed');
      });
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      scene?.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt per world, not per ride road
  }, [worldKey, source, standing]);

  if (state === 'failed')
    return (
      <>
        <ProfileView route={route} source={source} standing={standing} />
        {why && (
          <div class="chase-failed" role="status">
            {why.stale ? (
              ride.value?.state === 'riding' || ride.value?.state === 'paused' ? (
                <>3D needs the updated app: reload it after this ride.</>
              ) : (
                <>
                  3D needs the updated app.{' '}
                  <button class="small" onClick={() => void reloadApp()}>
                    Reload
                  </button>
                </>
              )
            ) : (
              <>3D view couldn't start: {why.msg}</>
            )}
          </div>
        )}
      </>
    );
  return (
    <div class="profile-canvas chase-view">
      <canvas ref={glRef} class="chase-gl" />
      <canvas ref={stripRef} class="chase-strip" />
      {state === 'loading' && <div class="chase-loading">Building the 3D world…</div>}
    </div>
  );
}
