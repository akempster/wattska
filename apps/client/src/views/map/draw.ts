/**
 * Drawing the world from above: its roads, water and places, what's been
 * ridden, a course, the way ahead and the rider. The same drawing serves the
 * small map on the ride screen and the full one.
 *
 * Everything is drawn in metres (x east, z south) under one transform, so
 * shapes are built once and reused at any scale and rotation.
 */
import { COAST_STEP, pathPose, roadById, worldWater, type Leg, type Ridden, type Route, type RoutePath, type World, type ExploredGrid, worldShops } from '@wattska/core';

export interface Pt {
  x: number;
  z: number;
}

/** What part of the world is shown: centre, pixels per metre, and how far it's turned (radians; 0 = north up). */
export interface MapView {
  x: number;
  z: number;
  scale: number;
  turn: number;
  /** Where on the canvas the centre goes (px). */
  at: { x: number; y: number };
}

export interface MapWorld {
  world: World;
  bounds: { x0: number; x1: number; z0: number; z1: number };
  roads: Map<string, Path2D>;
  sea: Path2D;
  river: Path2D;
  riverW: number;
  tarns: Path2D;
}

const COLOURS = {
  land: '#1c2f26',
  water: '#1d4a66',
  casing: '#0d1117',
  road: '#73837b',
  locked: '#8b97a3',
  mist: '#343e49',
  ridden: '#e6edf3',
  course: '#f0b429',
  ahead: '#4c9bff',
  rider: '#ff5a4f',
  text: '#e6edf3',
};

function line(pts: Pt[]): Path2D {
  const p = new Path2D();
  pts.forEach((q, i) => (i ? p.lineTo(q.x, q.z) : p.moveTo(q.x, q.z)));
  return p;
}

/** Further than any screen shows. */
const FAR_M = 100_000;

const built = new Map<string, MapWorld>();

/** A world's shapes, built the first time they're needed. */
export function mapWorld(world: World): MapWorld {
  const had = built.get(world.id);
  if (had) return had;
  const all = world.roads.flatMap((r) => r.pts);
  const water = worldWater(world);
  const sea = new Path2D();
  const tarns = new Path2D();
  if (water) {
    const last = water.coastZ.length - 1;
    // Past its ends the coast runs on straight, beyond the edge of any screen.
    sea.moveTo(-FAR_M, water.coastZ[0]!);
    water.coastZ.forEach((z, i) => sea.lineTo(water.coastX0 + i * COAST_STEP, z));
    sea.lineTo(FAR_M, water.coastZ[last]!);
    sea.lineTo(FAR_M, FAR_M);
    sea.lineTo(-FAR_M, FAR_M);
    sea.closePath();
    for (const t of water.tarns) {
      tarns.moveTo(t.x + t.r, t.z);
      tarns.arc(t.x, t.z, t.r, 0, Math.PI * 2);
    }
  }
  const m: MapWorld = {
    world,
    bounds: {
      x0: Math.min(...all.map((p) => p.x)),
      x1: Math.max(...all.map((p) => p.x)),
      z0: Math.min(...all.map((p) => p.z)),
      z1: Math.max(...all.map((p) => p.z)),
    },
    roads: new Map(world.roads.map((r) => [r.id, line(r.pts)])),
    sea,
    river: line(water?.river ?? []),
    riverW: water?.riverW ?? 0,
    tarns,
  };
  built.set(world.id, m);
  return m;
}

/** The whole world, north up, with `pad` pixels to spare round it. */
export function fitWorld(b: MapWorld['bounds'], w: number, h: number, pad: number): MapView {
  const scale = Math.max(1e-4, Math.min((w - 2 * pad) / (b.x1 - b.x0), (h - 2 * pad) / (b.z1 - b.z0)));
  return { x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2, scale, turn: 0, at: { x: w / 2, y: h / 2 } };
}

/** Round the rider, the way they're heading up, with more of the way ahead than behind. */
export function followRider(p: Pt & { heading: number }, w: number, h: number, acrossM: number): MapView {
  return { x: p.x, z: p.z, scale: w / acrossM, turn: -Math.PI / 2 - p.heading, at: { x: w / 2, y: h * 0.68 } };
}

/** Where a point of the world is on the canvas. */
export function toScreen(v: MapView, p: Pt): { x: number; y: number } {
  const c = Math.cos(v.turn);
  const s = Math.sin(v.turn);
  const dx = (p.x - v.x) * v.scale;
  const dz = (p.z - v.z) * v.scale;
  return { x: v.at.x + dx * c - dz * s, y: v.at.y + dx * s + dz * c };
}

/** The part of a road between two distances along it. */
export function roadPart(world: World, road: string, fromM: number, toM: number): Pt[] {
  const pts = roadById(world, road).pts;
  const out: Pt[] = [];
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const on = (d: number) => ({ x: a.x + ((b.x - a.x) * (d - s)) / len, z: a.z + ((b.z - a.z) * (d - s)) / len });
    if (s + len > fromM && s < toM) {
      if (!out.length) out.push(on(Math.max(s, fromM)));
      out.push(on(Math.min(s + len, toM)));
    }
    s += len;
  }
  return out;
}

/** Roads ridden, as one shape. */
export function riddenPath(world: World, r: Ridden): Path2D {
  const p = new Path2D();
  for (const [road, parts] of Object.entries(r.roads)) {
    if (!world.roads.some((x) => x.id === road)) continue; // a newer server's road
    for (const [a, b] of parts) p.addPath(line(roadPart(world, road, a, b)));
  }
  return p;
}

/** A course's road as points, in the direction ridden. */
export function legsLine(world: World, legs: readonly Leg[]): Pt[] {
  return legs.flatMap((l) => {
    const pts = roadById(world, l.road).pts;
    return l.reverse ? [...pts].reverse() : pts;
  });
}

/** The ride road from distance d on, as far as `aheadM`. */
export function aheadLine(route: Route, path: RoutePath, d: number, aheadM: number): Pt[] {
  const out: Pt[] = [pathPose(route, path, d)];
  const s = route.spacingM;
  const end = Math.min(route.lengthM, d + aheadM);
  for (let i = Math.floor(d / s) + 1; i * s <= end && i < path.x.length; i++) out.push({ x: path.x[i]!, z: path.z[i]! });
  return out;
}

/** How much the mist hides on the map: enough to look unexplored, with the closed roads still showing through. */
const MIST_ALPHA = 0.86;

/** The unexplored part of the world as a picture, one pixel per grid square, kept up to date as it clears. */
export class MistLayer {
  readonly grid: ExploredGrid;
  private readonly cv = document.createElement('canvas');
  private version = -1;

  constructor(grid: ExploredGrid) {
    this.grid = grid;
    this.cv.width = grid.w;
    this.cv.height = grid.h;
  }

  /** Draw it, in metres. */
  draw(ctx: CanvasRenderingContext2D): void {
    const g = this.grid;
    if (this.version !== g.version) {
      this.version = g.version;
      const c = this.cv.getContext('2d')!;
      const img = c.createImageData(g.w, g.h);
      const [r, gr, b] = [1, 3, 5].map((i) => parseInt(COLOURS.mist.slice(i, i + 2), 16));
      g.cells.forEach((v, i) => img.data.set([r!, gr!, b!, (255 - v) * MIST_ALPHA], i * 4));
      c.putImageData(img, 0, 0);
    }
    const w = g.w * g.cellM;
    const h = g.h * g.cellM;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.cv, g.x0, g.z0, w, h);
    // All round the grid, as far as any screen shows.
    const round = new Path2D();
    round.rect(-FAR_M, -FAR_M, 2 * FAR_M, 2 * FAR_M);
    round.rect(g.x0, g.z0, w, h);
    ctx.globalAlpha = MIST_ALPHA;
    ctx.fillStyle = COLOURS.mist;
    ctx.fill(round, 'evenodd');
    ctx.globalAlpha = 1;
  }
}

export interface MapLayers {
  /** Hides what hasn't been explored. */
  mist?: MistLayer | null;
  /** Roads closed to the rider. */
  locked?: readonly string[];
  /** What to write on closed roads, by road id. */
  prices?: ReadonlyMap<string, string> | null;
  ridden?: Path2D | null;
  /** A course, with arrows along it. */
  course?: Pt[] | null;
  ahead?: Pt[] | null;
  rider?: (Pt & { heading: number }) | null;
  /** Where a free ride will start. */
  start?: (Pt & { heading: number }) | null;
  /** Names of places. */
  names?: boolean;
}

/** Something written on the map: its middle and size, in pixels. */
export interface Label {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Tag extends Label {
  road: string;
}

const NAME_FONT = '600 13px system-ui, sans-serif';
const TAG_FONT = '600 12px system-ui, sans-serif';
/** Below this many pixels a metre, the village's gates and the shops sit on top of the place they belong to. */
const CLOSE_UP = 0.15;

type Box = Omit<Label, 'text'>;

/** How much of `a` is hidden by `b`, with a little air between them (px²). */
function overlap(a: Box, b: Box): number {
  const x = (a.w + b.w) / 2 + 3 - Math.abs(a.x - b.x);
  const y = (a.h + b.h) / 2 + 2 - Math.abs(a.y - b.y);
  return x > 0 && y > 0 ? x * y : 0;
}

/** The best place for something, keeping clear of what's there and on the screen. `tries` go from the cheapest up; `extra` adds to a place's cost. */
function bestPlace<T extends Box>(tries: (T & { cost: number })[], taken: readonly Box[], w: number, h: number, extra: (t: T) => number = () => 0): T {
  let best = tries[0]!;
  let least = Infinity;
  for (const t of tries) {
    if (t.cost >= least) break;
    const off = Math.max(0, t.w / 2 - t.x, t.x + t.w / 2 - w) * t.h + Math.max(0, t.h / 2 - t.y, t.y + t.h / 2 - h) * t.w;
    let cost = t.cost + 10 * (off + taken.reduce((sum, b) => sum + overlap(t, b), 0));
    if (cost < least) cost += extra(t); // slow to work out, so only when it matters
    if (cost < least) [best, least] = [t, cost];
  }
  return best;
}

/**
 * Where the place names and price tags go. Names go beside their place; then
 * each tag goes on its road, as near the middle as it can without covering a
 * name, a shop or another tag, or just beside the road where it's too crowded.
 */
export function placeLabels(
  ctx: Pick<CanvasRenderingContext2D, 'font' | 'measureText'>,
  w: number,
  h: number,
  world: World,
  v: MapView,
  layers: Pick<MapLayers, 'names' | 'prices'>,
): { names: (Label & { dot: { x: number; y: number } })[]; tags: Tag[] } {
  const shops = worldShops(world);
  const taken: Box[] = shops.map((s) => ({ ...toScreen(v, s), w: 17, h: 17 }));
  const names: (Label & { dot: { x: number; y: number } })[] = [];
  if (layers.names) {
    const shopIds = new Set(shops.map((s) => s.id));
    const shown = world.nodes.filter((n) => v.scale >= CLOSE_UP || !(n.gateTo || shopIds.has(n.id)));
    const dots = shown.map((n) => toScreen(v, n));
    taken.push(...dots.map((p) => ({ ...p, w: 8, h: 8 })));
    const mid = toScreen(v, world.nodes[0]!);
    ctx.font = NAME_FONT;
    shown.forEach((n, i) => {
      const dot = dots[i]!;
      const text = n.name ?? n.id;
      const wide = ctx.measureText(text).width;
      const size = { text, dot, w: wide, h: 16 };
      // On the side away from the middle, if there's room.
      const out = dot.x >= mid.x ? 1 : -1;
      const beside = (side: number, gap: number, cost: number) => ({ ...size, x: dot.x + side * (gap + wide / 2), y: dot.y, cost });
      const label = bestPlace(
        [
          beside(out, 9, 0),
          beside(out, 14, 1),
          beside(-out, 9, 2),
          beside(-out, 14, 3),
          { ...size, x: dot.x, y: dot.y + 20, cost: 4 },
          { ...size, x: dot.x, y: dot.y - 20, cost: 5 },
        ],
        taken,
        w,
        h,
      );
      names.push(label);
      taken.push(label);
    });
  }
  const tags: Tag[] = [];
  if (layers.prices) {
    ctx.font = TAG_FONT;
    // The roads as a few dozen points each, to tell which one a spot is nearest.
    const lines = new Map(world.roads.map((r) => [r.id, r.pts.filter((_, i) => i % Math.max(1, Math.floor(r.pts.length / 40)) === 0).map((p) => toScreen(v, p))]));
    // Beside another road it would look like that road's price.
    const besideOther = (p: Tag) => {
      let road = '';
      let least = Infinity;
      for (const [id, pts] of lines)
        for (const q of pts) {
          const d = (p.x - q.x) ** 2 + (p.y - q.y) ** 2;
          if (d < least) {
            least = d;
            road = id;
          }
        }
      return road === p.road || least < 1 ? 0 : 400;
    };
    const tries = [...layers.prices].map(([road, text]) => {
      const size = { road, text, w: ctx.measureText(text).width + 12, h: 20 };
      const pts = roadById(world, road).pts.map((p) => toScreen(v, p));
      const middle = Math.floor(pts.length / 2);
      const step = Math.max(1, Math.floor(pts.length / 40));
      const out: (Tag & { cost: number })[] = [];
      for (let i = middle % step; i < pts.length; i += step) {
        const p = pts[i]!;
        const along = Math.hypot(p.x - pts[middle]!.x, p.y - pts[middle]!.y);
        out.push({ ...size, ...p, cost: along });
        for (const off of [16, 24, 32, 44])
          for (const [dx, dy] of [[0, -1], [0, 1], [-1.6, 0], [1.6, 0]] as const) out.push({ ...size, x: p.x + dx * off, y: p.y + dy * off, cost: along + 4 * off });
      }
      return out.sort((a, b) => a.cost - b.cost);
    });
    // A few times over, so the first ones placed can make room for the later ones.
    for (let pass = 0; pass < 4; pass++)
      tries.forEach((t, i) => {
        tags[i] = bestPlace(t, [...taken, ...tags.filter((_, k) => k !== i)], w, h, besideOther);
      });
  }
  return { names, tags };
}

/** Arrows along a course this far apart on the screen (px). */
const ARROW_PX = 90;

function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, dir: number, size: number): void {
  ctx.beginPath();
  ctx.moveTo(x + Math.cos(dir) * size, y + Math.sin(dir) * size);
  ctx.lineTo(x + Math.cos(dir + 2.5) * size, y + Math.sin(dir + 2.5) * size);
  ctx.lineTo(x - Math.cos(dir) * size * 0.35, y - Math.sin(dir) * size * 0.35);
  ctx.lineTo(x + Math.cos(dir - 2.5) * size, y + Math.sin(dir - 2.5) * size);
  ctx.closePath();
}

let placed: { key: string; prices: MapLayers['prices']; labels: ReturnType<typeof placeLabels> } | null = null;

/** The labels, placed again only when the view or the prices change: the full map redraws many times a second in a ride. */
function labelsFor(ctx: CanvasRenderingContext2D, w: number, h: number, world: World, v: MapView, layers: MapLayers): ReturnType<typeof placeLabels> {
  if (!layers.names && !layers.prices) return { names: [], tags: [] };
  const key = [world.id, w, h, v.x, v.z, v.scale, v.turn, v.at.x, v.at.y, !!layers.names].join();
  if (placed?.key !== key || placed.prices !== layers.prices) placed = { key, prices: layers.prices, labels: placeLabels(ctx, w, h, world, v, layers) };
  return placed.labels;
}

/** Draws the map, and says where the price tags went. */
export function drawMap(ctx: CanvasRenderingContext2D, w: number, h: number, dpr: number, m: MapWorld, v: MapView, layers: MapLayers): Tag[] {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = COLOURS.land;
  ctx.fillRect(0, 0, w, h);
  ctx.lineJoin = ctx.lineCap = 'round';
  // In metres from here: line widths are given in pixels and turned into metres.
  ctx.save();
  ctx.translate(v.at.x, v.at.y);
  ctx.rotate(v.turn);
  ctx.scale(v.scale, v.scale);
  ctx.translate(-v.x, -v.z);
  const px = 1 / v.scale;
  ctx.fillStyle = ctx.strokeStyle = COLOURS.water;
  ctx.fill(m.sea);
  ctx.fill(m.tarns);
  ctx.lineWidth = Math.max(m.riverW, 2 * px);
  ctx.stroke(m.river);
  layers.mist?.draw(ctx);
  const road = Math.max(8, 2.5 * px);
  ctx.strokeStyle = COLOURS.casing;
  ctx.lineWidth = road + 2 * px;
  const shut = new Set(layers.locked);
  for (const [id, p] of m.roads) if (!shut.has(id)) ctx.stroke(p);
  ctx.strokeStyle = COLOURS.road;
  ctx.lineWidth = road;
  for (const [id, p] of m.roads) if (!shut.has(id)) ctx.stroke(p);
  if (shut.size) {
    // Closed roads: a dotted line, so you can see there's something there.
    ctx.strokeStyle = COLOURS.locked;
    ctx.lineWidth = 2 * px;
    ctx.setLineDash([px, 6 * px]);
    for (const id of shut) if (m.roads.has(id)) ctx.stroke(m.roads.get(id)!);
    ctx.setLineDash([]);
  }
  const over = (pts: Pt[] | null | undefined, colour: string, extraPx: number) => {
    if (!pts || pts.length < 2) return;
    const p = line(pts);
    ctx.strokeStyle = COLOURS.casing;
    ctx.lineWidth = road + (extraPx + 2) * px;
    ctx.stroke(p);
    ctx.strokeStyle = colour;
    ctx.lineWidth = road + extraPx * px;
    ctx.stroke(p);
  };
  over(layers.course, COLOURS.course, 4);
  if (layers.ridden) {
    // Down the middle of the course, so both show.
    ctx.strokeStyle = COLOURS.ridden;
    ctx.lineWidth = road;
    ctx.stroke(layers.ridden);
  }
  over(layers.ahead, COLOURS.ahead, 1.5);
  ctx.restore();

  if (layers.course && layers.course.length > 1) {
    ctx.fillStyle = COLOURS.course;
    ctx.strokeStyle = COLOURS.casing;
    ctx.lineWidth = 1.5;
    let run = ARROW_PX / 2;
    let last = toScreen(v, layers.course[0]!);
    for (const q of layers.course) {
      const p = toScreen(v, q);
      const step = Math.hypot(p.x - last.x, p.y - last.y);
      run += step;
      if (run >= ARROW_PX && step > 0) {
        arrow(ctx, p.x, p.y, Math.atan2(p.y - last.y, p.x - last.x), 7);
        ctx.stroke();
        ctx.fill();
        run = 0;
      }
      last = p;
    }
  }
  const { names, tags } = labelsFor(ctx, w, h, m.world, v, layers);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.font = NAME_FONT;
  for (const n of names) {
    ctx.fillStyle = COLOURS.text;
    ctx.strokeStyle = COLOURS.casing;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(n.dot.x, n.dot.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 3.5;
    ctx.strokeText(n.text, n.x, n.y);
    ctx.fillText(n.text, n.x, n.y);
  }
  ctx.font = TAG_FONT;
  for (const t of tags) {
    ctx.fillStyle = COLOURS.casing;
    ctx.strokeStyle = COLOURS.locked;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(t.x - t.w / 2, t.y - t.h / 2, t.w, t.h, t.h / 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = COLOURS.text;
    ctx.fillText(t.text, t.x, t.y + 0.5);
  }
  // Bike shops: a white bike on a green tile.
  const tile = layers.names ? 8 : 7;
  for (const s of worldShops(m.world)) {
    const p = toScreen(v, s);
    ctx.fillStyle = '#1f8a68';
    ctx.strokeStyle = COLOURS.casing;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(p.x - tile, p.y - tile, tile * 2, tile * 2, 4);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (const dx of [-3.4, 3.4]) {
      ctx.moveTo(p.x + dx + 2.3, p.y + 1.8);
      ctx.arc(p.x + dx, p.y + 1.8, 2.3, 0, Math.PI * 2);
    }
    ctx.moveTo(p.x - 3.4, p.y + 1.8);
    ctx.lineTo(p.x - 1.2, p.y - 2);
    ctx.lineTo(p.x + 2.4, p.y - 2);
    ctx.lineTo(p.x, p.y + 1.8);
    ctx.lineTo(p.x - 1.2, p.y - 2);
    ctx.moveTo(p.x + 3.4, p.y + 1.8);
    ctx.lineTo(p.x + 2.1, p.y - 3.4);
    ctx.stroke();
  }
  for (const [who, colour] of [
    [layers.start, COLOURS.ahead],
    [layers.rider, COLOURS.rider],
  ] as const) {
    if (!who) continue;
    const p = toScreen(v, who);
    arrow(ctx, p.x, p.y, who.heading + v.turn, 12);
    ctx.fillStyle = colour;
    ctx.strokeStyle = COLOURS.casing;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fill();
  }
  return tags;
}
