/** What the derny draws for a screen, and how the video starts. Nothing here needs a browser. */

export interface Size {
  /** In the screen's own pixels. */
  w: number;
  h: number;
}

/** Most pixels drawn for a screen (1920 × 1080): a Radeon RX 7900 encodes this at 60 fps, and more than this at under 60. */
const MOST_PX = 1920 * 1080;

/** What to draw for a screen: its own shape, no more pixels than it has or than MOST_PX, and even numbers as video needs. */
export function drawSize(s: Size): Size {
  const w = Number.isFinite(s.w) && s.w > 0 ? s.w : 1920;
  const h = Number.isFinite(s.h) && s.h > 0 ? s.h : 1080;
  // An odd shape would be mostly cut off: keep within 4:1 either way.
  const shape = Math.max(0.25, Math.min(4, w / h));
  const px = Math.max(320 * 180, Math.min(MOST_PX, w * h));
  const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  return { w: even(Math.sqrt(px * shape)), h: even(Math.sqrt(px / shape)) };
}

/** Whether these are the same shape, give or take a rounded pixel: the canvas may have more or fewer pixels than asked for. */
export const sameShape = (a: Size, b: Size): boolean => Math.abs((a.w / a.h) / (b.w / b.h) - 1) < 0.02;

/**
 * The angle of view (degrees, top to bottom) that leaves `fovDeg` in sight once a video is cropped to fill a box
 * of another shape. Both shapes are width / height.
 */
export function fovThroughBox(fovDeg: number, video: number, box: number): number {
  const left = Math.min(1, video / box); // how much of its height is still seen
  return (Math.atan(Math.tan((fovDeg * Math.PI) / 360) / left) * 360) / Math.PI;
}

/** Video starts blurred while the sender feels out the network. A home network is quick, so start (and stay) high. Kbit/s. */
export function quickStart(sdp: string, startKbps: number, leastKbps: number): string {
  const h264 = new Set([...sdp.matchAll(/^a=rtpmap:(\d+) H264\//gm)].map((m) => m[1]!));
  return sdp.replace(/^a=fmtp:(\d+) (.*?)(\r?)$/gm, (line, pt: string, rest: string, cr: string) =>
    h264.has(pt) ? `a=fmtp:${pt} ${rest};x-google-start-bitrate=${startKbps};x-google-min-bitrate=${leastKbps}${cr}` : line,
  );
}
