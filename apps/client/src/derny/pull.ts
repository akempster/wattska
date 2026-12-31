/** The derny's side: sends the picture it draws to each screen that asks. */
import { signal } from '@preact/signals';
import { drawSize, quickStart, sameShape, type Size } from './picture.ts';
import { gathered, type Say, type ShopAsk, Wire } from './signal.ts';

/** Bits a second for each screen, at most: plenty for a home network and a clean picture at 1080p60. */
const MOST_BPS = 30_000_000;

/** After a change of size, wait this long for another (a phone being turned reports a few), then for the 3D to be drawn at it (ms). */
const SETTLE_MS = 250;
const REDRAW_MS = 3000;

/** A canvas as video. */
function film(canvas: HTMLCanvasElement): MediaStreamTrack {
  const track = canvas.captureStream(60).getVideoTracks()[0]!;
  track.contentHint = 'motion'; // smooth matters more than sharp
  return track;
}

interface Follower {
  /** The request it answers, and which offer this is. */
  n: number;
  k: number;
  pc: RTCPeerConnection;
  sender: RTCRtpSender;
}

/** A screen in a bike shop. */
export interface Shopping {
  ask: ShopAsk;
  m: number;
}

export interface Sending {
  fps: number;
  mbps: number;
  w: number;
  h: number;
  /** Made by the graphics card, not the processor. Undefined where the browser doesn't say. */
  hardware?: boolean;
}

export class Pull {
  /** How many screens are being sent the picture, or are waiting for it. */
  readonly screens = signal(0);
  readonly size = signal<Size>({ w: 1920, h: 1080 });
  /** Another derny has taken over. */
  readonly relieved = signal(false);
  private readonly wire: Wire;
  private readonly followers = new Map<string, Follower>();
  /** Asked before there was a picture to send. */
  private readonly waiting = new Map<string, number>();
  /** Screens in a bike shop, by id: each is sent its own picture in place of the road. */
  readonly shops = signal<ReadonlyMap<string, Shopping>>(new Map());
  private readonly tables = new Map<string, { canvas: HTMLCanvasElement; track: MediaStreamTrack; m: number }>();
  /** The last thing each screen said about a shop, so an older one coming late is ignored. */
  private readonly lastShop = new Map<string, number>();
  private canvas: HTMLCanvasElement | null = null;
  private track: MediaStreamTrack | null = null;
  private offers = 0;
  /** Set while the picture is changing size: nobody is sent it until it has. */
  private settling: ReturnType<typeof setTimeout> | undefined;
  private last = { at: 0, bytes: 0 };

  constructor() {
    this.wire = new Wire('derny', {
      hello: () => (this.relieved.value = false),
      signal: (from, say) => this.hear(from, say),
      // One without a picture yet has nothing else to notice it by. One with may only have lost the
      // server for a moment: its video carries on, and stops by itself if the screen is really gone.
      gone: (from) => {
        if (this.followers.get(from)?.pc.connectionState !== 'connected') this.leave(from);
      },
      relieved: () => {
        this.relieved.value = true;
        this.close();
      },
    });
  }

  /** The canvas being drawn on, or null for none. */
  picture(canvas: HTMLCanvasElement | null): void {
    this.canvas = canvas;
    this.capture();
    if (!this.track || this.settling != null) return;
    for (const [id, f] of this.followers) void f.sender.replaceTrack(this.trackFor(id));
    this.sendWaiting();
  }

  /** What a screen is sent: the road, or its turntable once that's drawn. */
  private trackFor(id: string): MediaStreamTrack | null {
    return this.tables.get(id)?.track ?? this.track;
  }

  /** A screen's turntable has been drawn with what it asked for. */
  tableDrawn(id: string, canvas: HTMLCanvasElement, m: number): void {
    if (this.shops.peek().get(id)?.m !== m) return;
    const t = this.tables.get(id);
    if (t?.canvas === canvas) t.m = m;
    else {
      t?.track.stop();
      this.tables.set(id, { canvas, track: film(canvas), m });
    }
    void this.swap(id, m);
  }

  /** Change over to what a screen should have now, and tell it. While the size is changing, or before it has a video, sending that does it. */
  private async swap(id: string, m: number): Promise<void> {
    const f = this.followers.get(id);
    if (!f || this.settling != null) return;
    const track = this.trackFor(id);
    if (f.sender.track !== track) await f.sender.replaceTrack(track).catch(() => {});
    if (this.followers.get(id) === f) this.wire.say({ shown: m }, id);
  }

  private shop(id: string, ask: ShopAsk | null, m: number): void {
    if (m < (this.lastShop.get(id) ?? 0)) return;
    this.lastShop.set(id, m);
    if (!ask) {
      this.closeShop(id);
      return void this.swap(id, m);
    }
    if (this.shops.peek().get(id)?.m !== m) this.shops.value = new Map(this.shops.peek()).set(id, { ask, m });
    else if (this.tables.get(id)?.m === m) void this.swap(id, m); // it didn't hear
  }

  private closeShop(id: string): void {
    this.tables.get(id)?.track.stop();
    this.tables.delete(id);
    if (!this.shops.peek().has(id)) return;
    const left = new Map(this.shops.peek());
    left.delete(id);
    this.shops.value = left;
  }

  private capture(): void {
    this.track?.stop();
    this.track = this.canvas && film(this.canvas);
  }

  private sendWaiting(): void {
    const all = [...this.waiting];
    this.waiting.clear();
    for (const [id, n] of all) void this.send(id, n);
  }

  private hear(from: string, say: Say): void {
    if ('ask' in say) {
      this.resize(say.ask);
      if (this.track && this.settling == null) void this.send(from, say.n);
      else this.waiting.set(from, say.n);
    } else if ('size' in say) this.resize(say.size);
    else if ('answer' in say) {
      const f = this.followers.get(from);
      if (f?.pc.signalingState === 'have-local-offer' && (say.k ?? f.k) === f.k) void f.pc.setRemoteDescription({ type: 'answer', sdp: quickStart(say.answer, 15_000, 3_000) }).catch(() => this.drop(from));
    } else if ('shop' in say) this.shop(from, say.shop, say.m);
    else if ('bye' in say) this.leave(from);
    this.count();
  }

  private resize(s: Size): void {
    const d = drawSize(s);
    const was = this.size.peek();
    if (d.w === was.w && d.h === was.h) return;
    this.size.value = d;
    if (!this.track) return; // nothing drawn yet: it will be this size when it is
    // A phone's video player can't be counted on to follow a change of size (turning the phone lost the
    // picture), so everyone is sent it afresh. Until then the last one stays up.
    for (const f of this.followers.values()) void f.sender.replaceTrack(null).catch(() => {});
    this.settle(performance.now() + SETTLE_MS + REDRAW_MS, SETTLE_MS);
  }

  /** Once the canvas is the new size, send it to everyone again. */
  private settle(until: number, ms: number): void {
    clearTimeout(this.settling);
    this.settling = setTimeout(() => {
      const c = [this.canvas, ...[...this.tables.values()].map((t) => t.canvas)];
      if (c.some((x) => x && !sameShape({ w: x.width, h: x.height }, this.size.peek())) && performance.now() < until) return this.settle(until, 50);
      this.settling = undefined;
      this.capture(); // anew, so it doesn't begin with a frame of the old size
      for (const t of this.tables.values()) {
        t.track.stop();
        t.track = film(t.canvas);
      }
      for (const [id, f] of this.followers) if (!this.waiting.has(id)) this.waiting.set(id, f.n);
      if (this.track) this.sendWaiting();
    }, ms);
  }

  private async send(id: string, n: number): Promise<void> {
    this.drop(id);
    const pc = new RTCPeerConnection();
    const { sender } = (() => {
      const t = pc.addTransceiver(this.trackFor(id)!, { direction: 'sendonly', sendEncodings: [{ maxBitrate: MOST_BPS, maxFramerate: 60 }] });
      // H.264 first: graphics cards make it and phones play it without using the processor.
      const all = RTCRtpReceiver.getCapabilities('video')?.codecs ?? [];
      const h264 = all.filter((c) => c.mimeType === 'video/H264');
      if (h264.length) t.setCodecPreferences([...h264, ...all.filter((c) => c.mimeType !== 'video/H264')]);
      return t;
    })();
    const k = ++this.offers;
    this.followers.set(id, { pc, sender, n, k });
    this.count();
    // A screen that goes away without a word is noticed here.
    pc.onconnectionstatechange = () => {
      if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && this.followers.get(id)?.pc === pc) this.leave(id);
    };
    try {
      await pc.setLocalDescription();
      const offer = await gathered(pc);
      if (this.followers.get(id)?.pc !== pc) return;
      this.wire.say({ offer, n, k }, id);
      // What it asked for in a shop may have come before there was a video to put it in.
      const m = this.lastShop.get(id);
      if (m != null && (this.tables.get(id)?.m ?? (this.shops.peek().has(id) ? null : m)) === m) void this.swap(id, m);
    } catch {
      if (this.followers.get(id)?.pc === pc) this.drop(id);
    }
  }

  /** A screen has gone for good. */
  private leave(id: string): void {
    this.closeShop(id);
    this.lastShop.delete(id);
    this.drop(id);
  }

  private drop(id: string): void {
    this.waiting.delete(id);
    const f = this.followers.get(id);
    this.followers.delete(id);
    f?.pc.close();
    this.count();
  }

  private count(): void {
    this.screens.value = this.followers.size + this.waiting.size;
  }

  /** What's being sent, for the status line and the script's log. */
  async sending(): Promise<Sending | null> {
    let bytes = 0;
    let out: Sending | null = null;
    for (const f of this.followers.values())
      for (const s of (await f.pc.getStats()).values() as Iterable<Record<string, unknown>>)
        if (s.type === 'outbound-rtp' && s.framesPerSecond) {
          bytes += s.bytesSent as number;
          out = { fps: s.framesPerSecond as number, w: s.frameWidth as number, h: s.frameHeight as number, mbps: 0, hardware: s.powerEfficientEncoder as boolean | undefined };
        }
    const now = performance.now();
    if (out && this.last.at && bytes >= this.last.bytes) out.mbps = ((bytes - this.last.bytes) * 8) / 1000 / (now - this.last.at);
    this.last = { at: now, bytes };
    return out;
  }

  close(): void {
    clearTimeout(this.settling);
    this.settling = undefined;
    this.wire.close();
    for (const id of [...this.followers.keys(), ...this.shops.peek().keys()]) this.leave(id);
    this.track?.stop();
    this.track = null;
    this.canvas = null;
  }
}
