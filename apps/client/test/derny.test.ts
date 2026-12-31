import { describe, expect, it } from 'vitest';
import { ASK_AGAIN_MS, ASK_AT_MOST_MS, Asking, LOST_MS } from '../src/derny/asking.ts';
import { arrived, healthLine } from '../src/derny/health.ts';
import { drawSize, fovThroughBox, quickStart, sameShape } from '../src/derny/picture.ts';

describe('what the derny draws', () => {
  it("is the screen's shape and size, up to 1080p's worth of pixels", () => {
    expect(drawSize({ w: 1280, h: 576 })).toEqual({ w: 1280, h: 576 });
    const big = drawSize({ w: 3840, h: 2160 });
    expect(big).toEqual({ w: 1920, h: 1080 });
    const phone = drawSize({ w: 2400, h: 1080 });
    expect(phone.w * phone.h).toBeLessThanOrEqual(1920 * 1080 * 1.002);
    expect(phone.w / phone.h).toBeCloseTo(2400 / 1080, 2);
  });

  it('is always something a video can be, whatever it is asked for', () => {
    for (const s of [{ w: 0, h: 0 }, { w: NaN, h: 900 }, { w: 1e9, h: 1 }, { w: 1, h: 1e9 }, { w: 1001, h: 777 }]) {
      const d = drawSize(s);
      expect(d.w % 2).toBe(0);
      expect(d.h % 2).toBe(0);
      expect(d.w * d.h).toBeGreaterThan(50_000);
      expect(d.w * d.h).toBeLessThan(1920 * 1080 * 1.01);
    }
  });

  it('knows when the canvas has taken the shape asked for', () => {
    expect(sameShape({ w: 966, h: 2148 }, { w: 966, h: 2148 })).toBe(true);
    expect(sameShape({ w: 483, h: 1074 }, { w: 966, h: 2148 })).toBe(true);
    expect(sameShape({ w: 966, h: 2148 }, { w: 2148, h: 966 })).toBe(false);
  });

  it('widens the view by as much as a differently shaped box crops off', () => {
    expect(fovThroughBox(30, 2, 1.2)).toBeCloseTo(30); // sides cut off: the height is all there
    // A tall phone's video in a wide box: a third of its height is seen, and that third is the 30 degrees.
    const all = fovThroughBox(30, 0.5, 1.5);
    expect(Math.tan((all * Math.PI) / 360) / 3).toBeCloseTo(Math.tan((30 * Math.PI) / 360));
  });

  it('starts at a high rate for H.264 only', () => {
    const sdp = 'a=rtpmap:96 VP8/90000\r\na=rtpmap:102 H264/90000\r\na=fmtp:102 profile-level-id=42e01f\r\na=rtpmap:103 rtx/90000\r\na=fmtp:103 apt=102\r\n';
    const out = quickStart(sdp, 15000, 3000);
    expect(out).toContain('a=fmtp:102 profile-level-id=42e01f;x-google-start-bitrate=15000;x-google-min-bitrate=3000\r\n');
    expect(out).toContain('a=fmtp:103 apt=102\r\n');
  });
});

describe('asking the derny for its picture', () => {
  /** Ask whenever it's due, checking twice a second as the screen does, against a computer that takes `offerMs` to offer and `frameMs` more to a first frame. */
  const follow = (offerMs: number, frameMs: number, untilMs: number) => {
    const a = new Asking();
    const asks: number[] = [];
    for (let now = 0; now <= untilMs; now += 500) {
      const since = now - (asks.at(-1) ?? Infinity);
      if (since === offerMs) a.heard(now);
      if (since >= offerMs + frameMs) a.frame(now);
      if (a.due(now)) {
        a.asked(now);
        asks.push(now);
      }
    }
    return { asks, coming: a.coming(untilMs) };
  };

  it('asks once when all is well', () => {
    expect(follow(500, 500, 60_000)).toEqual({ asks: [0], coming: true });
  });

  it('lets an offer lead to a picture', () => {
    expect(follow(5000, 5000, 60_000)).toEqual({ asks: [0], coming: true });
  });

  it('gets there with a computer slower than the first wait', () => {
    const { asks, coming } = follow(10_000, 8000, 120_000);
    expect(coming).toBe(true);
    expect(asks.length).toBeLessThanOrEqual(3);
  });

  it('keeps asking one that never answers, less and less often', () => {
    const { asks } = follow(Infinity, 0, 120_000);
    const waits = asks.slice(1).map((t, i) => t - asks[i]!);
    expect(waits.slice(0, 3)).toEqual([ASK_AGAIN_MS, ASK_AGAIN_MS * 2, ASK_AT_MOST_MS]);
    expect(Math.max(...waits)).toBe(ASK_AT_MOST_MS);
  });

  it("doesn't start over when the first frames stall, but asks at once when a running picture stops", () => {
    const a = new Asking();
    a.asked(0);
    a.frame(5000);
    expect(a.due(5000 + LOST_MS)).toBe(false);
    for (let t = 8000; t <= 12_000; t += 500) a.frame(t);
    expect(a.due(12_000 + LOST_MS - 1)).toBe(false);
    expect(a.due(12_000 + LOST_MS)).toBe(true);
  });

  it("doesn't wait when someone new turns up", () => {
    const a = new Asking();
    a.asked(0);
    expect(a.due(100)).toBe(false);
    a.askNow();
    expect(a.due(100)).toBe(true);
  });
});

describe("how the derny's picture is arriving", () => {
  const video = (o: Record<string, unknown>) => ({ type: 'inbound-rtp', kind: 'video', ...o });

  it('says what happened since the last time', () => {
    const a = arrived([video({ packetsReceived: 1000, packetsLost: 2, framesReceived: 300, framesDecoded: 300, bytesReceived: 1e6, freezeCount: 1, totalFreezesDuration: 0.2, jitterBufferDelay: 3, jitterBufferEmittedCount: 300 })])!;
    const b = arrived([
      { type: 'candidate-pair', nominated: true, currentRoundTripTime: 0.0042 },
      video({ packetsReceived: 5990, packetsLost: 12, framesReceived: 590, framesDecoded: 580, framesDropped: 4, bytesReceived: 13.5e6, freezeCount: 2, totalFreezesDuration: 0.65, keyFramesDecoded: 1, jitterBufferDelay: 5.9, jitterBufferEmittedCount: 590 }),
    ])!;
    expect(healthLine(a, b, 5000, 275, 451.6)).toBe(
      'fps received 58 decoded 56 shown 55, longest wait 452 ms, freezes 1 (450 ms), lost 10 of 5000, dropped 4, key frames 1, 20.0 Mbit/s, held 10 ms, round trip 4 ms',
    );
  });

  it('manages with a browser that says little, and with no video', () => {
    expect(arrived([{ type: 'transport' }])).toBeNull();
    const a = arrived([video({})])!;
    expect(healthLine(a, a, 5000, 0, 5000)).toContain('held ? ms, round trip ? ms');
  });
});
