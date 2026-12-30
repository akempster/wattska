/**
 * Input bindings: which button or key does what. Inputs are named
 * "<source>:<code>": `click:up` (Zwift controller button), `key:ArrowUp`
 * (keyboard or a remote that acts as one) and `pad:12` (standard gamepad
 * button). A setup stores only the bindings that differ from the defaults.
 */

export const CONTROL_ACTIONS = [
  { id: 'up', label: 'Up: harder gear, +10 W (ERG), +5 % (workout)' },
  { id: 'down', label: 'Down: easier gear, −10 W (ERG), −5 % (workout)' },
  { id: 'pause', label: 'Start / pause' },
  { id: 'lap', label: 'Lap' },
  { id: 'skip', label: 'Skip workout step' },
  { id: 'standup-skip', label: 'Skip stand-up prompt' },
  { id: 'racing-line', label: 'Racing line on / off' },
  { id: 'turn-left', label: 'Left: turn left at a junction, else move a lane left' },
  { id: 'turn-right', label: 'Right: turn right at a junction, else move a lane right' },
  { id: 'turn-round', label: 'Turn round (when stopped, in Wattska Valley)' },
  { id: 'map', label: 'Map on / off (in Wattska Valley)' },
  { id: 'mark', label: 'Drop a marker (test rides on the simulator)' },
  { id: 'none', label: 'Nothing' },
] as const;
export type ControlActionId = (typeof CONTROL_ACTIONS)[number]['id'];
/** Actions that do something (everything except 'none'). */
export type ControlAction = Exclude<ControlActionId, 'none'>;

export type InputSource = 'click' | 'key' | 'pad';
export type Bindings = Record<string, ControlActionId>;

export const inputId = (source: InputSource, code: string | number) => `${source}:${code}`;

/**
 * Defaults. Zwift controllers: up/down shift and left/right steer, on both
 * the left puck's arrows and the right puck's Y/B and Z/A. Keyboard and gamepad
 * follow the same idea.
 */
export const DEFAULT_BINDINGS: Readonly<Bindings> = {
  // Zwift Click v2 / Play / Ride (and the original Click's + / −)
  'click:up': 'up',
  'click:down': 'down',
  'click:plus': 'up',
  'click:minus': 'down',
  'click:shiftUpLeft': 'up',
  'click:shiftUpRight': 'up',
  'click:shiftDownLeft': 'down',
  'click:shiftDownRight': 'down',
  'click:left': 'turn-left',
  'click:right': 'turn-right',
  // The Click v2's right puck alone can ride (its left puck locks after a
  // minute without Zwift): Y / B shift, Z / A steer, laid out as on the puck.
  'click:y': 'up',
  'click:b': 'down',
  'click:z': 'turn-left',
  'click:a': 'turn-right',
  // Keyboard and remotes that act as keyboards
  'key:ArrowUp': 'up',
  'key:ArrowDown': 'down',
  'key:ArrowLeft': 'turn-left',
  'key:ArrowRight': 'turn-right',
  'key:PageUp': 'up',
  'key:PageDown': 'down',
  'key:AudioVolumeUp': 'up',
  'key:AudioVolumeDown': 'down',
  'key:MediaTrackNext': 'up',
  'key:MediaTrackPrevious': 'down',
  'key:+': 'up',
  'key:=': 'up',
  'key:-': 'down',
  'key:Space': 'pause',
  'key:Enter': 'pause',
  'key:MediaPlayPause': 'pause',
  'key:l': 'lap',
  'key:s': 'skip',
  'key:x': 'standup-skip',
  'key:m': 'mark',
  'key:u': 'turn-round',
  'key:n': 'map',
  // Standard-mapping gamepad
  'pad:0': 'pause', // A / cross
  'pad:1': 'lap', // B / circle
  'pad:2': 'skip', // X / square
  'pad:3': 'standup-skip', // Y / triangle
  'pad:4': 'down', // LB
  'pad:5': 'up', // RB
  'pad:12': 'up', // d-pad up
  'pad:13': 'down', // d-pad down
  'pad:14': 'turn-left', // d-pad left
  'pad:15': 'turn-right', // d-pad right
};

/** Keyboard codes as stored: one name per key, letters lower-case. */
export function keyCode(key: string): string {
  if (key === ' ') return 'Space';
  return key.length === 1 ? key.toLowerCase() : key;
}

/** What an input does with these overrides. Unknown inputs do nothing. */
export function actionFor(overrides: Bindings | undefined, input: string): ControlAction | null {
  const a = overrides?.[input] ?? DEFAULT_BINDINGS[input];
  return a && a !== 'none' ? a : null;
}

export function isControlAction(v: unknown): v is ControlActionId {
  return CONTROL_ACTIONS.some((a) => a.id === v);
}

const INPUT_RE = /^(click|key|pad):[^\s:]{1,32}$/;

/** Keep valid entries that differ from the defaults (at most 200). */
export function normaliseBindings(raw: unknown): Bindings {
  const out: Bindings = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 200)) {
    if (INPUT_RE.test(k) && isControlAction(v) && DEFAULT_BINDINGS[k] !== v) out[k] = v;
  }
  return out;
}

/** All bound inputs for a source, defaults merged with overrides, in a stable order. */
export function bindingsFor(overrides: Bindings | undefined, source: InputSource): [string, ControlActionId][] {
  const all = { ...DEFAULT_BINDINGS, ...(overrides ?? {}) };
  return Object.entries(all).filter(([k]) => k.startsWith(`${source}:`));
}
