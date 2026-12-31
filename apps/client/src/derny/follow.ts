/** A screen's side: asks the derny for its picture, and keeps asking if it stops coming. */
import { signal } from '@preact/signals';
import { Asking } from './asking.ts';
import { type Arrived, arrived } from './health.ts';
import type { Size } from './picture.ts';
import { gathered, type Say, Wire } from './signal.ts';

const KEY = 'neutron.derny';
/** Whether this device wants the derny's picture for its 3D view (kept on the device). */
export const wantsDerny = signal(localStorage.getItem(KEY) === 'on');
export function setWantsDerny(on: boolean): void {
  wantsDerny.value = on;
  if (on) localStorage.setItem(KEY, 'on');
  else localStorage.removeItem(KEY);
}

/** Whether there's one to ask. Known while a screen is following (`Follow`). */
export const dernyHere = signal(false);

export class Follow {
  /** The picture, once it's coming. */
  readonly stream = signal<MediaStream | null>(null);
  private readonly wire: Wire;
  private pc: RTCPeerConnection | null = null;
  private n = 0;
  private readonly asking = new Asking();
  private wanted: (() => Size) | null = null;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor() {
    this.wire = new Wire('screen', {
      hello: () => {},
      here: (h) => {
        dernyHere.value = h;
        if (h) {
          this.asking.askNow(); // it may be a new one: no need to wait
          this.check();
        }
      },
      signal: (_from, say) => void this.hear(say),
    });
    this.timer = setInterval(() => this.check(), 500);
  }

  /** Start (or, with null, stop) following. `size` is asked each time, in the screen's pixels. */
  want(size: (() => Size) | null): void {
    this.wanted = size;
    if (size) this.check();
    else this.letGo();
  }

  /** The screen changed shape. */
  resized(): void {
    if (this.wanted && this.pc) this.wire.say({ size: this.wanted() });
  }

  /** A frame has been shown. */
  frame(): void {
    this.asking.frame(performance.now());
  }

  /** Frames are arriving. */
  get coming(): boolean {
    return this.asking.coming(performance.now());
  }

  /** Totals for the video that's coming, and which video that is. Null if there's none. */
  async health(): Promise<{ of: object; got: Arrived } | null> {
    const pc = this.pc;
    if (!pc) return null;
    const got = arrived((await pc.getStats()).values() as Iterable<Record<string, unknown>>);
    return got && { of: pc, got };
  }

  private check(): void {
    const now = performance.now();
    if (!this.wanted || !dernyHere.peek() || !this.asking.due(now)) return;
    this.asking.asked(now);
    this.wire.say({ ask: this.wanted(), n: ++this.n });
  }

  private async hear(say: Say): Promise<void> {
    if (!('offer' in say) || say.n !== this.n || !this.wanted) return;
    this.asking.heard(performance.now());
    this.pc?.close();
    const pc = (this.pc = new RTCPeerConnection());
    pc.ontrack = (e) => {
      // Play each frame as it comes rather than saving some up: it's a view of now.
      const r = e.receiver as RTCRtpReceiver & { jitterBufferTarget?: number | null; playoutDelayHint?: number };
      if ('jitterBufferTarget' in r) r.jitterBufferTarget = 0;
      if (this.pc === pc) this.stream.value = new MediaStream([e.track]);
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: say.offer });
      await pc.setLocalDescription();
      const answer = await gathered(pc);
      if (this.pc === pc) this.wire.say({ answer, n: say.n, k: say.k });
    } catch {
      if (this.pc === pc) this.letGo();
    }
  }

  private letGo(): void {
    if (this.pc) this.wire.say({ bye: true });
    this.pc?.close();
    this.pc = null;
    this.stream.value = null;
    this.asking.reset();
  }

  close(): void {
    clearInterval(this.timer);
    this.wanted = null;
    this.letGo();
    this.wire.close();
    dernyHere.value = false;
  }
}
