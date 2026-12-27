/** What a screen and the domestique say to each other, through the server, to set the video up. */
import { riderUrl } from '../api.ts';
import type { Size } from './picture.ts';

/**
 * `n` numbers a screen's requests, so a late answer to an old one is ignored. One request can bring
 * more than one offer (a new one when the picture changes size): `k` numbers those, and comes back with the answer.
 */
export type Say =
  | { ask: Size; n: number }
  | { size: Size }
  | { bye: true }
  | { offer: string; n: number; k?: number }
  | { answer: string; n: number; k?: number };

export interface Handlers {
  hello(): void;
  signal(from: string, say: Say): void;
  /** For a screen: whether there's a domestique to ask. */
  here?(here: boolean): void;
  /** For the domestique: a screen has left. */
  gone?(from: string): void;
  /** For the domestique: another has taken over. */
  relieved?(): void;
}

/** The way through the server. Reconnects by itself, with a new id each time. */
export class Wire {
  private readonly es: EventSource;
  private id: string | null = null;

  constructor(role: 'screen' | 'domestique', on: Handlers) {
    this.es = new EventSource(riderUrl(`/api/domestique/stream?role=${role}`));
    const hear = <T>(name: string, f: (data: T) => void) => this.es.addEventListener(name, (e) => f(JSON.parse((e as MessageEvent<string>).data) as T));
    hear<{ id: string }>('hello', (d) => {
      this.id = d.id;
      on.hello();
    });
    hear<{ from: string; data: Say }>('signal', (d) => on.signal(d.from, d.data));
    hear<{ here: boolean }>('domestique', (d) => on.here?.(d.here));
    hear<{ from: string }>('gone', (d) => on.gone?.(d.from));
    hear('relieved', () => on.relieved?.());
  }

  /** Best effort: whoever is waiting asks again. */
  say(say: Say, to?: string): void {
    if (!this.id) return;
    void fetch(riderUrl('/api/domestique/signal'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ from: this.id, to, data: say }),
      keepalive: true,
    }).catch(() => {});
  }

  close(): void {
    this.es.close();
  }
}

/** The whole description in one message, once every address is in it: at home that takes a moment at most. */
export function gathered(pc: RTCPeerConnection, waitMs = 1500): Promise<string> {
  return new Promise((done) => {
    const finish = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      done(pc.localDescription?.sdp ?? '');
    };
    const check = () => pc.iceGatheringState === 'complete' && finish();
    const timer = setTimeout(finish, waitMs);
    pc.addEventListener('icegatheringstatechange', check);
    check();
  });
}
