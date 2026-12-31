/** A screen's side: asks the derny for its picture, and keeps asking if it stops coming. */
import { signal } from '@preact/signals';
import { Asking } from './asking.ts';
import { type Arrived, arrived } from './health.ts';
import type { Size } from './picture.ts';
import { gathered, type Say, type ShopAsk, Wire } from './signal.ts';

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

/** Say what's wanted in the shop again if there's no word this long after (ms), and give up on the road coming back after this. */
const SAY_AGAIN_MS = 1000;
const ROAD_BACK_MS = 3000;

export class Follow {
  /** The picture, once it's coming. */
  readonly stream = signal<MediaStream | null>(null);
  private readonly wire: Wire;
  private pc: RTCPeerConnection | null = null;
  private n = 0;
  private readonly asking = new Asking();
  private wanted: (() => Size) | null = null;
  private readonly timer: ReturnType<typeof setInterval>;
  /** The video has the bike shop's turntable, not the road. */
  readonly inShop = signal(false);
  private shopWanted: ShopAsk | null = null;
  private m = 0;
  /** The last of those the derny has done; when the latest was first asked for, and last said. */
  private shown = 0;
  private shopSince = 0;
  private shopSaid = 0;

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

  /** In a bike shop: have the derny send the rider on a turntable, or (null) the road again. */
  shop(ask: ShopAsk | null): void {
    if (!ask && !this.shopWanted) return;
    this.shopWanted = ask;
    this.m++;
    this.shopSince = performance.now();
    this.sayShop();
  }

  /** How long the derny has owed the look asked for (ms), 0 if it's up to date. */
  get shopOwedMs(): number {
    return this.shown === this.m ? 0 : performance.now() - this.shopSince;
  }

  private sayShop(): void {
    this.shopSaid = performance.now();
    this.wire.say({ shop: this.shopWanted, m: this.m });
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
    if (this.pc && this.shown !== this.m && now - this.shopSaid >= SAY_AGAIN_MS) {
      // Without the road back, start over: a new video always begins with what's wanted now.
      if (!this.shopWanted && this.inShop.peek() && now - this.shopSince >= ROAD_BACK_MS) this.letGo();
      else this.sayShop();
    }
    if (!this.wanted || !dernyHere.peek() || !this.asking.due(now)) return;
    this.asking.asked(now);
    this.wire.say({ ask: this.wanted(), n: ++this.n });
    // It may be a derny that hasn't heard about the shop.
    if (this.shopWanted) {
      this.shown = 0;
      this.shopSince = now;
      this.sayShop();
    }
  }

  private async hear(say: Say): Promise<void> {
    if ('shown' in say) {
      if (say.shown !== this.m) return;
      this.shown = say.shown;
      this.inShop.value = !!this.shopWanted;
      return;
    }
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
    this.inShop.value = false;
    if (!this.shopWanted) this.shown = this.m;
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
