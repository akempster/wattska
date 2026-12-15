/**
 * How the rider and bike look: what the bike shops stock, and the career level
 * each thing needs. Looks only: nothing here changes how fast you go.
 *
 * The rider's choices are part of their profile (server data, never the repo).
 * The jersey's main colour is any colour they like (`jerseyColour`); everything
 * else is picked from this list.
 */
import { DEFAULT_JERSEY_COLOUR, type RiderProfile } from './profile.ts';

export type LookSlot = 'jersey' | 'shorts' | 'helmet' | 'shoes' | 'frame' | 'wheels' | 'tape';

export interface LookItem {
  id: string;
  name: string;
  /** Career level that unlocks it (1: everyone has it). */
  level: number;
  /** The item's colour; for a jersey, the colour of its trim. Wheels: the rim's. */
  colour: string;
}

export interface LookSlotInfo {
  id: LookSlot;
  name: string;
  /** The first is what you start with. */
  items: LookItem[];
}

const item = (id: string, name: string, level: number, colour: string): LookItem => ({ id, name, level, colour });

export const LOOKS: readonly LookSlotInfo[] = [
  {
    id: 'jersey',
    name: 'Jersey style',
    items: [
      item('plain', 'Plain', 1, ''),
      item('white-sleeves', 'White sleeves', 2, '#f4f5f6'),
      item('black-sleeves', 'Black sleeves', 3, '#1d2127'),
      item('white-band', 'White band', 5, '#f4f5f6'),
      item('black-band', 'Black band', 7, '#1d2127'),
      item('gold-band', 'Gold band', 12, '#d9a521'),
    ],
  },
  {
    id: 'shorts',
    name: 'Shorts',
    items: [item('black', 'Black', 1, '#1d2127'), item('navy', 'Navy', 2, '#1f3157'), item('grey', 'Grey', 4, '#6b737d'), item('burgundy', 'Burgundy', 6, '#6a1f30')],
  },
  {
    id: 'helmet',
    name: 'Helmet',
    items: [
      item('white', 'White', 1, '#f4f5f6'),
      item('black', 'Black', 1, '#22262c'),
      item('red', 'Red', 3, '#c8322b'),
      item('blue', 'Blue', 4, '#2463b8'),
      item('lime', 'Lime', 6, '#a8d52a'),
      item('gold', 'Gold', 15, '#d9a521'),
    ],
  },
  {
    id: 'shoes',
    name: 'Shoes',
    items: [item('black', 'Black', 1, '#15181c'), item('white', 'White', 2, '#f2f3f5'), item('red', 'Red', 5, '#c8322b'), item('gold', 'Gold', 12, '#d9a521')],
  },
  {
    id: 'frame',
    name: 'Frame',
    items: [
      item('graphite', 'Graphite', 1, '#2e3540'),
      item('white', 'White', 2, '#e9ecef'),
      item('red', 'Red', 3, '#b92b27'),
      item('blue', 'Blue', 4, '#1f5fae'),
      item('green', 'Racing green', 6, '#1f5a3c'),
      item('orange', 'Orange', 8, '#e2711d'),
      item('gold', 'Gold', 15, '#c9981f'),
    ],
  },
  {
    id: 'wheels',
    name: 'Wheels',
    items: [item('deep', 'Deep rims', 1, '#4a525c'), item('shallow', 'Shallow rims', 1, '#9aa3ad'), item('deeper', 'Extra-deep rims', 5, '#23272d'), item('disc', 'Rear disc', 10, '#23272d')],
  },
  {
    id: 'tape',
    name: 'Bar tape',
    items: [item('black', 'Black', 1, '#15181c'), item('white', 'White', 2, '#f2f3f5'), item('red', 'Red', 3, '#c8322b'), item('tan', 'Tan', 7, '#a5713f')],
  },
];

/** What the rider picked, by slot; slots still as they started are left out. */
export type LookChoice = Partial<Record<LookSlot, string>>;

const slot = (id: LookSlot) => LOOKS.find((s) => s.id === id)!;

/** The item chosen for a slot, or the one you start with. */
export const lookItem = (choice: LookChoice | undefined, id: LookSlot): LookItem => slot(id).items.find((i) => i.id === choice?.[id]) ?? slot(id).items[0]!;

/** Keep valid choices; the starting items, unknown slots and items are dropped. Undefined when nothing is left. */
export function normaliseLook(raw: unknown): LookChoice | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: LookChoice = {};
  for (const s of LOOKS) {
    const v = (raw as Record<string, unknown>)[s.id];
    if (typeof v === 'string' && s.items.slice(1).some((i) => i.id === v)) out[s.id] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Everything a view needs to draw the rider: plain colours and shapes. */
export interface RiderLook {
  jersey: string;
  /** Where the jersey's second colour goes, if it has one. */
  trim: 'sleeves' | 'band' | null;
  trimColour: string;
  shorts: string;
  helmet: string;
  shoes: string;
  frame: string;
  wheels: 'shallow' | 'deep' | 'deeper' | 'disc';
  rim: string;
  tape: string;
}

export function riderLook(p: Pick<RiderProfile, 'jerseyColour' | 'look'>): RiderLook {
  const of = (id: LookSlot) => lookItem(p.look, id);
  const j = of('jersey');
  return {
    jersey: p.jerseyColour ?? DEFAULT_JERSEY_COLOUR,
    trim: j.id.endsWith('-sleeves') ? 'sleeves' : j.id.endsWith('-band') ? 'band' : null,
    trimColour: j.colour,
    shorts: of('shorts').colour,
    helmet: of('helmet').colour,
    shoes: of('shoes').colour,
    frame: of('frame').colour,
    wheels: of('wheels').id as RiderLook['wheels'],
    rim: of('wheels').colour,
    tape: of('tape').colour,
  };
}

/** Things that a rise in level unlocked. */
export const unlockedBetween = (before: number, after: number): LookItem[] => LOOKS.flatMap((s) => s.items.filter((i) => i.level > before && i.level <= after));
