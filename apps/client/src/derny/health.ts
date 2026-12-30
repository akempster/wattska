/** How well the derny's picture is arriving: a line for the ride's trace, to find out afterwards what a break-up was. */

/** Totals since the video began, from the browser. */
export interface Arrived {
  packets: number;
  lost: number;
  received: number;
  decoded: number;
  dropped: number;
  freezes: number;
  frozenS: number;
  keyFrames: number;
  bytes: number;
  /** Time spent waiting to be shown, over all frames (s), and how many that was. */
  heldS: number;
  held: number;
  /** There and back to the derny (ms). */
  rttMs: number | null;
}

/** Pick what's needed out of the browser's report. Null before there's any video. */
export function arrived(stats: Iterable<Record<string, unknown>>): Arrived | null {
  let v: Record<string, unknown> | undefined;
  let rtt: number | null = null;
  for (const s of stats) {
    if (s.type === 'inbound-rtp' && s.kind === 'video') v = s;
    else if (s.type === 'candidate-pair' && s.nominated && typeof s.currentRoundTripTime === 'number') rtt = s.currentRoundTripTime * 1000;
  }
  if (!v) return null;
  const n = (k: string) => (typeof v[k] === 'number' ? v[k] : 0);
  return {
    packets: n('packetsReceived'),
    lost: n('packetsLost'),
    received: n('framesReceived'),
    decoded: n('framesDecoded'),
    dropped: n('framesDropped'),
    freezes: n('freezeCount'),
    frozenS: n('totalFreezesDuration'),
    keyFrames: n('keyFramesDecoded'),
    bytes: n('bytesReceived'),
    heldS: n('jitterBufferDelay'),
    held: n('jitterBufferEmittedCount'),
    rttMs: rtt,
  };
}

/** What happened between two reports `ms` apart, with the frames shown in that time and the longest wait for one. */
export function healthLine(a: Arrived, b: Arrived, ms: number, shown: number, longestMs: number): string {
  const d = (k: Exclude<keyof Arrived, 'rttMs'>) => b[k] - a[k];
  const fps = (n: number) => Math.round((n * 1000) / ms);
  const held = d('held') > 0 ? Math.round((d('heldS') / d('held')) * 1000) : null;
  return [
    `fps received ${fps(d('received'))} decoded ${fps(d('decoded'))} shown ${fps(shown)}`,
    `longest wait ${Math.round(longestMs)} ms`,
    `freezes ${d('freezes')} (${Math.round(d('frozenS') * 1000)} ms)`,
    `lost ${d('lost')} of ${d('packets') + Math.max(0, d('lost'))}`,
    `dropped ${d('dropped')}`,
    `key frames ${d('keyFrames')}`,
    `${((d('bytes') * 8) / 1000 / ms).toFixed(1)} Mbit/s`,
    `held ${held ?? '?'} ms`,
    `round trip ${b.rttMs == null ? '?' : Math.round(b.rttMs)} ms`,
  ].join(', ');
}
