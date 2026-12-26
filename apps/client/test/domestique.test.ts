import { describe, expect, it } from 'vitest';
import { drawSize, quickStart } from '../src/domestique/picture.ts';

describe('what the domestique draws', () => {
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

  it('starts at a high rate for H.264 only', () => {
    const sdp = 'a=rtpmap:96 VP8/90000\r\na=rtpmap:102 H264/90000\r\na=fmtp:102 profile-level-id=42e01f\r\na=rtpmap:103 rtx/90000\r\na=fmtp:103 apt=102\r\n';
    const out = quickStart(sdp, 15000, 3000);
    expect(out).toContain('a=fmtp:102 profile-level-id=42e01f;x-google-start-bitrate=15000;x-google-min-bitrate=3000\r\n');
    expect(out).toContain('a=fmtp:103 apt=102\r\n');
  });
});
