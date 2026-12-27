/** The domestique's side: sends the picture it draws to each screen that asks. */
import { signal } from '@preact/signals';
import { drawSize, quickStart, sameShape, type Size } from './picture.ts';
import { gathered, type Say, Wire } from './signal.ts';

/** Bits a second for each screen, at most: plenty for a home network and a clean picture at 1080p60. */
const MOST_BPS = 30_000_000;

/** After a change of size, wait this long for another (a phone being turned reports a few), then for the 3D to be drawn at it (ms). */
const SETTLE_MS = 250;
const REDRAW_MS = 3000;

interface Follower {
  /** The request it answers, and which offer this is. */
  n: number;
  k: number;
  pc: RTCPeerConnection;
  sender: RTCRtpSender;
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
  /** Another domestique has taken over. */
  readonly relieved = signal(false);
  private readonly wire: Wire;
  private readonly followers = new Map<string, Follower>();
  /** Asked before there was a picture to send. */
  private readonly waiting = new Map<string, number>();
  private canvas: HTMLCanvasElement | null = null;
  private track: MediaStreamTrack | null = null;
  private offers = 0;
  /** Set while the picture is changing size: nobody is sent it until it has. */
  private settling: ReturnType<typeof setTimeout> | undefined;
  private last = { at: 0, bytes: 0 };

  constructor() {
    this.wire = new Wire('domestique', {
      hello: () => (this.relieved.value = false),
      signal: (from, say) => this.hear(from, say),
      // One without a picture yet has nothing else to notice it by. One with may only have lost the
      // server for a moment: its video carries on, and stops by itself if the screen is really gone.
      gone: (from) => {
        if (this.followers.get(from)?.pc.connectionState !== 'connected') this.drop(from);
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
    for (const f of this.followers.values()) void f.sender.replaceTrack(this.track);
    this.sendWaiting();
  }

  private capture(): void {
    this.track?.stop();
    this.track = this.canvas?.captureStream(60).getVideoTracks()[0] ?? null;
    if (this.track) this.track.contentHint = 'motion'; // smooth matters more than sharp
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
    } else if ('bye' in say) this.drop(from);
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
      const c = this.canvas;
      if (c && !sameShape({ w: c.width, h: c.height }, this.size.peek()) && performance.now() < until) return this.settle(until, 50);
      this.settling = undefined;
      this.capture(); // anew, so it doesn't begin with a frame of the old size
      for (const [id, f] of this.followers) if (!this.waiting.has(id)) this.waiting.set(id, f.n);
      if (this.track) this.sendWaiting();
    }, ms);
  }

  private async send(id: string, n: number): Promise<void> {
    this.drop(id);
    const pc = new RTCPeerConnection();
    const { sender } = (() => {
      const t = pc.addTransceiver(this.track!, { direction: 'sendonly', sendEncodings: [{ maxBitrate: MOST_BPS, maxFramerate: 60 }] });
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
      if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && this.followers.get(id)?.pc === pc) this.drop(id);
    };
    try {
      await pc.setLocalDescription();
      const offer = await gathered(pc);
      if (this.followers.get(id)?.pc === pc) this.wire.say({ offer, n, k }, id);
    } catch {
      if (this.followers.get(id)?.pc === pc) this.drop(id);
    }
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
    for (const id of [...this.followers.keys()]) this.drop(id);
    this.track?.stop();
    this.track = null;
    this.canvas = null;
  }
}
