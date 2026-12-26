/** The domestique's side: sends the picture it draws to each screen that asks. */
import { signal } from '@preact/signals';
import { drawSize, quickStart, type Size } from './picture.ts';
import { gathered, type Say, Wire } from './signal.ts';

/** Bits a second for each screen, at most: plenty for a home network and a clean picture at 1080p60. */
const MOST_BPS = 30_000_000;

interface Follower {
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
  private track: MediaStreamTrack | null = null;
  private last = { at: 0, bytes: 0 };

  constructor() {
    this.wire = new Wire('domestique', {
      hello: () => (this.relieved.value = false),
      signal: (from, say) => this.hear(from, say),
      relieved: () => {
        this.relieved.value = true;
        this.close();
      },
    });
  }

  /** The canvas being drawn on, or null for none. */
  picture(canvas: HTMLCanvasElement | null): void {
    this.track?.stop();
    this.track = canvas?.captureStream(60).getVideoTracks()[0] ?? null;
    if (!this.track) return;
    this.track.contentHint = 'motion'; // smooth matters more than sharp
    for (const f of this.followers.values()) void f.sender.replaceTrack(this.track);
    for (const [id, n] of this.waiting) void this.send(id, n);
    this.waiting.clear();
  }

  private hear(from: string, say: Say): void {
    if ('ask' in say) {
      this.resize(say.ask);
      if (this.track) void this.send(from, say.n);
      else this.waiting.set(from, say.n);
    } else if ('size' in say) this.resize(say.size);
    else if ('answer' in say) {
      const f = this.followers.get(from);
      if (f?.pc.signalingState === 'have-local-offer') void f.pc.setRemoteDescription({ type: 'answer', sdp: quickStart(say.answer, 15_000, 3_000) }).catch(() => this.drop(from));
    } else if ('bye' in say) this.drop(from);
    this.count();
  }

  private resize(s: Size): void {
    const d = drawSize(s);
    const was = this.size.peek();
    if (d.w !== was.w || d.h !== was.h) this.size.value = d;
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
    this.followers.set(id, { pc, sender });
    this.count();
    // A screen that goes away without a word is noticed here.
    pc.onconnectionstatechange = () => {
      if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && this.followers.get(id)?.pc === pc) this.drop(id);
    };
    try {
      await pc.setLocalDescription();
      const offer = await gathered(pc);
      if (this.followers.get(id)?.pc === pc) this.wire.say({ offer, n }, id);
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
    this.wire.close();
    for (const id of [...this.followers.keys()]) this.drop(id);
    this.track?.stop();
    this.track = null;
  }
}
