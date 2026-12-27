import type { ReadonlySignal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { DEFAULT_LANE, ExploredGrid, type GhostState, LANES, type RiderLook, type Route, type RideSnapshot, worldById } from '@neutron/core';
import { exploration, log, rideGels, myLook, reloadApp, ride, setViewDescriber, snap, standUpPrompt } from '../store.ts';
import { drawStrip, markerDistances, ProfileView } from './ProfileView.tsx';
import type { ChaseScene } from './chase/scene.ts';
import { describeLevel, qualityPref, type QualityPref } from './chase/quality.ts';
import { describePhone, heatName, readPhone } from './chase/phone.ts';
import { tracer } from '@neutron/devices';
import { GhostSmoother } from './ghostSmoothing.ts';
import { DistanceFollower } from './follow.ts';

const BADGE_KEY = 'neutron.quality-badge';

/** The route strip over the view's bottom edge, sharp at the screen's own resolution. */
export function paintStrip(strip: HTMLCanvasElement, route: Route, d: number, ghosts: GhostState[], source: ReadonlySignal<RideSnapshot | null>, colour?: string): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = strip.clientWidth;
  const h = strip.clientHeight;
  if (!w || !h) return; // not shown
  if (strip.width !== Math.round(w * dpr) || strip.height !== Math.round(h * dpr)) {
    strip.width = Math.round(w * dpr);
    strip.height = Math.round(h * dpr);
  }
  const ctx = strip.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawStrip(ctx, w, 0, h, route, d, ghosts, markerDistances(source), colour);
}

/** What the 3D view is drawn at, and how fast. Tap to fold it away (remembered). */
export function QualityBadge({ text, note }: { text: string; note?: string }) {
  const [badge, setBadge] = useState(() => localStorage.getItem(BADGE_KEY) !== 'off');
  return (
    <button
      class={`chase-q${badge ? '' : ' folded'}`}
      title={badge ? '3D quality and frame rate (tap to hide)' : 'Show 3D quality'}
      onClick={() => {
        localStorage.setItem(BADGE_KEY, badge ? 'off' : 'on');
        setBadge(!badge);
      }}
    >
      {[note, badge ? text : note ? '' : '·'].filter(Boolean).join(' · ')}
    </button>
  );
}

/**
 * View B: low-poly 3D chase cam. Three.js is only downloaded when this view
 * is used. If WebGL isn't available it falls back to the profile racer.
 */
export function ChaseView({
  route,
  source = snap,
  standing,
  look = myLook.value,
  quality: fixed,
  onCanvas,
  onFailed,
  note,
}: {
  route: Route;
  source?: ReadonlySignal<RideSnapshot | null>;
  standing?: ReadonlySignal<boolean>;
  look?: RiderLook;
  /** Draw at this level, whatever this device is set to. */
  quality?: QualityPref;
  /** Told the canvas once the view is being drawn on it, and null when it stops. */
  onCanvas?: (canvas: HTMLCanvasElement | null) => void;
  /** Told if the 3D view can't start. */
  onFailed?: () => void;
  /** Shown with the quality, even when that's hidden. */
  note?: string;
}) {
  const glRef = useRef<HTMLCanvasElement>(null);
  const stripRef = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  /** Why the 3D view couldn't start, shown over the profile view. */
  const [why, setWhy] = useState<{ msg: string; stale: boolean } | null>(null);
  const [quality, setQuality] = useState<{ name: string; dpr: number; auto: boolean; fps: number } | null>(null);
  // In a connected world the ride road changes at junctions; the world itself doesn't, so the scene is kept.
  const routeRef = useRef(route);
  routeRef.current = route;
  const lookRef = useRef(look);
  lookRef.current = look;
  const worldKey = route.world ?? route.id;
  /** A screen that's never asked the server gets its mist once it hears back. */
  const knowsExplored = !!exploration.value;

  useEffect(() => {
    let raf = 0;
    let scene: ChaseScene | null = null;
    let stats = 0;
    let gone = false;
    setState('loading');
    let loaded = false;
    const fine = (fixed ?? qualityPref()) === 'tour' ? import('./chase/fine/index.ts') : null;
    Promise.all([import('./chase/scene.ts'), fine])
      .then(([m, fine]) => {
        loaded = true;
        if (gone) return;
        const t0 = performance.now();
        // Mist over what saved rides haven't reached; this ride clears more as it goes.
        const seen = exploration.peek();
        const world = worldById(route.world);
        const explored = seen && !seen.openAll && world ? new ExploredGrid(world, seen.ridden, seen.done) : null;
        scene = new m.ChaseScene(glRef.current!, route, { look: lookRef.current, explored, quality: fixed, fine: fine?.Fine });
        let shownLook = lookRef.current;
        // A course done for the first time on this ride clears its mist straight away.
        let shownAward = rideGels.peek().award;
        log(`3D view: built ${route.name} in ${Math.round(performance.now() - t0)} ms`);
        const sc = scene;
        {
          const l = describeLevel(sc.qualityLevel);
          const h = sc.hints;
          const msg = `3D quality ${sc.qualityAuto ? 'auto' : 'fixed'}, starting ${l.name} (${l.detail}) · ${h.coarse ? 'touch' : 'desktop'}, ${h.cores} cores${h.memoryGb ? `, ${h.memoryGb} GB` : ''}${h.gpu ? `, ${h.gpu}` : ''}`;
          log(msg);
          tracer.event('3d', msg);
          void readPhone().then((p) => {
            const phone = describePhone(p);
            if (gone) return;
            sc.heat(p.headroom);
            if (phone) tracer.event('3d', `Phone at start: ${phone}`);
          });
        }
        sc.onQuality = (q, fps) => {
          const l = describeLevel(q);
          const msg = `3D quality → ${l.name} (${l.detail}) at ${fps} fps`;
          log(msg);
          tracer.event('3d', msg);
        };
        // The badge twice a second; the trace gets the frame rate every 30 s, to tune the governor from a ride.
        let ticks = 0;
        let lastHeat: number | undefined;
        stats = window.setInterval(() => {
          setQuality({ name: describeLevel(sc.qualityLevel).name, dpr: sc.qualityLevel.maxDpr, auto: sc.qualityAuto, fps: sc.fps });
          if (++ticks % 60 === 0) {
            const at = `${sc.fps} fps at ${describeLevel(sc.qualityLevel).name}`;
            void Promise.all([readPhone(), sc.drawTime()]).then(([p, ms]) => {
              if (gone) return;
              sc.heat(p.headroom);
              const phone = describePhone(p);
              // How much of each frame the drawing takes: the headroom a steady 60 fps hides.
              const draw = ms == null ? '' : ` · draw ${ms.toFixed(1)} ms (${Math.round((ms * sc.fps) / 10)}% of a frame)`;
              tracer.event('3d', `${at}${draw}${phone ? ` · ${phone}` : ''}`);
              // A change in heat goes to the ride log too, so it shows without a trace.
              if (p.heat != null && p.heat !== lastHeat) {
                if (lastHeat != null || p.heat > 0) log(`Phone heat: ${heatName(p.heat)} (${at})`);
                lastHeat = p.heat;
              }
            });
          }
        }, 500);
        // Markers on a test ride note what the 3D view was doing.
        if (source === snap)
          setViewDescriber(() => `3D · ${describeLevel(sc.qualityLevel).name} ${sc.qualityLevel.maxDpr}×${sc.qualityAuto ? '' : ' fixed'} · ${sc.fps} fps`);
        setState('ready');
        onCanvas?.(glRef.current);
        const follow = new DistanceFollower(source.peek()?.distanceM ?? 0);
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
          if (lookRef.current !== shownLook) scene!.setLook((shownLook = lookRef.current));
          const ghosts = ghostSmoother.update(s, now);
          const shownD = follow.update(s, route);
          scene!.setLocked(s?.nav?.locked ?? []);
          const award = rideGels.peek().award;
          if (award && award !== shownAward) {
            shownAward = award;
            scene!.coursesDone(award.firsts.map((f) => f.course));
          }
          scene!.frame({
            d: shownD,
            dt: dt * (s?.warp ?? 1), // fast-forward runs the camera and legs faster too
            cadenceRpm: s?.cadenceRpm ?? 0,
            riding: s?.state === 'riding',
            standing: standing ? standing.peek() : !!standUpPrompt.peek(),
            ghosts: ghosts,
            lateralM: s?.lateralM ?? LANES[DEFAULT_LANE]!,
          });
          const strip = stripRef.current;
          if (strip) paintStrip(strip, route, shownD, ghosts, source, shownLook.jersey);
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
        onFailed?.();
      });
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      clearInterval(stats);
      if (source === snap) setViewDescriber(null);
      onCanvas?.(null);
      scene?.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt per world, not per ride road
  }, [worldKey, source, standing, knowsExplored]);

  if (state === 'failed')
    return (
      <>
        <ProfileView route={route} source={source} standing={standing} look={look} />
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
      {state === 'ready' && quality && <QualityBadge note={note} text={`${quality.name} ${quality.dpr}×${quality.auto ? '' : ' (fixed)'} · ${quality.fps} fps`} />}
    </div>
  );
}
