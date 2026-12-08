/**
 * Structured workouts for ERG mode: a list of steps (steady, ramp or free
 * ride), with targets relative to FTP or in absolute watts. Zwift .zwo files
 * are parsed into the same structure.
 */

export interface WorkoutStep {
  kind: 'steady' | 'ramp' | 'free';
  durationS: number;
  /** Target at the start of the step (fraction of FTP, or watts). */
  start: number;
  /** Target at the end (same as start for steady). */
  end: number;
  unit: 'ftp' | 'watts';
  cadenceRpm?: number;
  label?: string;
}

export interface Workout {
  id: string;
  name: string;
  description?: string;
  steps: WorkoutStep[];
  source: 'builtin' | 'zwo';
  /** Special handling at the end (e.g. estimate FTP from a ramp test). */
  special?: 'ramp-test' | 'ftp-20';
}

export interface WorkoutSummary {
  id: string;
  name: string;
  description?: string;
  durationS: number;
  source: Workout['source'];
  /** Intensity factor estimate (FTP-relative steps only). */
  stepCount: number;
}

export function workoutDuration(w: Workout): number {
  return w.steps.reduce((a, s) => a + s.durationS, 0);
}

export function summariseWorkout(w: Workout): WorkoutSummary {
  return {
    id: w.id,
    name: w.name,
    description: w.description,
    durationS: workoutDuration(w),
    source: w.source,
    stepCount: w.steps.length,
  };
}

export interface WorkoutPosition {
  index: number;
  step: WorkoutStep | null;
  stepElapsedS: number;
  stepRemainingS: number;
  done: boolean;
}

export function workoutAt(w: Workout, tS: number): WorkoutPosition {
  let acc = 0;
  for (let i = 0; i < w.steps.length; i++) {
    const s = w.steps[i]!;
    if (tS < acc + s.durationS) {
      return { index: i, step: s, stepElapsedS: tS - acc, stepRemainingS: acc + s.durationS - tS, done: false };
    }
    acc += s.durationS;
  }
  return { index: w.steps.length, step: null, stepElapsedS: 0, stepRemainingS: 0, done: true };
}

/** Target watts (unrounded) for a step at a point within it; null for free-ride steps. */
export function stepTarget(step: WorkoutStep, elapsedS: number, ftpW: number): number | null {
  if (step.kind === 'free') return null;
  const f = step.durationS > 0 ? Math.min(1, Math.max(0, elapsedS / step.durationS)) : 0;
  const v = step.start + (step.end - step.start) * (step.kind === 'ramp' ? f : 0);
  return step.unit === 'ftp' ? v * ftpW : v;
}

/** Start time (s) of each step. */
export function stepStarts(w: Workout): number[] {
  const out: number[] = [];
  let acc = 0;
  for (const s of w.steps) {
    out.push(acc);
    acc += s.durationS;
  }
  return out;
}

// ------------------------------------------------------------------ .zwo

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag);
  return m?.[1];
}
function num(tag: string, name: string): number | undefined {
  const v = attr(tag, name);
  if (v == null) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
function text(xml: string, el: string): string | undefined {
  const m = new RegExp(`<${el}>\\s*(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?\\s*</${el}>`, 'i').exec(xml);
  return m?.[1]?.trim() || undefined;
}

/** Parse a Zwift workout file. Targets are FTP fractions. */
export function parseZwo(xml: string, id: string): Workout {
  const body = /<workout>([\s\S]*)<\/workout>/i.exec(xml)?.[1];
  if (!body) throw new Error('no <workout> element');
  const steps: WorkoutStep[] = [];
  const re = /<(Warmup|Cooldown|SteadyState|Ramp|IntervalsT|FreeRide|MaxEffort|SolidState)\b([^>]*?)(\/>|>[\s\S]*?<\/\1>)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const el = m[1]!.toLowerCase();
    const tag = m[2]!;
    const dur = num(tag, 'Duration') ?? 0;
    const cad = num(tag, 'Cadence');
    switch (el) {
      case 'warmup':
      case 'cooldown':
      case 'ramp': {
        const lo = num(tag, 'PowerLow') ?? num(tag, 'Power') ?? 0.5;
        const hi = num(tag, 'PowerHigh') ?? lo;
        if (dur > 0)
          steps.push({ kind: 'ramp', durationS: dur, start: lo, end: hi, unit: 'ftp', cadenceRpm: cad, label: el === 'ramp' ? undefined : el === 'warmup' ? 'Warm-up' : 'Cool-down' });
        break;
      }
      case 'steadystate':
      case 'solidstate': {
        const p = num(tag, 'Power') ?? num(tag, 'PowerLow') ?? 0.6;
        if (dur > 0) steps.push({ kind: 'steady', durationS: dur, start: p, end: p, unit: 'ftp', cadenceRpm: cad });
        break;
      }
      case 'intervalst': {
        const reps = Math.max(1, Math.min(100, num(tag, 'Repeat') ?? 1));
        const on = num(tag, 'OnDuration') ?? 0;
        const off = num(tag, 'OffDuration') ?? 0;
        const onP = num(tag, 'OnPower') ?? num(tag, 'PowerOnHigh') ?? 1;
        const offP = num(tag, 'OffPower') ?? num(tag, 'PowerOffLow') ?? 0.5;
        for (let r = 0; r < reps; r++) {
          if (on > 0) steps.push({ kind: 'steady', durationS: on, start: onP, end: onP, unit: 'ftp', cadenceRpm: num(tag, 'Cadence'), label: `Interval ${r + 1}/${reps}` });
          if (off > 0) steps.push({ kind: 'steady', durationS: off, start: offP, end: offP, unit: 'ftp', cadenceRpm: num(tag, 'CadenceResting'), label: 'Recover' });
        }
        break;
      }
      case 'freeride':
      case 'maxeffort':
        if (dur > 0) steps.push({ kind: 'free', durationS: dur, start: 0, end: 0, unit: 'ftp', label: el === 'maxeffort' ? 'Max effort' : 'Free ride' });
        break;
    }
  }
  if (!steps.length) throw new Error('workout has no steps');
  return {
    id,
    name: (text(xml, 'name') ?? 'Imported workout').slice(0, 120),
    description: text(xml, 'description')?.slice(0, 1000),
    steps,
    source: 'zwo',
  };
}

// --------------------------------------------------------------- built-ins

const steady = (min: number, p: number, label?: string): WorkoutStep => ({ kind: 'steady', durationS: min * 60, start: p, end: p, unit: 'ftp', label });
const ramp = (min: number, a: number, b: number, label?: string): WorkoutStep => ({ kind: 'ramp', durationS: min * 60, start: a, end: b, unit: 'ftp', label });
const repeat = (n: number, on: [number, number], off: [number, number]): WorkoutStep[] =>
  Array.from({ length: n }, (_, i) => [steady(on[0], on[1], `Interval ${i + 1}/${n}`), steady(off[0], off[1], 'Recover')]).flat();

export const BUILTIN_WORKOUTS: Workout[] = [
  {
    id: 'recovery-30',
    name: 'Recovery spin · 30 min',
    description: 'Easy Zone 1 spinning. Keep it light; pair with a heart-rate cap.',
    source: 'builtin',
    steps: [ramp(5, 0.4, 0.5, 'Warm-up'), steady(20, 0.5), ramp(5, 0.5, 0.4, 'Cool-down')],
  },
  {
    id: 'endurance-45',
    name: 'Endurance · 45 min',
    description: 'Steady Zone 2 aerobic riding.',
    source: 'builtin',
    steps: [ramp(8, 0.45, 0.65, 'Warm-up'), steady(30, 0.68), ramp(7, 0.6, 0.45, 'Cool-down')],
  },
  {
    id: 'sweetspot-3x10',
    name: 'Sweet spot · 3 × 10 min',
    description: 'Three 10-minute blocks at 88–90 % FTP with 5 minutes easy between.',
    source: 'builtin',
    steps: [ramp(10, 0.45, 0.7, 'Warm-up'), ...repeat(3, [10, 0.89], [5, 0.55]), ramp(5, 0.55, 0.4, 'Cool-down')],
  },
  {
    id: 'vo2-5x3',
    name: 'VO₂ max · 5 × 3 min',
    description: 'Five hard 3-minute efforts at 115 % FTP, 3 minutes easy between.',
    source: 'builtin',
    steps: [ramp(10, 0.45, 0.75, 'Warm-up'), steady(3, 0.55), ...repeat(5, [3, 1.15], [3, 0.5]), ramp(7, 0.5, 0.4, 'Cool-down')],
  },
  {
    id: 'ramp-test',
    name: 'Ramp test (FTP estimate)',
    description: 'Starts at 100 W and adds 20 W every minute until you can’t hold it. FTP ≈ 75 % of your best 1-minute power. End the ride when you crack.',
    source: 'builtin',
    special: 'ramp-test',
    steps: [
      { kind: 'steady', durationS: 300, start: 100, end: 100, unit: 'watts', label: 'Warm-up' },
      ...Array.from({ length: 30 }, (_, i): WorkoutStep => ({ kind: 'steady', durationS: 60, start: 100 + i * 20, end: 100 + i * 20, unit: 'watts', label: `Step ${i + 1}` })),
    ],
  },
  {
    id: 'ftp-20',
    name: '20-minute FTP test',
    description:
      'Warm-up and openers in ERG, a 5-minute hard effort to take the edge off, then 20 minutes all-out where you set the power with your gears (best on a flat route). FTP ≈ 95 % of your 20-minute average. About an hour.',
    source: 'builtin',
    special: 'ftp-20',
    steps: [
      ramp(10, 0.45, 0.7, 'Warm-up'),
      steady(1, 0.95, 'Opener 1'),
      steady(1, 0.5, 'Easy'),
      steady(1, 0.95, 'Opener 2'),
      steady(2, 0.5, 'Easy'),
      steady(5, 1.05, '5 min hard'),
      steady(10, 0.5, 'Recover'),
      { kind: 'free', durationS: 1200, start: 0, end: 0, unit: 'ftp', label: '20 min all-out: the highest power you can hold' },
      ramp(10, 0.5, 0.4, 'Cool-down'),
    ],
  },
];

/** Default FTP guess when none is known: 2.5 W/kg, clamped. */
export function guessFtp(riderMassKg: number): number {
  return Math.round(Math.min(350, Math.max(120, riderMassKg * 2.5)) / 5) * 5;
}
