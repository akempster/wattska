import { describe, expect, it } from 'vitest';
import { decodeZwift, protoVarints, puckOf, RIDE_ON, ZwiftButtonTracker } from '../src/index.ts';

const msg = (...b: number[]) => new Uint8Array(b);

describe('Zwift controllers', () => {
  it('tells a Click v2 puck by its buttons', () => {
    expect((['left', 'up', 'right', 'down', 'shiftUpLeft'] as const).map(puckOf)).toEqual(Array(5).fill('left'));
    expect((['a', 'b', 'y', 'z', 'shiftUpRight'] as const).map(puckOf)).toEqual(Array(5).fill('right'));
    expect(puckOf('plus')).toBeNull();
  });

  it('reads protobuf varints and skips other wire types', () => {
    // field 1 = 300 (varint), field 2 = bytes "hi", field 3 = 0
    const f = protoVarints(msg(0x08, 0xac, 0x02, 0x12, 0x02, 0x68, 0x69, 0x18, 0x00));
    expect(f.get(1)).toBe(300);
    expect(f.has(2)).toBe(false);
    expect(f.get(3)).toBe(0);
  });

  it('recognises the RideOn handshake reply', () => {
    expect(decodeZwift(new Uint8Array([...RIDE_ON, 0x01, 0x03])).type).toBe('rideOn');
  });

  it('decodes Click plus/minus (0 = pressed)', () => {
    expect(decodeZwift(msg(0x37, 0x08, 0x00, 0x10, 0x01))).toEqual({ type: 'buttons', source: 'click', pressed: ['plus'] });
    expect(decodeZwift(msg(0x37, 0x08, 0x01, 0x10, 0x00))).toMatchObject({ pressed: ['minus'] });
    expect(decodeZwift(msg(0x37, 0x08, 0x01, 0x10, 0x01))).toMatchObject({ pressed: [] });
  });

  it('decodes the Ride bitmap (clear bit = pressed)', () => {
    const all = 0x3ffff;
    const map = all & ~0x02000 & ~0x00010; // shift up right + A
    const v: number[] = [];
    for (let x = map; ; ) {
      if (x < 0x80) {
        v.push(x);
        break;
      }
      v.push((x & 0x7f) | 0x80);
      x = Math.floor(x / 128);
    }
    const m = decodeZwift(msg(0x23, 0x08, ...v));
    expect(m).toMatchObject({ type: 'buttons', source: 'ride' });
    if (m.type === 'buttons') expect(m.pressed.sort()).toEqual(['a', 'shiftUpRight']);
  });

  it('decodes battery and flags unknown messages', () => {
    expect(decodeZwift(msg(0x19, 0x08, 0x55))).toEqual({ type: 'battery', level: 85 });
    expect(decodeZwift(msg(0x19, 0x10, 0x64))).toEqual({ type: 'battery', level: 100 }); // Click v2, from a real trace
    expect(decodeZwift(msg(0x15))).toEqual({ type: 'empty' });
    expect(decodeZwift(msg(0x99, 0x01))).toEqual({ type: 'unknown', id: 0x99 });
    expect(decodeZwift(msg(0x37, 0x08))).toEqual({ type: 'unknown', id: 0x37 }); // truncated
  });

  it('decodes real Click v2 bitmaps from the first hardware trace', () => {
    const hex = (h: string) => new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)));
    expect(decodeZwift(hex('2308ffffffff0f'))).toMatchObject({ source: 'ride', pressed: [] });
    expect(decodeZwift(hex('2308feffffff0f'))).toMatchObject({ pressed: ['left'] });
    expect(decodeZwift(hex('2308fdffffff0f'))).toMatchObject({ pressed: ['up'] });
    expect(decodeZwift(hex('2308fffeffff0f'))).toMatchObject({ pressed: ['z'] }); // Click v2 Z is bit 7
    expect(decodeZwift(hex('2308bfffffff0f'))).toMatchObject({ pressed: ['y'] });
  });

  it('emits a press once per button-down', () => {
    const t = new ZwiftButtonTracker();
    const down = { type: 'buttons', source: 'click', pressed: ['plus'] } as const;
    expect(t.update({ ...down, pressed: ['plus'] })).toEqual(['plus']);
    expect(t.update({ ...down, pressed: ['plus'] })).toEqual([]); // still held
    expect(t.update({ ...down, pressed: [] })).toEqual([]);
    expect(t.update({ ...down, pressed: ['plus', 'minus'] })).toEqual(['plus', 'minus']);
  });
});
