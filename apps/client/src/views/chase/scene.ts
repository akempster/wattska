/**
 * View B: a low-poly 3D world around the route, seen from a chase camera
 * behind the rider. Loaded on demand (it pulls in Three.js), built once per
 * route, then `frame()` is called every animation frame.
 */
import * as THREE from 'three';
import { Barriers } from './barriers.ts';
import { Mist } from './mist.ts';
import {
  riderLook,
  gradeAt,
  groundAt,
  type ExploredGrid,
  pathPose,
  routePath,
  type GhostState,
  type RiderLook,
  type Route,
  type RoutePath,
  seaDepth,
  type World,
  worldById,
  worldScenery,
  worldShops,
} from '@wattska/core';
import { bank, BRIDGE_HALF, carveForWater, sceneryMeshes, shadeLandmarks, wet, type SceneryMeshes } from './landmarks.ts';
import { distantHills, type HillsOptions } from './hills.ts';
import { Rain } from './rain.ts';
import { turbineSites, turbines, type Turbines } from './turbines.ts';
import { summitFlag, summitSpot, type SummitFlag } from './flag.ts';
import { Birds } from './birds.ts';
import { hazeColour, SKY_MID_AT, skyLook, skyPref, type SkyLook, type SkyPref } from './sky.ts';
import { fieldBoundaries, type Boundaries } from './hedges.ts';
import { fieldLife, type Fields } from './fields.ts';
import { GroundShade } from './shade.ts';
import { Lean } from './lean.ts';
import { Grain } from './grain.ts';
import type { Fine } from './fine/index.ts';
import { WaterLook } from './water.ts';
import { Country } from './country.ts';
import { FAR_LAYER, FarShadow, nearMap, TreeShadows } from './shadows.ts';
import { Verge, vergeLevel } from './verge.ts';
import { makeCyclist, type Cyclist } from './rider.ts';
import { QualityGovernor, qualityPref, type DeviceHints, type QualityLevel, type QualityPref } from './quality.ts';
import { type DetailPatch, Ground, groundMesh, MOOR_FROM } from './ground.ts';
import { type BridgeSpan, LIFT, ROAD_W, roadMeshes, routeLine, worldRoads } from './roads.ts';
import {
  disposeTree,
  furniture,
  junctions,
  POST_AHEAD_M,
  POST_BEHIND_M,
  textSprite,
  type Trees,
  trees,
  treeSpots,
  treeTarget,
} from './furniture.ts';
// Moved out of this file; re-exported so tests and other views can keep importing them from here.
export { type DetailPatch, Ground, groundMesh, groundSampler } from './ground.ts';
export {
  type GiveWay,
  type JunctionMouth,
  LIFT,
  type Marks,
  ROAD_W,
  besideBridges,
  DEEP_BANK_M,
  type RoadLine,
  routeLine,
  worldLines,
  worldRoads,
} from './roads.ts';
export { signpostSpot, treeSpots } from './furniture.ts';

/** What the device says about itself, for the starting quality. */
function deviceHints(r: THREE.WebGLRenderer): DeviceHints {
  let gpu: string | undefined;
  try {
    const gl = r.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : undefined;
  } catch {
    /* not told */
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  return { coarse: matchMedia('(pointer: coarse)').matches, cores: nav.hardwareConcurrency || 4, memoryGb: nav.deviceMemory, gpu };
}

export const GHOST_COLOURS: Record<GhostState['kind'], string> = { pr: '#bc8cff', self: '#58a6ff', bot: '#9aa4ae' };

/** The afternoon sun's bearing (x, z); a look turns the sun from here (sky.ts). */
const SUN_BEARING = new THREE.Vector2(-60, -35).normalize();
/** Towards the sun, for a look: its bearing turned by `azDeg`, `elevDeg` up. */
function sunDirection(elevDeg: number, azDeg: number, out: THREE.Vector3): THREE.Vector3 {
  const a = (azDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const sn = Math.sin(a);
  const e = (elevDeg * Math.PI) / 180;
  return out
    .set((SUN_BEARING.x * c - SUN_BEARING.y * sn) * Math.cos(e), Math.sin(e), (SUN_BEARING.x * sn + SUN_BEARING.y * c) * Math.cos(e))
    .normalize();
}
/** Auto drifts with the clock and the weather: update the light this often (ms), and the far hills' colouring less often. */
const SKY_RECHECK_MS = 5_000;
const HILLS_RECOLOUR_MS = 60_000;
/** One pixel's worth of space, for reading back when timing a frame. */
const PIXEL = new Uint8Array(4);
/** Half the shadow box's width (m), and how far ahead of the rider its centre sits (most of what's seen is ahead). */
const SHADOW_HALF = 32;
const SHADOW_AHEAD = 16;
/** Trees whose shadows reach the box: picked again after the rider has gone this far (m). */
const SHADOW_TREES_SLACK = 20;
/** Trees this near a road have shaded ground under them, and how far off any shaded ground is drawn (m). */
const SHADE_TREES_M = 120;
const SHADE_VIEW_M = 250;
/** Ultra's trees, as a multiple of High's. */
const ULTRA_TREES = 1.5;

/**
 * Fog as haze, not a wall: up to the quality level's fog distance it thickens to HAZE_MAX,
 * so far hills still show as pale shapes, then closes completely by FOG_END, where the
 * world is cut off and the backdrop (sky and distant hills) takes over.
 */
const FOG_END = 6000;
const HAZE_MAX = 0.8;
THREE.ShaderChunk.fog_fragment = THREE.ShaderChunk.fog_fragment.replace(
  'float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );',
  `float fogFactor = ${HAZE_MAX.toFixed(2)} * smoothstep( fogNear, fogFar, vFogDepth ) + ${(1 - HAZE_MAX).toFixed(2)} * smoothstep( fogFar, ${FOG_END.toFixed(1)}, vFogDepth );`,
);

// ------------------------------------------------------------------ cyclist

// ------------------------------------------------------------------ the scene

/** Tuck when freewheeling faster than this (m/s, about 38 km/h) down a grade steeper than this. */
const TUCK_SPEED_MS = 10.5;
const TUCK_GRADE = -0.02;

/** How long turning round takes to show. */
const TURN_ROUND_S = 2.2;

export interface ChaseFrame {
  d: number;
  dt: number;
  cadenceRpm: number;
  riding: boolean;
  standing: boolean;
  ghosts: GhostState[];
  /** Where across the road the rider is (m from the centre line, + = right). */
  lateralM: number;
}

export class ChaseScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(62, 1, 0.3, FOG_END);
  /** The ring of distant hills; follows the camera. */
  private hills: THREE.Mesh;
  /** Hedges and stone walls. */
  private boundaries!: Boundaries;
  /** Soft dark ground under trees, hedges and buildings. */
  private shade!: GroundShade;
  /** The same under the landmarks of the finer detail levels, shown along with them. */
  private finerShade: GroundShade[] = [];
  /** Grass, flowers and grit by the road's edge, and the fine grain of the ground, near the camera. */
  private verge!: Verge;
  private readonly grain: Grain;
  /** The finer world of the Grand Tour level, or null. */
  private readonly fine: Fine | null;
  /** The sea, the river and the tarns. */
  private readonly water = new WaterLook();
  /** Sheep, cows and hay bales. */
  private fields!: Fields;
  private turbines!: Turbines;
  private flag: SummitFlag | null = null;
  private birds!: Birds;
  private ahead = new THREE.Vector3();
  /** How far away hedges, walls and field life are still drawn (by quality level). */
  private detailView = 900;
  /** Sky and hills, drawn before the world. */
  private backdrop = new THREE.Scene();
  private sun: THREE.DirectionalLight;
  private sunSprite!: THREE.Sprite;
  private hemi!: THREE.HemisphereLight;
  /** Towards the sun, and the look it comes from (time of day and weather). */
  private sunDir = new THREE.Vector3();
  private look!: SkyLook;
  private skyChoice: SkyPref = skyPref();
  private skyCheckedAt = 0;
  private hillsColouredAt = -Infinity;
  private skyTex: THREE.Texture | null = null;
  private rain: Rain | null = null;
  /** What the distant hills are built from (they're rebuilt when the sky changes colour). */
  private hillOpts!: Omit<HillsOptions, 'horizon' | 'sun'>;
  private fogFar = 2600;
  private path: RoutePath;
  private ground: Ground;
  private rider: Cyclist;
  private ghosts = new Map<string, { c: Cyclist; label: THREE.Sprite; crank: number; lastD: number; movedAt: number; lean: Lean }>();
  private crank = 0;
  private shadowAt = new THREE.Vector3();
  private readonly treeShadows: TreeShadows | null = null;
  private readonly farTrees: TreeShadows | null = null;
  private readonly farShadow: FarShadow;
  private treesShown = 0;
  /** The way the view looks, along the ground. */
  private readonly facing = new THREE.Vector2(1, 0);
  private shadowRight = new THREE.Vector3();
  private shadowUp = new THREE.Vector3();
  /** How far into an aero tuck (eases in on fast descents while freewheeling). */
  private tuck = 0;
  /** Speed worked out from the distance shown (m/s, smoothed), and where it was last frame. */
  private speed = 0;
  private lastD: number | null = null;
  /** Shown position across the road, eased towards the snapshot's (which may only arrive 4× a second). */
  private lateral: number | null = null;
  private lean = new Lean();
  /** Which way the road went last frame, and how much of a turn round is left to show (1 to 0). */
  private lastRoad: number | null = null;
  private turnLeft = 0;
  private camPos: THREE.Vector3 | null = null;
  private camLook = new THREE.Vector3();
  private disposables: { dispose(): void }[] = [];
  /** How many trees High draws (Ultra draws them all). */
  private treesHigh = 0;
  private treesAll = 0;
  /** Frames still to time for `drawTime`, the times so far, and who's waiting for the answer. */
  private timing: { left: number; ms: number[]; done: (ms: number | null) => void } | null = null;

  private canvas: HTMLCanvasElement;
  private route: Route;
  /** The connected world it's in, or null for the rider's own route. */
  private readonly world: World | null;
  private furniture: THREE.Object3D;
  private trees: THREE.Object3D;
  /** The same by kind (null at the fine level, which has its own). */
  private stands: Trees | null = null;
  private scenery: SceneryMeshes | null = null;
  private barriers: Barriers | null = null;
  private mist: Mist | null = null;
  private quality: QualityGovernor;
  private dprCap = 2;
  private lastFrameAt = 0;
  private clock = 0;
  /** Frames counted since `fpsFrom`, for the frame rate shown and logged. */
  private fpsFrames = 0;
  private fpsFrom = 0;
  /** Frames a second over the last second or so. */
  fps = 0;
  /** Called when the quality governor picks another level, with the frame rate that made it. */
  onQuality?: (level: QualityLevel, fps: number) => void;

  constructor(canvas: HTMLCanvasElement, route: Route, opts: { look?: RiderLook; explored?: ExploredGrid | null; quality?: QualityPref; fine?: new () => Fine } = {}) {
    this.canvas = canvas;
    this.route = route;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.autoClear = false; // frame() clears, then draws the backdrop and the world
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Neutral tone mapping rolls bright, saturated colours off gently instead of clipping them flat.
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.hints = deviceHints(this.renderer);
    this.quality = new QualityGovernor(opts.quality ?? qualityPref(), this.hints);
    this.fine = opts.fine ? new opts.fine() : null;
    this.grain = this.fine?.grain ?? new Grain();
    this.path = routePath(route);
    // A course in a connected world shows the whole world; any other route is a world of its own.
    const world = (this.world = worldById(route.world));
    const roads = world ? worldRoads(world) : { lines: [routeLine(route, this.path)], mouths: [], giveWays: [], kerbArcs: [] };
    const lines = roads.lines;
    const seed = (world?.id ?? route.id).split('').reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);
    this.ground = new Ground(lines, seed);
    this.ground.mouths = roads.mouths;
    const given = world ? worldScenery(world) : null;
    // A tarn lies in a hollow: its water a little below the lowest ground round its shore
    // (core places it, but only the 3D ground knows how the land lies there).
    const shoreLow = (t: { x: number; z: number; r: number }) => {
      let low = Infinity;
      for (let k = 0; k < 32; k++) {
        const a = (k / 32) * Math.PI * 2;
        low = Math.min(low, this.ground.height(t.x + Math.cos(a) * (t.r + 25), t.z + Math.sin(a) * (t.r + 25)).h);
      }
      return low;
    };
    const scenery = given ? { ...given, water: { ...given.water, tarns: given.water.tarns.map((t) => ({ ...t, level: shoreLow(t) - 1.5 })) } } : null;
    if (scenery) {
      const w = scenery.water;
      this.ground.country = new Country(scenery.areas);
      this.ground.shape = (x, z, h, roadDist) => carveForWater(w, x, z, h, roadDist);
      this.ground.wet = (x, z) => wet(w, x, z);
      this.ground.mud = (x, z) => bank(w, x, z);
      this.ground.sand = (x, z) => {
        const d = seaDepth(w, x, z);
        return d > -60 ? Math.min(1, (d + 60) / 30) : 0;
      };
    }

    // Sky and distant hills are a backdrop drawn first; the world is drawn over it, cut off where the fog has hidden it.
    this.scene.fog = new THREE.Fog('#cfe0ea', 350, 2600);
    this.hemi = new THREE.HemisphereLight('#dcecff', '#4d6b3a', 1.6);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff1d6', 2.2);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -SHADOW_HALF;
    sc.right = sc.top = SHADOW_HALF;
    // The sun sits 150 m out; a tight depth range keeps the bias small in metres.
    sc.near = 50;
    sc.far = 260;
    this.backdrop.add(this.sunDisc());
    // Small depth bias (~2 cm) plus a normal offset: enough to stop acne on the ground, small
    // enough that shadows still meet the tyres and feet (a big bias left a gap at the wheels).
    this.sun.shadow.bias = -0.0001;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);

    // Beyond the modelled ground, a plain far field the fog fades into (under the sea, where there is one).
    let low = Infinity;
    for (const l of lines) for (let i = 0; i < l.ele.length; i++) low = Math.min(low, l.ele[i]!);
    if (scenery) low = Math.min(low, scenery.water.seaLevel - 6);
    const far = new THREE.Mesh(new THREE.PlaneGeometry(60000, 60000), new THREE.MeshLambertMaterial({ color: '#5f9e4b' }));
    far.rotation.x = -Math.PI / 2;
    far.position.set((this.ground.minX + this.ground.maxX) / 2, low - 40, (this.ground.minZ + this.ground.maxZ) / 2);
    this.scene.add(far);
    // Hills round the horizon; over the sea (looking from the middle of the land) they fall away.
    const cx = (this.ground.minX + this.ground.maxX) / 2;
    const cz = (this.ground.minZ + this.ground.maxZ) / 2;
    const reach = Math.max(this.ground.maxX - this.ground.minX, this.ground.maxZ - this.ground.minZ) / 2 + 800;
    this.hillOpts = {
      baseY: low,
      seed,
      ...(scenery ? { seaward: (dx: number, dz: number) => seaDepth(scenery.water, cx + dx * reach, cz + dz * reach) > 0 } : {}),
    };
    this.hills = new THREE.Mesh(); // built by applySky
    if (this.fine) this.backdrop.add(this.fine.clouds.dome);
    this.applySky(skyLook(this.skyChoice));
    this.skyCheckedAt = performance.now();

    const roadLen = lines.reduce((a, l) => a + l.x.length * 10, 0);
    this.furniture = furniture(route, this.path, !!this.fine);
    this.fine?.labels(this.furniture);
    // Wild trees keep out of the orchards' rows (fruit trees, a 25 m grid of where they stand).
    const fruit = new Set<string>();
    for (const l of scenery?.landmarks ?? []) if (l.kind === 'fruit-tree') fruit.add(`${Math.floor(l.x / 25)},${Math.floor(l.z / 25)}`);
    const inOrchard = (x: number, z: number) => {
      const cx = Math.floor(x / 25);
      const cz = Math.floor(z / 25);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (fruit.has(`${cx + dx},${cz + dz}`)) return true;
      return false;
    };
    // Nor do they hide the bike shops, or stand against buildings or between houses and the road.
    const shops = (scenery?.landmarks ?? []).filter((l) => l.kind === 'bike-shop');
    const built = (scenery?.landmarks ?? []).filter((l) => ['house', 'church', 'mill', 'barn'].includes(l.kind));
    const byBuilding = (x: number, z: number) => {
      const within = (r: number) => built.some((l) => (l.x - x) ** 2 + (l.z - z) ** 2 < r * r);
      return within(45) && (within(14) || this.ground.roadDistance(x, z) < 26);
    };
    const noTrees = (x: number, z: number) => shops.some((l) => Math.hypot(l.x - x, l.z - z) < 32) || inOrchard(x, z) || byBuilding(x, z);
    // Half as many trees again for Ultra; the levels below draw the first of them, as they always did.
    const spots = treeSpots(this.ground, roadLen, seed, scenery ? noTrees : undefined, ULTRA_TREES);
    // Finer ground round the bridge and the mill, so the river shows under the road.
    const patches: DetailPatch[] = [];
    const bridges: BridgeSpan[] = [];
    const br = scenery?.water.bridge;
    if (br) {
      const mill = scenery!.landmarks.find((l) => l.kind === 'mill');
      const xs = [br.x, mill?.x ?? br.x];
      const zs = [br.z, mill?.z ?? br.z];
      patches.push({ x0: Math.min(...xs) - 90, x1: Math.max(...xs) + 90, z0: Math.min(...zs) - 90, z1: Math.max(...zs) + 90 });
      bridges.push({ x: br.x, z: br.z, r: BRIDGE_HALF });
    }
    // Finer ground where roads wind close together (the hairpins' slope) and round a tarn's shore.
    for (const r of world?.roads ?? []) {
      if (!r.hairpins?.length) continue;
      const xs = r.hairpins.map((p) => p.x);
      const zs = r.hairpins.map((p) => p.z);
      patches.push({ cell: 12, x0: Math.min(...xs) - 80, x1: Math.max(...xs) + 80, z0: Math.min(...zs) - 80, z1: Math.max(...zs) + 80 });
    }
    for (const t of scenery?.water.tarns ?? []) patches.push({ cell: 12, x0: t.x - t.r - 90, x1: t.x + t.r + 90, z0: t.z - t.r - 90, z1: t.z + t.r + 90 });
    const land = groundMesh(this.ground, lines, roads.mouths, patches, this.grain);
    // Planted once the ground is there to stand on.
    this.treesAll = spots.length;
    this.treesHigh = Math.min(spots.length, treeTarget(roadLen));
    if (this.fine) {
      const woods = this.fine.plant(spots, scenery?.landmarks ?? [], this.ground);
      this.trees = woods.group;
      this.farShadow = new FarShadow(woods);
    } else {
      this.stands = trees(spots, this.ground);
      this.trees = this.stands.group;
      this.treeShadows = new TreeShadows(this.stands, false);
      this.farTrees = new TreeShadows(this.stands, true);
      this.farShadow = new FarShadow(this.farTrees);
      this.scene.add(this.treeShadows.group, this.farTrees.group);
    }
    this.scene.add(
      land,
      roadMeshes(lines, roads.mouths, roads.giveWays, roads.kerbArcs, bridges, this.grain, this.ground.country),
      this.trees,
      this.furniture,
    );
    if (world) {
      const g = this.ground;
      this.barriers = new Barriers(world, ROAD_W, (x, z) => g.surfaceAt(x, z));
      const signs = junctions(world, g);
      this.fine?.labels(signs);
      this.scene.add(signs, this.barriers.group);
      if (opts.explored) {
        this.mist = new Mist(opts.explored);
        this.backdrop.add(this.mist.bank);
      }
    }
    {
      // Hedges and walls along the roads, after the ground mesh so they sit on its surface.
      const g = this.ground;
      const built = (scenery?.landmarks ?? []).filter((l) => ['house', 'church', 'mill', 'quay', 'lighthouse', 'barn', 'bike-shop'].includes(l.kind));
      /** Water, beaches, the bridge, and buildings within `buildingR` metres: nothing goes there. */
      const keepClear = (x: number, z: number, buildingR: number) =>
        !!g.wet?.(x, z) ||
        (g.sand?.(x, z) ?? 0) > 0 ||
        bridges.some((b) => (x - b.x) ** 2 + (z - b.z) ** 2 < (b.r + 30) ** 2) ||
        built.some((l) => (x - l.x) ** 2 + (z - l.z) ** 2 < buildingR * buildingR);
      const height = (x: number, z: number) => g.surfaceAt(x, z);
      const roadDist = (x: number, z: number) => g.roadDistance(x, z);
      this.shade = new GroundShade(height);
      this.boundaries = fieldBoundaries({
        lines: lines.filter((l) => !!l.marks),
        roadWidth: ROAD_W,
        seed,
        height,
        roadDist,
        country: g.country,
        fine: this.fine?.boundaries,
        skip: (x, z) => keepClear(x, z, 16),
        onRun: (pts, wall) => this.shade.strip(pts, wall ? 0.6 : 1, 1.3, wall ? 0.45 : 0.55),
      });
      this.scene.add(this.boundaries.group);
      this.verge = new Verge({
        lines,
        seed,
        height,
        country: g.country,
        paved: (x, z) => g.paved(x, z),
        // The bridge has walls in place of verges.
        skip: (x, z) => !!g.wet?.(x, z) || (g.sand?.(x, z) ?? 0) > 0 || bridges.some((b) => (x - b.x) ** 2 + (z - b.z) ** 2 < (b.r + 1) ** 2) || built.some((l) => (x - l.x) ** 2 + (z - l.z) ** 2 < 100),
        moorFrom: MOOR_FROM,
      });
      this.scene.add(this.verge.group);
      if (this.fine)
        this.scene.add(
          this.fine.grass({
            // The bank beside a road falls away at 45° from its edge until it meets the ground.
            height: (x, z) => {
              const y = g.surfaceAt(x, z);
              const r = g.nearest(x, z, 12);
              return r ? Math.max(y, r.ele + LIFT - Math.max(0, r.dist - ROAD_W / 2)) : y;
            },
            roadDist: (x, z, r) => g.roadDistance(x, z, r),
            country: g.country,
            skip: (x, z) => keepClear(x, z, 9) || g.paved(x, z),
            moorFrom: MOOR_FROM,
          }),
        );
      // Sheep, cows and hay bales in the open fields beyond.
      this.fields = fieldLife({
        seed,
        roadLengthM: roadLen,
        roadPoint: (r) => g.roadPoint(r),
        height,
        roadDist,
        wooded: (x, z) => g.wooded(x, z),
        skip: (x, z) => keepClear(x, z, 25),
        onBale: (x, z) => this.shade.disc(x, z, 1.5, 0.55),
      });
      this.scene.add(this.fields.group);
      shadeLandmarks(scenery?.landmarks ?? [], 0, this.shade);
      // Trees last, and only those near a road: further off the patches are too small to see.
      spots.forEach((t, i) => {
        if (g.roadDistance(t.x, t.z, SHADE_TREES_M) < SHADE_TREES_M) this.shade.tree(i, t.x, t.z, 2.9 * t.s, 0.6);
      });
      this.shade.build();
      this.scene.add(this.shade.group);
      // A wind farm or two on the high ground, a flag at the top of the climb, birds overhead.
      const sites = turbineSites({
        seed,
        bounds: { minX: g.minX, maxX: g.maxX, minZ: g.minZ, maxZ: g.maxZ },
        height,
        roadDist: (x, z, r) => g.roadDistance(x, z, r),
        skip: (x, z) => keepClear(x, z, 120),
      });
      this.turbines = turbines(sites, height);
      this.scene.add(this.turbines.group);
      const top = summitSpot(lines, ROAD_W / 2 + 3, roadDist);
      if (top) {
        this.flag = summitFlag(top.x, height(top.x, top.z) - 0.2, top.z);
        this.scene.add(this.flag.group);
      }
      this.birds = new Birds(seed);
      this.scene.add(this.birds.group);
    }
    if (scenery) {
      const g = this.ground;
      // The fine level has planted its own trees.
      const stands = this.fine ? { ...scenery, landmarks: scenery.landmarks.filter((l) => l.kind !== 'fruit-tree' && l.kind !== 'willow') } : scenery;
      this.scenery = sceneryMeshes(stands, (x, z) => g.surfaceAt(x, z), { minX: g.minX, maxX: g.maxX }, ROAD_W, worldShops(world!), this.water);
      for (const lv of [1, 2]) {
        const shade = new GroundShade((x, z) => g.surfaceAt(x, z));
        shadeLandmarks(scenery.landmarks, lv, shade);
        this.scenery.detail[lv]!.add(shade.build().group);
        this.finerShade.push(shade);
      }
      this.fine?.buildings(this.scenery.group);
      this.scene.add(this.scenery.group);
    }
    // Everything that casts a shadow and stays put goes in the wide map too (the rider and ghosts are added after).
    this.scene.traverse((o) => {
      if (o.castShadow && o.parent !== this.treeShadows?.group && o.parent !== this.fine?.woods?.group) o.layers.enable(FAR_LAYER);
    });
    this.rider = this.cyclist(opts.look ?? riderLook({}));
    this.scene.add(this.rider.group);
    this.applyQuality(this.quality.level);
  }

  /** Courses just ridden all the way round for the first time: the mist lifts off them. */
  coursesDone(ids: readonly string[]): void {
    for (const id of ids) if (this.world) this.mist?.courseDone(this.world, id);
  }

  /** Roads closed to the rider. */
  setLocked(roads: readonly string[]): void {
    this.barriers?.show(roads);
  }

  private cyclist(look: RiderLook): Cyclist {
    return this.fine?.rider(look) ?? makeCyclist(look);
  }

  /** New clothes or bike parts, from a bike shop. */
  setLook(look: RiderLook): void {
    const old = this.rider;
    this.rider = this.cyclist(look);
    this.scene.add(this.rider.group);
    this.scene.remove(old.group);
    old.dispose();
  }

  /** Draw more or less: resolution, shadows, how much scenery, how far you can see. */
  private applyQuality(q: QualityLevel): void {
    const shadows = q.shadowMap > 0;
    if (this.sun.castShadow !== shadows || (shadows && this.sun.shadow.mapSize.x !== q.shadowMap)) {
      this.sun.castShadow = shadows;
      nearMap(this.sun, q.shadowMap, SHADOW_HALF);
    }
    this.farShadow.setSize(q.farShadow);
    if (this.scenery) this.scenery.detail.forEach((g, i) => (g.visible = i <= q.detail));
    const count = q.detail === 3 ? this.treesAll : Math.round(this.treesHigh * (q.detail === 2 ? 1 : q.detail === 1 ? 0.7 : 0.45));
    this.treesShown = count;
    this.shade.setTrees(count);
    this.verge.setLevel(vergeLevel(q.detail));
    this.grain.show(q.detail >= 2);
    this.fogFar = q.fogFar;
    (this.scene.fog as THREE.Fog).far = q.fogFar * (this.look?.fogFarScale ?? 1);
    this.detailView = [350, 600, 900, 1300][q.detail] ?? 600;
    this.dprCap = q.maxDpr;
  }

  /** The phone's thermal headroom, for the quality governor (see QualityGovernor.heat). */
  heat(headroom: number | undefined): void {
    this.quality.heat(headroom);
  }

  /** The quality level drawn now (for the HUD or debugging). */
  get qualityLevel(): QualityLevel {
    return this.quality.level;
  }

  /** Whether the level follows the frame rate (Auto) or was fixed in Settings. */
  get qualityAuto(): boolean {
    return this.quality.auto;
  }

  /** What the device said about itself, for the log. */
  readonly hints: DeviceHints;

  /** A new ride road in the same world (after a junction): move the roadside furniture, keep the rest. */
  setRoute(route: Route): void {
    this.route = route;
    this.path = routePath(route);
    this.scene.remove(this.furniture);
    disposeTree(this.furniture);
    this.furniture = furniture(route, this.path, !!this.fine);
    this.fine?.labels(this.furniture);
    this.scene.add(this.furniture);
  }

  /** The sun in the sky: a bright core in a soft glow, in the backdrop past the far hills (frame() keeps it in the sun's direction from the camera). */
  private sunDisc(): THREE.Sprite {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const ctx = cv.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,253,240,1)');
    g.addColorStop(0.11, 'rgba(255,248,222,1)');
    g.addColorStop(0.14, 'rgba(255,240,200,0.55)');
    g.addColorStop(0.35, 'rgba(255,232,190,0.16)');
    g.addColorStop(1, 'rgba(255,232,190,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.SpriteMaterial({
      map: t,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.disposables.push(t, m);
    this.sunSprite = new THREE.Sprite(m);
    this.sunSprite.scale.setScalar(1500);
    this.sunSprite.renderOrder = -2;
    return this.sunSprite;
  }

  private skyTexture(l: SkyLook): THREE.Texture {
    const cv = document.createElement('canvas');
    cv.width = 2;
    cv.height = 256;
    const ctx = cv.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, l.skyTop);
    g.addColorStop(SKY_MID_AT, l.skyMid);
    g.addColorStop(1, l.horizon);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 2, 256);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /** Time of day and weather: sun, light, sky, haze, the far hills' colouring, and rain. */
  private applySky(l: SkyLook, hills = true): void {
    this.look = l;
    sunDirection(l.sunElevDeg, l.sunAzDeg, this.sunDir);
    this.sun.color.set(l.sunColour);
    this.sun.intensity = l.sunIntensity;
    this.sun.shadow.intensity = l.shadow;
    this.water.sky(l, this.sunDir);
    this.fine?.sky(l, this.sunDir);
    this.hemi.color.set(l.hemiSky);
    this.hemi.groundColor.set(l.hemiGround);
    this.hemi.intensity = l.hemiIntensity;
    this.renderer.toneMappingExposure = l.exposure;
    const fog = this.scene.fog as THREE.Fog;
    fog.color.set(hazeColour(l));
    fog.near = l.fogNear;
    fog.far = this.fogFar * l.fogFarScale;
    this.skyTex?.dispose();
    this.skyTex = this.skyTexture(l);
    this.backdrop.background = this.skyTex;
    const disc = this.sunSprite.material;
    disc.color.set(l.discColour);
    disc.opacity = l.disc;
    this.sunSprite.visible = l.disc > 0.01;
    this.sunSprite.scale.setScalar(1500 * l.discSize);
    // The hills fade into the haze colour and take light from the sun's side: rebuild them
    // (not every few seconds: the haze they meet changes slowly).
    if (hills) this.recolourHills(l);
    if (l.rain > 0 && !this.rain) {
      this.rain = new Rain();
      this.scene.add(this.rain.object);
    }
    if (this.rain) this.rain.amount = l.rain;
  }

  private recolourHills(l: SkyLook): void {
    this.hillsColouredAt = performance.now();
    this.backdrop.remove(this.hills);
    this.hills.geometry.dispose();
    (this.hills.material as THREE.Material | undefined)?.dispose?.();
    this.hills = distantHills({ ...this.hillOpts, horizon: hazeColour(l), sun: { x: this.sunDir.x, z: this.sunDir.z } });
    this.fine?.hills(this.hills);
    this.backdrop.add(this.hills);
  }

  /** Put a cyclist on the road at distance `d`, `side` metres right of centre. */
  private place(c: Cyclist, d: number, side: number, lean = 0, yaw = 0, steer = 0) {
    const p = pathPose(this.route, this.path, d);
    p.heading += yaw;
    const rx = -Math.sin(p.heading);
    const rz = Math.cos(p.heading);
    const grade = ((groundAt(this.route, d + 4) - groundAt(this.route, d - 4)) / 8) * Math.cos(yaw);
    c.group.position.set(p.x + rx * side, groundAt(this.route, d) + LIFT, p.z + rz * side);
    c.group.rotation.set(lean, -p.heading - steer, Math.atan(grade));
    return p;
  }

  frame(f: ChaseFrame): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    // Frame time drives the quality: step down when frames come too slowly, back up with headroom.
    const now = performance.now();
    if (this.lastFrameAt) {
      const changed = this.quality.frame(now - this.lastFrameAt);
      if (changed) {
        this.applyQuality(changed);
        this.onQuality?.(changed, this.fps);
      }
    }
    this.fpsFrames++;
    if (!this.fpsFrom) this.fpsFrom = now;
    else if (now - this.fpsFrom >= 1000) {
      this.fps = Math.round((this.fpsFrames * 1000) / (now - this.fpsFrom));
      this.fpsFrames = 0;
      this.fpsFrom = now;
    }
    this.lastFrameAt = now;
    this.clock += f.dt;
    this.scenery?.update(this.clock);
    // Wind: a breeze, stronger under cloud and in rain.
    const wind = 1 + 0.6 * (1 - (this.look?.disc ?? 1)) + 0.5 * (this.look?.rain ?? 0);
    this.turbines.update(f.dt, wind);
    this.flag?.update(this.clock, wind);
    this.water.update(this.clock, wind);
    const dpr = Math.min(this.dprCap, window.devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / Math.max(1, h);
      this.camera.updateProjectionMatrix();
    }

    // The rider keeps left of the centre line; ghosts pass on the right.
    // The bike faces +x with y up: pedalling forwards turns the crank clockwise seen from the right, so the angle falls.
    this.crank -= (f.riding ? f.cadenceRpm / 60 : 0) * Math.PI * 2 * f.dt;
    if (this.lastD != null && f.dt > 0) {
      const v = Math.abs(f.d - this.lastD) < 50 ? (f.d - this.lastD) / f.dt : this.speed; // a jump isn't speed
      this.speed += (v - this.speed) * (1 - Math.exp(-f.dt * 2));
    }
    this.lastD = f.d;
    // Freewheeling down a fast descent: tuck low into the drops.
    const tuckWanted = f.riding && !f.standing && f.cadenceRpm < 10 && this.speed > TUCK_SPEED_MS && gradeAt(this.route, f.d) < TUCK_GRADE ? 1 : 0;
    this.tuck += (tuckWanted - this.tuck) * (1 - Math.exp(-f.dt * 2.5));
    this.rider.pose(this.crank, f.standing, f.d, this.tuck);
    this.lateral = this.lateral == null ? f.lateralM : this.lateral + (f.lateralM - this.lateral) * (1 - Math.exp(-f.dt * 6));
    // Turned round: the road's direction flips at once, so swing the rider (and the camera with them)
    // round to it, across the road from the side they're on.
    const road = pathPose(this.route, this.path, f.d).heading;
    if (this.lastRoad != null && Math.cos(road - this.lastRoad) < -0.8) this.turnLeft = 1;
    this.lastRoad = road;
    this.turnLeft = Math.max(0, this.turnLeft - f.dt / TURN_ROUND_S);
    const turning = this.turnLeft > 0;
    const yaw = this.turnLeft * this.turnLeft * (3 - 2 * this.turnLeft) * Math.PI * (this.lateral > 0 ? 1 : -1);
    const lean = this.lean.update(this.route, this.path, f.d, this.lateral, f.dt, turning);
    const p = this.place(this.rider, f.d, this.lateral, lean, yaw, this.lean.steer);
    const pos = this.rider.group.position;
    this.mist?.rideTo(f.d, (d) => pathPose(this.route, this.path, d));

    if (this.route.world)
      for (const o of this.furniture.children) {
        const ahead = (o.userData.atD as number | undefined ?? f.d) - f.d;
        o.visible = ahead < POST_AHEAD_M && ahead > -POST_BEHIND_M;
      }

    const seen = new Set<string>();
    f.ghosts.forEach((g, i) => {
      seen.add(g.id);
      let e = this.ghosts.get(g.id);
      if (!e) {
        const c = makeCyclist({ jersey: GHOST_COLOURS[g.kind], ghost: true });
        this.fine?.shine(c.group, GHOST_COLOURS[g.kind]);
        const label = textSprite(g.label, GHOST_COLOURS[g.kind]);
        this.fine?.labels(label);
        this.scene.add(c.group, label);
        e = { c, label, crank: 0, lastD: g.distanceM, movedAt: performance.now(), lean: new Lean() };
        this.ghosts.set(g.id, e);
      }
      const now = performance.now();
      if (g.distanceM !== e.lastD) {
        e.lastD = g.distanceM;
        e.movedAt = now;
      }
      if (f.riding && now - e.movedAt < 1000) e.crank -= (85 / 60) * Math.PI * 2 * f.dt;
      e.c.pose(e.crank, false, g.distanceM);
      const side = 0.4 + (i % 2) * 1.0;
      this.place(e.c, g.distanceM, side, e.lean.update(this.route, this.path, g.distanceM, side, f.dt));
      e.label.position.copy(e.c.group.position).y += 2.1 + (i % 2) * 0.5;
    });
    for (const [id, e] of this.ghosts)
      if (!seen.has(id)) {
        this.scene.remove(e.c.group, e.label);
        e.c.dispose();
        e.label.material.map?.dispose();
        e.label.material.dispose();
        this.ghosts.delete(id);
      }

    // Chase camera: behind and above, looking a little up the road.
    const fx = Math.cos(p.heading);
    const fz = Math.sin(p.heading);
    const want = new THREE.Vector3(pos.x - fx * 5.5, pos.y + 2.1, pos.z - fz * 5.5);
    const ground = this.ground.height(want.x, want.z).h;
    want.y = Math.max(want.y, ground + 1.5, groundAt(this.route, f.d - 5.5) + 1.6);
    const ahead = pathPose(this.route, this.path, f.d + 12);
    // About to turn round: the road ahead is already behind the rider, so look straight on.
    const look = turning || Math.cos(ahead.heading - p.heading) < -0.8
      ? new THREE.Vector3(pos.x + fx * 12, pos.y + 1.3, pos.z + fz * 12)
      : new THREE.Vector3(ahead.x, groundAt(this.route, f.d + 12) + 1.3, ahead.z);
    if (!this.camPos || this.camPos.distanceTo(want) > 60) {
      this.camPos = want.clone();
      this.camLook.copy(look);
    } else {
      const k = 1 - Math.exp(-f.dt * (turning ? 10 : 3.5)); // keep up round a turn, rather than cut through the rider
      this.camPos.lerp(want, k);
      this.camLook.lerp(look, 1 - Math.exp(-f.dt * (turning ? 10 : 5)));
    }
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    this.hills.position.set(this.camPos.x, 0, this.camPos.z);
    this.mist?.update(this.camPos, this.scene.fog!.color, f.dt);
    this.boundaries.update(this.camPos.x, this.camPos.z, this.detailView);
    for (const s of [this.shade, ...this.finerShade]) s.update(this.camPos.x, this.camPos.z, SHADE_VIEW_M);
    this.fields.update(this.camPos.x, this.camPos.z, this.detailView);
    this.fields.animate(f.dt);
    this.verge.update(this.camPos.x, this.camPos.z, this.clock, wind);
    this.fine?.update(this.camPos, this.clock, wind);
    this.birds.update(f.dt, this.camPos, this.ahead.subVectors(this.camLook, this.camPos), (x, z) => this.ground.surfaceAt(x, z), this.look.rain);

    // The sun's shadow box follows the rider, centred a little ahead (where the view is), moved in
    // whole shadow-map texels across the light so shadow edges don't shimmer as it goes.
    {
      const fx = this.camLook.x - this.camPos.x;
      const fz = this.camLook.z - this.camPos.z;
      const fl = Math.hypot(fx, fz) || 1;
      const c = this.shadowAt.set(pos.x + (fx / fl) * SHADOW_AHEAD, pos.y, pos.z + (fz / fl) * SHADOW_AHEAD);
      const right = this.shadowRight.set(0, 1, 0).cross(this.sunDir).normalize();
      const up = this.shadowUp.copy(this.sunDir).cross(right).normalize();
      const texel = (2 * SHADOW_HALF) / Math.max(1, this.sun.shadow.mapSize.x);
      const snap = (axis: THREE.Vector3) => {
        const d = c.dot(axis);
        c.addScaledVector(axis, Math.round(d / texel) * texel - d);
      };
      snap(right);
      snap(up);
      this.sun.target.position.copy(c);
      this.sun.position.copy(c).addScaledVector(this.sunDir, 150);
      if (this.sun.castShadow) {
        // The lower the sun, the further off a tree can be and still throw its shadow in here.
        const reach = Math.round((SHADOW_HALF * 1.5) / Math.max(0.35, this.sunDir.y));
        this.treeShadows?.update(c.x, c.z, reach, this.treesShown, SHADOW_TREES_SLACK);
        this.facing.set(fx / fl, fz / fl);
      }
      // Halfway from where the haze is thick to where it closes, a tree is a pixel or two, all but gone.
      this.stands?.see(this.camPos.x, this.camPos.z, fx / fl, fz / fl, (this.fogFar + FOG_END) / 2, this.treesShown);
    }
    this.sunSprite.position.copy(this.camPos).addScaledVector(this.sunDir, 8500);
    this.rain?.update(f.dt, this.camPos.x, this.camPos.y, this.camPos.z);
    // Auto follows the clock through the day (or the choice was changed in Settings).
    const nowMs = performance.now();
    if (nowMs - this.skyCheckedAt > SKY_RECHECK_MS) {
      this.skyCheckedAt = nowMs;
      const pref = skyPref();
      if (pref === 'auto' || pref !== this.skyChoice) {
        const changed = pref !== this.skyChoice;
        this.skyChoice = pref;
        this.applySky(skyLook(pref), changed || nowMs - this.hillsColouredAt > HILLS_RECOLOUR_MS);
      }
    }

    // Backdrop with a far reach, then the world on top, clipped just past the fog (beyond it is all haze).
    // When timing a frame, start from an idle GPU so the time is this frame's alone.
    if (this.timing) this.renderer.getContext().finish();
    const t0 = performance.now();
    if (this.sun.castShadow) this.farShadow.update(this.renderer, this.scene, pos, this.facing.x, this.facing.y, this.sunDir, this.treesShown);
    this.fine?.begin(this.renderer);
    const cam = this.camera;
    cam.near = 10;
    cam.far = 9000;
    cam.updateProjectionMatrix();
    this.renderer.clear();
    this.renderer.render(this.backdrop, cam);
    cam.near = 0.3;
    cam.far = FOG_END;
    cam.updateProjectionMatrix();
    this.renderer.clearDepth();
    this.renderer.render(this.scene, cam);
    this.fine?.end(this.renderer, cam);
    if (this.timing) this.timeDraw(t0);
  }

  /**
   * How long drawing a frame takes the device (ms, the median of a few), or null if it can't
   * be timed. The frame rate alone can't say: it is held to the screen's refresh rate, so a
   * frame that takes 5 ms and one that takes 15 ms both show 60 fps. Each timed frame waits for
   * the GPU before and after drawing, so this is for an occasional reading, not every frame.
   */
  drawTime(frames = 5): Promise<number | null> {
    this.timing?.done(null);
    return new Promise((done) => (this.timing = { left: frames, ms: [], done }));
  }

  private timeDraw(t0: number): void {
    const t = this.timing!;
    // Reading a pixel back waits until the GPU has finished drawing this frame.
    this.renderer.getContext().readPixels(0, 0, 1, 1, WebGL2RenderingContext.RGBA, WebGL2RenderingContext.UNSIGNED_BYTE, PIXEL);
    t.ms.push(performance.now() - t0);
    if (--t.left > 0) return;
    this.timing = null;
    const ms = t.ms.sort((a, b) => a - b);
    t.done(ms[Math.floor(ms.length / 2)]!);
  }

  dispose(): void {
    this.timing?.done(null);
    this.timing = null;
    this.scenery?.dispose();
    this.mist?.dispose();
    this.skyTex?.dispose();
    this.rain?.dispose();
    this.turbines.dispose();
    this.verge.dispose();
    this.grain.dispose();
    this.water.dispose();
    this.farShadow.dispose();
    this.farTrees?.dispose();
    this.treeShadows?.dispose();
    this.fine?.dispose();
    nearMap(this.sun, 0, SHADOW_HALF);
    this.flag?.dispose();
    this.birds.dispose();
    this.hills.geometry.dispose();
    disposeTree(this.scene);
    for (const d of this.disposables) d.dispose();
    this.renderer.dispose();
  }
}
