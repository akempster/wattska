/** A screen's side: asks the domestique for its picture, and keeps asking if it stops coming. */
import { signal } from '@preact/signals';
import type { Size } from './picture.ts';
import { gathered, type Say, Wire } from './signal.ts';

/** No new frame for this long (ms): it has stopped. */
export const LOST_MS = 2500;
/** Ask again this long after asking (ms), if nothing has come of it. */
const ASK_AGAIN_MS = 6000;

const KEY = 'neutron.domestique';
/** Whether this device wants the domestique's picture for its 3D view (kept on the device). */
export const wantsDomestique = signal(localStorage.getItem(KEY) === 'on');
export function setWantsDomestique(on: boolean): void {
  wantsDomestique.value = on;
  if (on) localStorage.setItem(KEY, 'on');
  else localStorage.removeItem(KEY);
}

/** Whether there's one to ask. Known while a screen is following (`Follow`). */
export const domestiqueHere = signal(false);

export class Follow {
  /** The picture, once it's coming. */
  readonly stream = signal<MediaStream | null>(null);
  private readonly wire: Wire;
  private pc: RTCPeerConnection | null = null;
  private n = 0;
  private askedAt = -Infinity;
  private frameAt = -Infinity;
  private wanted: (() => Size) | null = null;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor() {
    this.wire = new Wire('screen', {
      hello: () => {},
      here: (h) => {
        domestiqueHere.value = h;
        if (h) {
          this.askedAt = -Infinity; // it may be a new one: no need to wait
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
    this.frameAt = performance.now();
  }

  /** Frames are arriving. */
  get coming(): boolean {
    return performance.now() - this.frameAt < LOST_MS;
  }

  private check(): void {
    const now = performance.now();
    if (!this.wanted || !domestiqueHere.peek() || this.coming || now - this.askedAt < ASK_AGAIN_MS) return;
    this.askedAt = now;
    this.wire.say({ ask: this.wanted(), n: ++this.n });
  }

  private async hear(say: Say): Promise<void> {
    if (!('offer' in say) || say.n !== this.n || !this.wanted) return;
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
      if (this.pc === pc) this.wire.say({ answer, n: say.n });
    } catch {
      if (this.pc === pc) this.letGo();
    }
  }

  private letGo(): void {
    if (this.pc) this.wire.say({ bye: true });
    this.pc?.close();
    this.pc = null;
    this.stream.value = null;
    this.frameAt = this.askedAt = -Infinity;
  }

  close(): void {
    clearInterval(this.timer);
    this.wanted = null;
    this.letGo();
    this.wire.close();
    domestiqueHere.value = false;
  }
}
