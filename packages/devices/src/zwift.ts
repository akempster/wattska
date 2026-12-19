/**
 * Zwift Click / Play / Ride controllers over Bluetooth.
 *
 * Protocol as documented by the open-source community (BikeControl /
 * SwiftControl, zwiftplay). NOT yet verified against our own hardware: every
 * notification is logged raw so the first real session can confirm or
 * correct the button tables below.
 *
 * - Custom service with three characteristics: async (notify: button
 *   events), sync RX (write: our commands) and sync TX (indicate: replies).
 * - Handshake: write "RideOn"; the controller answers "RideOn…".
 * - Current firmware sends button messages in the clear. Old Click firmware
 *   encrypts them (ECDH + AES-CCM); that is not supported here: update the
 *   Click's firmware with the Zwift Companion app instead.
 * - Messages start with a type byte followed by a protobuf body.
 */
import { BleDevice } from './ble.ts';
import { requestDevice } from './bluetooth.ts';
import { toHex, UUID } from './protocol.ts';
import { tracer } from './trace.ts';

export const ZWIFT_UUID = {
  /** Service used by the original Click and Play. */
  SERVICE: '00000001-19ca-4651-86e5-fa29dcdd09d1',
  /** Service used by newer controllers (Ride, Click v2). Same characteristics. */
  SERVICE_FC82: 0xfc82,
  ASYNC: '00000002-19ca-4651-86e5-fa29dcdd09d1',
  SYNC_RX: '00000003-19ca-4651-86e5-fa29dcdd09d1',
  SYNC_TX: '00000004-19ca-4651-86e5-fa29dcdd09d1',
} as const;

/** Bluetooth SIG company identifier for Zwift. */
export const ZWIFT_COMPANY_ID = 0x094a;

export const RIDE_ON = new TextEncoder().encode('RideOn');

export const ZWIFT_MSG = {
  PLAY_KEYPAD: 0x07,
  EMPTY: 0x15,
  BATTERY: 0x19,
  RIDE_KEYPAD: 0x23,
  CLICK_KEYPAD: 0x37,
} as const;

/** Buttons we name. Click has plus/minus; Play and Ride have more. */
export type ZwiftButton =
  | 'plus'
  | 'minus'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'a'
  | 'b'
  | 'y'
  | 'z'
  | 'shiftUpLeft'
  | 'shiftDownLeft'
  | 'shiftUpRight'
  | 'shiftDownRight'
  | 'powerUpLeft'
  | 'powerUpRight'
  | 'onOffLeft'
  | 'onOffRight'
  | 'shift'
  | 'on'
  /** A bitmap bit we have no name for yet (shown on the device page so it can be identified). */
  | `bit${number}`;

// ------------------------------------------------------------ protobuf

/** Read the top-level varint fields of a protobuf message (others are skipped). */
export function protoVarints(b: Uint8Array): Map<number, number> {
  const out = new Map<number, number>();
  let i = 0;
  const varint = (): number => {
    let v = 0;
    let mul = 1;
    for (let n = 0; n < 10; n++) {
      if (i >= b.length) throw new Error('truncated varint');
      const byte = b[i++]!;
      v += (byte & 0x7f) * mul;
      if (!(byte & 0x80)) return v;
      mul *= 128;
    }
    throw new Error('varint too long');
  };
  while (i < b.length) {
    const key = varint();
    const field = Math.floor(key / 8);
    const wire = key & 7;
    if (wire === 0) out.set(field, varint());
    else if (wire === 2) {
      const len = varint(); // read first: `i += varint()` would use the old i
      i += len;
    }
    else if (wire === 1) i += 8;
    else if (wire === 5) i += 4;
    else throw new Error(`unsupported wire type ${wire}`);
  }
  return out;
}

// ------------------------------------------------------------ decoding

/** Ride keypad bitmap (field 1). A bit is CLEAR while the button is pressed. */
const RIDE_BITS: [number, ZwiftButton][] = [
  [0x00001, 'left'],
  [0x00002, 'up'],
  [0x00004, 'right'],
  [0x00008, 'down'],
  [0x00010, 'a'],
  [0x00020, 'b'],
  [0x00040, 'y'],
  [0x00080, 'z'], // Click v2 (confirmed on hardware)
  [0x00100, 'z'], // Ride, per community notes
  [0x00200, 'shiftUpLeft'],
  [0x00400, 'shiftDownLeft'],
  [0x00800, 'powerUpLeft'],
  [0x01000, 'onOffLeft'],
  [0x02000, 'shiftUpRight'],
  [0x04000, 'shiftDownRight'],
  [0x10000, 'powerUpRight'],
  [0x20000, 'onOffRight'],
];

/** Play keypad fields; value 0 means pressed. Field 1 says which hand (0 = right). */
const PLAY_FIELDS: Record<'left' | 'right', [number, ZwiftButton][]> = {
  right: [
    [2, 'y'],
    [3, 'z'],
    [4, 'a'],
    [5, 'b'],
    [6, 'shiftUpRight'],
    [7, 'onOffRight'],
  ],
  left: [
    [2, 'up'],
    [3, 'left'],
    [4, 'right'],
    [5, 'down'],
    [6, 'shiftDownLeft'],
    [7, 'onOffLeft'],
  ],
};

export type ZwiftMessage =
  | { type: 'buttons'; source: 'click' | 'play' | 'ride'; pressed: ZwiftButton[]; side?: 'left' | 'right' }
  | { type: 'battery'; level: number }
  | { type: 'empty' }
  | { type: 'rideOn' }
  | { type: 'unknown'; id: number };

export function decodeZwift(bytes: Uint8Array): ZwiftMessage {
  if (bytes.length >= RIDE_ON.length && RIDE_ON.every((c, i) => bytes[i] === c)) return { type: 'rideOn' };
  const id = bytes[0];
  if (id == null) return { type: 'unknown', id: -1 };
  const body = bytes.subarray(1);
  try {
    switch (id) {
      case ZWIFT_MSG.CLICK_KEYPAD: {
        const f = protoVarints(body);
        const pressed: ZwiftButton[] = [];
        if (f.get(1) === 0) pressed.push('plus');
        if (f.get(2) === 0) pressed.push('minus');
        return { type: 'buttons', source: 'click', pressed };
      }
      case ZWIFT_MSG.PLAY_KEYPAD: {
        const f = protoVarints(body);
        const side = f.get(1) === 1 ? 'left' : 'right';
        const pressed = PLAY_FIELDS[side].filter(([n]) => f.get(n) === 0).map(([, b]) => b);
        return { type: 'buttons', source: 'play', pressed, side };
      }
      case ZWIFT_MSG.RIDE_KEYPAD: {
        const map = protoVarints(body).get(1);
        if (map == null) return { type: 'buttons', source: 'ride', pressed: [] };
        const pressed: ZwiftButton[] = RIDE_BITS.filter(([bit]) => (map & bit) === 0).map(([, b]) => b);
        // Bits 0–17 are buttons; report clear bits we don't know by number.
        for (let n = 0; n < 18; n++) {
          const bit = 1 << n;
          if ((map & bit) === 0 && !RIDE_BITS.some(([b]) => b === bit)) pressed.push(`bit${n}`);
        }
        return { type: 'buttons', source: 'ride', pressed };
      }
      case ZWIFT_MSG.BATTERY: {
        // Field 2 on the Click v2 (seen: 19 10 64 = 100 %); field 1 in older notes.
        const f = protoVarints(body);
        const level = f.get(2) ?? f.get(1);
        return level == null ? { type: 'unknown', id } : { type: 'battery', level };
      }
      case ZWIFT_MSG.EMPTY:
        return { type: 'empty' };
    }
  } catch {
    /* malformed body: report as unknown */
  }
  return { type: 'unknown', id };
}

/**
 * Turns "currently pressed" snapshots into press events. Play controllers
 * report each hand separately, so state is kept per source+side.
 */
export class ZwiftButtonTracker {
  private held = new Map<string, Set<ZwiftButton>>();

  /** Returns the buttons that went down in this message. */
  update(m: Extract<ZwiftMessage, { type: 'buttons' }>): ZwiftButton[] {
    const key = `${m.source}:${m.side ?? ''}`;
    const before = this.held.get(key) ?? new Set();
    const now = new Set(m.pressed);
    this.held.set(key, now);
    return m.pressed.filter((b) => !before.has(b));
  }

  reset(): void {
    this.held.clear();
  }
}

// ------------------------------------------------------------ device

/** Buttons that only one puck of a Click v2 has. */
const LEFT_PUCK: readonly ZwiftButton[] = ['left', 'up', 'right', 'down', 'shiftUpLeft'];
const RIGHT_PUCK: readonly ZwiftButton[] = ['a', 'b', 'y', 'z', 'shiftUpRight'];

/** Which puck a button is on (null: not one that tells). */
export const puckOf = (b: ZwiftButton): 'left' | 'right' | null => (LEFT_PUCK.includes(b) ? 'left' : RIGHT_PUCK.includes(b) ? 'right' : null);

/**
 * A Zwift Click (or Play/Ride) used as a remote. It emits 'button' events;
 * what a button does is decided by the app (see the control mapping).
 */
export class ZwiftController extends BleDevice {
  readonly kind = 'controller' as const;
  protected override settleMs = 0; // the Click worked without a pause
  battery: number | null = null;
  /** Last raw notification (hex), shown on the device page. */
  lastRaw: string | null = null;
  private tracker = new ZwiftButtonTracker();
  /** Which puck's buttons have been seen since connecting: a Click v2's two pucks connect separately. */
  puck: 'left' | 'right' | 'both' | null = null;
  private rideOnSeen = false;
  /** Unknown message types already logged (each is logged once; all stay in the trace). */
  private seenUnknown = new Set<number>();

  static async request(): Promise<ZwiftController> {
    const dev = await requestDevice(
      {
        filters: [{ namePrefix: 'Zwift' }, { manufacturerData: [{ companyIdentifier: ZWIFT_COMPANY_ID }] }],
        optionalServices: [ZWIFT_UUID.SERVICE, ZWIFT_UUID.SERVICE_FC82, UUID.BATTERY, UUID.DEVICE_INFO],
      },
      // The native picker takes one filter; the Click advertises 0xFC82 (spike, Dec 2026).
      { services: [ZWIFT_UUID.SERVICE_FC82] },
    );
    return new ZwiftController(dev);
  }

  protected async setup(server: BluetoothRemoteGATTServer): Promise<void> {
    this.tracker.reset();
    this.puck = null;
    this.rideOnSeen = false;
    this.seenUnknown.clear();
    let svc: BluetoothRemoteGATTService;
    try {
      svc = await this.q.run(() => server.getPrimaryService(ZWIFT_UUID.SERVICE));
    } catch {
      svc = await this.q.run(() => server.getPrimaryService(ZWIFT_UUID.SERVICE_FC82));
      this.log('using service 0xFC82');
    }
    await this.subscribe(svc, ZWIFT_UUID.ASYNC, (dv) => this.onMessage(dv, 'async'));
    await this.subscribe(svc, ZWIFT_UUID.SYNC_TX, (dv) => this.onMessage(dv, 'sync'));
    const rx = await this.q.run(() => svc.getCharacteristic(ZWIFT_UUID.SYNC_RX));
    tracer.tx(this.kind, ZWIFT_UUID.SYNC_RX, RIDE_ON);
    await this.q.run(() => rx.writeValueWithResponse(RIDE_ON as Uint8Array<ArrayBuffer>));
    void this.readBattery(server);
    // A controller that never answers is probably on old, encrypted firmware.
    setTimeout(() => {
      if (!this.rideOnSeen && this.state === 'connected')
        this.log('no "RideOn" reply after 3 s: the firmware may be old (encrypted). Update it in Zwift Companion.');
    }, 3000);
  }

  private async readBattery(server: BluetoothRemoteGATTServer): Promise<void> {
    try {
      const svc = await this.q.run(() => server.getPrimaryService(UUID.BATTERY));
      const ch = await this.q.run(() => svc.getCharacteristic(0x2a19));
      const dv = await this.q.run(() => ch.readValue());
      this.battery = dv.getUint8(0);
      this.log(`battery ${this.battery}%`);
    } catch {
      /* not offered */
    }
  }

  private onMessage(dv: DataView, from: 'async' | 'sync'): void {
    const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
    const raw = toHex(bytes);
    const m = decodeZwift(bytes);
    if (m.type === 'rideOn') {
      this.rideOnSeen = true;
      this.log(`handshake ok (${raw})`);
      return;
    }
    if (m.type === 'empty') return;
    this.lastRaw = raw;
    if (m.type === 'battery') {
      if (m.level !== this.battery) this.log(`battery ${m.level}%`);
      this.battery = m.level;
      return;
    }
    if (m.type === 'unknown') {
      // Status and log messages (0x2a, 0xff…) arrive now and then; they don't affect the buttons.
      if (!this.seenUnknown.has(m.id)) {
        this.seenUnknown.add(m.id);
        this.log(`unknown ${from} message type 0x${m.id.toString(16)} (${raw}); further ones go to the trace only`);
      }
      return;
    }
    for (const button of this.tracker.update(m)) {
      const side = puckOf(button);
      if (side && this.puck !== side && this.puck !== 'both') {
        this.puck = this.puck ? 'both' : side;
        this.log(this.puck === 'both' ? 'buttons from both pucks' : `${side} puck`);
      }
      tracer.event(this.kind, `button ${button}`); // trace only: lets a trace show which press was which
      this.emit('button', { button, raw });
    }
  }
}
