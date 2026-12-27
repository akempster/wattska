/**
 * Reading and writing FIT files: the bytes, and the few kinds of message a ride needs.
 *
 * A FIT file is a header, a run of messages, and a checksum. Each kind of message is described
 * once by a definition (which fields, of what type and size) and then sent as bare values in that
 * order. Numbers are whole: a field's scale and offset turn them into metres, m/s and so on. A
 * value that isn't known is sent as the largest its type can hold.
 *
 * Reading copes with files from other devices: either byte order, compressed times, fields and
 * messages we don't know, developer fields, and several files one after another.
 */

/** Seconds from 1970 to the FIT epoch, 31 December 1989 UTC. */
export const FIT_EPOCH_S = 631_065_600;

interface BaseType {
  code: number;
  size: number;
  /** What stands for "not known". */
  invalid: number;
  min: number;
  max: number;
  get: (d: DataView, at: number, le: boolean) => number;
  set: (d: DataView, at: number, v: number) => void;
}

const whole = (code: number, size: 1 | 2 | 4, signed = false, zeroInvalid = false): BaseType => {
  const top = 2 ** (size * 8 - (signed ? 1 : 0)) - 1;
  return {
    code,
    size,
    invalid: zeroInvalid ? 0 : top,
    min: signed ? -top - 1 : zeroInvalid ? 1 : 0,
    max: zeroInvalid ? top : top - 1,
    get: (d, at, le) =>
      size === 1 ? (signed ? d.getInt8(at) : d.getUint8(at)) : size === 2 ? (signed ? d.getInt16(at, le) : d.getUint16(at, le)) : signed ? d.getInt32(at, le) : d.getUint32(at, le),
    set: (d, at, v) =>
      size === 1 ? (signed ? d.setInt8(at, v) : d.setUint8(at, v)) : size === 2 ? (signed ? d.setInt16(at, v, true) : d.setUint16(at, v, true)) : signed ? d.setInt32(at, v, true) : d.setUint32(at, v, true),
  };
};

const TYPES = {
  enum: whole(0x00, 1),
  uint8: whole(0x02, 1),
  sint16: whole(0x83, 2, true),
  uint16: whole(0x84, 2),
  sint32: whole(0x85, 4, true),
  uint32: whole(0x86, 4),
  uint32z: whole(0x8c, 4, false, true),
} as const;
const STRING = 0x07;

/** The types a file may use, by code. Ones left out (64-bit, bytes) hold nothing a ride needs. */
const BY_CODE = new Map<number, BaseType>(
  [
    ...Object.values(TYPES),
    whole(0x01, 1, true),
    whole(0x0a, 1, false, true),
    whole(0x8b, 2, false, true),
    { code: 0x88, size: 4, invalid: NaN, min: -Infinity, max: Infinity, get: (d, at, le) => d.getFloat32(at, le), set: () => {} } satisfies BaseType,
    { code: 0x89, size: 8, invalid: NaN, min: -Infinity, max: Infinity, get: (d, at, le) => d.getFloat64(at, le), set: () => {} } satisfies BaseType,
  ].map((t) => [t.code, t]),
);

// ------------------------------------------------------------- what the numbers mean

type Names = Record<number, string>;

const EVENT: Names = { 0: 'timer', 8: 'session', 9: 'lap', 26: 'activity' };
const EVENT_TYPE: Names = { 0: 'start', 1: 'stop', 4: 'stopAll', 8: 'stopDisable', 9: 'stopDisableAll' };
const LAP_TRIGGER: Names = { 0: 'manual', 1: 'time', 2: 'distance', 3: 'positionStart', 4: 'positionLap', 5: 'positionWaypoint', 6: 'positionMarked', 7: 'sessionEnd', 8: 'fitnessEquipment' };
const SPORT: Names = { 0: 'generic', 1: 'running', 2: 'cycling', 3: 'transition', 4: 'fitnessEquipment', 5: 'swimming', 10: 'training', 11: 'walking', 17: 'hiking', 21: 'eBiking' };
const SUB_SPORT: Names = {
  0: 'generic', 1: 'treadmill', 2: 'street', 3: 'trail', 4: 'track', 5: 'spin', 6: 'indoorCycling', 7: 'road', 8: 'mountain', 9: 'downhill', 10: 'recumbent',
  11: 'cyclocross', 12: 'handCycling', 13: 'trackCycling', 28: 'eBikeFitness', 29: 'bmx', 46: 'gravelCycling', 47: 'eBikeMountain', 48: 'commuting', 49: 'mixedSurface', 58: 'virtualActivity',
};

interface Field {
  num: number;
  type: keyof typeof TYPES | 'string';
  scale: number;
  offset: number;
  /** Names for the numbers, where they stand for something. */
  names?: Names;
  /** Times are ms since 1970 on our side. */
  time?: boolean;
}

const f = (num: number, type: Field['type'], scale = 1, offset = 0): Field => ({ num, type, scale, offset });
const named = (num: number, names: Names): Field => ({ ...f(num, 'enum'), names });
const time = (num: number): Field => ({ ...f(num, 'uint32'), time: true });

/** The fields a lap and a session share, though not all by the same number. */
const totals = (n: Record<'avgSpeed' | 'maxSpeed' | 'avgHeartRate' | 'maxHeartRate' | 'avgCadence' | 'maxCadence' | 'avgPower' | 'maxPower' | 'totalAscent' | 'normalizedPower' | 'totalWork' | 'enhancedAvgSpeed' | 'enhancedMaxSpeed', number>) => ({
  messageIndex: f(254, 'uint16'),
  timestamp: time(253),
  event: named(0, EVENT),
  eventType: named(1, EVENT_TYPE),
  startTime: time(2),
  totalElapsedTime: f(7, 'uint32', 1000),
  totalTimerTime: f(8, 'uint32', 1000),
  totalDistance: f(9, 'uint32', 100),
  totalCalories: f(11, 'uint16'),
  avgSpeed: f(n.avgSpeed, 'uint16', 1000),
  maxSpeed: f(n.maxSpeed, 'uint16', 1000),
  avgHeartRate: f(n.avgHeartRate, 'uint8'),
  maxHeartRate: f(n.maxHeartRate, 'uint8'),
  avgCadence: f(n.avgCadence, 'uint8'),
  maxCadence: f(n.maxCadence, 'uint8'),
  avgPower: f(n.avgPower, 'uint16'),
  maxPower: f(n.maxPower, 'uint16'),
  totalAscent: f(n.totalAscent, 'uint16'),
  normalizedPower: f(n.normalizedPower, 'uint16'),
  totalWork: f(n.totalWork, 'uint32'),
  enhancedAvgSpeed: f(n.enhancedAvgSpeed, 'uint32', 1000),
  enhancedMaxSpeed: f(n.enhancedMaxSpeed, 'uint32', 1000),
});

const MESSAGES = {
  fileId: {
    num: 0,
    fields: { type: named(0, { 4: 'activity' }), manufacturer: f(1, 'uint16'), product: f(2, 'uint16'), serialNumber: f(3, 'uint32z'), timeCreated: time(4) },
  },
  session: {
    num: 18,
    fields: {
      ...totals({
        avgSpeed: 14, maxSpeed: 15, avgHeartRate: 16, maxHeartRate: 17, avgCadence: 18, maxCadence: 19, avgPower: 20, maxPower: 21,
        totalAscent: 22, normalizedPower: 34, totalWork: 48, enhancedAvgSpeed: 124, enhancedMaxSpeed: 125,
      }),
      sport: named(5, SPORT),
      subSport: named(6, SUB_SPORT),
      firstLapIndex: f(25, 'uint16'),
      numLaps: f(26, 'uint16'),
      trigger: named(28, { 0: 'activityEnd' }),
    },
  },
  lap: {
    num: 19,
    fields: {
      ...totals({
        avgSpeed: 13, maxSpeed: 14, avgHeartRate: 15, maxHeartRate: 16, avgCadence: 17, maxCadence: 18, avgPower: 19, maxPower: 20,
        totalAscent: 21, normalizedPower: 33, totalWork: 41, enhancedAvgSpeed: 110, enhancedMaxSpeed: 111,
      }),
      lapTrigger: named(24, LAP_TRIGGER),
      sport: named(25, SPORT),
      subSport: named(39, SUB_SPORT),
    },
  },
  record: {
    num: 20,
    fields: {
      timestamp: time(253),
      positionLat: f(0, 'sint32'),
      positionLong: f(1, 'sint32'),
      altitude: f(2, 'uint16', 5, 500),
      heartRate: f(3, 'uint8'),
      cadence: f(4, 'uint8'),
      distance: f(5, 'uint32', 100),
      speed: f(6, 'uint16', 1000),
      power: f(7, 'uint16'),
      grade: f(9, 'sint16', 100),
      enhancedSpeed: f(73, 'uint32', 1000),
      enhancedAltitude: f(78, 'uint32', 5, 500),
    },
  },
  event: { num: 21, fields: { timestamp: time(253), event: named(0, EVENT), eventType: named(1, EVENT_TYPE), eventGroup: f(4, 'uint8') } },
  deviceInfo: {
    num: 23,
    fields: {
      timestamp: time(253), deviceIndex: f(0, 'uint8'), manufacturer: f(2, 'uint16'), serialNumber: f(3, 'uint32z'), product: f(4, 'uint16'),
      softwareVersion: f(5, 'uint16', 100), productName: f(27, 'string'),
    },
  },
  activity: {
    num: 34,
    fields: {
      timestamp: time(253), totalTimerTime: f(0, 'uint32', 1000), numSessions: f(1, 'uint16'), type: named(2, { 0: 'manual' }),
      event: named(3, EVENT), eventType: named(4, EVENT_TYPE), localTimestamp: f(5, 'uint32'),
    },
  },
} satisfies Record<string, { num: number; fields: Record<string, Field> }>;

export type FitKind = keyof typeof MESSAGES;
/** A message's values, in everyday units; times in ms since 1970. Fields with nothing known are left out. */
export type FitValues<K extends FitKind> = { [F in keyof (typeof MESSAGES)[K]['fields']]?: number | string };
export type FitMessage = { [K in FitKind]: { kind: K; values: FitValues<K> } }[FitKind];

const KIND_OF = new Map(Object.entries(MESSAGES).map(([kind, m]) => [m.num, kind as FitKind]));
const FIELD_OF = new Map(Object.entries(MESSAGES).map(([kind, m]) => [kind as FitKind, new Map(Object.entries(m.fields as Record<string, Field>).map(([name, x]) => [x.num, { name, ...x }]))]));

/** The FIT checksum (CRC-16, reflected 0xA001) of bytes `from` up to `to`. */
function crc16(b: Uint8Array, from: number, to: number): number {
  let crc = 0;
  for (let i = from; i < to; i++) {
    crc ^= b[i]!;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
  }
  return crc;
}

// ------------------------------------------------------------- writing

const PROTOCOL_2_0 = 0x20;
const PROFILE_VERSION = 21_000;
const HEADER = 14;

/** A value as the whole number a field holds, or null if it can't hold it. */
function toRaw(field: Field, v: number | string): number | null {
  if (typeof v === 'string') {
    const n = Object.entries(field.names ?? {}).find(([, name]) => name === v)?.[0];
    if (n == null) throw new Error(`FIT has no "${v}" here`);
    return Number(n);
  }
  const t = TYPES[field.type as keyof typeof TYPES];
  const raw = field.time ? Math.floor(v / 1000) - FIT_EPOCH_S : Math.round((v + field.offset) * field.scale);
  return raw >= t.min && raw <= t.max ? raw : null;
}

export function writeFit(messages: readonly FitMessage[]): Uint8Array<ArrayBuffer> {
  let buf = new Uint8Array(1 << 16);
  let view = new DataView(buf.buffer);
  let at = HEADER;
  const room = (n: number) => {
    if (at + n <= buf.length) return;
    const bigger = new Uint8Array(Math.max(buf.length * 2, at + n));
    bigger.set(buf);
    buf = bigger;
    view = new DataView(buf.buffer);
  };
  // A file can have 16 definitions in use at once; past that the oldest is replaced.
  const slots: string[] = [];
  let next = 0;

  for (const { kind, values } of messages) {
    const { num, fields } = MESSAGES[kind] as { num: number; fields: Record<string, Field> };
    const parts: { field: Field; size: number; code: number; raw: number; text?: Uint8Array }[] = [];
    for (const [name, v] of Object.entries(values)) {
      if (v == null) continue;
      const field = fields[name]!;
      if (field.type === 'string') {
        const text = new TextEncoder().encode(`${v}\0`);
        if (text.length > 255) throw new Error('FIT text is too long');
        parts.push({ field, size: text.length, code: STRING, raw: 0, text });
        continue;
      }
      const t = TYPES[field.type];
      parts.push({ field, size: t.size, code: t.code, raw: toRaw(field, v) ?? t.invalid });
    }
    const shape = `${num}:${parts.map((p) => `${p.field.num}/${p.size}`).join()}`;
    let slot = slots.indexOf(shape);
    room(6 + parts.length * 3 + 1 + parts.reduce((n, p) => n + p.size, 0));
    if (slot < 0) {
      slot = next;
      next = (next + 1) % 16;
      slots[slot] = shape;
      buf[at++] = 0x40 | slot;
      buf[at++] = 0; // reserved
      buf[at++] = 0; // little endian
      view.setUint16(at, num, true);
      at += 2;
      buf[at++] = parts.length;
      for (const p of parts) {
        buf[at++] = p.field.num;
        buf[at++] = p.size;
        buf[at++] = p.code;
      }
    }
    buf[at++] = slot;
    for (const p of parts) {
      if (p.text) buf.set(p.text, at);
      else TYPES[p.field.type as keyof typeof TYPES].set(view, at, p.raw);
      at += p.size;
    }
  }

  room(2);
  buf[0] = HEADER;
  buf[1] = PROTOCOL_2_0;
  view.setUint16(2, PROFILE_VERSION, true);
  view.setUint32(4, at - HEADER, true);
  buf.set([0x2e, 0x46, 0x49, 0x54], 8); // ".FIT"
  view.setUint16(12, crc16(buf, 0, 12), true);
  view.setUint16(at, crc16(buf, 0, at), true);
  return buf.slice(0, at + 2);
}

// ------------------------------------------------------------- reading

export type FitFile = { [K in FitKind]: FitValues<K>[] } & { errors: string[] };

interface Definition {
  kind: FitKind | undefined;
  le: boolean;
  fields: { num: number; size: number; code: number }[];
  size: number;
}

/** Whether these bytes start as a FIT file does. */
export function isFit(b: Uint8Array): boolean {
  return b.length >= 12 && (b[0] === 12 || b[0] === 14) && b[8] === 0x2e && b[9] === 0x46 && b[10] === 0x49 && b[11] === 0x54;
}

/** Everything of use in a FIT file. A damaged one gives what could be read, and says so in `errors`. */
export function readFit(b: Uint8Array): FitFile {
  const out: FitFile = { fileId: [], session: [], lap: [], record: [], event: [], deviceInfo: [], activity: [], errors: [] };
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let start = 0;
  while (start < b.length) {
    const rest = b.subarray(start);
    if (!isFit(rest)) {
      out.errors.push(start ? 'unknown data after the end' : 'not a FIT file');
      break;
    }
    const from = start + rest[0]!;
    const end = from + view.getUint32(start + 4, true);
    if (end + 2 > b.length) out.errors.push('the file is cut short');
    else if (crc16(b, start, end) !== view.getUint16(end, true)) out.errors.push('CRC check failed');
    readMessages(view, from, Math.min(end, b.length), out);
    start = end + 2;
  }
  return out;
}

function readMessages(view: DataView, from: number, end: number, out: FitFile) {
  const defs: (Definition | undefined)[] = [];
  /** The last full time (s since the FIT epoch), which compressed ones count on from. */
  let clock = 0;
  let at = from;
  while (at < end) {
    const head = view.getUint8(at++);
    const compressed = (head & 0x80) !== 0;
    if (!compressed && head & 0x40) {
      if (at + 5 > end) return;
      const le = view.getUint8(at + 1) === 0;
      const kind = KIND_OF.get(view.getUint16(at + 2, le));
      const n = view.getUint8(at + 4);
      at += 5;
      const def: Definition = { kind, le, fields: [], size: 0 };
      if (at + n * 3 > end) return;
      for (let i = 0; i < n; i++, at += 3) {
        const size = view.getUint8(at + 1);
        def.fields.push({ num: view.getUint8(at), size, code: view.getUint8(at + 2) });
        def.size += size;
      }
      if (head & 0x20) {
        // Developer fields: only their size matters, to step over them.
        if (at >= end) return;
        const devs = view.getUint8(at++);
        if (at + devs * 3 > end) return;
        for (let i = 0; i < devs; i++, at += 3) def.size += view.getUint8(at + 1);
      }
      defs[head & 0x0f] = def;
      continue;
    }
    const def = defs[compressed ? (head >> 5) & 3 : head & 0x0f];
    if (!def) {
      out.errors.push('a message came before its definition');
      return;
    }
    if (at + def.size > end) return; // cut short, already reported
    const values: Record<string, number | string> = {};
    if (compressed) {
      const low = head & 0x1f;
      clock = clock - (clock & 0x1f) + low + (low < (clock & 0x1f) ? 32 : 0);
      values.timestamp = (clock + FIT_EPOCH_S) * 1000;
    }
    const known = def.kind && FIELD_OF.get(def.kind)!;
    let p = at;
    for (const x of def.fields) {
      const field = known?.get(x.num);
      if (x.num === 253 && x.size === 4) {
        const t = view.getUint32(p, def.le);
        if (t !== 0xffff_ffff) clock = t;
      }
      if (field) {
        const v = readValue(view, p, x, def.le, field);
        if (v != null) values[field.name] = v;
      }
      p += x.size;
    }
    at += def.size;
    if (def.kind) (out[def.kind] as Record<string, number | string>[]).push(values);
  }
}

function readValue(view: DataView, at: number, x: { size: number; code: number }, le: boolean, field: Field): number | string | null {
  if (field.type === 'string') {
    if (x.code !== STRING) return null;
    const bytes = new Uint8Array(view.buffer, view.byteOffset + at, x.size);
    const stop = bytes.indexOf(0);
    return new TextDecoder().decode(stop < 0 ? bytes : bytes.subarray(0, stop)) || null;
  }
  // The file says how each number is stored; a list of them isn't something we use.
  const t = BY_CODE.get(x.code);
  if (!t || x.size !== t.size) return null;
  const raw = t.get(view, at, le);
  if (raw === t.invalid || Number.isNaN(raw)) return null;
  if (field.time) return (raw + FIT_EPOCH_S) * 1000;
  if (field.names) return field.names[raw] ?? raw;
  return raw / field.scale - field.offset;
}
