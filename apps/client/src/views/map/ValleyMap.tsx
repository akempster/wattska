import type { ReadonlySignal } from '@preact/signals';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { homeWorld, CURRENCY, ExploredGrid, fmtCurrency, isFreeRide, isRoadOpen, lockableRoads, roadById, roadPrice, pathPose, riddenIn, routePath, worldById, WorldNav, worldOfRoad, worldOfRoute, type RideSnapshot, type Route, type World, type WorldPlace } from '@neutron/core';
import { buyRoads, exploration, gelBalance, mapOpen, refreshExploration, snap } from '../../store.ts';
import { DistanceFollower } from '../follow.ts';
import { aheadLine, drawMap, fitWorld, followRider, legsLine, mapWorld, MistLayer, riddenPath, toScreen, type MapLayers, type MapView } from './draw.ts';

/** Mist over what saved rides haven't reached. None with everything unlocked. */
function savedMist(world: World): MistLayer | null {
  const v = exploration.value;
  return v && !v.openAll ? new MistLayer(new ExploredGrid(world, v.ridden, v.done)) : null;
}

/** Prices to write on the closed roads, from what's saved. */
function usePrices(w: World): ReadonlyMap<string, string> | null {
  const v = exploration.value;
  return useMemo(() => {
    return v ? new Map(lockableRoads(w).filter((r) => !isRoadOpen(w, v, r)).map((r) => [r, `🔒 ${roadPrice(w, r, v.unlocked.length)}`])) : null;
  }, [w, v]);
}

/** The small map shows this much road from side to side (m), and the way ahead up to this far. */
const MINI_ACROSS_M = 1500;
const MINI_AHEAD_M = 2500;
/** Redraws a second while riding: smooth enough, and light on a phone that's also drawing in 3D. */
const FPS = 20;

/** Match the canvas to its size on screen. */
function sized(cv: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number; dpr: number } | null {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = cv.clientWidth;
  const h = cv.clientHeight;
  if (!w || !h) return null;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  return { ctx: cv.getContext('2d')!, w, h, dpr };
}

/** A map that follows a ride: `view` picks what's shown, given where the rider is. */
function RideCanvas({
  world,
  route,
  source,
  view,
  aheadM,
  layers,
  cls,
}: {
  world: World;
  route: Route;
  source: ReadonlySignal<RideSnapshot | null>;
  view: (world: World, rider: { x: number; z: number; heading: number }, w: number, h: number) => MapView;
  aheadM: number;
  layers?: MapLayers;
  cls: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const now = useRef({ route, layers, path: routePath(route) });
  if (now.current.route !== route) now.current = { route, layers, path: routePath(route) };
  now.current.layers = layers;
  useEffect(() => {
    let raf = 0;
    let last = 0;
    let heading: number | null = null;
    const m = mapWorld(world);
    const follow = new DistanceFollower(source.peek()?.distanceM ?? 0);
    const mist = savedMist(world);
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw);
      if (t - last < 1000 / FPS - 4) return;
      const dt = Math.min(0.5, (t - last) / 1000);
      last = t;
      const c = ref.current && sized(ref.current);
      if (!c) return;
      const { route, path, layers } = now.current;
      const d = follow.update(source.peek(), route);
      const p = pathPose(route, path, d);
      mist?.grid.rideTo(d, (at) => pathPose(route, path, at));
      // Turn the map gently, the short way round.
      const by: number = heading == null ? 0 : Math.atan2(Math.sin(p.heading - heading), Math.cos(p.heading - heading));
      heading = heading == null ? p.heading : heading + by * (1 - Math.exp(-dt * 4));
      drawMap(c.ctx, c.w, c.h, c.dpr, m, view(world, { ...p, heading }, c.w, c.h), { ...layers, mist, locked: source.peek()?.nav?.locked, ahead: aheadLine(route, path, d, aheadM), rider: p });
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [world, source, view, aheadM]);
  return <canvas ref={ref} class={cls} />;
}

const miniView = (_: World, p: { x: number; z: number; heading: number }, w: number, h: number) => followRider(p, w, h, MINI_ACROSS_M);
const wholeView = (world: World, _: unknown, w: number, h: number) => fitWorld(mapWorld(world).bounds, w, h, 66);

/** The roads round the rider and the way ahead, the way they're heading up. Tap for the whole valley. */
export function MiniMap({ route, source = snap }: { route: Route | null; source?: ReadonlySignal<RideSnapshot | null> }) {
  const world = worldById(route?.world);
  if (!route || !world) return null;
  return (
    <button class="mini-map" onClick={() => (mapOpen.value = true)} aria-label="Open the map of the valley" title="Open the map">
      <RideCanvas world={world} route={route} source={source} view={miniView} aheadM={MINI_AHEAD_M} cls="map-canvas" />
    </button>
  );
}

const km = (m: number) => (m / 1000).toFixed(m < 10_000 ? 1 : 0);

function RiddenNote({ world }: { world: World }) {
  const all = exploration.value?.ridden;
  if (!all) return null;
  const r = riddenIn(world, all);
  const pct = (100 * r.riddenM) / r.totalM;
  return (
    <span>
      <i class="key ridden" /> Ridden {pct > 0 && pct < 1 ? '<1' : Math.floor(pct)}% ({km(r.riddenM)} of {km(r.totalM)} km)
    </span>
  );
}

const ShopNote = () => (
  <span>
    <i class="key shop-key" /> Bike shop
  </span>
);

function useRidden(world: World) {
  useEffect(() => {
    void refreshExploration();
  }, []);
  const r = exploration.value?.ridden;
  return useMemo(() => (r ? riddenPath(world, r) : null), [world, r]);
}

/** The whole valley over the ride screen: where you are, the way ahead and the roads you've ridden. */
export function FullMap({ route, source = snap }: { route: Route | null; source?: ReadonlySignal<RideSnapshot | null> }) {
  const world = worldById(route?.world);
  if (!mapOpen.value || !route || !world) return null;
  return <OpenMap world={world} route={route} source={source} />;
}

function OpenMap({ world, route, source }: { world: World; route: Route; source: ReadonlySignal<RideSnapshot | null> }) {
  const done = useRidden(world);
  const prices = usePrices(world);
  const course = useMemo(() => {
    const c = world.courses.find((x) => x.id === route.id);
    return c ? legsLine(world, c.legs) : null;
  }, [world, route.id]);
  const close = () => (mapOpen.value = false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      close();
    };
  }, []);
  return (
    <div class="map-full" role="dialog" aria-label="Map of the valley" onClick={close}>
      <RideCanvas world={world} route={route} source={source} view={wholeView} aheadM={MINI_AHEAD_M} layers={{ ridden: done, course, prices, names: true }} cls="map-canvas" />
      <div class="map-key">
        <span>
          <i class="key ahead" /> Way ahead
        </span>
        {course && (
          <span>
            <i class="key course" /> Your course
          </span>
        )}
        <ShopNote />
        <RiddenNote world={world} />
      </div>
      <button class="map-close" onClick={close}>
        Close
      </button>
    </div>
  );
}

/** On the start screen: the chosen course, or where a free ride will start from. */
export function CourseMap({ routeId, place }: { routeId: string; place: WorldPlace }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const shownView = useRef<MapView | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const world = worldOfRoute(routeId) ?? homeWorld();
  const done = useRidden(world);
  const prices = usePrices(world);
  const free = isFreeRide(routeId);
  const legs = world.courses.find((c) => c.id === routeId)?.legs;
  const shown = !!legs || free;
  useEffect(() => {
    const cv = ref.current;
    if (!cv || !shown) return;
    const m = mapWorld(world);
    let start: MapLayers['start'] = null;
    if (free) {
      const r = WorldNav.free(place).route();
      start = pathPose(r, routePath(r), 0);
    }
    const course = legs ? legsLine(world, legs) : null;
    const mist = savedMist(world);
    const v = exploration.value;
    const locked = v ? world.roads.filter((r) => !isRoadOpen(world, v, r.id)).map((r) => r.id) : [];
    const draw = () => {
      const c = sized(cv);
      if (!c) return;
      shownView.current = fitWorld(m.bounds, c.w, c.h, 26);
      drawMap(c.ctx, c.w, c.h, c.dpr, m, shownView.current, { ridden: done, course, start, mist, locked, prices, names: true });
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(cv);
    return () => watch.disconnect();
  }, [routeId, done, prices, free ? `${place.leg.road}${place.leg.reverse}${place.alongM}` : '']);
  // Tapping a price tag offers to buy that road.
  const tap = (e: MouseEvent) => {
    const v = shownView.current;
    if (!v || !prices) return;
    const box = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    let best: string | null = null;
    let bestD = 28; // px: a fingertip round the tag
    for (const id of prices.keys()) {
      const pts = roadById(world, id).pts;
      const p = toScreen(v, pts[Math.floor(pts.length / 2)]!);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD) [best, bestD] = [id, d];
    }
    setPicked(best);
  };
  if (!shown) return null;
  return (
    <figure class="course-map">
      {picked && prices?.has(picked) && <BuyRoad road={picked} close={() => setPicked(null)} />}
      <canvas ref={ref} class="map-canvas" onClick={tap} role="img" aria-label={free ? 'Map of the valley, with where the free ride starts' : 'Map of the valley, with this course marked'} />
      <figcaption class="map-key">
        {free ? (
          <span>
            <i class="key ahead" /> Start
          </span>
        ) : (
          <span>
            <i class="key course" /> This course
          </span>
        )}
        <ShopNote />
        <RiddenNote world={world} />
      </figcaption>
    </figure>
  );
}

/** Buy one road off the map, after a tap on its price. */
function BuyRoad({ road, close }: { road: string; close: () => void }) {
  const v = exploration.value;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!v) return null;
  const w = worldOfRoad(road) ?? homeWorld();
  const price = roadPrice(w, road, v.unlocked.length);
  const afford = price <= gelBalance.value;
  const buy = async () => {
    setBusy(true);
    const why = await buyRoads([road]);
    setBusy(false);
    if (why) setErr(why);
    else close();
  };
  return (
    <div class="lock-note">
      🔒 <b>{roadById(w, road).name}</b>: {fmtCurrency(price)}. You have {gelBalance.value}.
      {err && <div class="hint">{err}</div>}
      <div class="btns">
        <button class="primary" disabled={!afford || busy} onClick={buy}>
          {afford ? `Unlock for ${fmtCurrency(price)}` : `Not enough ${CURRENCY.many}`}
        </button>
        <button onClick={close}>Cancel</button>
      </div>
    </div>
  );
}
